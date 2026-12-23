// Excel-import: bestand lezen in de browser (xlsx/csv), rijen herkennen met AI, foto's koppelen aan wijnen zonder foto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';
import { numbersIn, sanitizeImportRow, MAX_IMPORT_ROWS } from '../src/importer.js';
import { readXlsx, readSpreadsheet, parseCsv, decodeCsv, guessHeaderRow, tableFrom, excelSerialToIso, SpreadsheetError } from '../../web/js/spreadsheet.js';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const IMG = 'data:image/jpeg;base64,' + Buffer.from('nep-jpeg').toString('base64');

function mockAi(answer) {
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    if (!String(url).includes('api.anthropic.com')) throw new Error('onverwacht netwerk: ' + url);
    const body = JSON.parse(opts.body);
    seen.push(body);
    return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(typeof answer === 'function' ? answer(body) : answer) }], stop_reason: 'end_turn' }), { headers: { 'Content-Type': 'application/json' } });
  };
  return seen;
}

async function setup() {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-' + 'a'.repeat(40), AI_PROVIDER: 'anthropic' });
  const tije = await seedUser(env, { name: 'Tije' });
  return { env, tije };
}

const COLUMNS = ['Wijn', 'Jaar', 'Aantal', 'Prijs', 'Plek'];
const ROWS = [
  { row: 2, cells: ['Bodegas Muga Reserva', '2019', '6', '€ 24,50', 'Rek A'] },
  { row: 3, cells: ['Totaal', '', '6', '', ''] },
];

// ---- server: rijen herkennen ------------------------------------------------------------------

test('import herkennen: alleen ingelogd, maximaal 25 rijen, geen lege aanvraag', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  mockAi({ rows: [] });
  assert.equal((await call(worker, env, '/api/import/recognize', { method: 'POST', body: { columns: COLUMNS, rows: ROWS } })).status, 401);
  assert.equal((await call(worker, env, '/api/import/recognize', { method: 'POST', token: tije.token, body: { columns: COLUMNS, rows: [] } })).status, 400);
  const many = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => ({ row: i + 2, cells: ['x'] }));
  assert.equal((await call(worker, env, '/api/import/recognize', { method: 'POST', token: tije.token, body: { columns: COLUMNS, rows: many } })).status, 400);
  const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE 'ai:%'").first();
  assert.equal(used.n, 0, 'een geweigerde aanvraag telt niet als AI-actie');
});

test('import herkennen: AI splitst wijnhuis en naam, tussenregels vallen weg, verzonnen getallen worden geschrapt', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  const seen = mockAi({ rows: [
    { row: 2, producer: 'Bodegas Muga', name: 'Reserva', vintage: 2019, type: 'rood', country: 'Spanje', region: 'Rioja', grapes: ['Tempranillo'], quantity: 6, price: 24.5, location: 'Rek A', drink_from: 2024, drink_until: 2034, confidence: 0.92 },
    { row: 3, skip: true, skip_reason: 'Totaalregel' },
  ] });
  const r = await call(worker, env, '/api/import/recognize', { method: 'POST', token: tije.token, body: { sheet: 'Kelder', columns: COLUMNS, rows: ROWS } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.rows.length, 2);
  const [muga, total] = r.json.rows;
  assert.equal(muga.row, 2);
  assert.equal(muga.producer, 'Bodegas Muga');
  assert.equal(muga.name, 'Reserva');
  assert.equal(muga.vintage, 2019);
  assert.equal(muga.quantity, 6);
  assert.equal(muga.price, 24.5);
  assert.equal(muga.location, 'Rek A');
  assert.equal(muga.skip, false);
  assert.equal(total.skip, true);
  assert.equal(total.skip_reason, 'Totaalregel');
  // De AI kreeg de cellen met kolomnamen en de rijnummers.
  const prompt = seen[0].messages[0].content;
  assert.match(prompt, /"Wijn":"Bodegas Muga Reserva"/);
  assert.match(prompt, /"row":2/);
  assert.match(prompt, /Werkblad: Kelder/);
  assert.equal(seen[0].model, 'claude-sonnet-5-6');
  const log = await env.DB.prepare("SELECT details FROM activity WHERE action = 'ai.import_recognize'").first();
  assert.deepEqual(JSON.parse(log.details), { rows: 2, wines: 1 });
});

