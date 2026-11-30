// Stores an in-app notification (bell feed) and, optionally, sends the push.
// Message notifications are collapsed: one unread entry per chat, updated with the latest text.
const AppNotification = require("../models/appNotificationModel");
const User = require("../models/userModel");

function fcm() {
    // Lazy: firebase-admin initialises with credentials at require time.
    return require("../controllers/web/fcmController");
}

/**
 * notify({ userId, type, title, body, refId, push = true })
 * Never throws: a failed notification must not fail the request that triggered it.
 */
async function notify({ userId, type, title, body, refId, startsAt, push = true }) {
    if (!userId) return null;
    try {
        let saved;
        if ((type === "message" || type === "consultation_message") && refId) {
            saved = await AppNotification.findOneAndUpdate(
                { user_id: userId, type, ref_id: refId, read_at: null },
                { $set: { title: title || "", body: body || "" } },
                { new: true, upsert: true, setDefaultsOnInsert: true }
            );
        } else {
            saved = await AppNotification.create({
                user_id: userId, type, title: title || "", body: body || "", ref_id: refId || null, starts_at: startsAt || null,
            });
        }
        if (push) {
            const user = await User.findOne({ userId }).select("deviceToken").lean();
            if (user && user.deviceToken) {
                fcm().notifyUser(user.deviceToken, {
                    title: title || "LexOne",
                    scope: type.startsWith("appointment") ? "appointment" : type === "consultation_message" ? "consultation" : type,
                    message: JSON.stringify({ message: { message: body || "" } }),
                });
            }
        }
        return saved;
    } catch (error) {
        console.error("notify failed:", error.message);
        return null;
    }
}

module.exports = { notify };
