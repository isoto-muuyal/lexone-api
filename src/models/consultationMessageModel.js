const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const consultationMessageSchema = new Schema({
    consultation_id: { type: String, required: true, index: true },
    sender_id: { type: String, required: true },
    sender_role: { type: String, enum: ["client", "lawyer"], required: true },
    text: { type: String, required: true },
}, { timestamps: { createdAt: "created_at", updatedAt: false } });

consultationMessageSchema.index({ consultation_id: 1, created_at: 1 });

module.exports = mongoose.model("ConsultationMessages", consultationMessageSchema);
