// Run: node --test tests/clientPortal.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

// fcmController loads firebase-admin credentials at require time; stub it.
const fcmPath = require.resolve('../src/controllers/web/fcmController');
const pushes = [];
require.cache[fcmPath] = { id: fcmPath, filename: fcmPath, loaded: true, exports: { notifyUser: (token, msg) => pushes.push({ token, msg }) } };

const Appointment = require('../src/models/appointmentModel');
const CalendarBlock = require('../src/models/calendarBlockModel');
const Case = require('../src/models/caseModel');
const User = require('../src/models/userModel');
const AppNotification = require('../src/models/appNotificationModel');
const feed = [];
const portal = require('../src/controllers/web/clientPortalController');
const cases = require('../src/controllers/web/caseController');

const APPT_ID = '665f1c2b9a1e4b0012345678';
const CASE_ID = '665f1c2b9a1e4b0087654321';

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
let blocksDeleted;

beforeEach(() => {
    lastFilter = null;
    blocksDeleted = null;
    pushes.length = 0;
    feed.length = 0;
    AppNotification.create = async (doc) => { feed.push(doc); return doc; };
    User.find = () => query([{ userId: 'lawyer-1', name: 'Lic. Ana', image: '' }]);
    User.findOne = () => query({ deviceToken: 'lawyer-device' });
    CalendarBlock.deleteMany = async (filter) => { blocksDeleted = filter; };
});

test('client sees only their own appointments, with the lawyer name', async () => {
    Appointment.find = (filter) => { lastFilter = filter; return query([{ _id: APPT_ID, tasker_id: 'lawyer-1', title: 'Consulta', status: 'scheduled' }]); };
    const r = res();
    await portal.listMyAppointments({ client: { id: 'client-1' }, query: { scope: 'upcoming' } }, r);
    assert.equal(r.body.status_code, 200);
    assert.equal(lastFilter.client_id, 'client-1');
    assert.ok(lastFilter.end_at.$gte instanceof Date);
    assert.equal(r.body.appointments[0].lawyer_name, 'Lic. Ana');
});

test('client cancels only their own future scheduled appointment and the lawyer is notified', async () => {
    Appointment.findOneAndUpdate = async (filter) => {
        lastFilter = filter;
        return { _id: APPT_ID, tasker_id: 'lawyer-1', title: 'Consulta', toObject() { return { _id: APPT_ID, tasker_id: 'lawyer-1', status: 'cancelled' }; } };
    };
    const r = res();
    await portal.cancelMyAppointment({ client: { id: 'client-1', name: 'Juan' }, params: { appointment_id: APPT_ID } }, r);
    assert.equal(r.body.status_code, 200);
    assert.equal(lastFilter.client_id, 'client-1');
    assert.equal(lastFilter.status, 'scheduled');
    assert.ok(lastFilter.start_at.$gt instanceof Date);
    assert.equal(blocksDeleted.appointment_id, APPT_ID);
    assert.equal(pushes[0].token, 'lawyer-device');
    assert.deepEqual([feed[0].user_id, feed[0].type, feed[0].title], ['lawyer-1', 'appointment_cancelled', 'Juan']);
});

test('cancelling someone else\'s appointment returns 404', async () => {
    Appointment.findOneAndUpdate = async () => null;
    const r = res();
    await portal.cancelMyAppointment({ client: { id: 'client-1' }, params: { appointment_id: APPT_ID } }, r);
    assert.equal(r.body.status_code, 404);
    assert.equal(pushes.length, 0);
});

test('client case view hides documents and cancelled activities', () => {
    const item = portal._serializeClientCase({
        _id: CASE_ID, tasker_id: 'lawyer-1', reference_id: 'EXP-1', status: 'started', created_date: new Date('2026-11-01'),
        documents: [{ file_name: 'secret.pdf' }],
        activities: [
            { _id: 'a1', description: 'Demanda', date: new Date('2026-11-10'), status: 'en_progreso' },
            { _id: 'a2', description: 'Borrador', date: new Date('2026-11-05'), status: 'cancelada' },
        ],
    }, { 'lawyer-1': { name: 'Lic. Ana' } }, true);
    assert.equal(item.documents, undefined);
    assert.deepEqual(item.activities.map((a) => a.description), ['Demanda']);
    assert.equal(item.lawyer_name, 'Lic. Ana');
});

test('getMyCase only matches cases shared with this client', async () => {
    Case.findOne = (filter) => { lastFilter = filter; return query(null); };
    const r = res();
    await portal.getMyCase({ client: { id: 'client-1' }, params: { case_id: CASE_ID } }, r);
    assert.equal(lastFilter.client_user_id, 'client-1');
    assert.equal(r.body.status_code, 404);
});

test('lawyer creating a case from an appointment links the client who booked it', async () => {
    let created;
    let apptUpdate;
    Appointment.findOne = async (filter) => {
        lastFilter = filter;
        return { _id: APPT_ID, tasker_id: 'lawyer-1', client_id: 'client-1', client_name: 'Juan' };
    };
    Appointment.updateOne = async (filter, update) => { apptUpdate = update; };
    Case.create = async (doc) => { created = doc; return { ...doc, _id: CASE_ID, created_date: new Date() }; };
    const r = res();
    await cases.createCase({ body: { tasker_id: 'lawyer-1', reference_id: 'EXP-1', appointment_id: APPT_ID } }, r);
    assert.equal(r.body.status_code, 200);
    assert.deepEqual(lastFilter, { _id: APPT_ID, tasker_id: 'lawyer-1' });
    assert.equal(created.client_user_id, 'client-1');
    assert.equal(created.client_name, 'Juan');
    assert.equal(apptUpdate.$set.case_id, CASE_ID);
    assert.equal(r.body.case.client_user_id, 'client-1');
});

test('a lawyer cannot link another lawyer\'s appointment', async () => {
    Appointment.findOne = async () => null;
    let created = false;
    Case.create = async () => { created = true; };
    const r = res();
    await cases.createCase({ body: { tasker_id: 'lawyer-2', reference_id: 'EXP-1', appointment_id: APPT_ID } }, r);
    assert.equal(r.body.status_code, 404);
    assert.equal(created, false);
});
