#!/usr/bin/env node
/**
 * Builds/refreshes src/config/entitlements.json from the route files.
 *
 * Every endpoint gets an entry `"METHOD /full/path": { feature, allowed }`.
 * Existing entries are preserved (so manual edits to `allowed`, `plans`, `cap`
 * survive); new routes are added with `allowed: true`; removed routes are dropped.
 *
 * Usage: node scripts/generateEntitlements.js
 */
const fs = require('fs');
const path = require('path');

const ROUTES_DIR = path.join(__dirname, '..', 'src', 'routes');
const OUTPUT = path.join(__dirname, '..', 'src', 'config', 'entitlements.json');

// Route file -> mount prefix (see src/app.js and WebmainRoutev1.js router.use("/", ...)).
const ROUTE_FILES = {
    'mainRoutev1.js': '/api/v1',
    'WebmainRoutev1.js': '/web/api/v1',
    'calendar.js': '/web/api/v1',
    'clients.js': '/web/api/v1',
    'cases.js': '/web/api/v1',
    'subscriptions.js': '/web/api/v1',
    'clientPortal.js': '/web/api/v1',
    'notifications.js': '/web/api/v1',
    'consultations.js': '/web/api/v1',
    'clientDocuments.js': '/web/api/v1',
};

const ROUTE_PATTERN = /^\s*router\.(get|post|put|delete|patch)\(\s*["'`]([^"'`]+)["'`]/gm;

function featureFor(routePath) {
    const segments = routePath.split('/').filter((s) => s && !s.startsWith(':'));
    return segments.slice(0, 2).join('.') || 'root';
}

function collectRoutes() {
    const keys = [];
    for (const [file, prefix] of Object.entries(ROUTE_FILES)) {
        const source = fs.readFileSync(path.join(ROUTES_DIR, file), 'utf8');
        for (const match of source.matchAll(ROUTE_PATTERN)) {
            const routePath = match[2].startsWith('/') ? match[2] : `/${match[2]}`;
            keys.push({ key: `${match[1].toUpperCase()} ${prefix}${routePath}`, routePath });
        }
    }
    return keys;
}

function main() {
    const existing = fs.existsSync(OUTPUT) ? JSON.parse(fs.readFileSync(OUTPUT, 'utf8')) : {};
    const next = {};
    for (const { key, routePath } of collectRoutes()) {
        next[key] = existing[key] || { feature: featureFor(routePath), allowed: true };
    }
    fs.writeFileSync(OUTPUT, JSON.stringify(next, null, 2) + '\n');
    const added = Object.keys(next).filter((k) => !existing[k]).length;
    const removed = Object.keys(existing).filter((k) => !next[k]).length;
    console.log(`entitlements.json: ${Object.keys(next).length} endpoints (+${added} / -${removed})`);
}

if (require.main === module) {
    main();
}

module.exports = { collectRoutes, OUTPUT };
