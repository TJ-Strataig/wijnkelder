import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call, req } from './harness.mjs';

const REDIRECT = 'https://wijnnotities.pages.dev/#/wijnkelder-koppeling';
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

function setupEnv() {
  return makeEnv({ WIJNNOTITIES_REDIRECT: REDIRECT });
}

async function authorize(env, user, { challenge, state = 'state-1234567890abcdef', redirect_uri = REDIRECT, client = 'wijnnotities' } = {}) {
  return call(worker, env, '/api/links/authorize', { method: 'POST', token: user.token, body: { client, redirect_uri, state, code_challenge: challenge, code_challenge_method: 'S256' } });
}

// De Wijnnotities-server roept /api/links/token aan zonder Origin-header (server-naar-server).
async function exchange(env, body) {
  return call(worker, env, '/api/links/token', { method: 'POST', origin: null, body: { client: 'wijnnotities', redirect_uri: REDIRECT, ...body } });
}

async function link(env, user) {
  const { verifier, challenge } = await pkce();
  const a = await authorize(env, user, { challenge });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  const url = new URL(a.json.redirect_url.replace('#/wijnkelder-koppeling?', '?'));
  assert.ok(a.json.redirect_url.startsWith(`${REDIRECT}?`));
  assert.equal(url.searchParams.get('state'), 'state-1234567890abcdef');
  const code = url.searchParams.get('code');
  const t = await exchange(env, { code, code_verifier: verifier });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  return { token: t.json.access_token, code, verifier, user: t.json.user };
}

const linkCall = (env, path, token, opts = {}) => call(worker, env, path, { origin: null, token, ...opts });

async function seedWine(env, user, body) {
  const r = await call(worker, env, '/api/wines', { method: 'POST', token: user.token, body });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}

test('koppelen: toestemming + PKCE levert een sleutel die alleen voor /api/link/* werkt', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const { token, code, verifier, user } = await link(env, tije);
  assert.match(token, /^wkl_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(user, { id: tije.id, name: 'Tije' });
  // In de database staat alleen de hash.
  const rows = env.DB.raw.prepare('SELECT * FROM app_links').all();
  assert.equal(rows.length, 1); assert.notEqual(rows[0].token_hash, token); assert.equal(rows[0].user_id, tije.id);
  // Code is eenmalig.
  assert.equal((await exchange(env, { code, code_verifier: verifier })).status, 400);
  // Koppelsleutel werkt voor de koppel-API …
  const me = await linkCall(env, '/api/link/me', token);
  assert.equal(me.status, 200); assert.equal(me.json.user.name, 'Tije');
  // … maar niet als gewone sessie, en een sessie werkt niet op de koppel-API.
  assert.equal((await call(worker, env, '/api/wines', { token })).status, 401);
  assert.equal((await call(worker, env, '/api/auth/me', { token })).status, 401);
  assert.equal((await linkCall(env, '/api/link/me', tije.token)).status, 401);
  assert.equal((await linkCall(env, '/api/link/me', undefined)).status, 401);
  // Activiteitenlog
  assert.ok(env.DB.raw.prepare("SELECT 1 FROM activity WHERE action = 'link.created'").get());
});

test('koppelen: ongeldige aanvragen worden geweigerd', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const { verifier, challenge } = await pkce();
  // Zonder sessie geen toestemming.
  assert.equal((await call(worker, env, '/api/links/authorize', { method: 'POST', body: { client: 'wijnnotities' } })).status, 401);
  // Ander terugkeeradres, onbekende app, ontbrekende PKCE of state.
  assert.equal((await authorize(env, tije, { challenge, redirect_uri: 'https://evil.example/#/x' })).status, 400);
  assert.equal((await authorize(env, tije, { challenge, client: 'andere-app' })).status, 400);
  assert.equal((await authorize(env, tije, { challenge: 'kort' })).status, 400);
  assert.equal((await authorize(env, tije, { challenge, state: 'x' })).status, 400);
  assert.equal((await call(worker, env, '/api/links/authorize', { method: 'POST', token: tije.token, body: { client: 'wijnnotities', redirect_uri: REDIRECT, state: 'state-1234567890abcdef', code_challenge: challenge, code_challenge_method: 'plain' } })).status, 400);
  // Niet ingesteld → 503.
  const bare = makeEnv(); const u = await seedUser(bare, { name: 'Tije' });
  assert.equal((await authorize(bare, u, { challenge })).status, 503);

  // Verkeerde verifier verbruikt de code.
  let a = await authorize(env, tije, { challenge });
  let code = new URL(a.json.redirect_url.replace('#/wijnkelder-koppeling?', '?')).searchParams.get('code');
  assert.equal((await exchange(env, { code, code_verifier: (await pkce()).verifier })).status, 400);
  assert.equal((await exchange(env, { code, code_verifier: verifier })).status, 400, 'code is na een mislukte poging ongeldig');
  // Verkeerd terugkeeradres bij inwisselen.
  a = await authorize(env, tije, { challenge });
  code = new URL(a.json.redirect_url.replace('#/wijnkelder-koppeling?', '?')).searchParams.get('code');
  assert.equal((await call(worker, env, '/api/links/token', { method: 'POST', origin: null, body: { client: 'wijnnotities', redirect_uri: 'https://evil.example/', code, code_verifier: verifier } })).status, 400);
  // Verlopen code.
  a = await authorize(env, tije, { challenge });
  code = new URL(a.json.redirect_url.replace('#/wijnkelder-koppeling?', '?')).searchParams.get('code');
  env.DB.raw.exec("UPDATE app_link_codes SET expires_at = '2000-01-01T00:00:00.000Z'");
  assert.equal((await exchange(env, { code, code_verifier: verifier })).status, 400);
  // Vanuit een browser (andere Origin) kan niet worden ingewisseld.
  a = await authorize(env, tije, { challenge });
  code = new URL(a.json.redirect_url.replace('#/wijnkelder-koppeling?', '?')).searchParams.get('code');
  assert.equal((await call(worker, env, '/api/links/token', { method: 'POST', origin: 'https://wijnnotities.pages.dev', body: { client: 'wijnnotities', redirect_uri: REDIRECT, code, code_verifier: verifier } })).status, 403);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM app_links').get().n, 0);
});

