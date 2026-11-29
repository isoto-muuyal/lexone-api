const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/auth');
const subscriptionController = require('../controllers/web/subscriptionController');

// Lawyer (tasker) and law office (despacho). Subscriber comes from the token. See Subscriptions.md.
router.get('/subscription/me', authMiddleware.subscriberJwt, subscriptionController.getMySubscription);
router.post('/subscription/checkout/stripe', authMiddleware.subscriberJwt, subscriptionController.createStripeCheckout);
router.post('/subscription/checkout/paypal', authMiddleware.subscriberJwt, subscriptionController.createPaypalSubscription);
router.post('/subscription/paypal/confirm', authMiddleware.subscriberJwt, subscriptionController.confirmPaypalSubscription);
router.post('/subscription/cancel', authMiddleware.subscriberJwt, subscriptionController.cancelSubscription);

// Webhooks: no JWT. Stripe is verified with STRIPE_WEBHOOK_SECRET (raw body set in app.js),
// PayPal with the verify-webhook-signature API (PAYPAL_WEBHOOK_ID).
router.post('/subscription/stripe/webhook', subscriptionController.stripeWebhook);
router.post('/subscription/paypal/webhook', subscriptionController.paypalWebhook);

// Admin
router.get('/admin/subscriptions', authMiddleware.adminJwt, subscriptionController.adminListSubscriptions);
router.post('/admin/subscriptions/:subscriber_id/override', authMiddleware.adminJwt, subscriptionController.adminOverrideSubscription);

module.exports = router;
