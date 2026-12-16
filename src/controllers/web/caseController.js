const path = require("path");
const multer = require("multer");
const Case = require("../../models/caseModel");
const Appointment = require("../../models/appointmentModel");
const User = require("../../models/userModel");
const { getScopeTaskerIds } = require("../../utils/despachoScope");
const s3 = require("../../utils/s3");
const { nanoid } = require("nanoid");

// Memory storage for S3-bound document uploads (25 MB limit)
const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

function sendError(res, statusCode, message) {
    return res.status(statusCode >= 500 ? 500 : 200).json({ status_code: statusCode, message });
}

function formatDate(date) {
    return date.toISOString().split("T")[0];
}

function serializeActivity(act) {
    return {
        activity_id: String(act._id),
        description: act.description,
        date: formatDate(new Date(act.date)),
        status: act.status,
        created_at: act.created_at ? formatDate(new Date(act.created_at)) : null,
    };
}

function serializeCase(cas) {
    const item = cas.toObject ? cas.toObject() : cas;
    return {
        case_id: String(item._id),
        tasker_id: item.tasker_id,
        assigned_tasker_ids: item.assigned_tasker_ids || [],
        reference_id: item.reference_id,
        client_id: item.client_id,
        client_name: item.client_name,
        client_user_id: item.client_user_id || null,
        description: item.description,
        status: item.status,
        settlement_notes: item.settlement_notes || "",
        closed_at: item.closed_at ? formatDate(new Date(item.closed_at)) : null,
        created_date: formatDate(new Date(item.created_date)),
        documents: (item.documents || []).map(serializeDocument),
        activities: (item.activities || []).map(serializeActivity),
    };
}

function serializeDocument(doc) {
    return {
        doc_id: String(doc._id),
        type: doc.type,
        version: doc.version,
        file_name: doc.file_name,
        file_url: doc.file_url,
        shared_with_client: Boolean(doc.shared_with_client),
        date: formatDate(new Date(doc.date)),
    };
}

/**
 * The client's app account comes from one of the lawyer's own appointments (never from a raw id in
 * the body), so a lawyer can only share a case with someone who actually booked them.
 * Returns the appointment or null.
 */
async function lawyerAppointment(taskerId, appointmentId) {
    if (!appointmentId || !taskerId) return null;
    try {
        return await Appointment.findOne({ _id: appointmentId, tasker_id: taskerId });
    } catch (error) {
        return null; // invalid id
    }
}

exports.createCase = async function (req, res) {
    try {
        if (!req.body.tasker_id || !req.body.reference_id) {
            return sendError(res, 400, "tasker_id and reference_id are required");
        }
        let appointment = null;
        if (req.body.appointment_id) {
            appointment = await lawyerAppointment(req.body.tasker_id, req.body.appointment_id);
            if (!appointment) return sendError(res, 404, "Appointment not found");
        }
        const cas = await Case.create({
            tasker_id: req.body.tasker_id,
            assigned_tasker_ids: [req.body.tasker_id],
            client_id: req.body.client_id || null,
            client_user_id: appointment && appointment.client_id ? appointment.client_id : null,
            client_name: req.body.client_name || (appointment ? appointment.client_name : "") || "",
            reference_id: req.body.reference_id,
            description: req.body.description || "",
            status: req.body.status || "started",
        });
        if (appointment) {
            await Appointment.updateOne(
                { _id: appointment._id },
                { $set: { case_id: String(cas._id), reference_id: cas.reference_id } }
            );
        }
        return res.status(200).json({ status_code: 200, case: serializeCase(cas) });
    } catch (error) {
        return sendError(res, 500, "Unable to create case");
    }
};

exports.listCases = async function (req, res) {
    try {
        const taskerIds = await getScopeTaskerIds(req.params.tasker_id);
        const cases = await Case.find({
            $or: [{ tasker_id: { $in: taskerIds } }, { assigned_tasker_ids: req.params.tasker_id }],
        }).sort({ created_date: -1 });
        return res.status(200).json({ status_code: 200, cases: cases.map(serializeCase) });
    } catch (error) {
        return sendError(res, 500, "Unable to load cases");
    }
};

exports.getCase = async function (req, res) {
    try {
        const taskerIds = await getScopeTaskerIds(req.params.tasker_id);
        const cas = await Case.findOne({
            _id: req.params.case_id,
            $or: [{ tasker_id: { $in: taskerIds } }, { assigned_tasker_ids: req.params.tasker_id }],
        });
        if (!cas) return sendError(res, 404, "Case not found");
        return res.status(200).json({ status_code: 200, case: serializeCase(cas) });
    } catch (error) {
        return sendError(res, 500, "Unable to load case");
    }
};

const TERMINAL_STATUSES = ["settled", "completed"];