test('koppeling stopt bij intrekken, uitschakelen of verlopen', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  // Intrekken door het lid zelf in de wijnkelder.
  let l = await link(env, tije);
  const list = await call(worker, env, '/api/links', { token: tije.token });
  assert.equal(list.json.links.length, 1); assert.equal(list.json.links[0].app, 'Wijnnotities');
  assert.equal((await call(worker, env, `/api/links/${list.json.links[0].id}`, { method: 'DELETE', token: angela.token })).status, 404, 'andermans koppeling');
  assert.equal((await call(worker, env, `/api/links/${list.json.links[0].id}`, { method: 'DELETE', token: tije.token })).status, 200);
  assert.equal((await linkCall(env, '/api/link/me', l.token)).status, 401);
  // Intrekken door de app zelf.
  l = await link(env, tije);
  assert.equal((await linkCall(env, '/api/link/revoke', l.token, { method: 'POST' })).status, 200);
  assert.equal((await linkCall(env, '/api/link/me', l.token)).status, 401);
  // Uitgeschakeld lid.
  l = await link(env, angela);
  assert.equal((await linkCall(env, '/api/link/me', l.token)).status, 200);
  env.DB.raw.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(angela.id);
  assert.equal((await linkCall(env, '/api/link/me', l.token)).status, 401);
  // Verlopen sleutel.
  l = await link(env, tije);
  env.DB.raw.exec("UPDATE app_links SET expires_at = '2000-01-01T00:00:00.000Z' WHERE revoked_at IS NULL");
  assert.equal((await linkCall(env, '/api/link/me', l.token)).status, 401);
});

test('kelderlijst, foto en flessen: alleen wijngegevens, geen prijzen of locaties', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const up = await call(worker, env, '/api/photos', { method: 'POST', token: tije.token, body: new Uint8Array(200).fill(7).buffer, headers: { 'Content-Type': 'image/jpeg' } });
  assert.equal(up.status, 201);
  const muga = await seedWine(env, tije, { name: 'Reserva', producer: 'Muga', type: 'rood', vintage: 2019, grapes: ['Tempranillo'], label_image_key: up.json.key, quantity: 3, bottle: { price: 25, location: 'Rek A', purchase_place: 'Wijnhandel' }, estimated_price: 30 });
  await seedWine(env, tije, { name: 'Op', type: 'wit', quantity: 1, consumed: { reason: 'consumed', date: '2026-01-01' } });
  const { token } = await link(env, tije);
  const list = await linkCall(env, '/api/link/wines', token);
  assert.equal(list.status, 200);
  assert.equal(list.json.wines.length, 1, 'alleen wijnen met voorraad');
  const w = list.json.wines[0];
  assert.equal(w.name, 'Reserva'); assert.equal(w.bottles_in_cellar, 3); assert.deepEqual(w.grapes, ['Tempranillo']); assert.deepEqual(w.photo, { type: 'jpg' });
  for (const secret of ['price', 'estimated_price', 'label_image_key', 'notes', 'location', 'purchase_place']) assert.equal(w[secret], undefined, secret);
  assert.doesNotMatch(list.text, /Wijnhandel|Rek A|"price"/);
  // Detail werkt ook voor een wijn zonder voorraad (link vanuit de historie).
  const op = env.DB.raw.prepare("SELECT id FROM wines WHERE name = 'Op'").get();
  assert.equal((await linkCall(env, `/api/link/wines/${op.id}`, token)).json.wine.bottles_in_cellar, 0);
  assert.equal((await linkCall(env, '/api/link/wines/bestaat-niet', token)).status, 404);
  // Foto: de echte bytes.
  const photo = await worker.fetch(req(`/api/link/wines/${w.id}/photo`, { token, origin: null }), env, {});
  assert.equal(photo.status, 200); assert.equal(photo.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(new Uint8Array(await photo.arrayBuffer())[0], 7);
  assert.equal((await linkCall(env, `/api/link/wines/${op.id}/photo`, token)).status, 404);
  // Flessen: locatie als label (alleen voor de keuze), geen prijs.
  const bottles = await linkCall(env, `/api/link/wines/${muga.wine.id}/bottles`, token);
  assert.equal(bottles.json.bottles.length, 3); assert.equal(bottles.json.bottles[0].location, 'Rek A'); assert.equal(bottles.json.bottles[0].price, undefined);
});

