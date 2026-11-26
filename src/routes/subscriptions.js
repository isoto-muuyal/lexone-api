const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/auth');
const subscriptionController = require('../controllers/web/subscriptionController');

// Tasker-facing
router.get('/subscription/me', authMiddleware.commonJwt, subscriptionController.getMySubscription);
router.post('/subscription/checkout/stripe', authMiddleware.commonJwt, subscriptionController.createStripeCheckout);
router.post('/subscription/checkout/paypal', authMiddleware.commonJwt, subscriptionController.createPaypalSubscription);
router.post('/subscription/cancel', authMiddleware.commonJwt, subscriptionController.cancelSubscription);

// Webhooks — no auth, raw body for Stripe is set in app.js
router.post('/subscription/stripe/webhook', subscriptionController.stripeWebhook);
router.post('/subscription/paypal/webhook', subscriptionController.paypalWebhook);

// Admin
router.get('/admin/subscriptions', authMiddleware.adminJwt, subscriptionController.adminListSubscriptions);
router.post('/admin/subscriptions/:subscriber_id/override', authMiddleware.adminJwt, subscriptionController.adminOverrideSubscription);

module.exports = router;
