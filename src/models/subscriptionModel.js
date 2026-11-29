const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const subscriptionSchema = new Schema({
    subscriber_id: { type: String, required: true, index: true },
    subscriber_type: { type: String, enum: ['tasker', 'despacho'], required: true },
    plan: { type: String, enum: ['basic', 'pro', 'despacho'], required: true },
    status: {
        type: String,
        enum: ['pending', 'trialing', 'active', 'past_due', 'cancelled', 'expired'], // pending = waiting for PayPal approval
        default: 'trialing',
        index: true,
    },
    billing_period: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    price_amount: { type: Number, default: 0 },
    currency: { type: String, default: 'USD' },
    provider: { type: String, enum: ['stripe', 'paypal', 'manual'], required: true },
    provider_customer_id: { type: String, default: null },
    provider_subscription_id: { type: String, default: null, index: true },
    provider_plan_id: { type: String, default: null },
    trial_end: { type: Date, default: null },
    current_period_start: { type: Date, default: null },
    current_period_end: { type: Date, default: null },
    cancel_at_period_end: { type: Boolean, default: false },
    cancelled_at: { type: Date, default: null },
    seats_included: { type: Number, default: 1 },
}, { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } });

module.exports = mongoose.model('Subscription', subscriptionSchema);
