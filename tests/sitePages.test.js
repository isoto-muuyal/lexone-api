// Run: node --test tests/sitePages.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const SitePage = require('../src/models/sitePageModel');
const controller = require('../src/controllers/web/sitePageController');

let stored;
let lastUpdate;
let deleted;

const lean = (value) => ({ lean: async () => value });

beforeEach(() => {
    stored = null;
    lastUpdate = null;
    deleted = null;
    SitePage.findOne = (filter) => lean(stored && stored.slug === filter.slug && stored.lang === filter.lang ? stored : null);
    SitePage.find = () => ({ sort: () => lean(stored ? [stored] : []) });
    SitePage.findOneAndUpdate = (filter, update) => {
        lastUpdate = { filter, update };
        stored = { ...filter, ...update.$set, updatedAt: new Date('2026-12-06T00:00:00Z') };
        return lean(stored);
    };
    SitePage.deleteOne = async (filter) => {
        deleted = filter;
        return { deletedCount: 1 };
    };
});

async function call(handler, { params = {}, query = {}, body = {}, adminId } = {}) {
    let response;
    const res = {
        status() { return this; },
        json(payload) { response = payload; return this; },
        __: (text) => text,
    };
    await handler({ params, query, body, adminId }, res);
    return response;
}

test('public page answers 404 when the page was never edited', async () => {
    const response = await call(controller.getPage, { params: { slug: 'privacy' }, query: { lang: 'es' } });
    assert.equal(response.status_code, 404);
    assert.equal(response.error_code, 'PAGE_NOT_CUSTOMIZED');
});

test('public page returns the edited text for the requested language', async () => {
    stored = { slug: 'about', lang: 'es', title: 'Nosotros', body: 'Texto', updatedAt: new Date() };
    const response = await call(controller.getPage, { params: { slug: 'about' }, query: { lang: 'es-MX' } });
    assert.equal(response.status_code, 200);
    assert.equal(response.page.title, 'Nosotros');
    assert.equal(response.page.lang, 'es');
});

test('unknown page or language is rejected', async () => {
    assert.equal((await call(controller.getPage, { params: { slug: 'secret' } })).error_code, 'INVALID_PAGE');
    assert.equal((await call(controller.getPage, { params: { slug: 'help' }, query: { lang: 'de' } })).error_code, 'INVALID_PAGE');
    assert.equal((await call(controller.adminSave, { params: { slug: 'help', lang: 'xx' }, body: { title: 'a', body: 'b' } })).error_code, 'INVALID_PAGE');
});

test('admin save trims text, normalizes line breaks and records the admin', async () => {
    const response = await call(controller.adminSave, {
        params: { slug: 'terms', lang: 'en' },
        body: { title: '  Terms  ', body: 'Line 1\r\nLine 2\r\n' },
        adminId: 'admin-1',
    });
    assert.equal(response.status_code, 200);
    assert.deepEqual(lastUpdate.filter, { slug: 'terms', lang: 'en' });
    assert.equal(lastUpdate.update.$set.title, 'Terms');
    assert.equal(lastUpdate.update.$set.body, 'Line 1\nLine 2');
    assert.equal(lastUpdate.update.$set.updatedBy, 'admin-1');
});

test('admin save requires title and text and enforces the size limit', async () => {
    const empty = await call(controller.adminSave, { params: { slug: 'help', lang: 'en' }, body: { title: 'Help', body: '   ' } });
    assert.equal(empty.error_code, 'PAGE_TEXT_REQUIRED');
    const tooLong = await call(controller.adminSave, {
        params: { slug: 'help', lang: 'en' },
        body: { title: 'Help', body: 'x'.repeat(SitePage.MAX_BODY_LENGTH + 1) },
    });
    assert.equal(tooLong.error_code, 'PAGE_TEXT_TOO_LONG');
    assert.equal(lastUpdate, null);
});

test('admin reset deletes only the selected page and language', async () => {
    const response = await call(controller.adminReset, { params: { slug: 'privacy', lang: 'fr' } });
    assert.equal(response.status_code, 200);
    assert.deepEqual(deleted, { slug: 'privacy', lang: 'fr' });
});

test('admin list returns edited pages with the supported slugs and languages', async () => {
    stored = { slug: 'help', lang: 'en', title: 'Help', body: 'x', updatedAt: new Date() };
    const response = await call(controller.adminList);
    assert.equal(response.status_code, 200);
    assert.deepEqual(response.slugs, ['privacy', 'terms', 'help', 'about']);
    assert.deepEqual(response.langs, ['en', 'es', 'fr']);
    assert.equal(response.pages.length, 1);
});