test('import herkennen: aantal, prijs en jaargang die niet in de rij staan worden weggegooid; rij zonder antwoord = niet herkend', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  mockAi({ rows: [{ row: 2, producer: 'Muga', name: 'Reserva', vintage: 2018, quantity: 12, price: 30, type: 'rood', confidence: 'hoog', grapes: 'Tempranillo' }] });
  const r = await call(worker, env, '/api/import/recognize', { method: 'POST', token: tije.token, body: { columns: COLUMNS, rows: ROWS } });
  assert.equal(r.status, 200, r.text);
  const [muga, missing] = r.json.rows;
  assert.equal(muga.vintage, null);
  assert.equal(muga.quantity, null);
  assert.equal(muga.price, null);
  assert.equal(muga.confidence, null);
  assert.deepEqual(muga.grapes, []);
  assert.equal(missing.skip, true);
  assert.equal(missing.skip_reason, 'Niet herkend');
});

test('numbersIn en sanitizeImportRow: Nederlandse en Engelse notatie, lange of vreemde AI-waarden zonder fout', () => {
  const n = numbersIn({ a: '€ 1.234,56', b: '12.50', c: '6x', d: '2019-03-01' });
  for (const v of [1234.56, 12.5, 6, 2019, 3, 1]) assert.ok(n.has(v), `${v} gevonden`);
  assert.ok(!n.has(50), 'losse decimalen tellen niet als getal');
  const row = sanitizeImportRow({ name: 'x'.repeat(500), producer: 12, type: 'blauw', purchase_date: 'gisteren', volume_ml: 'magnum', quantity: '6' }, { a: '6' });
  assert.equal(row.name.length, 200);
  assert.equal(row.producer, '12');
  assert.equal(row.type, 'rood');
  assert.equal(row.purchase_date, null);
  assert.equal(row.volume_ml, 750);
  assert.equal(row.quantity, 6);
  assert.equal(sanitizeImportRow({ name: '' }, {}).skip, true);
});

test('geïmporteerde wijn via POST /api/wines: label te controleren, flessen met prijs en plek, dubbel = bijboeken', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  const body = { name: 'Reserva', producer: 'Bodegas Muga', vintage: 2019, type: 'rood', quantity: 6, needs_check: true, bottle: { price: 24.5, location: 'Rek A', size_ml: 750 } };
  const first = await call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.wine.needs_check, true);
  const again = await call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body: { ...body, quantity: 2 } });
  assert.equal(again.status, 409);
  const merged = await call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body: { ...body, quantity: 2, merge_into: again.json.duplicate.id } });
  assert.equal(merged.status, 200, merged.text);
  const n = await env.DB.prepare("SELECT COUNT(*) AS n, MIN(price) AS p, MIN(location) AS l FROM bottles WHERE status = 'in_cellar'").first();
  assert.deepEqual({ ...n }, { n: 8, p: 24.5, l: 'Rek A' });
});

// ---- server: foto's koppelen ------------------------------------------------------------------

async function uploadPhoto(env, user, byte = 7) {
  const r = await call(worker, env, '/api/photos', { method: 'POST', token: user.token, body: new Uint8Array(300).fill(byte).buffer, headers: { 'Content-Type': 'image/jpeg' } });
  assert.equal(r.status, 201, r.text);
  return r.json.key;
}

async function photoSetup() {
  const { env, tije } = await setup();
  const mk = async (body) => (await call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body: { type: 'rood', quantity: 1, ...body } })).json.wine;
  const muga = await mk({ name: 'Reserva', producer: 'Bodegas Muga', vintage: 2019, needs_check: true });
  const alta = await mk({ name: 'Viña Ardanza', producer: 'La Rioja Alta', vintage: 2016 });
  const withPhoto = await mk({ name: 'Met foto', producer: 'X', label_image_key: await uploadPhoto(env, tije, 1) });
  const drunk = await mk({ name: 'Op', producer: 'Y', quantity: 1, consumed: { reason: 'consumed' } });
  return { env, tije, muga, alta, withPhoto, drunk };
}

