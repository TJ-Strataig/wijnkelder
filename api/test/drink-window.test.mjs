// Drinkvensters van de AI: niet opgerekt tot het lopende jaar, en nooit in een onmogelijke volgorde.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';
import { sanitizeRecognition, windowRules } from '../src/ai.js';
import { sanitizeImportRow } from '../src/importer.js';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
const IMG = 'data:image/jpeg;base64,' + Buffer.from('nep-jpeg').toString('base64');
const years = (w) => [w.drink_from, w.peak_from, w.peak_until, w.drink_until];
const win = (drink_from, peak_from, peak_until, drink_until) => ({ name: 'Wijn', drink_from, peak_from, peak_until, drink_until });

function mockAi(answer) {
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    assert.ok(String(url).startsWith('https://api.anthropic.com/'), String(url));
    seen.push(JSON.parse(opts.body));
    return Response.json({ content: [{ type: 'text', text: JSON.stringify(answer) }] });
  };
  return seen;
}
async function setup() {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-' + 'a'.repeat(40), AI_PROVIDER: 'anthropic' });
  return { env, u: await seedUser(env) };
}

test('een venster in de juiste volgorde blijft staan, ook als het al voorbij is', () => {
  assert.deepEqual(years(sanitizeRecognition(win(2017, 2017, 2018, 2019))), [2017, 2017, 2018, 2019]);
  assert.deepEqual(years(sanitizeRecognition(win(2017, null, null, 2019))), [2017, null, null, 2019]);
});

test('een omgekeerd venster vervalt; een hoogtepunt buiten het venster vervalt alleen zelf', () => {
  assert.deepEqual(years(sanitizeRecognition(win(2030, 2031, 2032, 2025))), [null, null, null, null]);
  assert.deepEqual(years(sanitizeRecognition(win(2024, 2018, 2022, 2026))), [2024, null, null, 2026]);
  assert.deepEqual(years(sanitizeRecognition(win(2020, 2024, 2022, 2026))), [2020, null, null, 2026]);
  assert.deepEqual(years(sanitizeRecognition(win(2020, 2022, 2028, 2026))), [2020, null, null, 2026]);
  const row = sanitizeImportRow({ name: 'Wijn', drink_from: 2030, drink_until: 2025 }, {});
  assert.equal(row.drink_from, null);
  assert.equal(row.drink_until, null);
});

test('herkennen, aanvullen, AI-check, winkelscan en import sturen allemaal de vensterregels mee', async (t) => {
  const { env, u } = await setup();
  t.after(() => env.DB.raw.close());
  const seen = mockAi({ name: 'Reserva', producer: 'Muga', type: 'rood', rows: [{ row: 2, name: 'Reserva' }], wine: { name: 'Reserva' } });
  const post = async (path, body) => {
    const r = await call(worker, env, path, { method: 'POST', token: u.token, body });
    assert.equal(r.status, 200, `${path}: ${r.text}`);
    return r;
  };
  const { json } = await post('/api/wines', { name: 'Reserva', type: 'rood', vintage: 2016, quantity: 1 });
  await post('/api/ai/recognize', { image: IMG });
  await post('/api/ai/enrich', { name: 'Reserva', vintage: 2016 });
  await post('/api/ai/review', { wine_id: json.wine.id });
  await post('/api/sommelier/scan', { image: IMG });
  await post('/api/import/recognize', { columns: ['Wijn'], rows: [{ row: 2, cells: ['Reserva'] }] });
  assert.equal(seen.length, 5);
  const rules = windowRules(new Date().getFullYear()).trim();
  for (const body of seen) assert.ok(JSON.stringify(body.system ?? body.messages).includes(JSON.stringify(rules).slice(1, -1)));
});

test('AI-check: een venster dat botst met jaartallen die blijven staan, wordt niet half voorgesteld', async (t) => {
  const { env, u } = await setup();
  t.after(() => env.DB.raw.close());
  const made = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: {
    name: 'Reserva', type: 'rood', vintage: 2010, drink_from: 2012, peak_from: 2016, peak_until: 2024, drink_until: 2026, quantity: 1 } });
  const review = async (answer) => {
    mockAi({ name: 'Reserva', type: 'rood', ...answer });
    const r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: made.json.wine.id } });
    assert.equal(r.status, 200, r.text);
    return Object.fromEntries(r.json.changes.map((c) => [c.field, c.to]));
  };
  assert.deepEqual(await review({ drink_until: 2018 }), {});
  assert.deepEqual(await review({ drink_from: 2012, peak_from: 2013, peak_until: 2015, drink_until: 2018 }), { peak_from: 2013, peak_until: 2015, drink_until: 2018 });
});
