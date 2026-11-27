// Run: node --test tests/availableSlots.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const path = require('path');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

// fcmController initializes firebase-admin on load; stub it out.
const fcmPath = require.resolve('../src/controllers/web/fcmController');
require.cache[fcmPath] = { id: fcmPath, filename: fcmPath, loaded: true, exports: { notifyUser: () => {} } };

const LawyerAvailability = require('../src/models/lawyerAvailabilityModel');
const CalendarBlock = require('../src/models/calendarBlockModel');
const Appointment = require('../src/models/appointmentModel');
const calendar = require('../src/controllers/web/calendarController');

const query = (rows) => ({ select: async () => rows });

// A Monday two weeks from now (far enough to pass min-notice rules).
function nextMonday() {
    const date = new Date(Date.now() + 14 * 86400000);
    while (date.getUTCDay() !== 1) date.setUTCDate(date.getUTCDate() + 1);
    return date.toISOString().slice(0, 10);
}

async function callSlots(queryParams) {
    const req = { params: { tasker_id: 'lawyer-1' }, query: queryParams };
    let body;
    const res = { status() { return this; }, json(b) { body = b; return this; } };
    await calendar.availableSlots(req, res);
    return body;
}

beforeEach(() => {
    LawyerAvailability.findOne = async () => null;
    CalendarBlock.find = () => query([]);
    Appointment.find = () => query([]);
});

test('no configured availability falls back to Mon-Fri 09:00-17:00', async () => {
    const monday = nextMonday();
    const body = await callSlots({ from: monday, to: monday });
    assert.equal(body.status_code, 200);
    assert.equal(body.is_default_schedule, true);
    assert.deepEqual(body.slots.map((s) => s.local_start_time),
        ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00']);
    assert.equal(body.slots[0].status, undefined, 'legacy response shape unchanged');
});

test('weekend has no default slots', async () => {
    const monday = new Date(nextMonday());
    const saturday = new Date(monday.getTime() - 2 * 86400000).toISOString().slice(0, 10);
    const body = await callSlots({ from: saturday, to: saturday });
    assert.equal(body.slots.length, 0);
});

test('include_booked marks taken slots instead of hiding them', async () => {
    const monday = nextMonday();
    const first = (await callSlots({ from: monday, to: monday })).slots[1]; // 10:00
    Appointment.find = () => query([{ start_at: new Date(first.start_at), end_at: new Date(first.end_at) }]);

    const legacy = await callSlots({ from: monday, to: monday });
    assert.equal(legacy.slots.length, 7);

    const full = await callSlots({ from: monday, to: monday, include_booked: '1' });
    assert.equal(full.slots.length, 8);
    assert.deepEqual(full.slots.filter((s) => s.status === 'booked').map((s) => s.local_start_time), ['10:00']);
});

test('configured availability is used as-is', async () => {
    LawyerAvailability.findOne = async () => ({
        tasker_id: 'lawyer-1', timezone: 'America/Mexico_City', slot_duration_minutes: 30, buffer_minutes: 0,
        min_notice_minutes: 0, booking_window_days: 60,
        weekly_windows: [{ day_of_week: 1, start_time: '10:00', end_time: '11:00', enabled: true }],
    });
    const monday = nextMonday();
    const body = await callSlots({ from: monday, to: monday });
    assert.equal(body.is_default_schedule, false);
    assert.deepEqual(body.slots.map((s) => s.local_start_time), ['10:00', '10:30']);
});
