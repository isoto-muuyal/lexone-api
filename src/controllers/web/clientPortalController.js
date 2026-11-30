// Client portal: a client (role "user") sees their own appointments ("Mis citas") and the cases a
// lawyer opened for them ("Mis casos"). Read-only except cancelling an upcoming appointment.
// The client comes from the token (req.client, set by authMiddleware.clientJwt).
// Contract: Endpoints.md → "Client portal (Mis citas / Mis casos)".
const Appointment = require("../../models/appointmentModel");
const CalendarBlock = require("../../models/calendarBlockModel");
const Case = require("../../models/caseModel");
const User = require("../../models/userModel");
const mongoose = require("mongoose");
const fcmService = require("./fcmController");

function sendError(res, statusCode, message) {
    return res.status(200).json({ status_code: statusCode, message });
}

function lawyerImage(user) {
    return user && user.image ? process.env.BASE_URL + process.env.TASKER_MEDIA_URL + user.image : "";
}

/** { userId: { name, user_image, mobile } } for the lawyers of the given items. */
async function lawyerMap(taskerIds) {
    const ids = [...new Set(taskerIds.filter(Boolean))];
    if (ids.length === 0) return {};
    const users = await User.find({ userId: { $in: ids } }).select("userId name image mobile").lean();
    const map = {};
    users.forEach((u) => { map[u.userId] = { name: u.name || "", user_image: lawyerImage(u), mobile: u.mobile || "" }; });
    return map;
}

function serializeAppointment(appt, lawyers) {
    const lawyer = lawyers[appt.tasker_id] || {};
    return {
        appointment_id: String(appt._id),
        tasker_id: appt.tasker_id,
        lawyer_name: lawyer.name || "",
        lawyer_image: lawyer.user_image || "",
        title: appt.title,
        start_at: appt.start_at,
        end_at: appt.end_at,
        timezone: appt.timezone,
        type: appt.type,
        link: appt.link,
        location: appt.location,
        notes: appt.notes,
        status: appt.status,
        case_id: appt.case_id || null,
    };
}

function formatDate(date) {
    return date ? new Date(date).toISOString().split("T")[0] : null;
}

/** What a client may see of a case: no documents, no internal notes, no colleague list. */
function serializeClientCase(cas, lawyers, withActivities) {
    const lawyer = lawyers[cas.tasker_id] || {};
    const item = {
        case_id: String(cas._id),
        tasker_id: cas.tasker_id,
        lawyer_name: lawyer.name || "",
        lawyer_image: lawyer.user_image || "",
        reference_id: cas.reference_id,
        description: cas.description,
        status: cas.status,
        created_date: formatDate(cas.created_date),
        closed_at: formatDate(cas.closed_at),
        updated_at: cas.updated_at || null,
    };
    if (withActivities) {
        item.activities = (cas.activities || [])
            .filter((a) => a.status !== "cancelada")
            .map((a) => ({ activity_id: String(a._id), description: a.description, date: formatDate(a.date), status: a.status }))
            .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    }
    return item;
}

// GET /user/appointments?scope=upcoming|past|all
exports.listMyAppointments = async function (req, res) {
    try {
        const scope = ["upcoming", "past", "all"].includes(req.query.scope) ? req.query.scope : "all";
        const filter = { client_id: req.client.id };
        const now = new Date();
        if (scope === "upcoming") filter.end_at = { $gte: now };
        if (scope === "past") filter.end_at = { $lt: now };

        const appointments = await Appointment.find(filter).sort({ start_at: scope === "past" ? -1 : 1 }).limit(200).lean();
        const lawyers = await lawyerMap(appointments.map((a) => a.tasker_id));
        return res.status(200).json({ status_code: 200, appointments: appointments.map((a) => serializeAppointment(a, lawyers)) });
    } catch (error) {
        console.error("listMyAppointments:", error.message);
        return sendError(res, 500, "Unable to load appointments");
    }
};

// PUT /user/appointments/:appointment_id/cancel
exports.cancelMyAppointment = async function (req, res) {
    try {
        if (!mongoose.isValidObjectId(req.params.appointment_id)) return sendError(res, 404, "Appointment not found");
        const appointment = await Appointment.findOneAndUpdate(
            {
                _id: req.params.appointment_id,
                client_id: req.client.id,
                status: "scheduled",
                start_at: { $gt: new Date() },
            },
            { $set: { status: "cancelled" } },
            { new: true }
        );
        if (!appointment) return sendError(res, 404, "Appointment not found or can no longer be cancelled");

        await CalendarBlock.deleteMany({ appointment_id: String(appointment._id), source: "appointment" });

        const lawyer = await User.findOne({ userId: appointment.tasker_id }).select("deviceToken").lean();
        if (lawyer && lawyer.deviceToken) {
            const msgData = { message: { message: `${req.client.name || "A client"} cancelled: ${appointment.title}` } };
            fcmService.notifyUser(lawyer.deviceToken, {
                title: "Appointment Cancelled",
                scope: "appointment",
                message: JSON.stringify(msgData),
            });
        }

        const lawyers = await lawyerMap([appointment.tasker_id]);
        return res.status(200).json({ status_code: 200, appointment: serializeAppointment(appointment.toObject(), lawyers) });
    } catch (error) {
        console.error("cancelMyAppointment:", error.message);
        return sendError(res, 500, "Unable to cancel appointment");
    }
};

// GET /user/cases
exports.listMyCases = async function (req, res) {
    try {
        const cases = await Case.find({ client_user_id: req.client.id }).sort({ created_date: -1 }).limit(200).lean();
        const lawyers = await lawyerMap(cases.map((c) => c.tasker_id));
        return res.status(200).json({ status_code: 200, cases: cases.map((c) => serializeClientCase(c, lawyers, false)) });
    } catch (error) {
        console.error("listMyCases:", error.message);
        return sendError(res, 500, "Unable to load cases");
    }
};

// GET /user/cases/:case_id
exports.getMyCase = async function (req, res) {
    try {
        if (!mongoose.isValidObjectId(req.params.case_id)) return sendError(res, 404, "Case not found");
        const cas = await Case.findOne({ _id: req.params.case_id, client_user_id: req.client.id }).lean();
        if (!cas) return sendError(res, 404, "Case not found");
        const lawyers = await lawyerMap([cas.tasker_id]);
        return res.status(200).json({ status_code: 200, case: serializeClientCase(cas, lawyers, true) });
    } catch (error) {
        console.error("getMyCase:", error.message);
        return sendError(res, 500, "Unable to load case");
    }
};

exports._serializeClientCase = serializeClientCase;
