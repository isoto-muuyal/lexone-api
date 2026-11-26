const Client = require("../../models/clientModel");
const { getScopeTaskerIds } = require("../../utils/despachoScope");
const { encrypt, decrypt, hmac } = require("../../utils/fieldEncrypt");

const PII_FIELDS = ['email', 'phone', 'address', 'notes'];

function encryptClientFields(data) {
    const out = { ...data, fields_encrypted: true };
    PII_FIELDS.forEach(f => { if (f in out) out[f] = encrypt(out[f] || ''); });
    return out;
}

function decryptClientDoc(item) {
    if (!item.fields_encrypted) return item;
    PII_FIELDS.forEach(f => { if (item[f]) item[f] = decrypt(item[f]); });
    return item;
}

function sendError(res, statusCode, message) {
    return res.status(statusCode >= 500 ? 500 : 200).json({ status_code: statusCode, message });
}

function serializeClient(client) {
    const raw = client.toObject ? client.toObject() : client;
    const item = decryptClientDoc({ ...raw });
    return {
        client_id: String(item._id),
        tasker_id: item.tasker_id,
        name: item.name,
        email: item.email,
        phone: item.phone,
        address: item.address,
        notes: item.notes || '',
        case_ids: item.case_ids || [],
    };
}

exports.listClients = async function (req, res) {
    try {
        const taskerIds = await getScopeTaskerIds(req.params.tasker_id);
        const clients = await Client.find({ tasker_id: { $in: taskerIds } });
        return res.status(200).json({ status_code: 200, clients: clients.map(serializeClient) });
    } catch (error) {
        return sendError(res, 500, "Unable to load clients");
    }
};

exports.getClient = async function (req, res) {
    try {
        const taskerIds = await getScopeTaskerIds(req.params.tasker_id);
        const client = await Client.findOne({ _id: req.params.client_id, tasker_id: { $in: taskerIds } });
        if (!client) return sendError(res, 404, "Client not found");
        return res.status(200).json({ status_code: 200, client: serializeClient(client) });
    } catch (error) {
        return sendError(res, 500, "Unable to load client");
    }
};

exports.createClient = async function (req, res) {
    try {
        if (!req.body.tasker_id) return sendError(res, 400, "tasker_id is required");
        const payload = encryptClientFields({
            tasker_id: req.body.tasker_id,
            name: req.body.name || "",
            email: req.body.email || "",
            phone: req.body.phone || "",
            address: req.body.address || "",
            notes: req.body.notes || "",
            case_ids: [],
        });
        const client = await Client.create(payload);
        return res.status(200).json({ status_code: 200, client: serializeClient(client) });
    } catch (error) {
        return sendError(res, 500, "Unable to create client");
    }
};

exports.updateClient = async function (req, res) {
    try {
        const taskerIds = await getScopeTaskerIds(req.body.tasker_id || req.params.tasker_id);
        const raw = {};
        ["name", "email", "phone", "address"].forEach((f) => {
            if (Object.prototype.hasOwnProperty.call(req.body, f)) raw[f] = req.body[f];
        });
        const update = encryptClientFields(raw);
        const client = await Client.findOneAndUpdate(
            { _id: req.params.client_id, tasker_id: { $in: taskerIds } },
            { $set: update },
            { new: true }
        );
        if (!client) return sendError(res, 404, "Client not found");
        return res.status(200).json({ status_code: 200, client: serializeClient(client) });
    } catch (error) {
        return sendError(res, 500, "Unable to update client");
    }
};

exports.updateClientNotes = async function (req, res) {
    try {
        const result = await Client.updateOne(
            { _id: req.params.client_id, tasker_id: req.body.tasker_id },
            { $set: { notes: encrypt(req.body.notes || ""), fields_encrypted: true } }
        );
        if (result.n === 0) return sendError(res, 404, "Client not found");
        return res.status(200).json({ status_code: 200 });
    } catch (error) {
        return sendError(res, 500, "Unable to save client notes");
    }
};
