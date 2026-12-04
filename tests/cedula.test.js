// Run: node --test tests/cedula.test.js
const buffer = require('buffer');
if (!buffer.SlowBuffer) buffer.SlowBuffer = buffer.Buffer; // see socialAuth.test.js

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const User = require('../src/models/userModel');
const cedulaUtil = require('../src/utils/cedula');
const cedulaController = require('../src/controllers/web/cedulaController');

const SEP_RECORD = {
    numero: '12345678',
    nombre: 'JESICA JEANETTE',
    primerApellido: 'MENEZ',
    segundoApellido: 'MATIAS',
    profesion: 'LICENCIATURA EN DERECHO',
    institucion: 'UNIVERSIDAD AUTÓNOMA DEL ESTADO DE MORELOS',
    anioRegistro: 2021,
    tipo: 'C1',
};

// Minimal one-page PDF with a text layer.
function makePdf(lines) {
    const content = ['BT', '/F1 12 Tf', '14 TL', '50 750 Td']
        .concat(lines.map((l) => `(${l.replace(/[()\\]/g, '')}) Tj T*`))
        .concat(['ET'])
        .join('\n');
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [];
    objects.forEach((body, i) => {
        offsets.push(Buffer.byteLength(pdf, 'latin1'));
        pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    offsets.forEach((o) => { pdf += `${String(o).padStart(10, '0')} 00000 n \n`; });
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(pdf, 'latin1');
}

const ELECTRONIC_PDF = makePdf([
    'Numero de Cedula Profesional',
    '12345678',
    'Clave Unica de Registro de Poblacion',
    'MEMJ800724MDFRRD00',
    'Libro Foja Numero Tipo',
    'Estados Unidos Mexicanos',
]);
const SCANNED_PDF = makePdf([]);

let usedCedulas;
let lookupResult;
let lookupCalls;

beforeEach(() => {
    usedCedulas = new Set();
    lookupCalls = 0;
    lookupResult = { found: true, cedula: { ...SEP_RECORD }, fuente: 'SEP - Registro Nacional de Profesionistas', consultadoEn: '2026-12-04T02:50:23Z' };
    User.findOne = async (filter) => (usedCedulas.has(filter['cedula.numero']) ? { userId: 'someone' } : null);
    cedulaUtil.lookupCedula = async () => { lookupCalls += 1; if (lookupResult instanceof Error) throw lookupResult; return lookupResult; };
    delete process.env.S3_BUCKET_NAME;
    delete process.env.CEDULA_ALLOWED_PROFESSIONS;
    delete process.env.CEDULA_VERIFICATION_REQUIRED;
    process.env.CEDULA_TOKEN_SECRET = 'test-secret';
    cedulaController._resetRateLimit();
});

function mockRes() {
    const res = { body: null, __: (s) => s, status() { return this; }, json(b) { this.body = b; return this; } };
    return res;
}

async function verify(fields, file = ELECTRONIC_PDF) {
    const res = mockRes();
    const req = { body: fields, file: file ? { buffer: file, originalname: 'cedula.pdf' } : undefined };
    await cedulaController.verify(req, res);
    return res.body;
}

// ---------- utils ----------

test('reads the cédula number from a PDF text layer', async () => {
    const text = await cedulaUtil.extractPdfText(ELECTRONIC_PDF);
    assert.deepEqual(cedulaUtil.extractCedulaNumbers(text), ['12345678']);
});

test('a PDF without text yields no number', async () => {
    const text = await cedulaUtil.extractPdfText(SCANNED_PDF);
    assert.deepEqual(cedulaUtil.extractCedulaNumbers(text), []);
});

test('extracts the number next to the label on the plastic card text', () => {
    assert.deepEqual(cedulaUtil.extractCedulaNumbers('DGP SECRETARÍA DE EDUCACIÓN PÚBLICA CÉDULA PROFESIONAL 1234567 ALVAREZ'), ['1234567']);
});

test('falls back to a standalone 7-8 digit number, ignoring the CURP', () => {
    assert.deepEqual(cedulaUtil.extractCedulaNumbers('MEMJ800724MDFRRD00 expedida 87654321 en 2015'), ['87654321']);
});

test('names match ignoring accents, case, order and particles', () => {
    assert.equal(cedulaUtil.namesMatch('Jésica Jeanette Ménez Matías', SEP_RECORD), true);
    assert.equal(cedulaUtil.namesMatch('jesica menez', SEP_RECORD), true);
    assert.equal(cedulaUtil.namesMatch('Jeanette Menez Matias', SEP_RECORD), true);
    assert.equal(cedulaUtil.namesMatch('Menez Matias Jesica', SEP_RECORD), true);
});

test('names do not match a different person', () => {
    assert.equal(cedulaUtil.namesMatch('Jesica Matias', SEP_RECORD), false); // first surname missing
    assert.equal(cedulaUtil.namesMatch('Menez Matias', SEP_RECORD), false); // no given name
    assert.equal(cedulaUtil.namesMatch('Jesica Perez Menez', SEP_RECORD), false); // extra surname
    assert.equal(cedulaUtil.namesMatch('', SEP_RECORD), false);
});

test('only law degrees are accepted unless configured', () => {
    assert.equal(cedulaUtil.isAllowedProfession('LICENCIATURA EN DERECHO'), true);
    assert.equal(cedulaUtil.isAllowedProfession('LICENCIADO EN CIENCIAS JURÍDICAS'), true);
    assert.equal(cedulaUtil.isAllowedProfession('LICENCIATURA EN COMUNICACIÓN HUMANA'), false);
    process.env.CEDULA_ALLOWED_PROFESSIONS = '*';
    assert.equal(cedulaUtil.isAllowedProfession('LICENCIATURA EN COMUNICACIÓN HUMANA'), true);
});

test('verification tokens cannot be forged', () => {
    const token = cedulaUtil.signVerificationToken({ name: 'x', cedula: SEP_RECORD });
    assert.equal(cedulaUtil.readVerificationToken(token).cedula.numero, '12345678');
    assert.equal(cedulaUtil.readVerificationToken(token.slice(0, -2) + 'xx'), null);
    assert.equal(cedulaUtil.readVerificationToken(undefined), null);
});

// ---------- POST /cedula/verify ----------

test('verifies a cédula and returns a token', async () => {
    const body = await verify({ name: 'Jesica Jeanette Menez Matias' });
    assert.equal(body.status_code, 200);
    assert.equal(body.cedula.numero, '12345678');
    assert.equal(body.cedula.nombre_completo, 'JESICA JEANETTE MENEZ MATIAS');
    assert.ok(body.verification_token);
});

test('rejects a name that does not match', async () => {
    const body = await verify({ name: 'Maria Lopez' });
    assert.equal(body.status_code, 409);
    assert.equal(body.error_code, 'CEDULA_NAME_MISMATCH');
    assert.equal(body.verification_token, undefined);
});

test('asks for the number when the PDF has no text', async () => {
    const body = await verify({ name: 'Jesica Menez' }, SCANNED_PDF);
    assert.equal(body.error_code, 'CEDULA_NUMBER_NOT_FOUND');
    assert.equal(lookupCalls, 0);
    const typed = await verify({ name: 'Jesica Menez', cedula_number: '12345678' }, SCANNED_PDF);
    assert.equal(typed.status_code, 200);
});

test('rejects a typed number that differs from the PDF', async () => {
    const body = await verify({ name: 'Jesica Menez', cedula_number: '99999999' });
    assert.equal(body.error_code, 'CEDULA_NUMBER_MISMATCH');
});

test('reports cédulas missing from SEP and service errors', async () => {
    lookupResult = { found: false };
    assert.equal((await verify({ name: 'Jesica Menez' })).error_code, 'CEDULA_NOT_FOUND');
    lookupResult = new Error('timeout');
    assert.equal((await verify({ name: 'Jesica Menez' })).error_code, 'CEDULA_SERVICE_UNAVAILABLE');
});

test('rejects non-law professions and cédulas already in use', async () => {
    lookupResult.cedula.profesion = 'LICENCIATURA EN COMUNICACIÓN HUMANA';
    assert.equal((await verify({ name: 'Jesica Menez' })).error_code, 'CEDULA_NOT_LAW_PROFESSION');
    usedCedulas.add('12345678');
    assert.equal((await verify({ name: 'Jesica Menez' })).error_code, 'CEDULA_ALREADY_REGISTERED');
});

test('rejects files that are not PDFs and missing params', async () => {
    assert.equal((await verify({ name: 'Jesica Menez' }, Buffer.from('not a pdf'))).error_code, 'CEDULA_FILE_INVALID');
    assert.equal((await verify({ name: 'Jesica Menez' }, null)).error_code, 'INVALID_PARAMS');
});

// ---------- sign-up gate ----------

test('sign-up requires a valid token for the same person', async () => {
    const { verification_token: token } = await verify({ name: 'Jesica Menez' });

    let res = mockRes();
    assert.equal(await cedulaController.requireCedula({}, res, undefined, 'Jesica Menez'), null);
    assert.equal(res.body.error_code, 'CEDULA_REQUIRED');

    res = mockRes();
    assert.equal(await cedulaController.requireCedula({}, res, token, 'Otra Persona'), null);
    assert.equal(res.body.error_code, 'CEDULA_NAME_MISMATCH');

    res = mockRes();
    const cedula = await cedulaController.requireCedula({}, res, token, 'Jesica Jeanette Menez');
    assert.equal(cedula.numero, '12345678');
    assert.equal(cedula.profesion, 'LICENCIATURA EN DERECHO');
    assert.ok(cedula.verifiedAt instanceof Date);

    usedCedulas.add('12345678');
    res = mockRes();
    assert.equal(await cedulaController.requireCedula({}, res, token, 'Jesica Menez'), null);
    assert.equal(res.body.error_code, 'CEDULA_ALREADY_REGISTERED');
});

test('verification can be switched off for older app builds', async () => {
    process.env.CEDULA_VERIFICATION_REQUIRED = 'false';
    const res = mockRes();
    assert.equal(await cedulaController.requireCedula({}, res, undefined, 'Jesica Menez'), undefined);
    assert.equal(res.body, null);
});

test('rate limit stops repeated attempts from one address', () => {
    const req = { headers: { 'x-forwarded-for': '1.1.1.1, 10.0.0.5' }, ip: '172.17.0.1' };
    let passed = 0;
    for (let i = 0; i < 12; i++) cedulaController.rateLimit(req, mockRes(), () => { passed += 1; });
    assert.equal(passed, 10);
    cedulaController.rateLimit({ headers: {}, ip: '172.17.0.2' }, mockRes(), () => { passed += 1; });
    assert.equal(passed, 11);
});
