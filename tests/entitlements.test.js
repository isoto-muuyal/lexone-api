// Run: node --test tests/entitlements.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const subscriptionGate = require('../src/middlewares/subscriptionGate');
const { applyEntitlements } = require('../src/middlewares/entitlements');
const { collectRoutes } = require('../scripts/generateEntitlements');
const registry = require('../src/config/entitlements.json');

let server;
let baseUrl;

before(async () => {
    const router = express.Router();
    const nested = express.Router();
    router.get('/open', (req, res) => res.json({ status_code: 200, entitlement: req.entitlement }));
    router.post('/paid/:tasker_id', (req, res) => res.json({ status_code: 200 }));
    nested.get('/nested', (req, res) => res.json({ status_code: 200 }));
    router.use('/', nested);

    const rules = {
        'GET /x/open': { feature: 'open', allowed: true },
        'POST /x/paid/:tasker_id': { feature: 'paid', allowed: false, plans: ['pro'], cap: 5 },
        'GET /x/nested': { feature: 'nested', allowed: true },
    };
    const missing = applyEntitlements(router, '/x', rules);
    assert.deepEqual(missing, []);

    subscriptionGate.evaluateSubscription = async (taskerId, plans) => (
        taskerId === 'subscribed' && plans.includes('pro')
            ? { ok: true }
            : { ok: false, status_code: 402, message: 'Active subscription required.' }
    );

    const app = express();
    app.use(express.json());
    app.use('/x', router);
    await new Promise((resolve) => { server = app.listen(0, resolve); });
    baseUrl = `http://127.0.0.1:${server.address().port}/x`;
});

after(() => server.close());

test('allowed endpoint: authorized flag, header and req.entitlement', async () => {
    const response = await fetch(`${baseUrl}/open`);
    const body = await response.json();
    assert.equal(response.headers.get('x-feature-access'), 'allowed');
    assert.equal(body.authorized, true);
    assert.deepEqual(body.entitlement, { feature: 'open', authorized: true, cap: null });
});

test('nested router routes are covered', async () => {
    const response = await fetch(`${baseUrl}/nested`);
    assert.equal((await response.json()).authorized, true);
});

test('paywalled endpoint blocks lawyers without the plan', async () => {
    const response = await fetch(`${baseUrl}/paid/free-lawyer`, { method: 'POST' });
    const body = await response.json();
    assert.equal(response.headers.get('x-feature-access'), 'denied');
    assert.equal(body.status_code, 402);
    assert.equal(body.authorized, false);
    assert.equal(body.feature, 'paid');
});

test('paywalled endpoint lets subscribed lawyers through', async () => {
    const response = await fetch(`${baseUrl}/paid/subscribed`, { method: 'POST' });
    const body = await response.json();
    assert.equal(body.status_code, 200);
    assert.equal(body.authorized, true);
});

test('registry covers every route and everything is allowed for now', () => {
    const keys = collectRoutes().map((route) => route.key);
    assert.deepEqual(keys.filter((key) => !registry[key]), [], 'run node scripts/generateEntitlements.js');
    assert.deepEqual(Object.entries(registry).filter(([, rule]) => rule.allowed !== true).map(([key]) => key), []);
});

test('lawyer identity comes from the verified JWT, not from params', () => {
    const fs = require('fs');
    const path = require('path');
    const jwt = require('jsonwebtoken');
    const privateKey = fs.readFileSync(path.join(__dirname, '..', 'src', 'middlewares', 'key.pem'), 'utf8');
    const sign = (claims) => jwt.sign(claims, privateKey, { algorithm: 'RS256' });

    const lawyer = { headers: { authorization: sign({ userId: 'real', userRole: 'tasker' }) }, params: { tasker_id: 'spoofed' } };
    assert.equal(subscriptionGate.resolveTaskerId(lawyer), 'real');

    const client = { headers: { authorization: sign({ userId: 'c1', userRole: 'user' }) }, params: { tasker_id: 'spoofed' } };
    assert.equal(subscriptionGate.resolveTaskerId(client), null);

    const noToken = { headers: {}, params: { tasker_id: 't1' } };
    assert.equal(subscriptionGate.resolveTaskerId(noToken), 't1');
});
