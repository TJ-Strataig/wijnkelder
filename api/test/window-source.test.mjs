// Bron en zekerheid van het drinkvenster, en de knop "Klopt" (migratie 0017).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';
import { ensureTenantSchema, TENANT_MIGRATIONS } from '../src/tenant.js';
import { TENANT_SCHEMA } from '../src/tenantSchema.js';
import { windowSourceShort, windowSourceText } from '../../web/js/drinkWindow.js';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
const COLUMNS = ['window_source', 'window_confidence', 'window_at', 'window_confirmed_at', 'window_confirmed_by'];
const WINDOW = { drink_from: 2022, peak_from: 2024, peak_until: 2028, drink_until: 2030 };
const YEARS = [2022, 2024, 2028, 2030];
const AI = { window_ai: { years: YEARS, confidence: 'middel' } };

async function setup(t, prepare) {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-' + 'a'.repeat(40) });
  t.after(() => env.DB.raw.close());
  prepare?.(env.DB.raw);
  const u = await seedUser(env);
  const send = async (path, method, body, status = 200) => {
    const r = await call(worker, env, path, { method, token: u.token, body });
    assert.equal(r.status, status, r.text);
    return r.json;
  };
  return {
    env, u, send,
    add: async (body) => (await send('/api/wines', 'POST', { name: `Wijn ${Math.random()}`, type: 'rood', quantity: 1, ...body })).wine,
    put: (w, body, status) => send(`/api/wines/${w.id}`, 'PUT', { ...w, ...body }, status),
    review: async (w, answer) => {
      globalThis.fetch = async () => Response.json({ content: [{ type: 'text', text: JSON.stringify({ name: w.name, type: 'rood', ...answer }) }] });
      return send('/api/ai/review', 'POST', { wine_id: w.id });
    },
  };
}

test('toevoegen: de bron volgt uit de vergelijking met het AI-voorstel', async (t) => {
  const { add, u } = await setup(t);
  const ai = await add({ ...WINDOW, ...AI });
  assert.deepEqual([ai.window_source, ai.window_confidence, ai.window_confirmed_at], ['ai', 'middel', null]);
  assert.ok(ai.window_at);
  const changed = await add({ ...WINDOW, drink_until: 2029, ...AI });
  assert.deepEqual([changed.window_source, changed.window_confidence, changed.window_confirmed_by], ['manual', null, u.id]);
  assert.equal((await add({ ...WINDOW, window_ai: null })).window_source, 'manual');
  assert.equal((await add({ ...WINDOW, window_ai: null, window_from_producer: true })).window_source, 'producer');
  assert.equal((await add(WINDOW)).window_source, null, 'een app die niets over de bron zegt: onbekend, niet geraden');
  assert.equal((await add({ ...WINDOW, window_ai: { years: YEARS, confidence: 'heel zeker' } })).window_confidence, null);
  const none = await add({ window_ai: null });
  assert.deepEqual(COLUMNS.map((c) => none[c]), [null, null, null, null, null]);
});

test('bewerken: andere velden laten de bron staan, eigen jaren worden "zelf ingevuld", leegmaken wist alles', async (t) => {
  const { add, put } = await setup(t);
  let w = await add({ ...WINDOW, ...AI });
  const before = COLUMNS.map((c) => w[c]);
  w = (await put(w, { notes: 'lekker', window_ai: null })).wine;
  assert.deepEqual(COLUMNS.map((c) => w[c]), before);
  w = (await put(w, { window_from_producer: true })).wine;
  assert.equal(w.window_source, 'producer');
  w = (await put(w, { drink_until: 2031, window_source: 'ai', window_confidence: 'hoog' })).wine;
  assert.deepEqual([w.window_source, w.window_confidence], ['manual', null], 'teruggestuurde kolommen tellen niet als bron');
  assert.ok(w.window_confirmed_at);
  w = (await put(w, { drink_from: null, peak_from: null, peak_until: null, drink_until: null })).wine;
  assert.deepEqual(COLUMNS.map((c) => w[c]), [null, null, null, null, null]);
});

test('Klopt: bevestigen, een AI-voorstel vervangt het venster alleen na een uitdrukkelijke keuze, en intrekken', async (t) => {
  const { add, put, send, u } = await setup(t);
  let w = await add({ ...WINDOW, ...AI });
  const url = `/api/wines/${w.id}/window`;
  await send(url, 'POST', { confirmed: true, years: [2022, 2024, 2028, 2031] }, 409);
  await send(url, 'POST', { confirmed: 'ja', years: YEARS }, 400);
  w = (await send(url, 'POST', { confirmed: true, years: YEARS })).wine;
  assert.ok(w.window_confirmed_at);
  assert.deepEqual([w.window_source, w.window_confirmed_by, w.window_confirmed_by_name], ['ai', u.id, u.name]);

  const next = { drink_until: 2026, peak_until: 2025, window_ai: { years: [2022, 2024, 2025, 2026], confidence: 'hoog' } };
  assert.equal((await put(w, next, 409)).window_confirmed, true);
  assert.equal((await send(`/api/wines/${w.id}`, 'GET')).wine.drink_until, 2030);
  w = (await put(w, { ...next, window_overwrite: true })).wine;
  assert.deepEqual([w.drink_until, w.window_source, w.window_confidence, w.window_confirmed_at], [2026, 'ai', 'hoog', null]);

  const years = [2022, 2024, 2025, 2026];
  await send(url, 'POST', { confirmed: true, years });
  assert.equal((await send(url, 'POST', { confirmed: false, years })).wine.window_confirmed_at, null);
  const empty = await add({});
  await send(`/api/wines/${empty.id}/window`, 'POST', { confirmed: true, years: [null, null, null, null] }, 400);
});