test('flessen naar de historie: meerdere tegelijk, alles of niets', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const muga = await seedWine(env, tije, { name: 'Reserva', producer: 'Muga', type: 'rood', quantity: 4 });
  const other = await seedWine(env, tije, { name: 'Ander', type: 'wit', quantity: 1 });
  const { token } = await link(env, tije);
  const ids = (await linkCall(env, `/api/link/wines/${muga.wine.id}/bottles`, token)).json.bottles.map((b) => b.id);
  const consume = (wineId, body) => linkCall(env, `/api/link/wines/${wineId}/consume`, token, { method: 'POST', body });
  assert.equal((await consume(muga.wine.id, { bottle_ids: [] })).status, 400);
  assert.equal((await consume(muga.wine.id, { bottle_ids: ['x'] })).status, 400);
  assert.equal((await consume(muga.wine.id, { bottle_ids: [ids[0]], reason: 'gestolen' })).status, 400);
  // Fles van een andere wijn erbij → niets gewijzigd.
  assert.equal((await consume(muga.wine.id, { bottle_ids: [ids[0], other.bottles[0].id] })).status, 409);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM bottles WHERE status = 'in_cellar'").get().n, 5);
  // Twee flessen tegelijk.
  const r = await consume(muga.wine.id, { bottle_ids: [ids[0], ids[1]], date: '2026-11-30', note: 'Kerstdiner' });
  assert.equal(r.status, 200); assert.deepEqual(r.json, { moved: 2, bottles_in_cellar: 2 });
  const moved = env.DB.raw.prepare('SELECT status, removed_at, removed_by, removed_note FROM bottles WHERE id IN (?, ?)').all(ids[0], ids[1]);
  for (const b of moved) assert.deepEqual({ ...b }, { status: 'consumed', removed_at: '2026-11-30', removed_by: tije.id, removed_note: 'Kerstdiner' });
  // Eén al afgeboekte fles erbij → niets gewijzigd.
  assert.equal((await consume(muga.wine.id, { bottle_ids: [ids[1], ids[2]] })).status, 409);
  assert.equal(env.DB.raw.prepare('SELECT status FROM bottles WHERE id = ?').get(ids[2]).status, 'in_cellar');
  // Tegelijk dezelfde fles: één keer.
  const both = await Promise.all([0, 1].map(() => consume(muga.wine.id, { bottle_ids: [ids[2]] })));
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
  // Historie en activiteitenlog in de wijnkelder.
  const hist = await call(worker, env, '/api/history', { token: tije.token });
  assert.equal(hist.json.bottles.length, 3);
  assert.ok(hist.json.activity.some((a) => a.action === 'bottle.removed' && a.details?.via === 'Wijnnotities' && a.details.quantity === 2));
});

test('export van oude proefnotities: alleen die van het gekoppelde lid', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  const w = await seedWine(env, tije, { name: 'Reserva', producer: 'Muga', type: 'rood', quantity: 1 });
  const add = (user, rating, date) => env.DB.raw.prepare('INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating, nose, would_buy_again) VALUES (?, ?, ?, ?, ?, ?, ?)').run(crypto.randomUUID(), w.wine.id, user.id, date, rating, 'kers', 1);
  add(tije, 90, '2026-01-01'); add(tije, 86, '2025-06-01'); add(angela, 95, '2026-02-01');
  const { token } = await link(env, tije);
  const r = await linkCall(env, '/api/link/tastings', token);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.tastings.map((t) => t.rating), [86, 90]);
  assert.equal(r.json.tastings[0].would_buy_again, true);
  assert.equal(r.json.wines.length, 1); assert.equal(r.json.wines[0].name, 'Reserva');
});
