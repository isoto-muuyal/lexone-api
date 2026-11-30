// Consultations ("Consultar"): written questions between a client and a lawyer.
// The caller comes from the token (req.identity, authMiddleware.identityJwt):
//   client (role "user") — starts consultations and writes in their own ones;
//   lawyer (role "tasker") — reads and answers consultations addressed to them.
// Contract: Endpoints.md → "Consultations".
const mongoose = require("mongoose");
const Consultation = require("../../models/consultationModel");
const ConsultationMessage = require("../../models/consultationMessageModel");
const User = require("../../models/userModel");
const { notify } = require("../../utils/notify");

const MAX_TEXT = 2000;
const MAX_SUBJECT = 120;
const PAGE = 200;

function sendError(res, statusCode, message) {
    return res.status(200).json({ status_code: statusCode, message });
}

function sideOf(identity) {
    if (identity.role === "user") return "client";
    if (identity.role === "tasker") return "lawyer";
    return null;
}

function cleanText(value, max) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function userImage(user) {
    if (!user || !user.image) return "";
    const base = user.role === "tasker" ? process.env.TASKER_MEDIA_URL : process.env.USER_MEDIA_URL;
    return process.env.BASE_URL + (base || process.env.TASKER_MEDIA_URL) + user.image;
}

async function peopleMap(ids) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return {};
    const users = await User.find({ userId: { $in: unique } }).select("userId name image role").lean();
    const map = {};
    users.forEach((u) => { map[u.userId] = { name: u.name || "", image: userImage(u) }; });
    return map;
}

function serializeConsultation(c, side, people) {
    const otherId = side === "client" ? c.tasker_id : c.client_id;
    const other = people[otherId] || {};
    return {
        consultation_id: String(c._id),
        client_id: c.client_id,
        tasker_id: c.tasker_id,
        other_name: other.name || "",
        other_image: other.image || "",
        subject: c.subject,
        status: c.status,
        last_message_at: c.last_message_at,
        last_message_preview: c.last_message_preview,
        unread: side === "client" ? c.client_unread : c.lawyer_unread,
        created_at: c.created_at,
    };
}

function serializeMessage(m, myId) {
    return {
        message_id: String(m._id),
        sender_role: m.sender_role,
        mine: m.sender_id === myId,
        text: m.text,
        created_at: m.created_at,
    };
}

/** The consultation if the caller is one of its two participants, else null. */
async function ownConsultation(identity, consultationId) {
    if (!mongoose.isValidObjectId(consultationId)) return null;
    const side = sideOf(identity);
    if (!side) return null;
    const filter = { _id: consultationId };
    filter[side === "client" ? "client_id" : "tasker_id"] = identity.id;
    return Consultation.findOne(filter);
}

async function addMessage(consultation, identity, side, text) {
    const message = await ConsultationMessage.create({
        consultation_id: String(consultation._id),
        sender_id: identity.id,
        sender_role: side,
        text,
    });
    const otherUnread = side === "client" ? "lawyer_unread" : "client_unread";
    await Consultation.updateOne(
        { _id: consultation._id },
        {
            $set: { last_message_at: new Date(), last_message_preview: text.slice(0, 140), status: "open" },
            $inc: { [otherUnread]: 1 },
        }
    );
    const sender = await User.findOne({ userId: identity.id }).select("name").lean();
    await notify({
        userId: side === "client" ? consultation.tasker_id : consultation.client_id,
        type: "consultation_message",
        title: sender ? sender.name : "",
        body: text.slice(0, 200),
        refId: String(consultation._id),
    });
    return message;
}

// GET /consultations?tasker_id=  (client: own, optionally with one lawyer; lawyer: addressed to them)
exports.list = async function (req, res) {
    try {
        const side = sideOf(req.identity);
        if (!side) return sendError(res, 403, "Not allowed");
        const filter = side === "client" ? { client_id: req.identity.id } : { tasker_id: req.identity.id };
        if (side === "client" && req.query.tasker_id) filter.tasker_id = String(req.query.tasker_id);

        const items = await Consultation.find(filter).sort({ last_message_at: -1 }).limit(PAGE).lean();
        const people = await peopleMap(items.map((c) => (side === "client" ? c.tasker_id : c.client_id)));
        return res.status(200).json({ status_code: 200, consultations: items.map((c) => serializeConsultation(c, side, people)) });
    } catch (error) {
        console.error("consultations list:", error.message);
        return sendError(res, 500, "Unable to load consultations");
    }
};

