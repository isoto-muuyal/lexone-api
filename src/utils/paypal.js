/**
 * Thin PayPal REST client for subscriptions (Billing API v1).
 *
 * Credentials come from env first (PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET / PAYPAL_MODE /
 * PAYPAL_WEBHOOK_ID), then from the Settings document (Admin → Pricing).
 * Used by subscriptionController and scripts/paypalSetup.js. See Subscriptions.md.
 */
const axios = require('axios');

function config(settings) {
    const s = settings || {};
    return {
        mode: process.env.PAYPAL_MODE || s.paypalMode || 'sandbox',
        clientId: process.env.PAYPAL_CLIENT_ID || s.paypalClientId || '',
        secret: process.env.PAYPAL_CLIENT_SECRET || s.paypalClientSecret || '',
        webhookId: process.env.PAYPAL_WEBHOOK_ID || s.paypalWebhookId || '',
    };
}

function baseUrl(settings) {
    return config(settings).mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

function isConfigured(settings) {
    const c = config(settings);
    return Boolean(c.clientId && c.secret);
}

async function accessToken(settings) {
    const c = config(settings);
    if (!c.clientId || !c.secret) throw new Error('PayPal credentials not configured');
    const { data } = await axios.post(
        `${baseUrl(settings)}/v1/oauth2/token`,
        'grant_type=client_credentials',
        {
            auth: { username: c.clientId, password: c.secret },
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }
    );
    return data.access_token;
}

async function request(settings, method, path, body) {
    const token = await accessToken(settings);
    const { data } = await axios({
        method,
        url: `${baseUrl(settings)}${path}`,
        data: body,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    return data;
}

function createSubscription(settings, payload) {
    return request(settings, 'post', '/v1/billing/subscriptions', payload);
}

function getSubscription(settings, subscriptionId) {
    return request(settings, 'get', `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`);
}

function cancelSubscription(settings, subscriptionId, reason) {
    return request(settings, 'post', `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
        reason: reason || 'Cancelled by subscriber',
    });
}

/**
 * Asks PayPal whether a webhook call really came from PayPal.
 * Returns false (never throws) when the webhook id is missing or the check fails.
 */
async function verifyWebhook(settings, headers, event) {
    const { webhookId } = config(settings);
    if (!webhookId) return false;
    const h = headers || {};
    const required = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
    if (required.some((name) => !h[name])) return false;
    try {
        const data = await request(settings, 'post', '/v1/notifications/verify-webhook-signature', {
            auth_algo: h['paypal-auth-algo'],
            cert_url: h['paypal-cert-url'],
            transmission_id: h['paypal-transmission-id'],
            transmission_sig: h['paypal-transmission-sig'],
            transmission_time: h['paypal-transmission-time'],
            webhook_id: webhookId,
            webhook_event: event,
        });
        return data && data.verification_status === 'SUCCESS';
    } catch (error) {
        console.error('PayPal webhook verification failed:', error.message);
        return false;
    }
}

/** PayPal subscription status → our Subscription.status. */
function mapStatus(paypalStatus) {
    switch (paypalStatus) {
        case 'ACTIVE': return 'active';
        case 'SUSPENDED': return 'past_due';
        case 'CANCELLED': return 'cancelled';
        case 'EXPIRED': return 'expired';
        default: return 'pending'; // APPROVAL_PENDING, APPROVED
    }
}

module.exports = {
    config,
    baseUrl,
    isConfigured,
    request,
    createSubscription,
    getSubscription,
    cancelSubscription,
    verifyWebhook,
    mapStatus,
};
