const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// "Consulta": a written question from a client to a lawyer, before (or without) an appointment.
// A client can have several with the same lawyer. See Endpoints.md "Consultations".
const consultationSchema = new Schema({
    client_id: { type: String, required: true, index: true },   // User.userId (role user)
    tasker_id: { type: String, required: true, index: true },   // User.userId (role tasker)
    subject: { type: String, default: "" },
    status: { type: String, enum: ["open", "closed"], default: "open" },
    last_message_at: { type: Date, default: Date.now },
    last_message_preview: { type: String, default: "" },
    client_unread: { type: Number, default: 0 },
    lawyer_unread: { type: Number, default: 0 },
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } });

consultationSchema.index({ client_id: 1, tasker_id: 1, last_message_at: -1 });

module.exports = mongoose.model("Consultations", consultationSchema);
