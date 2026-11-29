const Subscription = require('../../models/subscriptionModel');
const User = require('../../models/userModel');
const Setting = require('../../models/settingModel');
const paypal = require('../../utils/paypal');

// Subscribers: lawyers (tasker) and law offices (despacho). The subscriber always comes from
// the JWT (req.subscriber, set by authMiddleware.subscriberJwt). See Subscriptions.md.

/** Plans each role can buy, and where their price / provider ids live in Settings. */
const PLAN_CATALOG = {
    tasker: {
        basic: { priceField: 'basicPlanPrice', paypalField: 'paypalBasicMonthlyPlanId', stripeFields: { monthly: 'stripeBasicMonthlyPriceId', annual: 'stripeBasicAnnualPriceId' } },
        pro: { priceField: 'proPlanPrice', paypalField: 'paypalProMonthlyPlanId', stripeFields: { monthly: 'stripeProMonthlyPriceId', annual: 'stripeProAnnualPriceId' } },
    },
    despacho: {
        despacho: { priceField: 'despachoPlanPrice', paypalField: 'paypalDespachoMonthlyPlanId', stripeFields: { monthly: 'stripeDespahoMonthlyPriceId' } },
    },
};

const LIVE_STATUSES = ['trialing', 'active', 'past_due'];

const RETURN_PATHS = {
    tasker: '/tasker/account-plan',
    despacho: '/despacho/subscription',
};

function sendError(res, code, message) {
    return res.status(200).json({ status_code: code, message });
}

function webUrl() {
    return process.env.WEB_URL || 'https://lex-one.online';
}

function catalogEntry(role, plan) {
    const plans = PLAN_CATALOG[role] || {};
    return Object.prototype.hasOwnProperty.call(plans, plan) ? plans[plan] : null;
}

/** User.plan granted while a subscription is live (despacho offices get Pro features). */
function userPlanFor(role, plan) {
    return role === 'despacho' ? 'pro' : plan;
}

function getStripe(settings) {
    const key = process.env.STRIPE_SECRET_KEY || (settings && settings.stripePrivateKey);
    if (!key) throw new Error('Stripe secret key not configured');
    return require('stripe')(key);
}

function serializeSubscription(sub) {
    if (!sub) return null;
    return {
        subscription_id: String(sub._id),
        subscriber_id: sub.subscriber_id,
        subscriber_type: sub.subscriber_type,
        plan: sub.plan,
        status: sub.status,
        billing_period: sub.billing_period,
        price_amount: sub.price_amount,
        currency: sub.currency,
        provider: sub.provider,
        trial_end: sub.trial_end,
        current_period_start: sub.current_period_start,
        current_period_end: sub.current_period_end,
        cancel_at_period_end: sub.cancel_at_period_end,
        cancelled_at: sub.cancelled_at,
        seats_included: sub.seats_included,
        created_at: sub.created_at,
    };
}

/** Plans the subscriber's role can buy, with price and which providers are ready. */
function availablePlans(settings, role) {
    const s = settings || {};
    const paypalReady = paypal.isConfigured(s);
    return Object.keys(PLAN_CATALOG[role] || {}).map((key) => {
        const entry = PLAN_CATALOG[role][key];
        return {
            plan: key,
            price: s[entry.priceField] || '0',
            currency: s.currencyCode || 'USD',
            paypal_available: paypalReady && Boolean(s[entry.paypalField]),
            stripe_available: Boolean(s[entry.stripeFields.monthly]),
        };
    });
}

/** Stops billing at the provider. Errors are logged, not thrown (local state still updates). */
async function cancelAtProvider(settings, sub, reason) {
    if (!sub.provider_subscription_id) return;
    try {
        if (sub.provider === 'paypal') {
            await paypal.cancelSubscription(settings, sub.provider_subscription_id, reason);
        } else if (sub.provider === 'stripe') {
            await getStripe(settings).subscriptions.cancel(sub.provider_subscription_id);
        }
    } catch (error) {
        console.error(`Unable to cancel ${sub.provider} subscription ${sub.provider_subscription_id}:`, error.message);
    }
}

