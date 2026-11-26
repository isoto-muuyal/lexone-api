const crypto = require('crypto');

const KEY = () => {
    if (!process.env.FIELD_ENCRYPTION_KEY) throw new Error('FIELD_ENCRYPTION_KEY is not set');
    return Buffer.from(process.env.FIELD_ENCRYPTION_KEY, 'hex');
};

const HMAC_KEY = () => {
    if (!process.env.FIELD_HMAC_KEY) throw new Error('FIELD_HMAC_KEY is not set');
    return Buffer.from(process.env.FIELD_HMAC_KEY, 'hex');
};

// AES-256-GCM: iv(12) + authTag(16) + ciphertext, stored as hex joined by ':'
exports.encrypt = function (text) {
    if (!text) return '';
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', KEY(), iv);
    const ct = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [iv.toString('hex'), tag.toString('hex'), ct.toString('hex')].join(':');
};

exports.decrypt = function (stored) {
    if (!stored) return '';
    const parts = stored.split(':');
    if (parts.length !== 3) return stored; // not encrypted, return as-is
    const [ivHex, tagHex, ctHex] = parts;
    try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', KEY(), Buffer.from(ivHex, 'hex'));
        decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
        return Buffer.concat([
            decipher.update(Buffer.from(ctHex, 'hex')),
            decipher.final(),
        ]).toString('utf8');
    } catch {
        return ''; // decryption failed (corrupted data)
    }
};

// Deterministic HMAC for lookups (email → login query)
exports.hmac = function (text) {
    if (!text) return '';
    return crypto.createHmac('sha256', HMAC_KEY())
        .update(String(text).toLowerCase().trim())
        .digest('hex');
};
