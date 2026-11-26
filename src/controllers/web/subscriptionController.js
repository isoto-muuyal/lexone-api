const axios = require('axios');
const Subscription = require('../../models/subscriptionModel');
const User = require('../../models/userModel');
const Setting = require('../../models/settingModel');

function sendError(res, code, message) {
    return res.status(200).json({ status_code: code, message });
}

function getStripe(settings) {
    const key = process.env.STRIPE_SECRET_KEY || (settings && settings.stripePrivateKey);
    if (!key) throw new Error('Stripe secret key not configured');
    return require('stripe')(key);
}

function getPriceId(settings, plan, period) {
    const map = {
        basic_monthly: settings.stripeBasicMonthlyPriceId,
        basic_annual:  settings.stripeBasicAnnualPriceId,
        pro_monthly:   settings.stripeProMonthlyPriceId,
        pro_annual:    settings.stripeProAnnualPriceId,
        despacho_monthly: settings.stripeDespahoMonthlyPriceId,
    };
    return map[`${plan}_${period || 'monthly'}`] || null;
}

function getPaypalPlanId(settings, plan, period) {
    const map = {
        basic_monthly:    settings.paypalBasicMonthlyPlanId,
        pro_monthly:      settings.paypalProMonthlyPlanId,
        despacho_monthly: settings.paypalDespachoMonthlyPlanId,
    };
    return map[`${plan}_${period || 'monthly'}`] || null;
}

