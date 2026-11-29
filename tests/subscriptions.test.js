// Run: node --test tests/subscriptions.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const paypal = require('../src/utils/paypal');
const Subscription = require('../src/models/subscriptionModel');
const User = require('../src/models/userModel');
const Setting = require('../src/models/settingModel');
const controller = require('../src/controllers/web/subscriptionController');

const SETTINGS = {
    paypalClientId: 'id',
    paypalClientSecret: 'secret',
    paypalBasicMonthlyPlanId: 'P-BASIC',
    paypalProMonthlyPlanId: 'P-PRO',
    paypalDespachoMonthlyPlanId: '',
    basicPlanPrice: '199',
    proPlanPrice: '399',
    despachoPlanPrice: '999',
    currencyCode: 'MXN',
};

let calls;
let ppSub;
let userUpdates;
let records;

function query(value) {
    // Mongoose query stand-in: awaitable and supports .sort/.select/.lean chaining.
    const q = Promise.resolve(value);
    q.sort = () => q;
    q.select = () => q;
    q.lean = () => q;
    return q;
}

beforeEach(() => {
    calls = [];
    userUpdates = [];
    records = [];
    ppSub = null;
    Setting.findOne = () => query(SETTINGS);
    User.updateOne = async (filter, update) => { userUpdates.push({ filter, update }); };
    User.findOne = () => query({ email: 'lawyer@example.com', name: 'Ana Pérez' });
    Subscription.create = async (doc) => { records.push(doc); return doc; };
    Subscription.find = async () => [];
    Subscription.updateOne = async () => {};
    Subscription.findOneAndUpdate = async (filter, update) => Object.assign({ _id: 'sub-1', subscriber_id: 'lawyer-1', subscriber_type: 'tasker', plan: 'pro' }, update.$set || update);
    paypal.createSubscription = async (settings, payload) => {
        calls.push(payload);
        return { id: 'I-NEW', links: [{ rel: 'approve', href: 'https://paypal.test/approve' }] };
    };
    paypal.getSubscription = async () => ppSub;
});

function res() {
    return {
        body: null,
        code: 200,
        status(c) { this.code = c; return this; },
        json(b) { this.body = b; return this; },
    };
}

test('plans offered depend on role and configured PayPal plan ids', () => {
    const tasker = controller._availablePlans(SETTINGS, 'tasker');
    assert.deepEqual(tasker.map((p) => [p.plan, p.paypal_available, p.price, p.currency]), [
        ['basic', true, '199', 'MXN'],
        ['pro', true, '399', 'MXN'],
    ]);
    const despacho = controller._availablePlans(SETTINGS, 'despacho');
    assert.deepEqual(despacho.map((p) => [p.plan, p.paypal_available]), [['despacho', false]]);
});

test('a lawyer cannot buy the despacho plan', async () => {
    const r = res();
    await controller.createPaypalSubscription({ subscriber: { id: 'lawyer-1', role: 'tasker' }, body: { plan: 'despacho' } }, r);
    assert.equal(r.body.status_code, 400);
    assert.equal(calls.length, 0);
});

test('PayPal checkout uses the token subscriber and stores a pending record', async () => {
    const r = res();
    await controller.createPaypalSubscription({ subscriber: { id: 'lawyer-1', role: 'tasker' }, body: { plan: 'pro', tasker_id: 'someone-else' } }, r);
    assert.equal(r.body.status_code, 200);
    assert.equal(r.body.url, 'https://paypal.test/approve');
    assert.equal(calls[0].plan_id, 'P-PRO');
    assert.equal(calls[0].custom_id, 'lawyer-1');
    assert.match(calls[0].application_context.return_url, /\/tasker\/account-plan\?checkout=success&provider=paypal$/);
    assert.equal(records[0].status, 'pending');
    assert.equal(records[0].subscriber_id, 'lawyer-1');
    assert.equal(records[0].currency, 'MXN');
});

test('confirm rejects a PayPal subscription that belongs to someone else', async () => {
    Subscription.findOne = async () => ({ _id: 'sub-1', subscriber_id: 'lawyer-1', provider_plan_id: 'P-PRO', status: 'pending' });
    ppSub = { id: 'I-NEW', custom_id: 'other-user', plan_id: 'P-PRO', status: 'ACTIVE' };
    const r = res();
    await controller.confirmPaypalSubscription({ subscriber: { id: 'lawyer-1', role: 'tasker' }, body: { subscription_id: 'I-NEW' } }, r);
    assert.equal(r.body.status_code, 403);
    assert.equal(userUpdates.length, 0);
});

test('confirm activates the plan when PayPal says ACTIVE', async () => {
    Subscription.findOne = async () => ({ _id: 'sub-1', subscriber_id: 'lawyer-1', provider_plan_id: 'P-PRO', status: 'pending' });
    ppSub = {
        id: 'I-NEW', custom_id: 'lawyer-1', plan_id: 'P-PRO', status: 'ACTIVE',
        billing_info: { next_billing_time: '2099-01-01T00:00:00Z', last_payment: { time: '2026-11-29T00:00:00Z', amount: { value: '399.00', currency_code: 'MXN' } } },
    };
    const r = res();
    await controller.confirmPaypalSubscription({ subscriber: { id: 'lawyer-1', role: 'tasker' }, body: { subscription_id: 'I-NEW' } }, r);
    assert.equal(r.body.status_code, 200);
    assert.equal(r.body.subscription.status, 'active');
    assert.deepEqual(userUpdates[0].filter, { userId: 'lawyer-1' });
    assert.equal(userUpdates[0].update.plan, 'pro');
});

test('PayPal cancellation keeps access until the paid period ends', async () => {
    const record = { _id: 'sub-1', subscriber_id: 'lawyer-1', subscriber_type: 'tasker', plan: 'pro', status: 'active' };
    const updated = await controller._applyPaypalState(SETTINGS, record, {
        status: 'CANCELLED',
        billing_info: { next_billing_time: '2099-01-01T00:00:00Z' },
    });
    assert.equal(updated.status, 'active');
    assert.equal(updated.cancel_at_period_end, true);
});

test('webhook without a verified PayPal signature is rejected', async () => {
    const r = res();
    await controller.paypalWebhook({ headers: {}, body: { event_type: 'BILLING.SUBSCRIPTION.ACTIVATED', resource: { id: 'I-NEW' } } }, r);
    assert.equal(r.code, 400);
    assert.equal(userUpdates.length, 0);
});
