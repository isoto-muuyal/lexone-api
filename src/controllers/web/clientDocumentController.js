// Client "Mis documentos": the client's own files plus documents a lawyer shared in their cases.
// Client comes from the token (req.client, authMiddleware.clientJwt).
// Contract: Endpoints.md → "Client documents (Mis documentos)".
const path = require("path");
const multer = require("multer");
const mongoose = require("mongoose");
const { nanoid } = require("nanoid");
const ClientDocument = require("../../models/clientDocumentModel");
const Case = require("../../models/caseModel");
const User = require("../../models/userModel");
const s3 = require("../../utils/s3");

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_DOCUMENTS = 200;
const ALLOWED_TYPES = [
    "application/pdf",
    "image/jpeg", "image/png", "image/heic", "image/heif",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

exports.upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_BYTES },
    fileFilter: (req, file, cb) => cb(null, ALLOWED_TYPES.includes(file.mimetype)),
});

function sendError(res, statusCode, message) {
    return res.status(200).json({ status_code: statusCode, message });
}

function serializeMine(doc) {
    return {
        document_id: String(doc._id),
        file_name: doc.file_name,
        content_type: doc.content_type,
        size_bytes: doc.size_bytes,
        created_at: doc.created_at,
    };
}

/** Documents shared by lawyers in cases linked to this client. */
async function sharedDocuments(clientId) {
    const cases = await Case.find({ client_user_id: clientId, "documents.shared_with_client": true })
        .select("tasker_id reference_id documents").lean();
    const lawyerIds = [...new Set(cases.map((c) => c.tasker_id))];
    const lawyers = await User.find({ userId: { $in: lawyerIds } }).select("userId name").lean();
    const names = {};
    lawyers.forEach((u) => { names[u.userId] = u.name || ""; });

    const items = [];
    cases.forEach((c) => {
        (c.documents || []).filter((d) => d.shared_with_client).forEach((d) => {
            items.push({
                case_id: String(c._id),
                doc_id: String(d._id),
                reference_id: c.reference_id,
                lawyer_name: names[c.tasker_id] || "",
                file_name: d.file_name,
                type: d.type,
                version: d.version,
                date: d.date,
            });
        });
    });
    return items.sort((a, b) => new Date(b.date) - new Date(a.date));
}

// GET /user/documents
exports.list = async function (req, res) {
    try {
        const [mine, shared] = await Promise.all([
            ClientDocument.find({ user_id: req.client.id }).sort({ created_at: -1 }).limit(MAX_DOCUMENTS).lean(),
            sharedDocuments(req.client.id),
        ]);
        return res.status(200).json({ status_code: 200, my_documents: mine.map(serializeMine), shared_documents: shared });
    } catch (error) {
        console.error("client documents list:", error.message);
        return sendError(res, 500, "Unable to load documents");
    }
};

// POST /user/documents  (multipart "file")
exports.create = async function (req, res) {
    try {
        if (!req.file) return sendError(res, 400, "Send a PDF, image or Word file (max 25 MB) in the \"file\" field");
        const count = await ClientDocument.countDocuments({ user_id: req.client.id });
        if (count >= MAX_DOCUMENTS) return sendError(res, 409, "Document limit reached");

        const ext = path.extname(req.file.originalname || "").slice(0, 10);
        const key = `clients/${req.client.id}/${Date.now()}_${nanoid(8)}${ext}`;
        await s3.upload(key, req.file.buffer, req.file.mimetype);
        const doc = await ClientDocument.create({
            user_id: req.client.id,
            file_name: (req.file.originalname || "documento").slice(0, 200),
            s3_key: key,
            content_type: req.file.mimetype,
            size_bytes: req.file.size || 0,
        });
        return res.status(200).json({ status_code: 200, document: serializeMine(doc) });
    } catch (error) {
        console.error("client document upload:", error.message);
        if (error.code === "S3_BUCKET_NOT_CONFIGURED") return sendError(res, 503, "File storage is not configured. Contact support.");
        return sendError(res, 500, "Unable to upload document");
    }
};

// GET /user/documents/:document_id/download  → { url } (signed, 15 min)
exports.download = async function (req, res) {
    try {
        if (!mongoose.isValidObjectId(req.params.document_id)) return sendError(res, 404, "Document not found");
        const doc = await ClientDocument.findOne({ _id: req.params.document_id, user_id: req.client.id }).lean();
        if (!doc) return sendError(res, 404, "Document not found");
        const url = await s3.getSignedDownloadUrl(doc.s3_key, doc.file_name);
        return res.status(200).json({ status_code: 200, url, file_name: doc.file_name });
    } catch (error) {
        console.error("client document download:", error.message);
        return sendError(res, 500, "Unable to download document");
    }
};

// DELETE /user/documents/:document_id
exports.remove = async function (req, res) {
    try {
        if (!mongoose.isValidObjectId(req.params.document_id)) return sendError(res, 404, "Document not found");
        const doc = await ClientDocument.findOneAndDelete({ _id: req.params.document_id, user_id: req.client.id });
        if (!doc) return sendError(res, 404, "Document not found");
        await s3.deleteObject(doc.s3_key).catch((error) => console.error("S3 delete failed:", error.message));
        return res.status(200).json({ status_code: 200, document_id: String(doc._id) });
    } catch (error) {
        console.error("client document delete:", error.message);
        return sendError(res, 500, "Unable to delete document");
    }
};

// GET /user/cases/:case_id/documents/:doc_id/download  → { url }  (only documents shared with this client)
exports.downloadShared = async function (req, res) {
    try {
        if (!mongoose.isValidObjectId(req.params.case_id)) return sendError(res, 404, "Document not found");
        const cas = await Case.findOne({ _id: req.params.case_id, client_user_id: req.client.id });
        const doc = cas ? cas.documents.id(req.params.doc_id) : null;
        if (!doc || !doc.shared_with_client || doc.storage !== "s3") return sendError(res, 404, "Document not found");
        const url = await s3.getSignedDownloadUrl(doc.file_url, doc.file_name);
        return res.status(200).json({ status_code: 200, url, file_name: doc.file_name });
    } catch (error) {
        console.error("client shared download:", error.message);
        return sendError(res, 500, "Unable to download document");
    }
};

exports._sharedDocuments = sharedDocuments;
