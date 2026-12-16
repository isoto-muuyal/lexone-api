// Run: node --test tests/multiLogin.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { _deviceAllowed: deviceAllowed } = require('../src/middlewares/auth');

// lexone-web#57: law offices may be signed in on several devices; clients and lawyers may not.
test('independent lawyer and client: only the latest device', () => {
    assert.equal(deviceAllowed({ deviceToken: 'old' }, { role: 'tasker', deviceToken: 'new' }), false);
    assert.equal(deviceAllowed({ deviceToken: 'new' }, { role: 'tasker', deviceToken: 'new' }), true);
    assert.equal(deviceAllowed({ deviceToken: 'old' }, { role: 'user', deviceToken: 'new' }), false);
});

test('law office account and its members: any device', () => {
    assert.equal(deviceAllowed({ deviceToken: 'a' }, { role: 'despacho', deviceToken: 'b' }), true);
    assert.equal(deviceAllowed({ deviceToken: 'a' }, { role: 'tasker', despachoId: 'office-1', deviceToken: 'b' }), true);
});

test('unknown account is rejected', () => {
    assert.equal(deviceAllowed({ deviceToken: 'a' }, null), false);
});
