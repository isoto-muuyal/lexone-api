// Run: node --test tests/crm.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');

const Client = require('../src/models/clientModel');
const Case = require('../src/models/caseModel');
const Appointment = require('../src/models/appointmentModel');
const CalendarBlock = require('../src/models/calendarBlockModel');
const Consultation = require('../src/models/consultationModel');
const User = require('../src/models/userModel');
const crm = require('../src/controllers/web/crmController');

const lawyer = { id: 'lawyer-1', role: 'tasker' };
const DAY = 24 * 60 * 60 * 1000;

function query(value) {
    const q = Promise.resolve(value);
    q.sort = () => q;
    q.limit = () => q;
    q.select = () => q;
    q.lean = () => q;
    return q;
}

function res() {
    return {
        body: null, headers: {}, code: 200,
        status(c) { this.code = c; return this; },
        json(b) { this.body = b; return this; },
        send(b) { this.body = b; return this; },
        set(k, v) { this.headers[k] = v; return this; },
    };
}

let filters;
let userUpdates;

beforeEach(() => {
    filters = {};
    userUpdates = [];
    const future = new Date(Date.now() + 3 * DAY);
    const past = new Date(Date.now() - 30 * DAY);
    Client.find = (f) => { filters.clients = f; return query([
        { _id: 'contact-1', tasker_id: 'lawyer-1', name: 'Ana López', email: 'ana@example.com', phone: '555', address: 'Calle 1', fields_encrypted: false },
        { _id: 'contact-2', tasker_id: 'lawyer-1', name: 'Beto Ruiz', email: '', phone: '', address: '', fields_encrypted: false },
    ]); };
    Case.find = (f) => { filters.cases = f; return query([
        { _id: 'case-1', tasker_id: 'lawyer-1', client_id: 'contact-1', client_user_id: 'user-ana', status: 'started', reference_id: 'EXP-1', created_date: past },
        { _id: 'case-2', tasker_id: 'lawyer-1', client_id: 'contact-2', status: 'completed', reference_id: 'EXP-2', created_date: past },
        { _id: 'case-3', tasker_id: 'lawyer-1', client_id: null, client_user_id: 'user-carla', client_name: 'Carla', status: 'settled', created_date: past },
    ]); };
    Appointment.find = (f) => { filters.appointments = f; return query([
        { _id: 'appt-1', tasker_id: 'lawyer-1', client_id: 'user-ana', start_at: future, end_at: new Date(future.getTime() + 3600000), status: 'scheduled', title: 'Seguimiento' },
        { _id: 'appt-2', tasker_id: 'lawyer-1', client_id: 'user-dani', client_name: 'Dani', client_email: 'dani@example.com', client_phone: '777', start_at: future, end_at: new Date(future.getTime() + 3600000), status: 'scheduled', title: 'Primera cita', created_at: past },
    ]); };
    CalendarBlock.find = (f) => { filters.blocks = f; return query([]); };
    Consultation.find = (f) => { filters.consultations = f; return query([
        { _id: 'cons-1', tasker_id: 'lawyer-1', client_id: 'user-eva', subject: 'Divorcio', status: 'open', last_message_at: new Date() },
        { _id: 'cons-2', tasker_id: 'lawyer-1', client_id: 'user-ana', subject: 'Ya es cliente', status: 'open', last_message_at: new Date() },
    ]); };
    User.findOne = (f) => query(f.role === 'tasker' && f.userId ? null : { userId: 'lawyer-1', status: 1 });
    User.find = () => query([
        { userId: 'user-carla', name: 'Carla Méndez', email: 'carla@example.com', mobile: '999' },
        { userId: 'user-eva', name: 'Eva Soto' },
        { userId: 'user-dani', name: 'Daniela P.' },
    ]);
    User.updateOne = async (f, u) => { userUpdates.push({ f, u }); return { n: 1 }; };
});

test('non-lawyers get 403', async () => {
    const r = res();
    await crm.listClients({ identity: { id: 'user-1', role: 'user' }, query: {} }, r);
    assert.equal(r.body.status_code, 403);
});

test('client book merges contacts with app users and computes status', async () => {
    const r = res();
    await crm.listClients({ identity: lawyer, query: {} }, r);
    assert.equal(r.body.status_code, 200);
    const byId = Object.fromEntries(r.body.clients.map((c) => [c.crm_id, c]));
    assert.equal(byId['c_contact-1'].status, 'active');
    assert.equal(byId['c_contact-1'].user_id, 'user-ana');
    assert.ok(byId['c_contact-1'].next_appointment_at);
    assert.equal(byId['c_contact-2'].status, 'past');
    assert.equal(byId['u_user-carla'].name, 'Carla');
    assert.equal(byId['u_user-carla'].email, 'carla@example.com');
    assert.equal(byId['u_user-carla'].status, 'past');
    assert.equal(r.body.clients.length, 3);
    assert.equal(filters.appointments.tasker_id, 'lawyer-1');
});

