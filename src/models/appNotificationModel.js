const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// In-app notification feed (bell icon). Push is sent separately; this is what the list shows.
// `title` is the other person's name and `body` the appointment title or message text; apps
// render the type label ("Nueva cita", "Cita cancelada", "Nuevo mensaje") in the user's language.
// See Endpoints.md "Notifications feed".
const appNotificationSchema = new Schema({
    user_id: { type: String, required: true, index: true },        // receiver (User.userId)
    type: {
        type: String,
        enum: ["appointment_new", "appointment_cancelled", "message", "consultation_message", "case_update"],
        required: true,
    },
    title: { type: String, default: "" },
    body: { type: String, default: "" },
    ref_id: { type: String, default: null },                        // appointment_id, chat_id, consultation_id or case_id
    starts_at: { type: Date, default: null },                       // appointments: when it starts
    read_at: { type: Date, default: null },
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } });

appNotificationSchema.index({ user_id: 1, created_at: -1 });

module.exports = mongoose.model("AppNotifications", appNotificationSchema);
