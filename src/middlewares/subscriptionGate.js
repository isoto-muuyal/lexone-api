const Subscription = require('../models/subscriptionModel');
const User = require('../models/userModel');

/**
 * Middleware that blocks access when a tasker's subscription has lapsed.
 * Attach to any route that requires an active plan.
 * tasker_id is resolved from req.params, req.body, or req.query.
 */
module.exports = async function requireActiveSubscription(req, res, next) {
    const tasker_id = req.params.tasker_id || req.body.tasker_id || req.query.tasker_id;

    if (!tasker_id) return next();

    try {
        const user = await User.findOne({ userId: tasker_id, role: 'tasker' })
            .select('plan trialEndsAt status').lean();

        if (!user) return next();

        // Frozen or deleted accounts
        if (user.status === 2) {
            return res.status(200).json({ status_code: 403, message: 'Account is not active.' });
        }

        // Still in free trial
        if (user.plan === 'trial') {
            const now = new Date();
            if (!user.trialEndsAt || user.trialEndsAt > now) return next();

            return res.status(200).json({
                status_code: 402,
                message: 'Trial expired. Please subscribe to continue.',
            });
        }

        // Paid plan — check subscription record
        const sub = await Subscription.findOne({
            subscriber_id: tasker_id,
            status: { $in: ['active', 'trialing', 'past_due'] },
        }).lean();

        if (!sub) {
            return res.status(200).json({
                status_code: 402,
                message: 'Active subscription required.',
            });
        }

        // past_due gets a grace period until period end
        if (sub.status === 'past_due' && sub.current_period_end && sub.current_period_end < new Date()) {
            return res.status(200).json({
                status_code: 402,
                message: 'Subscription payment is overdue. Please update your payment method.',
            });
        }

        return next();
    } catch (err) {
        console.error('subscriptionGate error:', err);
        return next();
    }
};
