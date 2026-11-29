// Run: node --test tests/adminVerify.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const mailPath = require.resolve('../src/controllers/web/mailController');
require.cache[mailPath] = { id: mailPath, filename: mailPath, loaded: true, exports: {} };

const User = require('../src/models/userModel');
const admin = require('../src/controllers/web/adminController');

let lastFilter;
let lastUpdate;
let foundUser;

beforeEach(() => {
    lastFilter = null;
    lastUpdate = null;
    foundUser = null;
    User.findOneAndUpdate = async (filter, update) => {
        lastFilter = filter;
        lastUpdate = update;
        return foundUser;
    };
});

async function call(body, userId = 'lawyer-1') {
    let response;
    const req = { params: { user_id: userId }, body };
    const res = { __: (s) => s, status() { return this; }, json(b) { response = b; return this; } };
    await admin.verifyUser(req, res);
    return response;
}

test('approves a lawyer by default', async () => {
    foundUser = { userId: 'lawyer-1', verified: 1 };
    const response = await call({});
    assert.equal(response.status_code, 200);
    assert.deepEqual(lastUpdate, { verified: 1 });
    assert.deepEqual(lastFilter.role, { $in: ['tasker', 'despacho'] });
});

test('revokes approval with verified: 0', async () => {
    foundUser = { userId: 'lawyer-1', verified: 0 };
    const response = await call({ verified: 0 });
    assert.equal(response.status_code, 200);
    assert.deepEqual(lastUpdate, { verified: 0 });
});

test('rejects invalid values', async () => {
    const response = await call({ verified: 5 });
    assert.equal(response.status_code, 400);
    assert.equal(lastUpdate, null);
});

test('returns 404 for non-lawyer or unknown accounts', async () => {
    const response = await call({ verified: 1 }, 'client-1');
    assert.equal(response.status_code, 404);
});