// POST /consultations  { tasker_id, subject?, text }  (clients only)
exports.create = async function (req, res) {
    try {
        if (sideOf(req.identity) !== "client") return sendError(res, 403, "Only clients can start a consultation");
        const text = cleanText(req.body.text, MAX_TEXT);
        const taskerId = cleanText(req.body.tasker_id, 100);
        if (!text || !taskerId) return sendError(res, 400, "tasker_id and text are required");

        const lawyer = await User.findOne({ userId: taskerId, role: "tasker", status: 1 }).select("userId").lean();
        if (!lawyer) return sendError(res, 404, "Lawyer not found");

        const subject = cleanText(req.body.subject, MAX_SUBJECT) || text.slice(0, 60);
        const consultation = await Consultation.create({ client_id: req.identity.id, tasker_id: taskerId, subject });
        const message = await addMessage(consultation, req.identity, "client", text);

        const people = await peopleMap([taskerId]);
        const fresh = Object.assign(consultation.toObject ? consultation.toObject() : consultation, {
            last_message_preview: text.slice(0, 140),
        });
        return res.status(200).json({
            status_code: 200,
            consultation: serializeConsultation(fresh, "client", people),
            message: serializeMessage(message, req.identity.id),
        });
    } catch (error) {
        console.error("consultation create:", error.message);
        return sendError(res, 500, "Unable to start consultation");
    }
};

// GET /consultations/:consultation_id/messages   (marks them read for the caller)
exports.messages = async function (req, res) {
    try {
        const consultation = await ownConsultation(req.identity, req.params.consultation_id);
        if (!consultation) return sendError(res, 404, "Consultation not found");
        const side = sideOf(req.identity);

        const messages = await ConsultationMessage.find({ consultation_id: String(consultation._id) })
            .sort({ created_at: 1 }).limit(500).lean();
        await Consultation.updateOne({ _id: consultation._id }, { $set: { [side === "client" ? "client_unread" : "lawyer_unread"]: 0 } });

        const people = await peopleMap([side === "client" ? consultation.tasker_id : consultation.client_id]);
        return res.status(200).json({
            status_code: 200,
            consultation: serializeConsultation(consultation.toObject ? consultation.toObject() : consultation, side, people),
            messages: messages.map((m) => serializeMessage(m, req.identity.id)),
        });
    } catch (error) {
        console.error("consultation messages:", error.message);
        return sendError(res, 500, "Unable to load messages");
    }
};

// POST /consultations/:consultation_id/messages  { text }
exports.send = async function (req, res) {
    try {
        const text = cleanText(req.body.text, MAX_TEXT);
        if (!text) return sendError(res, 400, "text is required");
        const consultation = await ownConsultation(req.identity, req.params.consultation_id);
        if (!consultation) return sendError(res, 404, "Consultation not found");

        const message = await addMessage(consultation, req.identity, sideOf(req.identity), text);
        return res.status(200).json({ status_code: 200, message: serializeMessage(message, req.identity.id) });
    } catch (error) {
        console.error("consultation send:", error.message);
        return sendError(res, 500, "Unable to send message");
    }
};

// PUT /consultations/:consultation_id/close   (either participant; a new message reopens it)
exports.close = async function (req, res) {
    try {
        const consultation = await ownConsultation(req.identity, req.params.consultation_id);
        if (!consultation) return sendError(res, 404, "Consultation not found");
        await Consultation.updateOne({ _id: consultation._id }, { $set: { status: "closed" } });
        return res.status(200).json({ status_code: 200, consultation_id: String(consultation._id), status: "closed" });
    } catch (error) {
        console.error("consultation close:", error.message);
        return sendError(res, 500, "Unable to close consultation");
    }
};
