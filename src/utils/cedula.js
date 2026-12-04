// Cédula profesional verification helpers (SEP - Registro Nacional de Profesionistas).
// Flow and contract: ../../../CedulaVerification.md
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const jwt = require("jsonwebtoken");

// pdf.js 3.x legacy build: CommonJS and Node 16+ (API image runs node:18). Loaded lazily.
let pdfjs;
function getPdfjs() {
    if (!pdfjs) pdfjs = require("pdfjs-dist/legacy/build/pdf.js");
    return pdfjs;
}
const MAX_PDF_PAGES = 3;

const DEFAULT_API_URL = "https://ln3fqw572b.execute-api.mx-central-1.amazonaws.com/v1";
const DEFAULT_LAW_PROFESSIONS = "DERECHO|ABOGAD|JURIDIC|LEYES";
const TOKEN_TYPE = "cedula_verification";
const TOKEN_TTL = "1h";
const LOOKUP_TIMEOUT_MS = 10000;

// Words that are not part of the identity check ("María de la Luz" == "María Luz").
const NAME_PARTICLES = new Set(["DE", "DEL", "LA", "LAS", "LOS", "Y", "E", "VAN", "VON", "DA", "DI"]);

// Verification is mandatory unless explicitly disabled (e.g. while older app builds are live).
exports.isRequired = function () {
    return String(process.env.CEDULA_VERIFICATION_REQUIRED || "true").toLowerCase() !== "false";
};