exports.updateCase = async function (req, res) {
    try {
        if (!req.body.tasker_id) return sendError(res, 400, "tasker_id is required");

        const taskerIds = await getScopeTaskerIds(req.body.tasker_id);
        const cas = await Case.findOne({
            _id: req.params.case_id,
            $or: [{ tasker_id: { $in: taskerIds } }, { assigned_tasker_ids: req.body.tasker_id }],
        });
        if (!cas) return sendError(res, 404, "Case not found");

        const VALID_STATUSES = ["started", "accepted", "pending", "settled", "completed"];
        if (req.body.status !== undefined) {
            if (!VALID_STATUSES.includes(req.body.status)) {
                return sendError(res, 400, "Invalid status value");
            }
            cas.status = req.body.status;
            if (TERMINAL_STATUSES.includes(req.body.status) && !cas.closed_at) {
                cas.closed_at = new Date();
            } else if (!TERMINAL_STATUSES.includes(req.body.status)) {
                cas.closed_at = null;
            }
        }
        if (req.body.description !== undefined) cas.description = req.body.description;
        if (req.body.settlement_notes !== undefined) cas.settlement_notes = req.body.settlement_notes;
        // Share with the client who booked this appointment, or stop sharing with share_with_client=false.
        if (req.body.appointment_id) {
            const appointment = await lawyerAppointment(req.body.tasker_id, req.body.appointment_id);
            if (!appointment || !appointment.client_id) return sendError(res, 404, "Appointment not found");
            cas.client_user_id = appointment.client_id;
            await Appointment.updateOne({ _id: appointment._id }, { $set: { case_id: String(cas._id), reference_id: cas.reference_id } });
        }
        if (req.body.share_with_client === false || req.body.share_with_client === "false") cas.client_user_id = null;

        await cas.save();
        return res.status(200).json({ status_code: 200, case: serializeCase(cas) });
    } catch (error) {
        return sendError(res, 500, "Unable to update case");
    }
};

exports.listColleagues = async function (req, res) {
    try {
        const colleagueIds = (await getScopeTaskerIds(req.params.tasker_id)).filter((id) => id !== req.params.tasker_id);
        const colleagues = await User.find({ userId: { $in: colleagueIds }, role: "tasker" });
        return res.status(200).json({
            status_code: 200,
            colleagues: colleagues.map((c) => ({ user_id: c.userId, name: c.name, email: c.email })),
        });
    } catch (error) {
        return sendError(res, 500, "Unable to load colleagues");
    }
};

exports.assignCase = async function (req, res) {
    try {
        if (!Array.isArray(req.body.assigned_tasker_ids)) {
            return sendError(res, 400, "assigned_tasker_ids must be an array");
        }
        const cas = await Case.findOne({ _id: req.params.case_id, tasker_id: req.body.tasker_id });
        if (!cas) return sendError(res, 404, "Case not found");

        const colleagueIds = await getScopeTaskerIds(req.body.tasker_id);
        const invalid = req.body.assigned_tasker_ids.find((id) => !colleagueIds.includes(id));
        if (invalid) return sendError(res, 400, "All assignees must belong to the same despacho");

        cas.assigned_tasker_ids = req.body.assigned_tasker_ids;
        await cas.save();
        return res.status(200).json({ status_code: 200, case: serializeCase(cas) });
    } catch (error) {
        return sendError(res, 500, "Unable to assign case");
    }
};

exports.listDocuments = async function (req, res) {
    try {
        const cas = await Case.findOne({ _id: req.params.case_id, tasker_id: req.query.tasker_id });
        if (!cas) return sendError(res, 404, "Case not found");
        return res.status(200).json({ status_code: 200, documents: cas.documents.map(serializeDocument) });
    } catch (error) {
        return sendError(res, 500, "Unable to load documents");
    }
};

exports.listActivities = async function (req, res) {
    try {
        const tasker_id = req.query.tasker_id;
        const filter = { _id: req.params.case_id };
        if (tasker_id) {
            filter.$or = [{ tasker_id }, { assigned_tasker_ids: tasker_id }];
        }
        const cas = await Case.findOne(filter);
        if (!cas) return sendError(res, 404, "Case not found");
        return res.status(200).json({ status_code: 200, activities: (cas.activities || []).map(serializeActivity) });
    } catch (error) {
        return sendError(res, 500, "Unable to load activities");
    }
};

exports.createActivity = async function (req, res) {
    try {
        if (!req.body.description) return sendError(res, 400, "description is required");
        const filter = { _id: req.params.case_id };
        if (req.body.tasker_id) {
            filter.$or = [{ tasker_id: req.body.tasker_id }, { assigned_tasker_ids: req.body.tasker_id }];
        }
        const cas = await Case.findOne(filter);
        if (!cas) return sendError(res, 404, "Case not found");
        const activity = {
            description: req.body.description,
            date: req.body.date ? new Date(req.body.date) : new Date(),
            status: req.body.status || "en_progreso",
        };
        cas.activities.push(activity);
        await cas.save();
        const saved = cas.activities[cas.activities.length - 1];
        return res.status(200).json({ status_code: 200, activity: serializeActivity(saved) });
    } catch (error) {
        return sendError(res, 500, "Unable to create activity");
    }
};