test('status filter returns only past clients', async () => {
    const r = res();
    await crm.listClients({ identity: lawyer, query: { status: 'past' } }, r);
    assert.deepEqual(r.body.clients.map((c) => c.crm_id).sort(), ['c_contact-2', 'u_user-carla']);
});

test('client detail lists cases and appointments; unknown id is 404', async () => {
    const r = res();
    await crm.getClient({ identity: lawyer, params: { crm_id: 'c_contact-1' }, query: {} }, r);
    assert.equal(r.body.client.cases[0].reference_id, 'EXP-1');
    assert.equal(r.body.client.appointments[0].appointment_id, 'appt-1');
    assert.equal(r.body.client.address, 'Calle 1');
    const r2 = res();
    await crm.getClient({ identity: lawyer, params: { crm_id: 'c_other' }, query: {} }, r2);
    assert.equal(r2.body.status_code, 404);
});

test('leads are people who contacted the lawyer and are not clients yet', async () => {
    const r = res();
    await crm.listLeads({ identity: lawyer, query: {} }, r);
    const ids = r.body.leads.map((l) => l.user_id).sort();
    assert.deepEqual(ids, ['user-dani', 'user-eva']);
    const dani = r.body.leads.find((l) => l.user_id === 'user-dani');
    assert.equal(dani.email, 'dani@example.com');
    assert.deepEqual(dani.sources, ['appointment']);
    const eva = r.body.leads.find((l) => l.user_id === 'user-eva');
    assert.equal(eva.consultation_id, 'cons-1');
    assert.equal(eva.email, '');
    assert.equal(filters.consultations.tasker_id, 'lawyer-1');
});

test('calendar rejects ranges longer than a year', async () => {
    const r = res();
    await crm.calendar({ identity: lawyer, query: { from: '2026-01-01', to: '2027-06-01' } }, r);
    assert.equal(r.body.status_code, 400);
});

test('calendar merges appointments and case activities', async () => {
    const when = new Date(Date.now() + DAY);
    Case.find = () => query([{ _id: 'case-1', client_name: 'Ana', reference_id: 'EXP-1', activities: [{ _id: 'act-1', description: 'Audiencia', date: when, status: 'en_progreso' }] }]);
    const r = res();
    await crm.calendar({ identity: lawyer, query: {} }, r);
    const kinds = r.body.events.map((e) => e.kind).sort();
    assert.deepEqual(kinds, ['appointment', 'appointment', 'case_activity']);
});

test('createFeed stores only the hash and returns Google Calendar link', async () => {
    const r = res();
    await crm.createFeed({ identity: lawyer, protocol: 'https', get: () => 'api.example.com' }, r);
    const token = r.body.feed_url.match(/feed\/([a-f0-9]{64})\.ics$/)[1];
    assert.ok(token);
    assert.notEqual(userUpdates[0].u.$set.calendarFeedTokenHash, token);
    assert.equal(userUpdates[0].u.$set.calendarFeedTokenHash.length, 64);
    assert.ok(r.body.google_calendar_url.startsWith('https://calendar.google.com/calendar/r?cid=webcal'));
});

test('ICS output is valid and skips cancelled events', () => {
    const ics = crm._buildIcs([
        { event_id: 'a_1', kind: 'appointment', title: 'Consulta, inicial', client_name: 'Ana', start_at: '2026-12-10T16:00:00Z', end_at: '2026-12-10T17:00:00Z', status: 'scheduled', type: 'online' },
        { event_id: 'a_2', kind: 'appointment', title: 'Cancelada', start_at: '2026-12-11T16:00:00Z', end_at: '2026-12-11T17:00:00Z', status: 'cancelled' },
    ], new Date('2026-12-08T00:00:00Z'));
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /DTSTART:20261210T160000Z/);
    assert.match(ics, /SUMMARY:Consulta\\, inicial – Ana/);
    assert.doesNotMatch(ics, /Cancelada/);
    assert.match(ics, /END:VCALENDAR\r\n$/);
});

test('public feed route resolves the token and answers 404 for bad tokens', async () => {
    const app = express();
    app.use(require('../src/routes/crm'));
    const server = http.createServer(app).listen(0);
    const port = server.address().port;
    const get = (path) => new Promise((resolve) => http.get({ port, path }, (r) => {
        let body = ''; r.on('data', (c) => { body += c; }); r.on('end', () => resolve({ status: r.statusCode, type: r.headers['content-type'], body }));
    }));
    try {
        const bad = await get('/crm/calendar/feed/nothex.ics');
        assert.equal(bad.status, 404);
        User.findOne = () => query({ userId: 'lawyer-1', status: 1 });
        const ok = await get(`/crm/calendar/feed/${'a'.repeat(64)}.ics`);
        assert.equal(ok.status, 200);
        assert.match(ok.type, /text\/calendar/);
        assert.match(ok.body, /UID:a_appt-1@lexone/);
    } finally {
        server.close();
    }
});
