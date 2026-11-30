// Bell feed for clients, lawyers and law offices. Contract: Endpoints.md → "Notifications feed".
const mongoose = require("mongoose");
const AppNotification = require("../../models/appNotificationModel");
const Case = require("../../models/caseModel");

const ATTENTION_DAYS_AHEAD = 2;
const OPEN_CASE_STATUSES = ["started", "accepted", "pending"];
const OPEN_ACTIVITY_STATUSES = ["en_progreso", "pausada"];

function sendError(res, statusCode, message) {
    return res.status(200).json({ status_code: statusCode, message });
}

function serialize(n) {
    return {
        notification_id: String(n._id),
        type: n.type,
        title: n.title,
        body: n.body,
        ref_id: n.ref_id,
        starts_at: n.starts_at,
        read: Boolean(n.read_at),
        created_at: n.updated_at || n.created_at,
    };
}

/**
 * Lawyer "needs attention": open activities on open cases that are overdue or due within
 * ATTENTION_DAYS_AHEAD days. Computed on request, never stored.
 */
async function attentionItems(taskerId, now) {
    const limit = new Date(now.getTime() + ATTENTION_DAYS_AHEAD * 86400000);
    const cases = await Case.find({
        $or: [{ tasker_id: taskerId }, { assigned_tasker_ids: taskerId }],
        status: { $in: OPEN_CASE_STATUSES },
        activities: { $elemMatch: { status: { $in: OPEN_ACTIVITY_STATUSES }, date: { $lte: limit } } },
    }).select("reference_id client_name activities").limit(50).lean();

    const items = [];
    cases.forEach((c) => {
        (c.activities || []).forEach((a) => {
            if (!OPEN_ACTIVITY_STATUSES.includes(a.status) || !a.date || new Date(a.date) > limit) return;
            items.push({
                type: "case_activity_due",
                case_id: String(c._id),
                reference_id: c.reference_id,
                client_name: c.client_name || "",
                activity_id: String(a._id),
                description: a.description || "",
                due_date: new Date(a.date).toISOString().split("T")[0],
                overdue: new Date(a.date) < new Date(now.toISOString().split("T")[0]),
            });
        });
    });
    return items.sort((x, y) => x.due_date.localeCompare(y.due_date)).slice(0, 20);
}

// GET /notifications?limit=30
exports.listMine = async function (req, res) {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
        const { id, role } = req.identity;
        const [items, unread] = await Promise.all([
            AppNotification.find({ user_id: id }).sort({ updated_at: -1 }).limit(limit).lean(),
            AppNotification.countDocuments({ user_id: id, read_at: null }),
        ]);
        const attention = role === "tasker" ? await attentionItems(id, new Date()) : [];
        return res.status(200).json({
            status_code: 200,
            unread_count: unread,
            notifications: items.map(serialize),
            attention,
        });
    } catch (error) {
        console.error("listMine notifications:", error.message);
        return sendError(res, 500, "Unable to load notifications");
    }
};

// POST /notifications/read  { ids?: [notification_id] }  (no ids = mark all read)
exports.markRead = async function (req, res) {
    try {
        const filter = { user_id: req.identity.id, read_at: null };
        if (Array.isArray(req.body.ids) && req.body.ids.length > 0) {
            const ids = req.body.ids.map(String).filter((x) => mongoose.isValidObjectId(x));
            if (ids.length === 0) return sendError(res, 400, "Invalid ids");
            filter._id = { $in: ids };
        }
        const result = await AppNotification.updateMany(filter, { $set: { read_at: new Date() } });
        return res.status(200).json({ status_code: 200, updated: result.modifiedCount || result.nModified || 0 });
    } catch (error) {
        console.error("markRead notifications:", error.message);
        return sendError(res, 500, "Unable to update notifications");
    }
};

exports._attentionItems = attentionItems;
