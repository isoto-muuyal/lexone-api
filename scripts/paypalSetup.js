#!/usr/bin/env node
/**
 * One-time PayPal setup for subscriptions. See Subscriptions.md.
 *
 * Creates (in the PayPal account behind PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET):
 *   1. A product "LexOne subscriptions".
 *   2. Monthly billing plans for Basic, Pro (lawyers) and Despacho (law offices), priced from
 *      Admin → Pricing (basicPlanPrice, proPlanPrice, despachoPlanPrice, currencyCode).
 *   3. Optionally the webhook (--webhook-url=...).
 * and stores the plan ids (and webhook id) in Settings.
 *
 * Usage (from node_api/, env loaded from .env):
 *   node scripts/paypalSetup.js
 *   node scripts/paypalSetup.js --webhook-url=https://api.lex-one.online/web/api/v1/subscription/paypal/webhook
 *   node scripts/paypalSetup.js --force      # new plans even if ids exist (after a price change)
 *
 * PayPal plans have a fixed price: after changing a price in Admin → Pricing run again with --force.
 * Existing subscribers stay on their old plan until they re-subscribe.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Setting = require('../src/models/settingModel');
const paypal = require('../src/utils/paypal');

const PLANS = [
    { key: 'basic', name: 'LexOne Basic (abogado)', priceField: 'basicPlanPrice', idField: 'paypalBasicMonthlyPlanId' },
    { key: 'pro', name: 'LexOne Pro (abogado)', priceField: 'proPlanPrice', idField: 'paypalProMonthlyPlanId' },
    { key: 'despacho', name: 'LexOne Despacho', priceField: 'despachoPlanPrice', idField: 'paypalDespachoMonthlyPlanId' },
];

const WEBHOOK_EVENTS = [
    'BILLING.SUBSCRIPTION.ACTIVATED',
    'BILLING.SUBSCRIPTION.UPDATED',
    'BILLING.SUBSCRIPTION.CANCELLED',
    'BILLING.SUBSCRIPTION.SUSPENDED',
    'BILLING.SUBSCRIPTION.EXPIRED',
    'BILLING.SUBSCRIPTION.PAYMENT.FAILED',
    'PAYMENT.SALE.COMPLETED',
];

function arg(name) {
    const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
    if (!hit) return null;
    return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true;
}

function describeError(error) {
    return error.response ? JSON.stringify(error.response.data) : error.message;
}

async function run() {
    const force = Boolean(arg('force'));
    const webhookUrl = arg('webhook-url');

    await mongoose.connect(process.env.MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });
    const settings = await Setting.findOne({});
    if (!settings) throw new Error('No Settings document found');
    if (!paypal.isConfigured(settings)) throw new Error('Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET first');

    const mode = paypal.config(settings).mode;
    const currency = settings.currencyCode || 'USD';
    console.log(`PayPal mode: ${mode}, currency: ${currency}`);

    const pending = PLANS.filter((p) => force || !settings[p.idField]);
    const update = {};

    if (pending.length > 0) {
        for (const plan of pending) {
            const price = Number(settings[plan.priceField] || 0);
            if (!(price > 0)) throw new Error(`Set a price above 0 for ${plan.key} in Admin → Pricing (${plan.priceField})`);
        }

        const product = await paypal.request(settings, 'post', '/v1/catalogs/products', {
            name: 'LexOne subscriptions',
            description: 'LexOne plans for lawyers and law offices',
            type: 'SERVICE',
            category: 'SOFTWARE',
        });
        console.log(`Product: ${product.id}`);

        for (const plan of pending) {
            const price = Number(settings[plan.priceField]).toFixed(2);
            const created = await paypal.request(settings, 'post', '/v1/billing/plans', {
                product_id: product.id,
                name: plan.name,
                status: 'ACTIVE',
                billing_cycles: [{
                    frequency: { interval_unit: 'MONTH', interval_count: 1 },
                    tenure_type: 'REGULAR',
                    sequence: 1,
                    total_cycles: 0,
                    pricing_scheme: { fixed_price: { value: price, currency_code: currency } },
                }],
                payment_preferences: {
                    auto_bill_outstanding: true,
                    setup_fee_failure_action: 'CANCEL',
                    payment_failure_threshold: 2,
                },
            });
            update[plan.idField] = created.id;
            console.log(`Plan ${plan.key}: ${created.id} (${price} ${currency}/month)`);
        }
    } else {
        console.log('Plans already configured (use --force to create new ones).');
    }

    if (webhookUrl) {
        const webhook = await paypal.request(settings, 'post', '/v1/notifications/webhooks', {
            url: webhookUrl,
            event_types: WEBHOOK_EVENTS.map((name) => ({ name })),
        });
        update.paypalWebhookId = webhook.id;
        console.log(`Webhook: ${webhook.id} -> ${webhookUrl}`);
        console.log('Also set PAYPAL_WEBHOOK_ID in the API environment (GitHub secret) to this id.');
    }

    if (Object.keys(update).length > 0) {
        await Setting.updateOne({ _id: settings._id }, { $set: update });
        console.log('Saved to Settings.');
    }
    await mongoose.disconnect();
}

run().catch(async (error) => {
    console.error(`PayPal setup failed: ${describeError(error)}`);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
});
