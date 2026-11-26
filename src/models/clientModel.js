const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const clientSchema = new Schema({
    tasker_id: { type: String, required: true, index: true },
    name: { type: String, default: "" },          // plaintext — displayed in lists, searchable
    email: { type: String, default: "" },          // AES-256-GCM ciphertext after migration
    phone: { type: String, default: "" },          // AES-256-GCM ciphertext after migration
    address: { type: String, default: "" },        // AES-256-GCM ciphertext after migration
    notes: { type: String, default: "" },          // AES-256-GCM ciphertext after migration
    case_ids: [String],
    fields_encrypted: { type: Boolean, default: false }, // true once fields are encrypted
}, { timestamps: { createdAt: "created_at", updatedAt: "updated_at" } });

module.exports = mongoose.model("Clients", clientSchema);
