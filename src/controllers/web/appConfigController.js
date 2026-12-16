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
        const s = await Setting.findOne({}).select("certificationUrl").lean();
        return res.status(200).json({ status_code: 200, certification_url: (s && s.certificationUrl) || "" });
    } catch (error) {
        return sendError(res, 500, "Unable to load configuration");
    }
};

// POST /admin/app-config  { certification_url }
exports.adminUpdate = async function (req, res) {
    try {
        const url = cleanUrl(req.body.certification_url);
        if (url === null) return sendError(res, 400, "certification_url must be an http(s) link");
        await Setting.updateOne({}, { $set: { certificationUrl: url } });
        return res.status(200).json({ status_code: 200, certification_url: url });
    } catch (error) {
        return sendError(res, 500, "Unable to save configuration");
    }
};

exports._cleanUrl = cleanUrl;
