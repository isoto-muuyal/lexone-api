// Run: node --test tests/consultations.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const fcmPath = require.resolve('../src/controllers/web/fcmController');
require.cache[fcmPath] = { id: fcmPath, filename: fcmPath, loaded: true, exports: { notifyUser() {} } };

const Consultation = require('../src/models/consultationModel');
const ConsultationMessage = require('../src/models/consultationMessageModel');
const AppNotification = require('../src/models/appNotificationModel');
const User = require('../src/models/userModel');
const controller = require('../src/controllers/web/consultationController');

const CID = '665f1c2b9a1e4b0012345678';

function query(value) {
    const q = Promise.resolve(value);
    q.sort = () => q;
    q.limit = () => q;
    q.select = () => q;
    q.lean = () => q;
    return q;
}

function res() {
    return { body: null, status() { return this; }, json(b) { this.body = b; return this; } };
}

let lastFilter;
let feed;
let updates;
let createdMessages;

beforeEach(() => {
    lastFilter = null;
    feed = [];
    updates = [];
    createdMessages = [];
    AppNotification.findOneAndUpdate = async (filter, update) => { feed.push({ filter, update }); return {}; };
    User.find = () => query([{ userId: 'lawyer-1', name: 'Lic. Ana', role: 'tasker' }]);
    User.findOne = () => query({ userId: 'lawyer-1', name: 'Juan', deviceToken: '' });
    Consultation.updateOne = async (filter, update) => { updates.push(update); };
    ConsultationMessage.create = async (doc) => { createdMessages.push(doc); return { ...doc, _id: 'm1', created_at: new Date() }; };
});

const client = { id: 'client-1', role: 'user' };
const lawyer = { id: 'lawyer-1', role: 'tasker' };

test('client starts a consultation; lawyer gets one unread + a feed entry', async () => {
    Consultation.create = async (doc) => ({ ...doc, _id: CID, status: 'open', toObject() { return { ...doc, _id: CID, status: 'open' }; } });
    const r = res();
    await controller.create({ identity: client, body: { tasker_id: 'lawyer-1', text: '  ¿Me pueden demandar por una deuda?  ' } }, r);
    assert.equal(r.body.status_code, 200);
    assert.equal(createdMessages[0].text, '¿Me pueden demandar por una deuda?');
    assert.equal(createdMessages[0].sender_role, 'client');
    assert.deepEqual(updates[0].$inc, { lawyer_unread: 1 });
    assert.equal(feed[0].filter.user_id, 'lawyer-1');
    assert.equal(feed[0].filter.type, 'consultation_message');
    assert.equal(r.body.consultation.other_name, 'Lic. Ana');
});

test('lawyers cannot start consultations and empty text is rejected', async () => {
    const r1 = res();
    await controller.create({ identity: lawyer, body: { tasker_id: 'lawyer-1', text: 'hola' } }, r1);
    assert.equal(r1.body.status_code, 403);
    const r2 = res();
    await controller.create({ identity: client, body: { tasker_id: 'lawyer-1', text: '   ' } }, r2);
    assert.equal(r2.body.status_code, 400);
});

test('client list can be filtered to one lawyer and never shows other clients', async () => {
    Consultation.find = (filter) => { lastFilter = filter; return query([]); };
    const r = res();
    await controller.list({ identity: client, query: { tasker_id: 'lawyer-1' } }, r);
    assert.deepEqual(lastFilter, { client_id: 'client-1', tasker_id: 'lawyer-1' });
});

test('lawyer list only shows consultations addressed to them', async () => {
    Consultation.find = (filter) => { lastFilter = filter; return query([]); };
    const r = res();
    await controller.list({ identity: lawyer, query: { tasker_id: 'someone-else' } }, r);
    assert.deepEqual(lastFilter, { tasker_id: 'lawyer-1' });
});

test('a non-participant gets 404 and nothing is written', async () => {
    Consultation.findOne = async (filter) => { lastFilter = filter; return null; };
    const r = res();
    await controller.send({ identity: { id: 'intruder', role: 'user' }, params: { consultation_id: CID }, body: { text: 'hola' } }, r);
    assert.equal(r.body.status_code, 404);
    assert.equal(lastFilter.client_id, 'intruder');
    assert.equal(createdMessages.length, 0);
});

test('lawyer reply notifies the client and marks mine correctly', async () => {
    Consultation.findOne = async () => ({ _id: CID, client_id: 'client-1', tasker_id: 'lawyer-1' });
    const r = res();
    await controller.send({ identity: lawyer, params: { consultation_id: CID }, body: { text: 'Sí, revisemos tu caso.' } }, r);
    assert.equal(r.body.status_code, 200);
    assert.equal(r.body.message.mine, true);
    assert.deepEqual(updates[0].$inc, { client_unread: 1 });
    assert.equal(feed[0].filter.user_id, 'client-1');
});
