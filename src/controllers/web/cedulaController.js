// Cédula profesional verification. Used by lawyer sign-up, law office (despacho) sign-up and
// "add member" (lawyer) on iOS, Android and web. Contract: ../../../../CedulaVerification.md
const { v4: uuidv4 } = require("uuid");
const multer = require("multer");

const User = require("../../models/userModel");
const cedulaUtil = require("../../utils/cedula");
const s3 = require("../../utils/s3");

const MAX_PDF_BYTES = 5 * 1024 * 1024;

// PDF stays in memory; it is stored (private S3) only after the cédula is verified.
exports.pdfUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PDF_BYTES, files: 1 },
}).single("file");

// Wraps the multer handler so a too-large or malformed upload returns the API's JSON shape.
exports.handlePdfUpload = function (req, res, next) {
    exports.pdfUpload(req, res, (error) => {
        if (!error) return next();
        const tooLarge = error.code === "LIMIT_FILE_SIZE";
        return res.status(200).json({
            status_code: 400,
            error_code: tooLarge ? "CEDULA_FILE_TOO_LARGE" : "CEDULA_FILE_INVALID",
            message: res.__(tooLarge ? "The file is too large (max 5 MB)" : "Upload a PDF file"),
        });
    });
};

// Simple per-IP limit: every attempt queries SEP through the Lambda.
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
// The API runs behind nginx without "trust proxy", so req.ip is the proxy. nginx appends the
// real client address as the last X-Forwarded-For entry; earlier entries can be forged.
function clientIp(req) {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",").map((v) => v.trim()).filter(Boolean);
    return forwarded.length ? forwarded[forwarded.length - 1] : (req.ip || "unknown");
}

exports.rateLimit = function (req, res, next) {
    const key = clientIp(req);
    const now = Date.now();
    const recent = (attempts.get(key) || []).filter((t) => now - t < WINDOW_MS);
    if (recent.length >= MAX_ATTEMPTS) {
        attempts.set(key, recent);
        return res.status(200).json({
            status_code: 429,
            error_code: "CEDULA_TOO_MANY_ATTEMPTS",
            message: res.__("Too many attempts, try again later"),
        });
    }
    recent.push(now);
    attempts.set(key, recent);
    if (attempts.size > 10000) {
        for (const [k, times] of attempts) {
            if (!times.some((t) => now - t < WINDOW_MS)) attempts.delete(k);
        }
    }
    return next();
};
exports._resetRateLimit = () => attempts.clear(); // tests

function fail(res, statusCode, errorCode, message, extra) {
    return res.status(200).json({ status_code: statusCode, error_code: errorCode, message: res.__(message), ...(extra || {}) });
}

function publicCedula(cedula) {
    return {
        numero: cedula.numero,
        nombre: cedula.nombre,
        primer_apellido: cedula.primerApellido,
        segundo_apellido: cedula.segundoApellido,
        nombre_completo: cedulaUtil.fullName(cedula),
        profesion: cedula.profesion,
        institucion: cedula.institucion,
        anio_registro: cedula.anioRegistro,
        tipo: cedula.tipo,
    };
}
exports.publicCedula = publicCedula;

async function cedulaInUse(numero) {
    return Boolean(await User.findOne({ "cedula.numero": numero }, { userId: 1 }));
}