test('foto koppelen: kandidaten zijn wijnen in de kelder zonder foto, te controleren eerst', async (t) => {
  const { env, tije, muga, alta } = await photoSetup();
  t.after(() => env.DB.raw.close());
  assert.equal((await call(worker, env, '/api/import/photo-candidates')).status, 401);
  const r = await call(worker, env, '/api/import/photo-candidates', { token: tije.token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.wines.map((w) => w.id), [muga.id, alta.id]);
});

test('foto koppelen: AI kiest uit de genummerde lijst; ongeldig nummer = geen match; daarna bevestigen', async (t) => {
  const { env, tije, muga, alta } = await photoSetup();
  t.after(() => env.DB.raw.close());
  let answer = { read: { producer: 'La Rioja Alta', name: 'Viña Ardanza', vintage: 2016 }, match: 2, confidence: 0.93, reason: 'Wijnhuis, naam en jaargang komen overeen.' };
  const seen = mockAi(() => answer);
  let r = await call(worker, env, '/api/import/match-photo', { method: 'POST', token: tije.token, body: { image: IMG } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.match.id, alta.id);
  assert.equal(r.json.confidence, 0.93);
  assert.equal(r.json.read.vintage, 2016);
  const list = seen[0].messages[0].content.find((c) => c.type === 'text').text;
  assert.equal(seen[0].messages[0].content.filter((c) => c.type === 'image').length, 1);
  assert.match(list, /1\. Bodegas Muga · Reserva · 2019/);
  assert.match(list, /2\. La Rioja Alta · Viña Ardanza · 2016/);
  assert.doesNotMatch(list, /Met foto|Op ·/);

  answer = { match: 99, confidence: 0.9 };
  r = await call(worker, env, '/api/import/match-photo', { method: 'POST', token: tije.token, body: { image: IMG } });
  assert.equal(r.json.match, null);
  assert.equal(r.json.confidence, 0);

  assert.equal((await call(worker, env, '/api/import/match-photo', { method: 'POST', token: tije.token, body: { image: 'https://x/y.jpg' } })).status, 400);

  // Bevestigen: foto bij de wijn; daarna is die wijn geen kandidaat meer.
  const front = await uploadPhoto(env, tije, 2);
  const back = await uploadPhoto(env, tije, 3);
  assert.equal((await call(worker, env, `/api/wines/${alta.id}/photos`, { method: 'POST', token: tije.token, body: { label_image_key: 'labels/nep.jpg' } })).status, 400);
  assert.equal((await call(worker, env, `/api/wines/${alta.id}/photos`, { method: 'POST', token: tije.token, body: { back_image_key: back } })).status, 400);
  assert.equal((await call(worker, env, '/api/wines/bestaat-niet/photos', { method: 'POST', token: tije.token, body: { label_image_key: front } })).status, 404);
  r = await call(worker, env, `/api/wines/${alta.id}/photos`, { method: 'POST', token: tije.token, body: { label_image_key: front, back_image_key: back } });
  assert.equal(r.status, 200, r.text);
  const w = await env.DB.prepare('SELECT label_image_key, back_image_key, name, producer FROM wines WHERE id = ?').bind(alta.id).first();
  assert.deepEqual({ ...w }, { label_image_key: front, back_image_key: back, name: 'Viña Ardanza', producer: 'La Rioja Alta' });
  const c = await call(worker, env, '/api/import/photo-candidates', { token: tije.token });
  assert.deepEqual(c.json.wines.map((x) => x.id), [muga.id]);
  assert.ok(await env.DB.prepare("SELECT 1 FROM activity WHERE action = 'wine.photo_linked' AND entity_id = ?").bind(alta.id).first());
});

test('foto koppelen: geen kandidaten = 409 zonder AI-actie', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  mockAi({ match: null });
  const r = await call(worker, env, '/api/import/match-photo', { method: 'POST', token: tije.token, body: { image: IMG } });
  assert.equal(r.status, 409);
  const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE 'ai:%'").first();
  assert.equal(used.n, 0);
});

// ---- browser: spreadsheet lezen ---------------------------------------------------------------

// Minimale zip-schrijver voor de test (deflate, zoals Excel).
function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name);
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(Buffer.byteLength(text), 22); local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(Buffer.byteLength(text), 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data); centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const buf = Buffer.concat([...locals, cd, end]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

const XLSX = {
  'xl/workbook.xml': '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Kelder &amp; co" sheetId="1" r:id="rId1"/><sheet name="Leeg" sheetId="2" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Mijn wijnlijst</t></si><si><t>Wijn</t></si><si><t>Jaar</t></si><si><t>Aantal</t></si><si><t>Prijs</t></si><si><t>Gekocht</t></si><si><r><t>Ch</t></r><r><t xml:space="preserve">âteau Margaux</t></r><rPh><t>x</t></rPh></si></sst>',
  'xl/styles.xml': '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="d-m-yyyy"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="2"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c></row>'
    + '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" t="s"><v>2</v></c><c r="C3" t="s"><v>3</v></c><c r="D3" t="s"><v>4</v></c><c r="E3" t="s"><v>5</v></c></row>'
    + '<row r="4"><c r="A4" t="s"><v>6</v></c><c r="B4"><v>2015</v></c><c r="C4"><v>3</v></c><c r="D4" s="2"><v>412.10000000000002</v></c><c r="E4" s="1"><v>45383</v></c></row>'
    + '<row r="5"><c r="A5" t="inlineStr"><is><t>Barolo &lt;Riserva&gt;</t></is></c><c r="C5"><v>1</v></c><c r="F5" t="str"><v>extra</v></c></row>'
    + '<row r="6"/>'
    + '</sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData/></worksheet>',
};

test('xlsx lezen: gedeelde teksten, opgemaakte tekst, inline tekst, datums, getallen, lege cellen en meerdere werkbladen', async () => {
  const sheets = await readXlsx(zip(XLSX));
  assert.deepEqual(sheets.map((s) => s.name), ['Kelder & co', 'Leeg']);
  const rows = sheets[0].rows;
  assert.deepEqual(rows[0], ['Mijn wijnlijst']);
  assert.deepEqual(rows[1], []);
  assert.deepEqual(rows[2], ['Wijn', 'Jaar', 'Aantal', 'Prijs', 'Gekocht']);
  assert.deepEqual(rows[3], ['Château Margaux', '2015', '3', '412.1', '2024-04-01']);
  assert.deepEqual(rows[4], ['Barolo <Riserva>', '', '1', '', '', 'extra']);
  assert.equal(guessHeaderRow(rows), 2);
  const table = tableFrom(rows, 2);
  assert.deepEqual(table.columns, ['Wijn', 'Jaar', 'Aantal', 'Prijs', 'Gekocht', 'Kolom 6']);
  assert.deepEqual(table.rows.map((r) => r.row), [4, 5]);
  assert.equal(table.rows[0].cells[0], 'Château Margaux');
});

test('spreadsheet: oud .xls en kapotte bestanden geven een duidelijke melding; CSV met ; en aanhalingstekens', async () => {
  const file = (bytes, name) => ({ name, arrayBuffer: async () => new Uint8Array(bytes).buffer });
  await assert.rejects(readSpreadsheet(file([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0], 'kelder.xls')), /oud Excel-bestand/);
  await assert.rejects(readXlsx(new Uint8Array([1, 2, 3]).buffer), SpreadsheetError);
  const csv = 'Wijn;Jaar;Prijs\r\n"Muga; Reserva";2019;"24,50"\r\n"Zeg ""hoi""";;\n';
  const sheets = await readSpreadsheet(file(Buffer.from(csv), 'kelder.csv'));
  assert.deepEqual(sheets[0].rows, [['Wijn', 'Jaar', 'Prijs'], ['Muga; Reserva', '2019', '24,50'], ['Zeg "hoi"', '', '']]);
  assert.deepEqual(parseCsv('a,b\n1,2'), [['a', 'b'], ['1', '2']]);
  assert.equal(decodeCsv(Buffer.from([0x43, 0x68, 0xe2, 0x74, 0x65, 0x61, 0x75])), 'Château', 'Windows-1252 als terugval');
  const xlsx = await readSpreadsheet(file(Buffer.from(zip(XLSX)), 'kelder.xlsx'));
  assert.equal(xlsx.length, 2);
});

test('excelSerialToIso: 1900- en 1904-systeem', () => {
  assert.equal(excelSerialToIso(45383), '2024-04-01');
  assert.equal(excelSerialToIso(43921, true), '2024-04-01');
  assert.equal(excelSerialToIso(-5), null);
});
