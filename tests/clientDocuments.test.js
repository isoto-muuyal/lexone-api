// Run: node --test tests/clientDocuments.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const s3Path = require.resolve('../src/utils/s3');
const s3Calls = [];
require.cache[s3Path] = { id: s3Path, filename: s3Path, loaded: true, exports: {
    upload: async (key) => { s3Calls.push(['upload', key]); },
    getSignedDownloadUrl: async (key) => `https://signed.test/${key}`,
    deleteObject: async (key) => { s3Calls.push(['delete', key]); },
} };

const ClientDocument = require('../src/models/clientDocumentModel');
const Case = require('../src/models/caseModel');
const User = require('../src/models/userModel');
const docs = require('../src/controllers/web/clientDocumentController');
const appConfig = require('../src/controllers/web/appConfigController');

const ID = '665f1c2b9a1e4b0012345678';

function query(value) {
    const q = Promise.resolve(value);
    q.sort = () => q;
    q.limit = () => q;
    q.select = () => q;
    q.lean = () => q;
    return q;
}
function res() { return { body: null, status() { return this; }, json(b) { this.body = b; return this; } }; }

let lastFilter;
beforeEach(() => { lastFilter = null; s3Calls.length = 0; });

test('upload stores the file under the client prefix', async () => {
    ClientDocument.countDocuments = async () => 0;
    ClientDocument.create = async (doc) => ({ ...doc, _id: ID, created_at: new Date() });
    const r = res();
    await docs.create({ client: { id: 'client-1' }, file: { originalname: 'ine.pdf', mimetype: 'application/pdf', size: 10, buffer: Buffer.from('x') } }, r);
    assert.equal(r.body.status_code, 200);
    assert.match(s3Calls[0][1], /^clients\/client-1\/\d+_[\w-]+\.pdf$/);
    assert.equal(r.body.document.file_name, 'ine.pdf');
});

test('upload without an accepted file is rejected', async () => {
    const r = res();
    await docs.create({ client: { id: 'client-1' } }, r);
    assert.equal(r.body.status_code, 400);
});

test('download only finds the caller\'s own document', async () => {
    ClientDocument.findOne = (filter) => { lastFilter = filter; return query(null); };
    const r = res();
    await docs.download({ client: { id: 'client-1' }, params: { document_id: ID } }, r);
    assert.equal(lastFilter.user_id, 'client-1');
    assert.equal(r.body.status_code, 404);
});

test('shared list only includes documents marked shared in the client\'s cases', async () => {
    Case.find = (filter) => { lastFilter = filter; return query([{ _id: 'c1', tasker_id: 'l1', reference_id: 'EXP-1', documents: [
        { _id: 'd1', file_name: 'demanda.pdf', shared_with_client: true, date: new Date('2026-12-01') },
        { _id: 'd2', file_name: 'notas-internas.pdf', shared_with_client: false, date: new Date('2026-12-02') },
    ] }]); };
    User.find = () => query([{ userId: 'l1', name: 'Lic. Ana' }]);
    const items = await docs._sharedDocuments('client-1');
    assert.equal(lastFilter.client_user_id, 'client-1');
    assert.deepEqual(items.map((i) => i.file_name), ['demanda.pdf']);
    assert.equal(items[0].lawyer_name, 'Lic. Ana');
});

test('shared download refuses documents not shared', async () => {
    Case.findOne = async () => ({ documents: { id: () => ({ shared_with_client: false, storage: 's3' }) } });
    const r = res();
    await docs.downloadShared({ client: { id: 'client-1' }, params: { case_id: ID, doc_id: 'd2' } }, r);
    assert.equal(r.body.status_code, 404);
});

test('certification link accepts only http(s) URLs', () => {
    assert.equal(appConfig._cleanUrl('https://www.cedulaprofesional.sep.gob.mx/'), 'https://www.cedulaprofesional.sep.gob.mx/');
    assert.equal(appConfig._cleanUrl(''), '');
    assert.equal(appConfig._cleanUrl('javascript:alert(1)'), null);
    assert.equal(appConfig._cleanUrl('not a url'), null);
});

test('admin can set both login links; invalid links are refused', async () => {
    const Setting = require('../src/models/settingModel');
    let saved = null;
    Setting.updateOne = async (filter, update) => { saved = update.$set; };
    Setting.findOne = () => query({ certificationUrl: 'https://cert.test/', constanciaUrl: 'https://sep.test/' });
    const ok = res();
    await appConfig.adminUpdate({ body: { constancia_url: 'https://sep.test/' } }, ok);
    assert.deepEqual(saved, { constanciaUrl: 'https://sep.test/' });
    assert.equal(ok.body.constancia_url, 'https://sep.test/');
    const bad = res();
    await appConfig.adminUpdate({ body: { constancia_url: 'ftp://x' } }, bad);
    assert.equal(bad.body.status_code, 400);
});
