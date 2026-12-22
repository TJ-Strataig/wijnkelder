// Openbare deellinks: wat een bezoeker zonder account ziet, wat nooit, en wanneer de link niet (meer) werkt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { makeEnv, makeHouseholds, seedUser, call } from './harness.mjs';

const KEY = 'labels/11111111-1111-4111-8111-111111111111.jpg';
const visit = (env, path) => call(worker, env, path, { origin: null });

async function setup() {
  const env = makeEnv({ HOUSEHOLDS: await makeHouseholds() });
  const tije = await seedUser(env);
  await env.FOTOS.put(KEY, 'FOTO', { httpMetadata: { contentType: 'image/jpeg' } });
  const res = await call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body: {
    name: 'Barolo <script>alert(1)</script>', producer: 'G. "Rinaldi"', vintage: 2016, type: 'rood', country: 'Italië', grapes: ['Nebbiolo'],
    drink_from: 2026, drink_until: 2040, notes: 'GEHEIM-notitie', label_image_key: KEY, estimated_price: 98765, quantity: 7,
    bottle: { price: 54321, location: 'GEHEIM-rek', purchase_place: 'GEHEIM-winkel', gifted: true, gifted_from: 'GEHEIM-gever' },
  } });
  assert.equal(res.status, 200, res.text);
  const wine = res.json.wine;
  await env.DB.prepare("INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating, notes, occasion, details) VALUES ('t1', ?, ?, '2026-12-01', 93, 'Rozen en teer', 'GEHEIM-gelegenheid', ?)")
    .bind(wine.id, tije.id, JSON.stringify({ together: ['GEHEIM-gast'] })).run();
  const api = (method, body) => call(worker, env, `/api/wines/${wine.id}/share`, { method, token: tije.token, body });
  return { env, tije, wine, api };
}

test('delen: openbare pagina zonder inloggen, zonder gevoelige gegevens en met veilige tekst', async () => {
  const { env, api, wine } = await setup();
  assert.deepEqual((await api('GET')).json, { share: null, tasting_count: 1 });
  const { share } = (await api('POST', {})).json;
  assert.match(share.path, /^\/s\/[A-Za-z0-9_-]{22}$/);
  const page = await visit(env, share.path);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('Content-Type'), /text\/html/);
  assert.match(page.headers.get('Content-Security-Policy'), /default-src 'none'/);
  assert.equal(page.headers.get('Cache-Control'), 'no-store');
  assert.match(page.headers.get('X-Robots-Tag'), /noindex/);
  for (const text of ['Nebbiolo', '2026 – 2040', 'Rozen en teer', '93/100', 'Tije', `${share.path}/voor`, 'og:image']) assert.ok(page.text.includes(text), text);
  assert.ok(!page.text.includes('<script'));
  assert.ok(page.text.includes('&lt;script&gt;') && page.text.includes('&quot;Rinaldi&quot;'));
  for (const text of ['GEHEIM', '54321', '98765', wine.id, KEY]) assert.ok(!page.text.includes(text), text);
  const photo = await visit(env, `${share.path}/voor`);
  assert.equal(photo.status, 200);
  assert.equal(photo.text, 'FOTO');
  assert.equal((await visit(env, `${share.path}/achter`)).status, 404);
});

test('proefnotities zijn te verbergen zonder dat de link verandert', async () => {
  const { env, api } = await setup();
  const { share } = (await api('POST', {})).json;
  const changed = (await api('POST', { include_notes: false })).json.share;
  assert.deepEqual(changed, { path: share.path, include_notes: false });
  const page = await visit(env, share.path);
  assert.equal(page.status, 200);
  for (const text of ['Rozen en teer', '93', 'Tije']) assert.ok(!page.text.includes(text), text);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM activity WHERE action = 'wine.shared'").get().n, 1);
});

test('uitzetten werkt meteen, ook voor de foto; opnieuw aanzetten geeft een nieuwe link', async () => {
  const { env, api } = await setup();
  const old = (await api('POST', {})).json.share.path;
  assert.equal((await api('DELETE')).json.share, null);
  const gone = await visit(env, old);
  assert.equal(gone.status, 404);
  assert.match(gone.text, /Deze link werkt niet meer/);
  assert.equal((await visit(env, `${old}/voor`)).status, 404);
  assert.notEqual((await api('POST', {})).json.share.path, old);
  assert.equal((await visit(env, old)).status, 404);
});

test('alleen ingelogde leden zetten een link aan; een verzonnen token werkt niet; een verwijderde wijn is weg', async () => {
  const { env, api, wine, tije } = await setup();
  for (const method of ['GET', 'POST', 'DELETE']) {
    assert.equal((await call(worker, env, `/api/wines/${wine.id}/share`, { method, body: method === 'POST' ? {} : undefined })).status, 401);
  }
  for (const token of ['x', 'A'.repeat(22), wine.id]) assert.equal((await visit(env, `/s/${token}`)).status, 404);
  const { path } = (await api('POST', {})).json.share;
  await call(worker, env, `/api/wines/${wine.id}`, { method: 'DELETE', token: tije.token });
  assert.equal((await visit(env, path)).status, 404);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM wine_shares').get().n, 0);
});

test('eigen wijnkelder: de link toont de wijn uit de juiste kelder en stopt als die wijnkelder uitstaat', async () => {
  const { env, wine } = await setup();
  const hid = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO households (id, name) VALUES (?, 'Kelder van Marieke')").bind(hid).run();
  const marieke = await seedUser(env, { name: 'Marieke' });
  await env.DB.prepare('UPDATE users SET household_id = ? WHERE id = ?').bind(hid, marieke.id).run();
  const { syncMember } = await import('../src/tenant.js');
  await syncMember(env, hid, marieke);
  const own = (await call(worker, env, '/api/wines', { method: 'POST', token: marieke.token, body: { name: 'Riesling', type: 'wit' } })).json.wine;
  assert.equal((await call(worker, env, `/api/wines/${wine.id}/share`, { method: 'POST', token: marieke.token, body: {} })).status, 404);
  const r = await call(worker, env, `/api/wines/${own.id}/share`, { method: 'POST', token: marieke.token, body: {} });
  assert.equal(r.status, 200, r.text);
  const page = await visit(env, r.json.share.path);
  assert.equal(page.status, 200);
  assert.match(page.text, /Riesling/);
  await env.DB.prepare('UPDATE households SET disabled = 1 WHERE id = ?').bind(hid).run();
  assert.equal((await visit(env, r.json.share.path)).status, 404);
});

test('zonder migratie 0018 werkt de rest gewoon; de migratie geeft dezelfde tabel als schema.sql', async () => {
  const { env, api, wine, tije } = await setup();
  const columns = () => env.DB.raw.prepare('PRAGMA table_info(wine_shares)').all();
  const expected = columns();
  env.DB.raw.exec('DROP TABLE wine_shares');
  const r = await api('GET');
  assert.equal(r.status, 503);
  assert.match(r.json.error, /0018/);
  assert.equal((await visit(env, `/s/${'A'.repeat(22)}`)).status, 404);
  assert.equal((await call(worker, env, `/api/wines/${wine.id}`, { method: 'DELETE', token: tije.token })).status, 200);
  const sql = readFileSync(new URL('../migrations/0018_deellinks.sql', import.meta.url), 'utf8');
  env.DB.raw.exec(sql);
  env.DB.raw.exec(sql);
  assert.deepEqual(columns(), expected);
});