// POST /cedula/verify  (multipart/form-data)
//   file           PDF of the cédula profesional (required)
//   name           full name exactly as the user typed it in the form (required)
//   cedula_number  optional; required only when the PDF has no readable number (scanned image)
exports.verify = async function (req, res) {
    const name = String((req.body && req.body.name) || "").trim();
    if (!req.file || !name) {
        return fail(res, 400, "INVALID_PARAMS", "Invalid Params");
    }
    if (!cedulaUtil.isPdf(req.file.buffer)) {
        return fail(res, 400, "CEDULA_FILE_INVALID", "Upload a PDF file");
    }

    try {
        const typedRaw = req.body.cedula_number;
        const typed = typedRaw ? cedulaUtil.normalizeCedulaNumber(typedRaw) : null;
        if (typedRaw && !typed) {
            return fail(res, 400, "CEDULA_NUMBER_INVALID", "The cédula number must have 4 to 10 digits");
        }

        const text = await cedulaUtil.extractPdfText(req.file.buffer);
        const found = cedulaUtil.extractCedulaNumbers(text);

        let numero;
        if (typed) {
            if (found.length && !found.includes(typed)) {
                return fail(res, 422, "CEDULA_NUMBER_MISMATCH", "The cédula number does not match the PDF", { pdf_numbers: found });
            }
            numero = typed;
        } else if (found.length === 1) {
            numero = found[0];
        } else {
            // No text layer (scan/photo) or several candidates: the client asks the user to type it.
            return fail(res, 422, "CEDULA_NUMBER_NOT_FOUND", "We could not read the cédula number, type it", { pdf_numbers: found });
        }

        if (await cedulaInUse(numero)) {
            return fail(res, 409, "CEDULA_ALREADY_REGISTERED", "This cédula is already registered");
        }

        let lookup;
        try {
            lookup = await cedulaUtil.lookupCedula(numero);
        } catch (error) {
            console.log("cedula: lookup failed", error.message);
            return fail(res, 502, "CEDULA_SERVICE_UNAVAILABLE", "The cédula service is not available, try again later");
        }
        if (!lookup.found) {
            return fail(res, 404, "CEDULA_NOT_FOUND", "The cédula is not in the SEP registry", { cedula_number: numero });
        }

        const cedula = lookup.cedula;
        if (!cedulaUtil.isAllowedProfession(cedula.profesion)) {
            return fail(res, 422, "CEDULA_NOT_LAW_PROFESSION", "The cédula is not for a law degree", { cedula: publicCedula(cedula) });
        }
        if (!cedulaUtil.namesMatch(name, cedula)) {
            return fail(res, 409, "CEDULA_NAME_MISMATCH", "The name does not match the cédula", { cedula: publicCedula(cedula) });
        }

        let documentKey = null;
        if (process.env.S3_BUCKET_NAME) {
            try {
                documentKey = `cedulas/${numero}/${uuidv4()}.pdf`;
                await s3.upload(documentKey, req.file.buffer, "application/pdf");
            } catch (error) {
                console.log("cedula: PDF upload failed, continuing without stored copy", error.message);
                documentKey = null;
            }
        }

        const verificationToken = cedulaUtil.signVerificationToken({
            name,
            documentKey,
            documentName: req.file.originalname || "cedula.pdf",
            fuente: lookup.fuente || "",
            consultadoEn: lookup.consultadoEn || new Date().toISOString(),
            cedula: {
                numero: String(cedula.numero),
                nombre: cedula.nombre || "",
                primerApellido: cedula.primerApellido || "",
                segundoApellido: cedula.segundoApellido || "",
                profesion: cedula.profesion || "",
                institucion: cedula.institucion || "",
                anioRegistro: cedula.anioRegistro,
                tipo: cedula.tipo || "",
            },
        });

        return res.status(200).json({
            status_code: 200,
            verification_token: verificationToken,
            expires_in: 3600,
            cedula: publicCedula(cedula),
        });
    } catch (error) {
        console.log(error);
        return fail(res, 500, "SERVER_ERROR", "Something went wrong");
    }
};

// Used by every sign-up path. Returns { ok: true, cedula } with the sub-document to store, or
// { ok: false, response } with the JSON body to send. `name` is the account name being created;
// it must be the same person verified in the token.
exports.resolveToken = async function (token, name) {
    const payload = cedulaUtil.readVerificationToken(token);
    if (!payload || !payload.cedula) {
        return { ok: false, response: { status_code: 400, error_code: "CEDULA_TOKEN_INVALID", message: "The cédula verification expired, verify it again" } };
    }
    if (name && !cedulaUtil.namesMatch(name, payload.cedula)) {
        return { ok: false, response: { status_code: 409, error_code: "CEDULA_NAME_MISMATCH", message: "The name does not match the cédula" } };
    }
    if (await cedulaInUse(payload.cedula.numero)) {
        return { ok: false, response: { status_code: 409, error_code: "CEDULA_ALREADY_REGISTERED", message: "This cédula is already registered" } };
    }
    return {
        ok: true,
        cedula: {
            ...payload.cedula,
            fuente: payload.fuente,
            consultadoEn: payload.consultadoEn ? new Date(payload.consultadoEn) : new Date(),
            verifiedAt: new Date(),
            documentKey: payload.documentKey || undefined,
            documentName: payload.documentName || undefined,
        },
    };
};

// For sign-up controllers: when the token is required but missing, or invalid, sends the error
// and returns null. Returns undefined when verification is optional and no token was sent.
exports.requireCedula = async function (req, res, token, name) {
    if (!token) {
        if (!cedulaUtil.isRequired()) return undefined;
        res.status(200).json({ status_code: 400, error_code: "CEDULA_REQUIRED", message: res.__("Cédula profesional verification is required") });
        return null;
    }
    const result = await exports.resolveToken(token, name);
    if (!result.ok) {
        res.status(200).json({ ...result.response, message: res.__(result.response.message) });
        return null;
    }
    return result.cedula;
};

// Shape returned to clients on profile/roster responses.
exports.cedulaSummary = function (user) {
    if (!user || !user.cedula || !user.cedula.numero) return { cedula_verified: false };
    return {
        cedula_verified: true,
        cedula_number: user.cedula.numero,
        cedula_profession: user.cedula.profesion,
        cedula_verified_at: user.cedula.verifiedAt,
    };
};
