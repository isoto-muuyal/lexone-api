// Public app configuration for the login screens (no auth) and its admin editor.
// Contract: Endpoints.md → "App config (certification link)".
const Setting = require("../../models/settingModel");

function sendError(res, statusCode, message) {
    return res.status(200).json({ status_code: statusCode, message });
}

/** Only absolute http(s) links are accepted, so the button can never run javascript: or app URLs. */
function cleanUrl(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (trimmed === "") return "";
    try {
        const url = new URL(trimmed);
        return ["https:", "http:"].includes(url.protocol) ? url.toString() : null;
    } catch (error) {
        return null;
    }
}

// GET /app-config
exports.getPublic = async function (req, res) {
    try {
        const s = await Setting.findOne({}).select("certificationUrl constanciaUrl").lean();
        return res.status(200).json({
            status_code: 200,
            certification_url: (s && s.certificationUrl) || "",
            constancia_url: (s && s.constanciaUrl) || "",
        });
    } catch (error) {
        return sendError(res, 500, "Unable to load configuration");
    }
};

const FIELDS = [
    ["certification_url", "certificationUrl"],
    ["constancia_url", "constanciaUrl"],
];

// POST /admin/app-config  { certification_url?, constancia_url? }  (only the fields sent are changed)
exports.adminUpdate = async function (req, res) {
    try {
        const update = {};
        for (const [field, column] of FIELDS) {
            if (req.body[field] === undefined) continue;
            const url = cleanUrl(req.body[field]);
            if (url === null) return sendError(res, 400, `${field} must be an http(s) link`);
            update[column] = url;
        }
        if (Object.keys(update).length === 0) return sendError(res, 400, "Nothing to update");
        await Setting.updateOne({}, { $set: update });
        const s = await Setting.findOne({}).select("certificationUrl constanciaUrl").lean();
        return res.status(200).json({
            status_code: 200,
            certification_url: (s && s.certificationUrl) || "",
            constancia_url: (s && s.constanciaUrl) || "",
        });
    } catch (error) {
        return sendError(res, 500, "Unable to save configuration");
    }
};

exports._cleanUrl = cleanUrl;
