const mongoose = require("mongoose");
const Schema = mongoose.Schema;

// Client's own documents ("Mis documentos"): stored in S3 with server-side encryption.
const clientDocumentSchema = new Schema({
    user_id: { type: String, required: true, index: true },   // User.userId (role user)
    file_name: { type: String, required: true },
    s3_key: { type: String, required: true },
    content_type: { type: String, default: "application/octet-stream" },
    size_bytes: { type: Number, default: 0 },
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } });

module.exports = mongoose.model("ClientDocuments", clientDocumentSchema);