test('AI-check: meldt een bevestigd venster, en bewaart de zekerheid als de AI op hetzelfde venster uitkomt', async (t) => {
  const { add, send, review } = await setup(t);
  const get = async (w) => (await send(`/api/wines/${w.id}`, 'GET')).wine;
  const old = await add(WINDOW);
  let r = await review(old, { ...WINDOW, window_confidence: 'hoog' });
  assert.equal(r.window_confirmed, false);
  assert.deepEqual([(await get(old)).window_source, (await get(old)).window_confidence], [null, 'hoog']);
  await send(`/api/wines/${old.id}/window`, 'POST', { confirmed: true, years: YEARS });
  r = await review(old, { ...WINDOW, drink_until: 2029, window_confidence: 'laag' });
  assert.deepEqual([r.window_confirmed, r.window_confidence, r.changes.map((c) => c.field)], [true, 'laag', ['drink_until']]);
  assert.equal((await get(old)).window_confidence, 'hoog', 'een ander voorstel zegt niets over het opgeslagen venster');
  const own = await add({ ...WINDOW, window_ai: null });
  await review(own, { ...WINDOW, window_confidence: 'hoog' });
  assert.equal((await get(own)).window_confidence, null);
});

test('zonder migratie 0017 werkt alles, behalve bevestigen', async (t) => {
  const { add, put, send } = await setup(t, (db) => { for (const c of COLUMNS) db.exec(`ALTER TABLE wines DROP COLUMN ${c}`); });
  let w = await add({ ...WINDOW, ...AI });
  assert.equal(w.window_source, undefined);
  assert.equal(windowSourceShort(w), null);
  w = (await put(w, { drink_until: 2031 })).wine;
  assert.equal(w.drink_until, 2031);
  await send(`/api/wines/${w.id}/window`, 'POST', { confirmed: true, years: [2022, 2024, 2028, 2031] }, 503);
});

test('de D1-migratie en de migratie van eigen wijnkelders leveren dezelfde kolommen als schema.sql, met behoud van wijnen', () => {
  const wanted = (db) => db.prepare('PRAGMA table_info(wines)').all().map((c) => c.name).sort();
  const migrate = readFileSync(new URL('../migrations/0017_bron_drinkvenster.sql', import.meta.url), 'utf8');
  const full = new DatabaseSync(':memory:'), d1 = new DatabaseSync(':memory:'), own = new DatabaseSync(':memory:');
  for (const db of [full, d1, own]) for (const s of TENANT_SCHEMA) db.exec(s);
  for (const db of [d1, own]) {
    for (const c of COLUMNS) db.exec(`ALTER TABLE wines DROP COLUMN ${c}`);
    db.exec("INSERT INTO wines (id, name, type, drink_until) VALUES ('w', 'Oud', 'rood', 2030)");
  }
  d1.exec(migrate);
  own.exec('CREATE TABLE _schema (version INTEGER NOT NULL); INSERT INTO _schema VALUES (1)');
  const sql = { exec: (q, ...p) => { const st = own.prepare(q); const rows = /^\s*select/i.test(q) ? st.all(...p) : (st.run(...p), []); return { toArray: () => rows }; } };
  assert.equal(ensureTenantSchema(sql, (fn) => fn()), 2);
  assert.equal(ensureTenantSchema(sql, (fn) => fn()), 2, 'een tweede keer openen doet niets');
  assert.equal(TENANT_MIGRATIONS[2].length, COLUMNS.length);
  for (const db of [d1, own]) {
    assert.deepEqual(wanted(db), wanted(full));
    assert.deepEqual({ ...db.prepare('SELECT name, drink_until, window_source FROM wines').get() }, { name: 'Oud', drink_until: 2030, window_source: null });
  }
});

test('bronvermelding in gewone woorden', () => {
  const at = '2026-12-22T12:00:00.000Z';
  assert.equal(windowSourceShort({ ...WINDOW, window_source: null }), 'bron onbekend');
  assert.equal(windowSourceShort({ ...WINDOW, window_source: 'ai', window_confidence: 'middel', window_confirmed_at: at }), 'AI · zekerheid middel · bevestigd');
  assert.equal(windowSourceShort({ window_source: null }), null);
  assert.match(windowSourceText({ ...WINDOW, window_source: 'ai', window_confidence: 'laag', window_at: at, window_confirmed_at: at, window_confirmed_by_name: 'Tije' }),
    /^Bron: AI · zekerheid laag · 22 dec\.? 2026 · bevestigd door Tije op 22 dec\.? 2026$/);
});
