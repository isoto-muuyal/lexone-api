// Run: node --test tests/socialAuth.test.js
// Node >= 25 removed buffer.SlowBuffer, which jsonwebtoken@8 (via buffer-equal-constant-time)
// reads at load time. Production runs Node 18; this shim only lets the test run on newer Node.
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer;

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const socialAuth = require('../src/middlewares/socialAuth');

const GOOGLE_AUD = 'ios-client.apps.googleusercontent.com';
const APPLE_AUD = 'com.example.app';
const KID = 'test-kid';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: otherPrivateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

function sign(payload, { kid = KID, key = privateKey, expiresIn = '5m' } = {}) {
    return jwt.sign(payload, key.export({ type: 'pkcs8', format: 'pem' }), { algorithm: 'RS256', keyid: kid, expiresIn });
}

const googleClaims = (extra = {}) => ({ iss: 'https://accounts.google.com', aud: GOOGLE_AUD, sub: 'g-123', email: 'real@mail.com', email_verified: true, ...extra });

function mockRes() {
    return {
        body: null,
        __: (s) => s,
        status() { return this; },
        json(body) { this.body = body; return this; },
    };
}

async function run(body) {
    const req = { body: { ...body } };
    const res = mockRes();
    let nextCalled = false;
    await socialAuth.verifySocialToken(req, res, () => { nextCalled = true; });
    return { req, res, nextCalled };
}

beforeEach(() => {
    process.env.GOOGLE_CLIENT_IDS = GOOGLE_AUD;
    process.env.APPLE_CLIENT_IDS = APPLE_AUD;
    delete process.env.SOCIAL_TOKEN_REQUIRED;
    socialAuth._resetCache();
    socialAuth._setFetchJwks(async () => ({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID }] }));
});

test('valid Google token overrides client-supplied identity', async () => {
    const { req, nextCalled } = await run({ login_type: 'google', login_id: 'forged', email: 'victim@mail.com', id_token: sign(googleClaims()) });
    assert.equal(nextCalled, true);
    assert.equal(req.body.login_id, 'g-123');
    assert.equal(req.body.email, 'real@mail.com');
});

test('valid Apple token without email clears client email', async () => {
    const token = sign({ iss: 'https://appleid.apple.com', aud: APPLE_AUD, sub: 'a-1' });
    const { req, nextCalled } = await run({ login_type: 'apple', login_id: 'forged', email: 'victim@mail.com', id_token: token });
    assert.equal(nextCalled, true);
    assert.equal(req.body.login_id, 'a-1');
    assert.equal(req.body.email, '');
});

test('Google token with unverified email is rejected', async () => {
    const { res, nextCalled } = await run({ login_type: 'google', id_token: sign(googleClaims({ email_verified: false })) });
    assert.equal(nextCalled, false);
    assert.equal(res.body.status_code, 400);
});

const invalidTokens = [
    ['wrong audience', () => sign(googleClaims({ aud: 'other' }))],
    ['wrong issuer', () => sign(googleClaims({ iss: 'https://evil.example' }))],
    ['bad signature', () => sign(googleClaims(), { key: otherPrivateKey })],
    ['expired', () => sign(googleClaims(), { expiresIn: '-1m' })],
    ['unknown kid', () => sign(googleClaims(), { kid: 'nope' })],
    ['garbage', () => 'not-a-jwt'],
];
for (const [name, makeToken] of invalidTokens) {
    test(`rejects token: ${name}`, async () => {
        const { res, nextCalled } = await run({ login_type: 'google', id_token: makeToken() });
        assert.equal(nextCalled, false);
        assert.equal(res.body.status_code, 401);
    });
}

test('fails closed when audiences are not configured', async () => {
    delete process.env.GOOGLE_CLIENT_IDS;
    const { res, nextCalled } = await run({ login_type: 'google', id_token: sign(googleClaims()) });
    assert.equal(nextCalled, false);
    assert.equal(res.body.status_code, 401);
});

test('missing token: allowed in legacy mode, rejected when required', async () => {
    const legacy = await run({ login_type: 'google', login_id: 'x', email: 'a@b.c' });
    assert.equal(legacy.nextCalled, true);

    process.env.SOCIAL_TOKEN_REQUIRED = 'true';
    const strict = await run({ login_type: 'apple', login_id: 'x' });
    assert.equal(strict.nextCalled, false);
    assert.equal(strict.res.body.status_code, 401);
});

test('facebook and unknown login types are rejected', async () => {
    for (const login_type of ['facebook', 'twitter', undefined]) {
        const { res, nextCalled } = await run({ login_type, login_id: 'fb', email: 'a@b.c' });
        assert.equal(nextCalled, false);
        assert.equal(res.body.status_code, 400);
    }
});