/**
 * Copies a PayPal subscription's state into our record and updates User.plan.
 * When it becomes active, any other live subscription of the same subscriber is cancelled
 * (plan change), so nobody is billed twice.
 */
async function applyPaypalState(settings, record, ppSub) {
    const status = paypal.mapStatus(ppSub.status);
    const billing = ppSub.billing_info || {};
    const lastPayment = billing.last_payment || {};
    const update = {
        status,
        current_period_start: lastPayment.time ? new Date(lastPayment.time) : (record.current_period_start || (status === 'active' ? new Date() : null)),
        current_period_end: billing.next_billing_time ? new Date(billing.next_billing_time) : record.current_period_end,
    };
    if (lastPayment.amount && lastPayment.amount.value) {
        update.price_amount = Number(lastPayment.amount.value);
        update.currency = lastPayment.amount.currency_code || record.currency;
    }

    // PayPal cancels immediately; the subscriber keeps access until the paid period ends.
    if (status === 'cancelled' && update.current_period_end && update.current_period_end > new Date()) {
        update.status = 'active';
        update.cancel_at_period_end = true;
        update.cancelled_at = record.cancelled_at || new Date();
    } else if (status === 'cancelled' || status === 'expired') {
        update.cancelled_at = record.cancelled_at || new Date();
    }

    const updated = await Subscription.findOneAndUpdate({ _id: record._id }, { $set: update }, { new: true });

    if (updated.status === 'active' && record.status !== 'active') {
        const others = await Subscription.find({
            subscriber_id: updated.subscriber_id,
            _id: { $ne: updated._id },
            status: { $in: LIVE_STATUSES },
        });
        for (const other of others) {
            await cancelAtProvider(settings, other, 'Replaced by a new plan');
            await Subscription.updateOne({ _id: other._id }, { $set: { status: 'cancelled', cancelled_at: new Date(), cancel_at_period_end: false } });
        }
    }

    if (updated.status === 'active' || updated.status === 'past_due') {
        await User.updateOne(
            { userId: updated.subscriber_id },
            { plan: userPlanFor(updated.subscriber_type, updated.plan), planUpdatedAt: new Date() }
        );
    } else if (updated.status === 'cancelled' || updated.status === 'expired') {
        await User.updateOne({ userId: updated.subscriber_id }, { plan: 'basic', planUpdatedAt: new Date() });
    }
    return updated;
}

// GET /subscription/me
exports.getMySubscription = async function (req, res) {
    try {
        const { id, role } = req.subscriber;
        const [sub, user, settings] = await Promise.all([
            Subscription.findOne({ subscriber_id: id, status: { $in: LIVE_STATUSES } }).sort({ created_at: -1 }),
            User.findOne({ userId: id }).select('plan trialEndsAt').lean(),
            Setting.findOne({}).lean(),
        ]);

        return res.status(200).json({
            status_code: 200,
            subscriber_type: role,
            subscription: serializeSubscription(sub),
            plan: user ? user.plan : null,
            trial_ends_at: user ? user.trialEndsAt : null,
            plans: availablePlans(settings, role),
        });
    } catch (error) {
        console.error(error);
        return sendError(res, 500, 'Unable to load subscription');
    }
};

