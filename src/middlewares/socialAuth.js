/**
 * Verifies Google / Apple identity tokens for the socialsignin endpoints.
 *
 * The client sends `id_token` (Google ID token or Apple identityToken). When valid,
 * `req.body.login_id` and `req.body.email` are overwritten with the values from the
 * token, so the controller never trusts client-supplied identity.
 *
 * Env:
 *   GOOGLE_CLIENT_IDS      comma-separated OAuth client IDs (iOS, Android, Web)
 *   APPLE_CLIENT_IDS       comma-separated bundle IDs / Services IDs
 *   SOCIAL_TOKEN_REQUIRED  "true" rejects requests without id_token (legacy clients)
 *
 * See ../../../SocialSignInHardening.md
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_MIN_REFRESH_MS = 60 * 1000;

const PROVIDERS = {
    google: {
        jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
        issuers: ['accounts.google.com', 'https://accounts.google.com'],
        audienceEnv: 'GOOGLE_CLIENT_IDS',
    },
    apple: {
        jwksUrl: 'https://appleid.apple.com/auth/keys',
        issuers: ['https://appleid.apple.com'],
        audienceEnv: 'APPLE_CLIENT_IDS',
    },
};

class SocialTokenError extends Error {}

/** In-memory JWKS cache keyed by URL: { keys: Map<kid, KeyObject>, fetchedAt } */
const jwksCache = new Map();

/** Replaceable in tests. Must resolve to a JWKS object ({ keys: [...] }). */
let fetchJwks = async (url) => {
    const response = await fetch(url);
    if (!response.ok) {
        throw new SocialTokenError(`JWKS fetch failed: ${response.status}`);
    }
    return response.json();
};

function parseList(value) {
    return (value || '').split(',').map((item) => item.trim()).filter(Boolean);
}

async function loadKeys(url, force) {
    const cached = jwksCache.get(url);
    const now = Date.now();
    if (cached && !force && now - cached.fetchedAt < JWKS_TTL_MS) {
        return cached.keys;
    }
    if (cached && force && now - cached.fetchedAt < JWKS_MIN_REFRESH_MS) {
        return cached.keys;
    }
    const jwks = await fetchJwks(url);
    const keys = new Map();
    for (const jwk of jwks.keys || []) {
        if (jwk.kid && jwk.kty === 'RSA') {
            keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
        }
    }
    jwksCache.set(url, { keys, fetchedAt: now });
    return keys;
}

async function getSigningKey(url, kid) {
    let keys = await loadKeys(url, false);
    if (!keys.has(kid)) {
        keys = await loadKeys(url, true);
    }
    const key = keys.get(kid);
    if (!key) {
        throw new SocialTokenError(`Unknown signing key ${kid}`);
    }
    return key.export({ type: 'spki', format: 'pem' });
}

/**
 * Verifies `idToken` for `loginType` ("google" | "apple").
 * Resolves to { sub, email } (email only when the provider vouches for it).
 */
async function verifyIdToken(loginType, idToken) {
    const provider = PROVIDERS[loginType];
    if (!provider) {
        throw new SocialTokenError(`Unsupported provider ${loginType}`);
    }
    const audiences = parseList(process.env[provider.audienceEnv]);
    if (audiences.length === 0) {
        throw new SocialTokenError(`${provider.audienceEnv} is not configured`);
    }
    const decoded = jwt.decode(idToken, { complete: true });
    if (!decoded || !decoded.header || !decoded.header.kid) {
        throw new SocialTokenError('Malformed token');
    }
    const key = await getSigningKey(provider.jwksUrl, decoded.header.kid);
    let payload;
    try {
        payload = jwt.verify(idToken, key, {
            algorithms: ['RS256'],
            issuer: provider.issuers,
            audience: audiences,
        });
    } catch (error) {
        throw new SocialTokenError(error.message);
    }
    if (!payload.sub) {
        throw new SocialTokenError('Token has no subject');
    }
    // Google: only trust verified emails. Apple: email in the token is always verified by Apple.
    const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
    const email = payload.email && (loginType === 'apple' || emailVerified) ? payload.email : '';
    return { sub: payload.sub, email };
}

/** Express middleware for the socialsignin routes. */
async function verifySocialToken(req, res, next) {
    const body = req.body || {};
    // Only Google and Apple are supported. Facebook (and anything else) is rejected:
    // it has no token verification and would allow account takeover.
    if (!PROVIDERS[body.login_type]) {
        return res.status(200).json({ status_code: 400, message: res.__('Invalid Params') });
    }
    if (!body.id_token) {
        if (process.env.SOCIAL_TOKEN_REQUIRED === 'true') {
            return res.status(200).json({ status_code: 401, message: res.__('Invalid Token') });
        }
        console.warn(`social sign-in without id_token (legacy client): type=${body.login_type} platform=${body.device_platform}`);
        return next();
    }
    try {
        const identity = await verifyIdToken(body.login_type, body.id_token);
        if (body.login_type === 'google' && !identity.email) {
            return res.status(200).json({ status_code: 400, message: res.__('Invalid Params') });
        }
        // Identity comes only from the verified token, never from the client.
        req.body.login_id = identity.sub;
        req.body.email = identity.email;
        return next();
    } catch (error) {
        console.warn(`social sign-in rejected: type=${body.login_type} reason=${error.message}`);
        return res.status(200).json({ status_code: 401, message: res.__('Invalid Token') });
    }
}

module.exports = {
    verifySocialToken,
    verifyIdToken,
    // test hooks
    _setFetchJwks: (fn) => { fetchJwks = fn; },
    _resetCache: () => jwksCache.clear(),
};
