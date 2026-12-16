const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const caseDocumentSchema = new Schema({
    type: { type: String, default: "" },
    version: { type: Number, required: true },
    file_name: { type: String, required: true },   // original filename for display/download
    file_url: { type: String, required: true },    // S3 key (storage:'s3') or legacy local URL
    file_size_bytes: { type: Number, default: 0 },
    storage: { type: String, enum: ['local', 's3'], default: 'local' },
    shared_with_client: { type: Boolean, default: false }, // client sees it in "Mis documentos"
    date: { type: Date, default: Date.now },
});

const caseActivitySchema = new Schema({
    description: { type: String, default: "" },
    date: { type: Date, default: Date.now },
    status: { type: String, enum: ["en_progreso", "pausada", "completada", "cancelada"], default: "en_progreso" },
    created_at: { type: Date, default: Date.now },
});

const caseSchema = new Schema({
    tasker_id: { type: String, required: true, index: true },
    assigned_tasker_ids: { type: [String], default: [] }, // despacho: other lawyers assigned to this case
    client_id: { type: String, default: null, index: true },          // lawyer's contact (Clients collection)
    client_user_id: { type: String, default: null, index: true },     // client's app account (User.userId): enables "Mis casos"
    client_name: { type: String, default: "" },
    reference_id: { type: String, default: "" },
    description: { type: String, default: "" },
    status: { type: String, enum: ["started", "accepted", "pending", "settled", "completed"], default: "started" },
    settlement_notes: { type: String, default: "" },
    closed_at: { type: Date, default: null },
    created_date: { type: Date, default: Date.now },
    documents: [caseDocumentSchema],
    activities: [caseActivitySchema],
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } });

module.exports = mongoose.model("Cases", caseSchema);