// POST /subscription/checkout/stripe  { plan, period }
exports.createStripeCheckout = async function (req, res) {
    try {
        const { id, role } = req.subscriber;
        const { plan } = req.body;
        const period = req.body.period || 'monthly';
        const entry = catalogEntry(role, plan);
        if (!entry) return sendError(res, 400, 'Invalid plan');

        const settings = await Setting.findOne({});
        const priceId = entry.stripeFields[period] ? settings[entry.stripeFields[period]] : null;
        if (!priceId) return sendError(res, 400, `Stripe price not configured for ${plan}/${period}. Set it in Admin → Pricing.`);

        const stripe = getStripe(settings);
        const user = await User.findOne({ userId: id }).select('email name stripeCustomerId').lean();
        if (!user) return sendError(res, 404, 'User not found');

        let customerId = user.stripeCustomerId;
        if (!customerId) {
            const customer = await stripe.customers.create({
                email: user.email,
                name: user.name,
                metadata: { tasker_id: id, subscriber_type: role },
            });
            customerId = customer.id;
            await User.updateOne({ userId: id }, { stripeCustomerId: customerId });
        }

        const existingSub = await Subscription.findOne({ subscriber_id: id, status: { $in: ['active', 'trialing'] } });
        const returnUrl = `${webUrl()}${RETURN_PATHS[role]}`;
        const session = await stripe.checkout.sessions.create({
            customer: customerId,
            mode: 'subscription',
            line_items: [{ price: priceId, quantity: 1 }],
            success_url: `${returnUrl}?checkout=success&provider=stripe`,
            cancel_url: `${returnUrl}?checkout=cancelled`,
            subscription_data: {
                trial_period_days: existingSub ? 0 : (settings.trialDays || 30),
                metadata: { tasker_id: id, subscriber_type: role, plan, billing_period: period },
            },
            metadata: { tasker_id: id, subscriber_type: role, plan, billing_period: period },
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

    const sig = req.headers['stripe-signature'];
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) {
        console.error('Stripe webhook rejected: STRIPE_WEBHOOK_SECRET not set');
        return res.status(400).json({ error: 'Webhook secret not configured' });
    }
    let event;
    try {
        event = stripe.webhooks.constructEvent(req.body, sig, secret);
    } catch (err) {
        console.error('Stripe webhook signature error:', err.message);
        return res.status(400).json({ error: err.message });
    }

    const obj = event.data && event.data.object ? event.data.object : {};
    const statusMap = { trialing: 'trialing', active: 'active', past_due: 'past_due', canceled: 'cancelled' };

    try {
        switch (event.type) {
            case 'checkout.session.completed': {
                const { tasker_id, plan, billing_period, subscriber_type } = obj.metadata || {};
                if (!tasker_id || !obj.subscription) break;
                const role = subscriber_type === 'despacho' ? 'despacho' : 'tasker';

                const stripeSub = await stripe.subscriptions.retrieve(obj.subscription);
                const priceItem = stripeSub.items && stripeSub.items.data && stripeSub.items.data[0];

                await Subscription.findOneAndUpdate(
                    { subscriber_id: tasker_id, provider: 'stripe', provider_subscription_id: obj.subscription },
                    {
                        subscriber_id: tasker_id,
                        subscriber_type: role,
                        plan: plan || (role === 'despacho' ? 'despacho' : 'basic'),
                        status: statusMap[stripeSub.status] || 'active',
                        billing_period: billing_period || 'monthly',
                        provider: 'stripe',
                        provider_customer_id: obj.customer,
                        provider_subscription_id: obj.subscription,
                        price_amount: priceItem ? priceItem.price.unit_amount / 100 : 0,
                        currency: (stripeSub.currency || 'usd').toUpperCase(),
                        trial_end: stripeSub.trial_end ? new Date(stripeSub.trial_end * 1000) : null,
                        current_period_start: new Date(stripeSub.current_period_start * 1000),
                        current_period_end: new Date(stripeSub.current_period_end * 1000),
                        cancel_at_period_end: stripeSub.cancel_at_period_end || false,
                    },
                    { upsert: true, new: true }
                );

                await User.updateOne({ userId: tasker_id }, { plan: userPlanFor(role, plan || 'basic'), planUpdatedAt: new Date() });
                break;
            }

            case 'invoice.paid': {
                const subId = obj.subscription;
                if (!subId) break;
                const stripeSub = await stripe.subscriptions.retrieve(subId);
                const updated = await Subscription.findOneAndUpdate(
                    { provider_subscription_id: subId },
                    {
                        status: 'active',
                        current_period_start: new Date(stripeSub.current_period_start * 1000),
                        current_period_end: new Date(stripeSub.current_period_end * 1000),
                        cancel_at_period_end: stripeSub.cancel_at_period_end || false,
                    },
                    { new: true }
                );
                if (updated) {
                    await User.updateOne({ userId: updated.subscriber_id }, { plan: userPlanFor(updated.subscriber_type, updated.plan), planUpdatedAt: new Date() });
                }
                break;
            }

            case 'invoice.payment_failed':
                await Subscription.findOneAndUpdate({ provider_subscription_id: obj.subscription }, { status: 'past_due' });
                break;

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

            case 'customer.subscription.updated':
                await Subscription.findOneAndUpdate(
                    { provider_subscription_id: obj.id },
                    {
                        status: statusMap[obj.status] || obj.status,
                        cancel_at_period_end: obj.cancel_at_period_end || false,
                        current_period_start: new Date(obj.current_period_start * 1000),
                        current_period_end: new Date(obj.current_period_end * 1000),
                    }
                );
                break;

            default:
                break;
        }
    } catch (err) {
        console.error('Stripe webhook handler error:', err);
        return res.status(500).json({ error: 'Webhook handler failed' });
    }

    return res.json({ received: true });
};

// POST /subscription/checkout/paypal  { plan }
// Returns the PayPal approval URL. The subscription stays "pending" until PayPal activates it.
exports.createPaypalSubscription = async function (req, res) {
    try {
        const { id, role } = req.subscriber;
        const { plan } = req.body;
        const entry = catalogEntry(role, plan);
        if (!entry) return sendError(res, 400, 'Invalid plan');

        const settings = await Setting.findOne({});
        if (!paypal.isConfigured(settings)) return sendError(res, 503, 'PayPal is not configured yet');
        const planId = settings[entry.paypalField];
        if (!planId) return sendError(res, 503, `PayPal plan not configured for ${plan}. Run scripts/paypalSetup.js or set it in Admin → Pricing.`);

        const user = await User.findOne({ userId: id }).select('email name').lean();
        const returnUrl = `${webUrl()}${RETURN_PATHS[role]}`;
        const payload = {
            plan_id: planId,
            custom_id: id,
            application_context: {
                brand_name: 'LexOne',
                user_action: 'SUBSCRIBE_NOW',
                shipping_preference: 'NO_SHIPPING',
                return_url: `${returnUrl}?checkout=success&provider=paypal`,
                cancel_url: `${returnUrl}?checkout=cancelled`,
            },
        };
        if (user && user.email) {
            payload.subscriber = { email_address: user.email };
            const givenName = (user.name || '').trim().split(' ')[0];
            if (givenName) payload.subscriber.name = { given_name: givenName };
        }

        const data = await paypal.createSubscription(settings, payload);
        const approvalLink = (data.links || []).find((l) => l.rel === 'approve');
        if (!approvalLink) return sendError(res, 502, 'PayPal did not return an approval URL');

        await Subscription.create({
            subscriber_id: id,
            subscriber_type: role,
            plan,
            status: 'pending',
            billing_period: 'monthly',
            price_amount: Number(settings[entry.priceField] || 0),
            currency: settings.currencyCode || 'USD',
            provider: 'paypal',
            provider_subscription_id: data.id,
            provider_plan_id: planId,
        });

        return res.status(200).json({ status_code: 200, url: approvalLink.href, paypal_subscription_id: data.id });
    } catch (error) {
        console.error('PayPal checkout error:', error.response ? JSON.stringify(error.response.data) : error.message);
        return sendError(res, 500, 'Unable to start PayPal checkout');
    }
};

// POST /subscription/paypal/confirm  { subscription_id }
// Called by the web page PayPal returns to. Reads the real state from PayPal, so the plan
// is activated even if the webhook is late.
exports.confirmPaypalSubscription = async function (req, res) {
    try {
        const { id } = req.subscriber;
        const subscriptionId = String(req.body.subscription_id || '');
        if (!subscriptionId) return sendError(res, 400, 'subscription_id required');

        const record = await Subscription.findOne({ provider: 'paypal', provider_subscription_id: subscriptionId, subscriber_id: id });
        if (!record) return sendError(res, 404, 'Subscription not found');

        const settings = await Setting.findOne({});
        const ppSub = await paypal.getSubscription(settings, subscriptionId);
        if (ppSub.custom_id !== id || (record.provider_plan_id && ppSub.plan_id !== record.provider_plan_id)) {
            return sendError(res, 403, 'Subscription does not belong to this account');
        }

        const updated = await applyPaypalState(settings, record, ppSub);
        return res.status(200).json({ status_code: 200, subscription: serializeSubscription(updated) });
    } catch (error) {
        console.error('PayPal confirm error:', error.response ? JSON.stringify(error.response.data) : error.message);
        return sendError(res, 500, 'Unable to confirm PayPal subscription');
    }
};

// POST /subscription/paypal/webhook  (no auth; verified with PayPal)
exports.paypalWebhook = async function (req, res) {
    const event = req.body || {};
    let settings;
    try {
        settings = await Setting.findOne({});
    } catch (error) {
        return res.status(500).json({ error: 'Settings unavailable' });
    }

    const verified = await paypal.verifyWebhook(settings, req.headers, event);
    if (!verified) {
        console.error('PayPal webhook rejected: signature not verified', event.id || '');
        return res.status(400).json({ error: 'Invalid webhook signature' });
    }

    try {
        const resource = event.resource || {};
        let subscriptionId = null;
        if ((event.event_type || '').startsWith('BILLING.SUBSCRIPTION.')) subscriptionId = resource.id;
        if (event.event_type === 'PAYMENT.SALE.COMPLETED') subscriptionId = resource.billing_agreement_id;

        if (subscriptionId) {
            const record = await Subscription.findOne({ provider: 'paypal', provider_subscription_id: subscriptionId });
            if (record) {
                // Always read the current state from PayPal rather than trusting event order.
                const ppSub = await paypal.getSubscription(settings, subscriptionId);
                if (ppSub.custom_id === record.subscriber_id) {
                    await applyPaypalState(settings, record, ppSub);
                }
            }
        }
        return res.json({ received: true });
    } catch (error) {
        console.error('PayPal webhook error:', error.message);
        return res.status(500).json({ error: 'Webhook handler failed' }); // PayPal retries
    }
};

// POST /subscription/cancel
exports.cancelSubscription = async function (req, res) {
    try {
        const { id } = req.subscriber;
        const sub = await Subscription.findOne({ subscriber_id: id, status: { $in: LIVE_STATUSES } }).sort({ created_at: -1 });
        if (!sub) return sendError(res, 404, 'No active subscription found');

        const settings = await Setting.findOne({});
        if (sub.provider === 'stripe' && sub.provider_subscription_id) {
            try {
                await getStripe(settings).subscriptions.update(sub.provider_subscription_id, { cancel_at_period_end: true });
            } catch (e) {
                console.error('Stripe cancel error:', e.message);
                return sendError(res, 502, 'Unable to cancel with Stripe. Try again later.');
            }
        }
        if (sub.provider === 'paypal' && sub.provider_subscription_id) {
            try {
                await paypal.cancelSubscription(settings, sub.provider_subscription_id, 'Cancelled by subscriber');
            } catch (e) {
                console.error('PayPal cancel error:', e.message);
                return sendError(res, 502, 'Unable to cancel with PayPal. Try again later.');
            }
        }

        const updated = await Subscription.findOneAndUpdate(
            { _id: sub._id },
            { cancel_at_period_end: true, cancelled_at: new Date() },
            { new: true }
        );
        return res.status(200).json({ status_code: 200, subscription: serializeSubscription(updated) });
    } catch (error) {
        console.error(error);
        return sendError(res, 500, 'Unable to cancel subscription');
    }
};

/** Ends subscriptions whose paid period is over after a cancel. Run by jobs/subscriptionExpiry.js. */
exports.expireEndedSubscriptions = async function (now) {
    const ended = await Subscription.find({
        cancel_at_period_end: true,
        status: { $in: LIVE_STATUSES },
        current_period_end: { $ne: null, $lte: now || new Date() },
    });
    for (const sub of ended) {
        await Subscription.updateOne({ _id: sub._id }, { $set: { status: 'expired', cancel_at_period_end: false } });
        const stillLive = await Subscription.exists({ subscriber_id: sub.subscriber_id, _id: { $ne: sub._id }, status: { $in: LIVE_STATUSES } });
        if (!stillLive) {
            await User.updateOne({ userId: sub.subscriber_id }, { plan: 'basic', planUpdatedAt: new Date() });
        }
    }
    return ended.length;
};

// GET /admin/subscriptions
exports.adminListSubscriptions = async function (req, res) {
    try {
        const filter = {};
        if (req.query.status) filter.status = String(req.query.status);
        if (req.query.plan) filter.plan = String(req.query.plan);
        if (req.query.provider) filter.provider = String(req.query.provider);

        const subs = await Subscription.find(filter).sort({ created_at: -1 }).limit(200).lean();
        const subscriberIds = [...new Set(subs.map((s) => s.subscriber_id))];
        const users = await User.find({ userId: { $in: subscriberIds } }).select('userId name email').lean();
        const userMap = {};
        users.forEach((u) => { userMap[u.userId] = u; });

        const enriched = subs.map((s) => ({
            ...serializeSubscription(s),
            user_name: userMap[s.subscriber_id] ? userMap[s.subscriber_id].name : null,
            user_email: userMap[s.subscriber_id] ? userMap[s.subscriber_id].email : null,
        }));
        return res.status(200).json({ status_code: 200, subscriptions: enriched });
    } catch (error) {
        console.error(error);
        return sendError(res, 500, 'Unable to load subscriptions');
    }
};

// POST /admin/subscriptions/:subscriber_id/override
exports.adminOverrideSubscription = async function (req, res) {
    try {
        const { subscriber_id } = req.params;
        const { plan, status, billing_period } = req.body;

        const updateSub = {};
        if (status) updateSub.status = status;
        if (plan) updateSub.plan = plan;
        if (billing_period) updateSub.billing_period = billing_period;

        let sub = await Subscription.findOneAndUpdate({ subscriber_id }, { $set: updateSub }, { new: true, upsert: false, sort: { created_at: -1 } });
        if (!sub) {
            const user = await User.findOne({ userId: subscriber_id }).select('role').lean();
            sub = await Subscription.create({
                subscriber_id,
                subscriber_type: user && user.role === 'despacho' ? 'despacho' : 'tasker',
                plan: plan || 'basic',
                status: status || 'active',
                billing_period: billing_period || 'monthly',
                provider: 'manual',
            });
        }

        if (plan) {
            await User.updateOne({ userId: subscriber_id }, { plan: userPlanFor(sub.subscriber_type, plan), planUpdatedAt: new Date() });
        }
        return res.status(200).json({ status_code: 200, subscription: serializeSubscription(sub) });
    } catch (error) {
        console.error(error);
        return sendError(res, 500, 'Unable to override subscription');
    }
};

// Exposed for tests.
exports._availablePlans = availablePlans;
exports._applyPaypalState = applyPaypalState;
exports._catalogEntry = catalogEntry;
