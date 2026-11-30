// Run: node --test tests/notifications.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const fcmPath = require.resolve('../src/controllers/web/fcmController');
const pushes = [];
require.cache[fcmPath] = { id: fcmPath, filename: fcmPath, loaded: true, exports: { notifyUser: (token, msg) => pushes.push({ token, msg }) } };

const AppNotification = require('../src/models/appNotificationModel');
const Case = require('../src/models/caseModel');
const User = require('../src/models/userModel');
const { notify } = require('../src/utils/notify');
const controller = require('../src/controllers/web/notificationController');

function query(value) {
    const q = Promise.resolve(value);
    q.sort = () => q;
    q.limit = () => q;
    q.select = () => q;
    q.lean = () => q;
    return q;
}

let created;
let upserts;

beforeEach(() => {
    created = [];
    upserts = [];
    pushes.length = 0;
    AppNotification.create = async (doc) => { created.push(doc); return doc; };
    AppNotification.findOneAndUpdate = async (filter, update) => { upserts.push({ filter, update }); return {}; };
    User.findOne = () => query({ deviceToken: 'dev-1' });
});

test('notify stores the feed entry and sends the push', async () => {
    await notify({ userId: 'lawyer-1', type: 'appointment_new', title: 'Juan', body: 'Consulta', refId: 'a1', startsAt: new Date() });
    assert.equal(created[0].user_id, 'lawyer-1');
    assert.equal(created[0].type, 'appointment_new');
    assert.equal(pushes[0].token, 'dev-1');
    assert.equal(pushes[0].msg.scope, 'appointment');
});

test('messages collapse into one unread entry per chat and can skip the push', async () => {
    await notify({ userId: 'u1', type: 'message', title: 'Lic. Ana', body: 'Hola', refId: 'chat-9', push: false });
    assert.deepEqual(upserts[0].filter, { user_id: 'u1', type: 'message', ref_id: 'chat-9', read_at: null });
    assert.equal(created.length, 0);
    assert.equal(pushes.length, 0);
});

test('notify never throws', async () => {
    AppNotification.create = async () => { throw new Error('db down'); };
    assert.equal(await notify({ userId: 'u1', type: 'appointment_new' }), null);
});

test('lawyer attention lists overdue and due-soon open activities only', async () => {
    const now = new Date('2026-11-29T12:00:00Z');
    Case.find = () => query([{
        _id: 'c1', reference_id: 'EXP-1', client_name: 'Juan',
        activities: [
            { _id: 'a1', description: 'Presentar demanda', date: new Date('2026-11-27'), status: 'en_progreso' },
            { _id: 'a2', description: 'Audiencia', date: new Date('2026-11-30'), status: 'pausada' },
            { _id: 'a3', description: 'Lejana', date: new Date('2026-12-20'), status: 'en_progreso' },
            { _id: 'a4', description: 'Hecha', date: new Date('2026-11-20'), status: 'completada' },
        ],
    }]);
    const items = await controller._attentionItems('lawyer-1', now);
    assert.deepEqual(items.map((i) => [i.description, i.overdue]), [['Presentar demanda', true], ['Audiencia', false]]);
});

test('feed returns unread count and attention only for lawyers', async () => {
    AppNotification.find = () => query([{ _id: 'n1', type: 'appointment_new', title: 'Juan', body: 'Consulta', read_at: null, created_at: new Date() }]);
    AppNotification.countDocuments = async () => 1;
    Case.find = () => query([]);
    const res = { status() { return this; }, json(b) { this.body = b; return this; } };
    await controller.listMine({ identity: { id: 'u1', role: 'user' }, query: {} }, res);
    assert.equal(res.body.unread_count, 1);
    assert.equal(res.body.notifications[0].read, false);
    assert.deepEqual(res.body.attention, []);
});
