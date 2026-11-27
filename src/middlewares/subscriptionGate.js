const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const Subscription = require('../models/subscriptionModel');
const User = require('../models/userModel');

const PUB_KEY = fs.readFileSync(path.join(__dirname, 'public.pem'), 'utf8');
const LAWYER_ROLES = ['tasker', 'despacho'];

/**
 * Decides whether a tasker (lawyer) currently has access to paid features.
 * Resolves to { ok: true } or { ok: false, status_code, message }.
 * Unknown users resolve to ok so non-lawyer requests are never blocked here.
 */
async function evaluateSubscription(tasker_id, allowedPlans) {
    const user = await User.findOne({ userId: tasker_id, role: { $in: LAWYER_ROLES } })
        .select('plan trialEndsAt status').lean();

    if (!user) return { ok: true };

    // Frozen or deleted accounts
    if (user.status === 2) {
        return { ok: false, status_code: 403, message: 'Account is not active.' };
    }

    // Still in free trial
    if (user.plan === 'trial') {
        if (!user.trialEndsAt || user.trialEndsAt > new Date()) return { ok: true };
        return { ok: false, status_code: 402, message: 'Trial expired. Please subscribe to continue.' };
    }

    // Paid plan — check subscription record
    const sub = await Subscription.findOne({
        subscriber_id: tasker_id,
        status: { $in: ['active', 'trialing', 'past_due'] },
    }).lean();

    if (!sub) {
        return { ok: false, status_code: 402, message: 'Active subscription required.' };
    }

    // past_due gets a grace period until period end
    if (sub.status === 'past_due' && sub.current_period_end && sub.current_period_end < new Date()) {
        return { ok: false, status_code: 402, message: 'Subscription payment is overdue. Please update your payment method.' };
    }

    // Feature limited to specific plans (e.g. ["pro"])
    if (Array.isArray(allowedPlans) && allowedPlans.length > 0 && !allowedPlans.includes(sub.plan)) {
        return { ok: false, status_code: 402, message: 'Your plan does not include this feature.' };
    }

    return { ok: true };
}

/**
 * Identifies the lawyer making the request. The verified JWT (same token on iOS,
 * Android and Web) takes precedence so a client cannot pass someone else's tasker_id;
 * params/body/query are only a fallback for routes without a lawyer token.
 * Returns null for clients, admins and anonymous requests (never paywalled).
 */
function resolveTaskerId(req) {
    const token = req.headers && req.headers.authorization;
    if (token) {
        try {
            const decoded = jwt.verify(token, PUB_KEY, { algorithms: ['RS256'] });
            return LAWYER_ROLES.includes(decoded.userRole) ? decoded.userId : null;
        } catch (err) {
            // Invalid/expired token: the route's own auth middleware will reject it.
        }
    }
    return (req.params && req.params.tasker_id)
        || (req.body && req.body.tasker_id)
        || (req.query && req.query.tasker_id)
        || null;
}

/**
 * Middleware that blocks access when a tasker's subscription has lapsed.
 * Attach to any route that requires an active plan.
 * tasker_id is resolved from req.params, req.body, or req.query.
 */
async function requireActiveSubscription(req, res, next) {
    const tasker_id = resolveTaskerId(req);
    if (!tasker_id) return next();

    try {
        const result = await evaluateSubscription(tasker_id);
        if (!result.ok) {
            return res.status(200).json({ status_code: result.status_code, message: result.message });
        }
        return next();
    } catch (err) {
        console.error('subscriptionGate error:', err);
        return next();
    }
}

module.exports = requireActiveSubscription;
module.exports.evaluateSubscription = evaluateSubscription;
module.exports.resolveTaskerId = resolveTaskerId;