function paypalBase(settings) {
    const mode = process.env.PAYPAL_MODE || (settings && settings.paypalMode) || 'sandbox';
    return mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

async function getPaypalToken(settings) {
    const clientId = process.env.PAYPAL_CLIENT_ID || (settings && settings.paypalClientId);
    const secret   = process.env.PAYPAL_CLIENT_SECRET || (settings && settings.paypalClientSecret);
    if (!clientId || !secret) throw new Error('PayPal credentials not configured');
    const { data } = await axios.post(
        `${paypalBase(settings)}/v1/oauth2/token`,
        'grant_type=client_credentials',
        {
            auth: { username: clientId, password: secret },
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }
    );
    return data.access_token;
}

function serializeSubscription(sub) {
    if (!sub) return null;
    return {
        subscription_id: String(sub._id),
        subscriber_id:   sub.subscriber_id,
        subscriber_type: sub.subscriber_type,
        plan:            sub.plan,
        status:          sub.status,
        billing_period:  sub.billing_period,
        price_amount:    sub.price_amount,
        currency:        sub.currency,
        provider:        sub.provider,
        trial_end:       sub.trial_end,
        current_period_start: sub.current_period_start,
        current_period_end:   sub.current_period_end,
        cancel_at_period_end: sub.cancel_at_period_end,
        cancelled_at:    sub.cancelled_at,
        seats_included:  sub.seats_included,
        created_at:      sub.created_at,
    };
}

// GET /subscription/me?tasker_id=xxx
exports.getMySubscription = async function (req, res) {
    try {
        const tasker_id = req.query.tasker_id || req.params.tasker_id;
        if (!tasker_id) return sendError(res, 400, 'tasker_id required');

        const sub = await Subscription.findOne({
            subscriber_id: tasker_id,
            status: { $in: ['trialing', 'active', 'past_due'] },
        }).sort({ created_at: -1 });

        const user = await User.findOne({ userId: tasker_id }).select('plan trialEndsAt').lean();

        return res.status(200).json({
            status_code: 200,
            subscription: serializeSubscription(sub),
            plan: user ? user.plan : null,
            trial_ends_at: user ? user.trialEndsAt : null,
        });
    } catch (error) {
        console.error(error);
        return sendError(res, 500, 'Unable to load subscription');
    }
};

// POST /subscription/checkout/stripe
exports.createStripeCheckout = async function (req, res) {
    try {
        const { plan, period, tasker_id, subscriber_type } = req.body;
        if (!plan || !tasker_id) return sendError(res, 400, 'plan and tasker_id required');

        const settings = await Setting.findOne({});
        const priceId = getPriceId(settings, plan, period || 'monthly');
        if (!priceId) return sendError(res, 400, `Stripe price not configured for ${plan}/${period || 'monthly'}. Set it in Admin → Pricing.`);

        const stripe = getStripe(settings);

        const user = await User.findOne({ userId: tasker_id }).select('email name stripeCustomerId').lean();
        if (!user) return sendError(res, 404, 'User not found');

        let customerId = user.stripeCustomerId;
        if (!customerId) {
            const customer = await stripe.customers.create({
                email: user.email,
                name:  user.name,
                metadata: { tasker_id, subscriber_type: subscriber_type || 'tasker' },
            });
            customerId = customer.id;
            await User.updateOne({ userId: tasker_id }, { stripeCustomerId: customerId });
        }

        const existingSub = await Subscription.findOne({
            subscriber_id: tasker_id,
            status: { $in: ['active', 'trialing'] },
        });

        const webUrl = process.env.WEB_URL || 'http://localhost:3001';
        const session = await stripe.checkout.sessions.create({
            customer: customerId,
            mode: 'subscription',
            line_items: [{ price: priceId, quantity: 1 }],
            success_url: `${webUrl}/tasker/account-plan?checkout=success&provider=stripe`,
            cancel_url:  `${webUrl}/tasker/account-plan?checkout=cancelled`,
            subscription_data: {
                trial_period_days: existingSub ? 0 : (settings.trialDays || 30),
                metadata: {
                    tasker_id,
                    subscriber_type: subscriber_type || 'tasker',
                    plan,
                    billing_period: period || 'monthly',
                },
            },
            metadata: { tasker_id, plan, billing_period: period || 'monthly' },
        });

        return res.status(200).json({ status_code: 200, url: session.url });
    } catch (error) {
        console.error(error);
        return sendError(res, 500, error.message || 'Unable to create Stripe checkout session');
    }
};

// POST /subscription/stripe/webhook  (raw body required — registered in app.js)
exports.stripeWebhook = async function (req, res) {
    const settings = await Setting.findOne({}).catch(() => null);
    let stripe;
    try { stripe = getStripe(settings); } catch (e) { return res.status(500).end(); }

    const sig     = req.headers['stripe-signature'];
    const secret  = process.env.STRIPE_WEBHOOK_SECRET;
    let event;

    try {
        event = secret
            ? stripe.webhooks.constructEvent(req.body, sig, secret)
            : JSON.parse(req.body.toString());
    } catch (err) {
        console.error('Stripe webhook signature error:', err.message);
        return res.status(400).json({ error: err.message });
    }

    const obj = event.data && event.data.object ? event.data.object : {};

    try {
        switch (event.type) {
            case 'checkout.session.completed': {
                const { tasker_id, plan, billing_period, subscriber_type } = obj.metadata || {};
                if (!tasker_id || !obj.subscription) break;

                const stripeSub = await stripe.subscriptions.retrieve(obj.subscription);
                const statusMap = { trialing: 'trialing', active: 'active', past_due: 'past_due', canceled: 'cancelled' };
                const subStatus = statusMap[stripeSub.status] || 'active';
                const priceItem = stripeSub.items && stripeSub.items.data && stripeSub.items.data[0];

                await Subscription.findOneAndUpdate(
                    { subscriber_id: tasker_id },
                    {
                        subscriber_id:           tasker_id,
                        subscriber_type:         subscriber_type || 'tasker',
                        plan:                    plan || 'basic',
                        status:                  subStatus,
                        billing_period:          billing_period || 'monthly',
                        provider:                'stripe',
                        provider_customer_id:    obj.customer,
                        provider_subscription_id: obj.subscription,
                        price_amount:            priceItem ? priceItem.price.unit_amount / 100 : 0,
                        currency:                (stripeSub.currency || 'usd').toUpperCase(),
                        trial_end:               stripeSub.trial_end ? new Date(stripeSub.trial_end * 1000) : null,
                        current_period_start:    new Date(stripeSub.current_period_start * 1000),
                        current_period_end:      new Date(stripeSub.current_period_end * 1000),
                        cancel_at_period_end:    stripeSub.cancel_at_period_end || false,
                    },
                    { upsert: true, new: true }
                );

                await User.updateOne({ userId: tasker_id }, { plan: plan || 'basic', planUpdatedAt: new Date() });
                break;
            }

            case 'invoice.paid': {
                const subId = obj.subscription;
                if (!subId) break;
                const stripeSub = await stripe.subscriptions.retrieve(subId);
                const updated = await Subscription.findOneAndUpdate(
                    { provider_subscription_id: subId },
                    {
                        status:               'active',
                        current_period_start: new Date(stripeSub.current_period_start * 1000),
                        current_period_end:   new Date(stripeSub.current_period_end * 1000),
                        cancel_at_period_end: stripeSub.cancel_at_period_end || false,
                    },
                    { new: true }
                );
                if (updated) {
                    await User.updateOne({ userId: updated.subscriber_id }, { plan: updated.plan, planUpdatedAt: new Date() });
                }
                break;
            }

            case 'invoice.payment_failed': {
                await Subscription.findOneAndUpdate(
                    { provider_subscription_id: obj.subscription },
                    { status: 'past_due' }
                );
                break;
            }

            case 'customer.subscription.deleted': {
                const deleted = await Subscription.findOneAndUpdate(
                    { provider_subscription_id: obj.id },
                    { status: 'cancelled', cancelled_at: new Date(), cancel_at_period_end: false },
                    { new: true }
                );
                if (deleted) {
                    await User.updateOne({ userId: deleted.subscriber_id }, { plan: 'basic', planUpdatedAt: new Date() });
                }
                break;
            }

            case 'customer.subscription.updated': {
                const statusMap = { trialing: 'trialing', active: 'active', past_due: 'past_due', canceled: 'cancelled' };
                await Subscription.findOneAndUpdate(
                    { provider_subscription_id: obj.id },
                    {
                        status:               statusMap[obj.status] || obj.status,
                        cancel_at_period_end: obj.cancel_at_period_end || false,
                        current_period_start: new Date(obj.current_period_start * 1000),
                        current_period_end:   new Date(obj.current_period_end * 1000),
                    }
                );
                break;
            }

            default:
                break;
        }
    } catch (err) {
        console.error('Stripe webhook handler error:', err);
    }

    return res.json({ received: true });
};

// POST /subscription/checkout/paypal
exports.createPaypalSubscription = async function (req, res) {
    try {
        const { plan, period, tasker_id } = req.body;
        if (!plan || !tasker_id) return sendError(res, 400, 'plan and tasker_id required');

        const settings = await Setting.findOne({});
        const planId = getPaypalPlanId(settings, plan, period || 'monthly');
        if (!planId) return sendError(res, 400, `PayPal plan not configured for ${plan}/${period || 'monthly'}. Set it in Admin → Pricing.`);

        const token = await getPaypalToken(settings);
        const user  = await User.findOne({ userId: tasker_id }).select('email name').lean();

        const webUrl = process.env.WEB_URL || 'http://localhost:3001';
        const { data } = await axios.post(
            `${paypalBase(settings)}/v1/billing/subscriptions`,
            {
                plan_id:   planId,
                custom_id: tasker_id,
                subscriber: user ? { name: { given_name: (user.name || '').split(' ')[0] || '' }, email_address: user.email || '' } : undefined,
                application_context: {
                    brand_name:  'LexOne',
                    user_action: 'SUBSCRIBE_NOW',
                    return_url:  `${webUrl}/tasker/account-plan?checkout=success&provider=paypal`,
                    cancel_url:  `${webUrl}/tasker/account-plan?checkout=cancelled`,
                },
            },
            { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
        );

        const approvalLink = data.links && data.links.find((l) => l.rel === 'approve');
        if (!approvalLink) return sendError(res, 500, 'PayPal did not return an approval URL');

        await Subscription.findOneAndUpdate(
            { subscriber_id: tasker_id, provider: 'paypal', provider_subscription_id: null },
            {
                subscriber_id:           tasker_id,
                subscriber_type:         'tasker',
                plan,
                status:                  'trialing',
                billing_period:          period || 'monthly',
                provider:                'paypal',
                provider_subscription_id: data.id,
                provider_plan_id:         planId,
            },
            { upsert: true, new: true }
        );

        return res.status(200).json({ status_code: 200, url: approvalLink.href, paypal_subscription_id: data.id });
    } catch (error) {
        console.error(error);
        return sendError(res, 500, error.message || 'Unable to create PayPal subscription');
    }
};

// POST /subscription/paypal/webhook
exports.paypalWebhook = async function (req, res) {
    try {
        const event       = req.body || {};
        const eventType   = event.event_type;
        const resource    = event.resource || {};
        const customId    = resource.custom_id || (resource.subscriber && resource.custom_id);
        const subId       = resource.id;

        switch (eventType) {
            case 'BILLING.SUBSCRIPTION.ACTIVATED': {
                const updated = await Subscription.findOneAndUpdate(
                    { provider_subscription_id: subId },
                    {
                        status:               'active',
                        current_period_start: resource.billing_info && resource.billing_info.last_payment ? new Date(resource.billing_info.last_payment.time) : new Date(),
                        current_period_end:   resource.billing_info && resource.billing_info.next_billing_time ? new Date(resource.billing_info.next_billing_time) : null,
                    },
                    { new: true }
                );
                if (updated) {
                    await User.updateOne({ userId: updated.subscriber_id }, { plan: updated.plan, planUpdatedAt: new Date() });
                }
                break;
            }

            case 'BILLING.SUBSCRIPTION.CANCELLED':
            case 'BILLING.SUBSCRIPTION.EXPIRED': {
                const sub = await Subscription.findOneAndUpdate(
                    { provider_subscription_id: subId },
                    { status: 'cancelled', cancelled_at: new Date() },
                    { new: true }
                );
                if (sub) {
                    await User.updateOne({ userId: sub.subscriber_id }, { plan: 'basic', planUpdatedAt: new Date() });
                }
                break;
            }

            case 'PAYMENT.SALE.COMPLETED': {
                const billingAgreementId = resource.billing_agreement_id || subId;
                await Subscription.findOneAndUpdate(
                    { provider_subscription_id: billingAgreementId },
                    {
                        status: 'active',
                        current_period_start: resource.create_time ? new Date(resource.create_time) : new Date(),
                    }
                );
                break;
            }

            default:
                break;
        }

        return res.json({ received: true });
    } catch (error) {
        console.error('PayPal webhook error:', error);
        return res.json({ received: true });
    }
};

// POST /subscription/cancel
exports.cancelSubscription = async function (req, res) {
    try {
        const { tasker_id } = req.body;
        if (!tasker_id) return sendError(res, 400, 'tasker_id required');

        const sub = await Subscription.findOne({
            subscriber_id: tasker_id,
            status: { $in: ['active', 'trialing'] },
        });
        if (!sub) return sendError(res, 404, 'No active subscription found');

        if (sub.provider === 'stripe' && sub.provider_subscription_id) {
            try {
                const settings = await Setting.findOne({});
                const stripe = getStripe(settings);
                await stripe.subscriptions.update(sub.provider_subscription_id, { cancel_at_period_end: true });
            } catch (e) {
                console.error('Stripe cancel error:', e.message);
            }
        }

        if (sub.provider === 'paypal' && sub.provider_subscription_id) {
            try {
                const settings = await Setting.findOne({});
                const token = await getPaypalToken(settings);
                await axios.post(
                    `${paypalBase(settings)}/v1/billing/subscriptions/${sub.provider_subscription_id}/cancel`,
                    { reason: 'Cancelled by subscriber' },
                    { headers: { Authorization: `Bearer ${token}` } }
                );
            } catch (e) {
                console.error('PayPal cancel error:', e.message);
            }
        }

        const updated = await Subscription.findOneAndUpdate(
            { _id: sub._id },
            { cancel_at_period_end: true },
            { new: true }
        );

        return res.status(200).json({ status_code: 200, subscription: serializeSubscription(updated) });
    } catch (error) {
        console.error(error);
        return sendError(res, 500, 'Unable to cancel subscription');
    }
};

// GET /admin/subscriptions
exports.adminListSubscriptions = async function (req, res) {
    try {
        const filter = {};
        if (req.query.status) filter.status = req.query.status;
        if (req.query.plan)   filter.plan   = req.query.plan;
        if (req.query.provider) filter.provider = req.query.provider;

        const subs = await Subscription.find(filter).sort({ created_at: -1 }).limit(200).lean();

        const subscriberIds = [...new Set(subs.map((s) => s.subscriber_id))];
        const users = await User.find({ userId: { $in: subscriberIds } }).select('userId name email').lean();
        const userMap = {};
        users.forEach((u) => { userMap[u.userId] = u; });

        const enriched = subs.map((s) => ({
            ...serializeSubscription(s),
            user_name:  userMap[s.subscriber_id] ? userMap[s.subscriber_id].name  : null,
            user_email: userMap[s.subscriber_id] ? userMap[s.subscriber_id].email : null,
        }));

        return res.status(200).json({ status_code: 200, subscriptions: enriched });
    } catch (error) {
        console.error(error);
        return res.status(200).json({ status_code: 500, message: 'Unable to load subscriptions' });
    }
};

// POST /admin/subscriptions/:subscriber_id/override
exports.adminOverrideSubscription = async function (req, res) {
    try {
        const { subscriber_id } = req.params;
        const { plan, status, billing_period } = req.body;

        const updateSub = {};
        if (status) updateSub.status = status;
        if (plan)   updateSub.plan   = plan;
        if (billing_period) updateSub.billing_period = billing_period;

        let sub = await Subscription.findOneAndUpdate(
            { subscriber_id },
            { $set: updateSub },
            { new: true, upsert: false }
        );

        if (!sub) {
            sub = await Subscription.create({
                subscriber_id,
                subscriber_type: 'tasker',
                plan:    plan || 'basic',
                status:  status || 'active',
                billing_period: billing_period || 'monthly',
                provider: 'manual',
            });
        }

        if (plan) {
            await User.updateOne({ userId: subscriber_id }, { plan, planUpdatedAt: new Date() });
        }

        return res.status(200).json({ status_code: 200, subscription: serializeSubscription(sub) });
    } catch (error) {
        console.error(error);
        return res.status(200).json({ status_code: 500, message: 'Unable to override subscription' });
    }
};