// Upper case, no accents, only letters/digits/spaces.
function fold(value) {
    return String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase()
        .replace(/[^A-Z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
exports.fold = fold;

function nameTokens(value) {
    return fold(value).split(" ").filter((t) => t && !NAME_PARTICLES.has(t));
}

// ---------- PDF ----------

exports.isPdf = function (buffer) {
    return Buffer.isBuffer(buffer) && buffer.length > 4 && buffer.slice(0, 5).toString("latin1") === "%PDF-";
};

// Returns the PDF text, or "" when the PDF has no text layer (scanned image) or cannot be read.
exports.extractPdfText = async function (buffer) {
    let doc;
    try {
        doc = await getPdfjs().getDocument({
            data: new Uint8Array(buffer),
            isEvalSupported: false, // never compile code from the uploaded file
            disableFontFace: true,
            useSystemFonts: false,
            verbosity: 0,
        }).promise;
        const pages = [];
        for (let i = 1; i <= Math.min(doc.numPages, MAX_PDF_PAGES); i++) {
            const page = await doc.getPage(i);
            const content = await page.getTextContent();
            pages.push(content.items.map((item) => item.str).join(" "));
        }
        return pages.join("\n");
    } catch (error) {
        console.log("cedula: could not read PDF text", error.message);
        return "";
    } finally {
        if (doc) {
            try { await doc.destroy(); } catch (error) { console.log("cedula: PDF cleanup failed", error.message); }
        }
    }
};

// Cédula numbers found in the PDF text, most likely first.
// 1) numbers right after the "Cédula Profesional" label (electronic cédula and plastic card);
// 2) otherwise standalone 7-8 digit numbers (modern cédulas), ignoring the Libro/Foja/Número table.
exports.extractCedulaNumbers = function (text) {
    const folded = fold(text);
    const labelled = [];
    const labelRe = /CEDULA(?: PROFESIONAL)?(?: ELECTRONICA)?(?: NUMERO| NO| NUM)?[^0-9]{0,60}?\b(\d{4,10})\b/g;
    let match;
    while ((match = labelRe.exec(folded)) !== null) {
        if (!labelled.includes(match[1])) labelled.push(match[1]);
    }
    if (labelled.length) return labelled;

    const loose = [];
    const looseRe = /(?:^|[^A-Z0-9])(\d{7,8})(?![A-Z0-9])/g;
    while ((match = looseRe.exec(folded)) !== null) {
        if (!loose.includes(match[1])) loose.push(match[1]);
    }
    return loose;
};

exports.normalizeCedulaNumber = function (value) {
    const digits = String(value || "").replace(/\s+/g, "");
    return /^\d{4,10}$/.test(digits) ? digits : null;
};

// ---------- SEP lookup (AWS Lambda) ----------

// Resolves to { found: true, cedula, fuente, consultadoEn } or { found: false }.
// Throws when the service is unreachable or answers with an unexpected error.
exports.lookupCedula = async function (numero) {
    const baseUrl = (process.env.CEDULA_API_URL || DEFAULT_API_URL).replace(/\/+$/, "");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
    try {
        const response = await fetch(`${baseUrl}/cedulas/${encodeURIComponent(numero)}`, {
            headers: { Accept: "application/json" },
            signal: controller.signal,
        });
        if (response.status === 404 || response.status === 400) return { found: false };
        if (!response.ok) throw new Error(`cedula lookup HTTP ${response.status}`);
        const body = await response.json();
        if (!body || !body.cedula || !body.cedula.numero) return { found: false };
        return { found: true, cedula: body.cedula, fuente: body.fuente, consultadoEn: body.consultadoEn };
    } finally {
        clearTimeout(timer);
    }
};

// ---------- checks ----------

// The name the user typed must belong to the cédula holder:
// every typed word is in the registered name, at least one given name is present,
// and the first surname is complete. Accents, case and particles are ignored.
exports.namesMatch = function (givenName, cedula) {
    const given = nameTokens(givenName);
    if (!given.length || !cedula) return false;
    const firstNames = nameTokens(cedula.nombre);
    const firstSurname = nameTokens(cedula.primerApellido);
    const all = new Set([...firstNames, ...firstSurname, ...nameTokens(cedula.segundoApellido)]);
    if (!firstNames.length || !firstSurname.length) return false;
    return given.every((t) => all.has(t))
        && firstNames.some((t) => given.includes(t))
        && firstSurname.every((t) => given.includes(t));
};

exports.fullName = function (cedula) {
    return [cedula.nombre, cedula.primerApellido, cedula.segundoApellido].filter(Boolean).join(" ").trim();
};

// CEDULA_ALLOWED_PROFESSIONS: regex over the folded profession, or "*" to accept any profession.
exports.isAllowedProfession = function (profesion) {
    const pattern = process.env.CEDULA_ALLOWED_PROFESSIONS || DEFAULT_LAW_PROFESSIONS;
    if (pattern.trim() === "*") return true;
    try {
        return new RegExp(pattern, "i").test(fold(profesion));
    } catch (error) {
        console.log("cedula: invalid CEDULA_ALLOWED_PROFESSIONS, using default", error.message);
        return new RegExp(DEFAULT_LAW_PROFESSIONS, "i").test(fold(profesion));
    }
};

// ---------- verification token ----------
// HS256 with a key derived from the API private key: no extra secret to manage, and it can
// never be accepted as a session token (sessions are RS256 and verified with the public key).

let tokenKey;
function getTokenKey() {
    if (tokenKey) return tokenKey;
    if (process.env.CEDULA_TOKEN_SECRET) {
        tokenKey = process.env.CEDULA_TOKEN_SECRET;
    } else {
        const privateKey = fs.readFileSync(path.join(__dirname, "..", "middlewares", "key.pem"), "utf8");
        tokenKey = crypto.createHash("sha256").update(`cedula-verification:${privateKey}`).digest("hex");
    }
    return tokenKey;
}

exports.signVerificationToken = function (payload) {
    return jwt.sign({ ...payload, typ: TOKEN_TYPE }, getTokenKey(), { algorithm: "HS256", expiresIn: TOKEN_TTL });
};

// Returns the payload, or null when the token is missing, expired, tampered or of another type.
exports.readVerificationToken = function (token) {
    if (!token || typeof token !== "string") return null;
    try {
        const payload = jwt.verify(token, getTokenKey(), { algorithms: ["HS256"] });
        return payload && payload.typ === TOKEN_TYPE ? payload : null;
    } catch (error) {
        return null;
    }
};
