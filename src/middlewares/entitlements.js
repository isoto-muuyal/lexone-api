/**
 * Per-endpoint subscription entitlements (paywall / caps) for lawyers.
 *
 * Every endpoint has an entry in src/config/entitlements.json:
 *   "METHOD /full/path": { "feature": "tasker.appointments", "allowed": true,
 *                          "plans": ["pro"], "cap": 10 }
 *   - allowed: true  -> open to everyone (current default for all endpoints).
 *   - allowed: false -> lawyer must have an active trial/subscription; if `plans`
 *                       is set, only those plans. Otherwise 402.
 *   - cap:           optional numeric limit, exposed as req.entitlement.cap for
 *                    the controller to enforce (feature-specific counting).
 *
 * The decision is exposed on every request/response:
 *   - req.entitlement = { feature, authorized, cap }
 *   - header  X-Feature-Access: allowed | denied
 *   - JSON object responses get `authorized: true|false` (unless already present).
 *
 * Regenerate the registry after adding routes: node scripts/generateEntitlements.js
 * See ../../../Paywall.md
 */
const registry = require('../config/entitlements.json');
const subscriptionGate = require('./subscriptionGate');

const DEFAULT_RULE = { feature: 'unregistered', allowed: true };

function exposeDecision(req, res, rule, authorized) {
    req.entitlement = { feature: rule.feature, authorized, cap: rule.cap ?? null };
    res.setHeader('X-Feature-Access', authorized ? 'allowed' : 'denied');
    const originalJson = res.json.bind(res);
    res.json = (body) => {
        if (body && typeof body === 'object' && !Array.isArray(body) && body.authorized === undefined) {
            body.authorized = authorized;
        }
        return originalJson(body);
    };
}

function entitlementFor(key, rule) {
    return async function checkEntitlement(req, res, next) {
        if (rule.allowed !== false) {
            exposeDecision(req, res, rule, true);
            return next();
        }
        const tasker_id = subscriptionGate.resolveTaskerId(req);
        if (!tasker_id) {
            exposeDecision(req, res, rule, true);
            return next();
        }
        try {
            const result = await subscriptionGate.evaluateSubscription(tasker_id, rule.plans);
            exposeDecision(req, res, rule, result.ok);
            if (!result.ok) {
                return res.status(200).json({
                    status_code: result.status_code,
                    message: res.__ ? res.__(result.message) : result.message,
                    feature: rule.feature,
                });
            }
            return next();
        } catch (err) {
            // Fail open on infrastructure errors so a DB hiccup does not lock lawyers out.
            console.error(`entitlement check failed for ${key}:`, err);
            exposeDecision(req, res, rule, true);
            return next();
        }
    };
}

/**
 * Prepends the entitlement check to every route registered on `router`
 * (including sub-routers mounted at "/"). Call after all routes are defined.
 * Returns the keys of routes missing from the registry (they default to allowed).
 */
function applyEntitlements(router, prefix, rules = registry) {
    const missing = [];
    const walk = (stack) => {
        for (const layer of stack) {
            if (layer.route) {
                for (const method of Object.keys(layer.route.methods)) {
                    const key = `${method.toUpperCase()} ${prefix}${layer.route.path}`;
                    const rule = rules[key] || DEFAULT_RULE;
                    if (!rules[key]) missing.push(key);
                    const check = entitlementFor(key, rule);
                    // Build a Layer like the route's own so Express runs it first.
                    const first = layer.route.stack[0];
                    const Layer = first.constructor;
                    const checkLayer = new Layer('/', {}, check);
                    checkLayer.method = method;
                    layer.route.stack.unshift(checkLayer);
                }
            } else if (layer.name === 'router' && layer.handle && layer.handle.stack) {
                walk(layer.handle.stack);
            }
        }
    };
    walk(router.stack);
    if (missing.length > 0) {
        console.warn(`entitlements: ${missing.length} route(s) not in entitlements.json (allowed by default). Run scripts/generateEntitlements.js`, missing);
    }
    return missing;
}

module.exports = { applyEntitlements, entitlementFor };