exports.updateActivity = async function (req, res) {
    try {
        const filter = { _id: req.params.case_id };
        if (req.body.tasker_id) {
            filter.$or = [{ tasker_id: req.body.tasker_id }, { assigned_tasker_ids: req.body.tasker_id }];
        }
        const cas = await Case.findOne(filter);
        if (!cas) return sendError(res, 404, "Case not found");
        const activity = cas.activities.id(req.params.activity_id);
        if (!activity) return sendError(res, 404, "Activity not found");
        if (req.body.description !== undefined) activity.description = req.body.description;
        if (req.body.date !== undefined) activity.date = new Date(req.body.date);
        if (req.body.status !== undefined) activity.status = req.body.status;
        await cas.save();
        return res.status(200).json({ status_code: 200, activity: serializeActivity(activity) });
    } catch (error) {
        return sendError(res, 500, "Unable to update activity");
    }
};

exports.deleteActivity = async function (req, res) {
    try {
        const filter = { _id: req.params.case_id };
        if (req.query.tasker_id) {
            filter.$or = [{ tasker_id: req.query.tasker_id }, { assigned_tasker_ids: req.query.tasker_id }];
        }
        const cas = await Case.findOne(filter);
        if (!cas) return sendError(res, 404, "Case not found");
        const activity = cas.activities.id(req.params.activity_id);
        if (!activity) return sendError(res, 404, "Activity not found");
        activity.remove();
        await cas.save();
        return res.status(200).json({ status_code: 200 });
    } catch (error) {
        return sendError(res, 500, "Unable to delete activity");
    }
};

exports.docUpload = docUpload;

exports.uploadDocument = async function (req, res) {
    try {
        if (!req.file) return sendError(res, 400, "No file uploaded");
        if (!req.body.doc_type) return sendError(res, 400, "doc_type is required");

        const cas = await Case.findOne({ _id: req.params.case_id, tasker_id: req.body.tasker_id });
        if (!cas) return sendError(res, 404, "Case not found");

        const sameType = cas.documents.filter((d) => d.type === req.body.doc_type);
        const nextVersion = sameType.length > 0
            ? Math.max(...sameType.map((d) => d.version)) + 1
            : 1;

        const s3Key = `cases/${req.params.case_id}/${Date.now()}_${nanoid(8)}`;
        await s3.upload(s3Key, req.file.buffer, req.file.mimetype);

        cas.documents.push({
            type: req.body.doc_type,
            version: nextVersion,
            file_name: req.file.originalname,
            file_url: s3Key,
            file_size_bytes: req.file.size || 0,
            storage: 's3',
            date: new Date(),
        });
        await cas.save();

        const savedDocument = cas.documents[cas.documents.length - 1];
        return res.status(200).json({ status_code: 200, document: serializeDocument(savedDocument) });
    } catch (error) {
        return sendError(res, 500, "Unable to upload document");
    }
};

// PUT /tasker/cases/:case_id/documents/:doc_id/share  { tasker_id, shared }
// Lets the client linked to the case (client_user_id) see/download this document in "Mis documentos".
exports.shareDocument = async function (req, res) {
    try {
        if (!req.body.tasker_id) return sendError(res, 400, "tasker_id is required");
        const taskerIds = await getScopeTaskerIds(req.body.tasker_id);
        const cas = await Case.findOne({
            _id: req.params.case_id,
            $or: [{ tasker_id: { $in: taskerIds } }, { assigned_tasker_ids: req.body.tasker_id }],
        });
        if (!cas) return sendError(res, 404, "Case not found");
        const doc = cas.documents.id(req.params.doc_id);
        if (!doc) return sendError(res, 404, "Document not found");
        doc.shared_with_client = req.body.shared === true || req.body.shared === "true";
        await cas.save();
        return res.status(200).json({ status_code: 200, document: serializeDocument(doc), client_linked: Boolean(cas.client_user_id) });
    } catch (error) {
        return sendError(res, 500, "Unable to update document");
    }
};

exports.downloadDocument = async function (req, res) {
    try {
        const taskerIds = await getScopeTaskerIds(req.query.tasker_id || req.body.tasker_id);
        const cas = await Case.findOne({
            _id: req.params.case_id,
            $or: [{ tasker_id: { $in: taskerIds } }, { assigned_tasker_ids: req.query.tasker_id }],
        });
        if (!cas) return sendError(res, 404, "Case not found");

        const doc = cas.documents.id(req.params.doc_id);
        if (!doc) return sendError(res, 404, "Document not found");

        if (doc.storage === 's3') {
            const url = await s3.getSignedDownloadUrl(doc.file_url, doc.file_name);
            // Apps open the file in a browser, which cannot send the Authorization header:
            // ?format=json returns the signed URL (15 min) instead of redirecting.
            if (req.query.format === 'json') return res.status(200).json({ status_code: 200, url, file_name: doc.file_name });
            return res.redirect(url);
        }

        // Legacy: local file — serve directly
        const localPath = path.join(__dirname, '../../public/documents', path.basename(doc.file_url));
        return res.download(localPath, doc.file_name);
    } catch (error) {
        return sendError(res, 500, "Unable to download document");
    }
};
