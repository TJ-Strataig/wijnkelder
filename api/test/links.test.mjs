import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call, req, confirmFor } from './harness.mjs';

const REDIRECT = 'https://wijnproefnotities.app/#/wijnkelder-koppeling';
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

function setupEnv() {
  return makeEnv({ WIJNNOTITIES_REDIRECT: REDIRECT });
}

async function authorize(env, user, { confirm, challenge, state = 'state-1234567890abcdef', redirect_uri = REDIRECT, client = 'wijnnotities' } = {}) {
  confirm ??= await confirmFor(worker, env, user);
  return call(worker, env, '/api/links/authorize', { method: 'POST', token: user.token, body: { client, redirect_uri, state, code_challenge: challenge, code_challenge_method: 'S256', confirm } });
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
  assert.deepEqual(user, { id: tije.id, name: 'Tije', external_ref: null });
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
  assert.equal((await call(worker, env, '/api/links/token', { method: 'POST', origin: 'https://wijnproefnotities.app', body: { client: 'wijnnotities', redirect_uri: REDIRECT, code, code_verifier: verifier } })).status, 403);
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

// ---- proefnotities uit Wijnnotities -------------------------------------------------------------------------

const wnNote = (id, wineId, extra = {}) => ({
  id, cellar_wine_id: wineId, tasted_on: '2026-12-01', rating: 4.5, created_at: Date.parse('2026-12-01T20:00:00Z'), updated_at: 1,
  clarity: 'helder', color_hue: 'robijnrood', nose_aromas: ['Kers', 'vanille'], palate_aromas: ['kers', 'tabak'],
  acidity_level: 'hoog', tannin_level: 'gemiddeld', body_level: 'vol', oak: 'lichte houttonen', finish_level: 'lang', quality: 'goed',
  palate_note: 'Sappig', text: 'Heerlijk bij het stoofvlees', food_pairing: 'Stoofvlees', buy_again: true, together: ['Angela'], ...extra,
});
const sync = (env, token, tastings) => linkCall(env, '/api/link/tastings/sync', token, { method: 'POST', body: { tastings } });

test('proefnotities uit Wijnnotities: toevoegen, bijwerken, overslaan, verwijderen', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  const muga = await seedWine(env, tije, { name: 'Reserva', producer: 'Muga', type: 'rood', quantity: 2 });
  const { token } = await link(env, tije);

  let r = await sync(env, token, [wnNote('n1', muga.wine.id), wnNote('n2', 'bestaat-niet'), { id: 'x y', cellar_wine_id: muga.wine.id }]);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual({ ...r.json, linked_to_bottle: undefined }, { received: 2, added: 1, updated: 0, unchanged: 0, removed: 0, missing_wine: 1, invalid: 1, linked_to_bottle: undefined });
  const row = env.DB.raw.prepare('SELECT * FROM tasting_notes WHERE external_id = ?').get('n1');
  assert.equal(row.user_id, tije.id); assert.equal(row.source, 'wijnnotities'); assert.equal(row.rating, 90); assert.equal(row.tasted_at, '2026-12-01');
  assert.equal(row.would_buy_again, 1); assert.equal(row.paired_with, 'Stoofvlees'); assert.equal(row.finish, 'lang');
  assert.match(row.palate, /zuur hoog, tannine gemiddeld, body vol/); assert.match(row.palate, /Aroma's: kers, tabak/); assert.match(row.palate, /Sappig/);
  assert.match(row.notes, /Heerlijk bij het stoofvlees/); assert.match(row.notes, /Oordeel: goed\./);
  const details = JSON.parse(row.details);
  assert.deepEqual(details.together, ['Angela']); assert.deepEqual(details.nose_aromas, ['Kers', 'vanille']);

  // Ongewijzigd (zelfde updated_at) → niets geschreven.
  r = await sync(env, token, [wnNote('n1', muga.wine.id, { rating: 1 })]);
  assert.equal(r.json.unchanged, 1); assert.equal(env.DB.raw.prepare('SELECT rating FROM tasting_notes WHERE external_id = ?').get('n1').rating, 90);
  // Gewijzigd → bijgewerkt, geen dubbele rij.
  r = await sync(env, token, [wnNote('n1', muga.wine.id, { rating: 3, updated_at: 2 })]);
  assert.equal(r.json.updated, 1);
  assert.deepEqual(env.DB.raw.prepare('SELECT rating FROM tasting_notes WHERE source = ?').all('wijnnotities').map((x) => x.rating), [60]);
  // Ongeldige score → geen score (geen fout).
  r = await sync(env, token, [wnNote('n1', muga.wine.id, { rating: 9, updated_at: 3 })]);
  assert.equal(env.DB.raw.prepare('SELECT rating FROM tasting_notes WHERE external_id = ?').get('n1').rating, null);

  // Een notitie van Angela (in de wijnkelder gemaakt) blijft altijd staan; Tije's sleutel raakt alleen Tije's notities.
  env.DB.raw.prepare('INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating) VALUES (?, ?, ?, ?, ?)').run('ang-1', muga.wine.id, angela.id, '2026-01-01', 88);
  // Een lege of geheel onleesbare lijst wist niets, tenzij Wijnnotities uitdrukkelijk bevestigt dat er geen notities meer zijn.
  assert.equal((await sync(env, token, [])).status, 409);
  assert.equal((await linkCall(env, '/api/link/tastings/sync', token, { method: 'POST', body: { tastings: [{ id: 'x y' }], confirm_empty: true } })).status, 409);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM tasting_notes').get().n, 2);
  r = await linkCall(env, '/api/link/tastings/sync', token, { method: 'POST', body: { tastings: [], confirm_empty: true } });
  assert.equal(r.json.removed, 1);
  assert.deepEqual(env.DB.raw.prepare('SELECT id FROM tasting_notes').all().map((x) => x.id), ['ang-1']);

  // In de wijnkelder niet te verwijderen (dat gaat via Wijnnotities); oude notities wel.
  await sync(env, token, [wnNote('n3', muga.wine.id)]);
  const n3 = env.DB.raw.prepare('SELECT id FROM tasting_notes WHERE external_id = ?').get('n3').id;
  assert.equal((await call(worker, env, `/api/wines/${muga.wine.id}/tastings/${n3}`, { method: 'DELETE', token: tije.token })).status, 409);
  // De wijnpagina toont de notitie met bron en details.
  const page = await call(worker, env, `/api/wines/${muga.wine.id}`, { token: angela.token });
  const shown = page.json.tastings.find((t) => t.id === n3);
  assert.equal(shown.source, 'wijnnotities'); assert.deepEqual(shown.details.together, ['Angela']); assert.equal(shown.external_id, undefined);
  // Zonder koppelsleutel of met een sessie: geen toegang.
  assert.equal((await call(worker, env, '/api/link/tastings/sync', { method: 'POST', origin: null, body: { tastings: [] } })).status, 401);
  assert.equal((await call(worker, env, '/api/link/tastings/sync', { method: 'POST', token: tije.token, body: { tastings: [] } })).status, 401);
  assert.equal((await sync(env, token, 'geen lijst')).status, 400);
  // Ontkoppeld → de notitie kan niet meer terugkomen en mag in de wijnkelder worden verwijderd.
  assert.equal((await linkCall(env, '/api/link/revoke', token, { method: 'POST' })).status, 200);
  assert.equal((await call(worker, env, `/api/wines/${muga.wine.id}/tastings/${n3}`, { method: 'DELETE', token: tije.token })).status, 200);
});

test('gewijzigde proefdatum zoekt opnieuw een fles per proever', async () => {
  const env = setupEnv();
  const user = await seedUser(env);
  const a = (await link(env, user)).token;
  const b = (await link(env, await seedUser(env, { role: 'member' }))).token;
  const { wine } = await seedWine(env, user, { name: 'Test', type: 'rood', quantity: 2 });
  const db = env.DB.raw;
  const bottles = db.prepare('SELECT id FROM bottles WHERE wine_id = ?').all(wine.id);
  for (const [i, date] of ['2026-12-01', '2026-12-20'].entries()) {
    db.prepare("UPDATE bottles SET status='consumed',removed_at=? WHERE id=?").run(date, bottles[i].id);
  }
  const send = async (token, id, date, version) => {
    const res = await sync(env, token, [wnNote(id, wine.id, { tasted_on: date, updated_at: version })]);
    assert.equal(res.status, 200);
    return db.prepare('SELECT bottle_id FROM tasting_notes WHERE external_id=?').get(id).bottle_id;
  };
  assert.equal(await send(a, 'a', '2026-12-01', 1), bottles[0].id);
  assert.equal(await send(b, 'b', '2026-12-20', 1), bottles[1].id);
  assert.equal(await send(a, 'a', '2026-12-20', 2), bottles[1].id);
  assert.equal(await send(a, 'a', '2026-12-10', 3), null);
  assert.equal(await send(b, 'b', '2026-12-20', 1), bottles[1].id);
});

test('proefnotities uit Wijnnotities: bij de gedronken fles in de historie, samen gedronken = één fles', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  const muga = await seedWine(env, tije, { name: 'Reserva', producer: 'Muga', type: 'rood', quantity: 3 });
  const tLink = (await link(env, tije)).token;
  const aLink = (await link(env, angela)).token;
  const ids = (await linkCall(env, `/api/link/wines/${muga.wine.id}/bottles`, tLink)).json.bottles.map((b) => b.id);

  // Eerst de notitie (zoals in Wijnnotities), daarna de fles afboeken → notitie komt bij die fles.
  await sync(env, tLink, [wnNote('t1', muga.wine.id, { tasted_on: '2026-12-01' })]);
  assert.equal(env.DB.raw.prepare('SELECT bottle_id FROM tasting_notes WHERE external_id = ?').get('t1').bottle_id, null);
  await linkCall(env, `/api/link/wines/${muga.wine.id}/consume`, tLink, { method: 'POST', body: { bottle_ids: [ids[0]], date: '2026-12-02' } });
  assert.equal(env.DB.raw.prepare('SELECT bottle_id FROM tasting_notes WHERE external_id = ?').get('t1').bottle_id, ids[0]);
  // Angela schreef bij dezelfde avond ook een notitie → dezelfde fles, ook al is er nog een fles afgeboekt op die dag.
  await call(worker, env, `/api/wines/${muga.wine.id}/bottles/${ids[1]}/remove`, { method: 'POST', token: tije.token, body: { reason: 'consumed', date: '2026-12-01' } });
  await sync(env, aLink, [wnNote('a1', muga.wine.id, { tasted_on: '2026-12-02', together: ['Tije'] })]);
  const a1 = env.DB.raw.prepare('SELECT user_id, bottle_id FROM tasting_notes WHERE external_id = ?').get('a1');
  assert.equal(a1.user_id, angela.id);
  assert.equal(a1.bottle_id, ids[0]); // zelfde fles als Tije (samen gedronken)
  // Te ver van de proefdatum → geen fles.
  await sync(env, tLink, [wnNote('t1', muga.wine.id, { tasted_on: '2026-12-01' }), wnNote('t2', muga.wine.id, { tasted_on: '2026-06-01' })]);
  assert.equal(env.DB.raw.prepare('SELECT bottle_id FROM tasting_notes WHERE external_id = ?').get('t2').bottle_id, null);

  const hist = await call(worker, env, '/api/history', { token: angela.token });
  const b0 = hist.json.bottles.find((b) => b.id === ids[0]);
  assert.equal(b0.tastings[0].user_name, 'Tije'); assert.equal(b0.tastings[0].rating, 90); assert.equal(b0.rating, 90);
  assert.ok(hist.json.activity.some((a) => a.action === 'tasting.added' && a.details?.via === 'Wijnnotities'));

  // Fles terug in de kelder → notitie los van de fles; opnieuw afboeken → weer gekoppeld.
  await call(worker, env, `/api/wines/${muga.wine.id}/bottles/${ids[0]}/restore`, { method: 'POST', token: tije.token, body: {} });
  assert.equal(env.DB.raw.prepare('SELECT bottle_id FROM tasting_notes WHERE external_id = ?').get('t1').bottle_id, null);
  await call(worker, env, `/api/wines/${muga.wine.id}/bottles/${ids[0]}/remove`, { method: 'POST', token: tije.token, body: { reason: 'consumed', date: '2026-12-01' } });
  assert.equal(env.DB.raw.prepare('SELECT bottle_id FROM tasting_notes WHERE external_id = ?').get('t1').bottle_id, ids[0]);
});

test('proefnotities uit Wijnnotities: overgezette oude notitie wordt overgenomen, niet verdubbeld; export laat ze weg', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  const w = await seedWine(env, tije, { name: 'Reserva', producer: 'Muga', type: 'rood', quantity: 1 });
  env.DB.raw.prepare('INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating) VALUES (?, ?, ?, ?, ?)').run('oud-1', w.wine.id, tije.id, '2025-01-01', 84);
  env.DB.raw.prepare('INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating) VALUES (?, ?, ?, ?, ?)').run('oud-ang', w.wine.id, angela.id, '2025-01-01', 80);
  const { token } = await link(env, tije);
  // Iemand anders z'n oude notitie kan niet worden overgenomen.
  await sync(env, token, [wnNote('x1', w.wine.id, { cellar_tasting_id: 'oud-ang' }), wnNote('n-oud', w.wine.id, { cellar_tasting_id: 'oud-1', rating: 4 })]);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM tasting_notes').get().n, 3);
  const taken = env.DB.raw.prepare('SELECT source, external_id, rating FROM tasting_notes WHERE id = ?').get('oud-1');
  assert.deepEqual({ ...taken }, { source: 'wijnnotities', external_id: 'n-oud', rating: 84 });
  assert.equal(env.DB.raw.prepare('SELECT source FROM tasting_notes WHERE id = ?').get('oud-ang').source, null);
  // De export naar Wijnnotities bevat geen notities die uit Wijnnotities komen (anders kwamen ze dubbel terug).
  const r = await linkCall(env, '/api/link/tastings', token);
  assert.deepEqual(r.json.tastings.map((t) => t.id), []);
});

test('smaakprofiel: waarnemingen uit Wijnnotities (aroma\'s, zuur, tannine, body)', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const a = await seedWine(env, tije, { name: 'A', type: 'rood', quantity: 1 });
  const b = await seedWine(env, tije, { name: 'B', type: 'rood', quantity: 1 });
  const { token } = await link(env, tije);
  await sync(env, token, [
    wnNote('p1', a.wine.id, { rating: 4.5 }),
    wnNote('p2', b.wine.id, { rating: 2.5, nose_aromas: ['Kers'], palate_aromas: [], acidity_level: 'laag', tannin_level: 'hoog' }),
  ]);
  const taste = (await call(worker, env, '/api/insights/taste', { token: tije.token })).json;
  const p = taste.perUser.find((x) => x.user.name === 'Tije');
  assert.equal(p.tastings, 2); assert.equal(p.observed, 2);
  assert.deepEqual(p.byAroma[0], { label: 'kers', avg: 70, n: 2 });
  assert.deepEqual(p.byStructure.acidity.map((x) => [x.label, x.avg]), [['hoog', 90], ['laag', 50]]);
  assert.deepEqual(p.byStructure.tannin.map((x) => x.label), ['gemiddeld', 'hoog']);
});

test('proefnotities uit Wijnnotities: ook een grote eerste ronde blijft onder 50 databasevragen (gratis D1)', async () => {
  const env = setupEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const { token } = await link(env, tije);
  const wineIds = [];
  for (let i = 0; i < 150; i++) {
    const id = crypto.randomUUID();
    env.DB.raw.prepare('INSERT INTO wines (id, name, type) VALUES (?, ?, ?)').run(id, `Wijn ${i}`, 'rood');
    env.DB.raw.prepare("INSERT INTO bottles (id, wine_id, status, removed_at, added_by) VALUES (?, ?, 'consumed', '2026-12-01', ?)").run(crypto.randomUUID(), id, tije.id);
    wineIds.push(id);
  }
  const notes = [];
  for (let i = 0; i < 300; i++) {
    const old = `oud-${i}`;
    if (i < 200) env.DB.raw.prepare('INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating) VALUES (?, ?, ?, ?, ?)').run(old, wineIds[i % 150], tije.id, '2026-12-01', 80);
    notes.push(wnNote(`n-${i}`, wineIds[i % 150], { cellar_tasting_id: i < 200 ? old : undefined }));
  }
  // Tel losse queries zoals D1 ze telt: elke all/first/run is er één, een batch telt als één.
  let queries = 0;
  const { prepare, batch } = env.DB;
  env.DB.prepare = (sql) => {
    const s = prepare(sql);
    const bind = s.bind;
    const wrapCalls = (o) => { for (const k of ['all', 'first', 'run']) { const f = o[k]; o[k] = (...a) => { if (!o._inBatch) queries++; return f(...a); }; } return o; };
    s.bind = (...a) => wrapCalls(bind(...a));
    return wrapCalls(s);
  };
  env.DB.batch = async (stmts) => { queries++; for (const st of stmts) st._inBatch = true; return batch(stmts); };
  const r = await sync(env, token, notes);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.added, 100); assert.equal(r.json.updated, 200);
  assert.ok(queries < 50, `te veel databasevragen: ${queries}`);
  // Eén fles per wijn en per persoon één notitie per fles: 150 van de 300 notities krijgen een fles.
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM tasting_notes WHERE source = 'wijnnotities' AND bottle_id IS NOT NULL").get().n, 150);
  console.log(`databasevragen: ${queries}`);
});

test('overzetten behoudt 86 punten bij 4,5 sterren tot de gebruiker de waardering wijzigt', async () => {
  const env = setupEnv();
  const user = await seedUser(env);
  const { token } = await link(env, user);
  const { wine } = await seedWine(env, user, { name: 'Test', type: 'rood', quantity: 1 });
  env.DB.raw.prepare("INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating) VALUES ('oud', ?, ?, '2026-01-01', 86)").run(wine.id, user.id);
  for (const [updated_at, rating, expected] of [[1, 4.5, 86], [2, 4.5, 86], [3, 5, 100], [4, null, null]]) {
    const result = await sync(env, token, [wnNote('kopie', wine.id, { cellar_tasting_id: 'oud', rating, updated_at })]);
    assert.equal(result.status, 200);
    assert.equal(env.DB.raw.prepare("SELECT rating FROM tasting_notes WHERE id = 'oud'").get().rating, expected);
  }
});

test('alleen de nieuwste lijst geldt, ook als een oudere batch later schrijft', async () => {
  const env = setupEnv();
  const user = await seedUser(env);
  const { token } = await link(env, user);
  const { wine } = await seedWine(env, user, { name: 'Test', type: 'rood', quantity: 1 });
  const send = (revision, ids) => linkCall(env, '/api/link/tastings/sync', token, { method: 'POST',
    body: { revision, confirm_empty: true, tastings: ids.map(id => wnNote(id, wine.id, { updated_at: revision, rating: revision })) } });
  assert.equal((await send(1, ['a', 'b'])).status, 200);
  const batch = env.DB.batch;
  env.DB.batch = async (rows) => {
    env.DB.batch = batch;
    assert.equal((await send(3, ['a', 'b'])).status, 200);
    return batch(rows);
  };
  assert.equal((await send(2, ['a', 'c'])).json.skipped, true);
  assert.equal((await send(3, [])).json.skipped, true);
  assert.equal((await send(undefined, [])).json.skipped, true);
  assert.equal((await send(-1, [])).status, 400);
  const rows = () => env.DB.raw.prepare('SELECT external_id, rating FROM tasting_notes ORDER BY external_id').all().map(r => [r.external_id, r.rating]);
  assert.deepEqual(rows(), [['a', 60], ['b', 60]]);
  assert.equal((await send(4, [])).json.removed, 2);
  assert.equal((await send(3, ['b'])).json.skipped, true);
  assert.deepEqual(rows(), []);
});

test('alleen een complete stroom van 2001 notities mag de vorige lijst vervangen', async () => {
  const env = setupEnv();
  const user = await seedUser(env);
  const { token } = await link(env, user);
  const { wine } = await seedWine(env, user, { name: 'Test', type: 'rood', quantity: 1 });
  await sync(env, token, [wnNote('origineel', wine.id)]);
  const send = lines => linkCall(env, '/api/link/tastings/sync', token, {
    method: 'POST', headers: { 'content-type': 'application/x-ndjson' },
    body: lines.map(row => JSON.stringify(row) + '\n').join(''),
  });
  const lines = [{ revision: 4, count: 2001 }];
  for (let offset = 0; offset < 2001; offset += 100) {
    const notes = Array.from({ length: Math.min(100, 2001 - offset) }, (_, i) =>
      ({ id: 'n' + (offset + i), cellar_wine_id: wine.id, updated_at: 4 }));
    lines.push({ offset, notes });
  }
  for (const bad of [lines.slice(0, -1), [lines[0], lines[2]], [...lines, lines[1]]]) {
    assert.equal((await send(bad)).status, 400);
    assert.equal(env.DB.raw.prepare('SELECT external_id FROM tasting_notes').get().external_id, 'origineel');
  }
  const ok = await send(lines);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.added, 2001);
  assert.equal(ok.json.removed, 1);
  assert.equal((await send(lines)).json.skipped, true);
});

test('eigen kelder verwerkt 2001 notities en 250 fleskoppelingen en draait een mislukte lijst volledig terug', async () => {
  const { makeHouseholds } = await import('./harness.mjs');
  const { tenantEnv } = await import('../src/tenant.js');
  const { linkSyncTastings } = await import('../src/tastingSync.js');
  const households = await makeHouseholds();
  const id = crypto.randomUUID();
  const env = tenantEnv(makeEnv({ HOUSEHOLDS: households }), id);
  const user = { id: crypto.randomUUID() };
  await env.DB.prepare("INSERT INTO users (id,name,role) VALUES (?, 'Test', 'admin')").bind(user.id).run();
  const db = households.dbs.get(id);
  for (let i = 0; i < 250; i++) {
    db.prepare("INSERT INTO wines (id,name,type) VALUES (?, 'Test', 'rood')").run('w'+i);
    db.prepare("INSERT INTO bottles (id,wine_id,status,removed_at,added_by) VALUES (?,?,'consumed','2026-12-01',?)")
      .run('b'+i, 'w'+i, user.id);
  }
  const send = revision => {
    const lines = [{ revision, count: 2001 }];
    for (let offset = 0; offset < 2001; offset += 100) {
      lines.push({ offset, notes: Array.from({ length: Math.min(100, 2001 - offset) }, (_, i) =>
        wnNote('n'+(offset+i), 'w'+((offset+i)%250), { updated_at: revision })) });
    }
    const request = req('/api/link/tastings/sync', { method: 'POST', headers: { 'Content-Type': 'application/x-ndjson' },
      body: lines.map(line => JSON.stringify(line)+'\n').join('') });
    return linkSyncTastings(request, env, { user }).then(r => r.json());
  };
  assert.equal((await send(1)).added, 2001);
  const totals = () => db.prepare('SELECT COUNT(*) AS n, COUNT(bottle_id) AS linked, MAX(external_updated_at) AS version FROM tasting_notes').get();
  assert.deepEqual({ ...totals() }, { n: 2001, linked: 250, version: 1 });
  db.exec("CREATE TRIGGER stop BEFORE UPDATE ON tasting_notes WHEN OLD.external_id='n2000' BEGIN SELECT RAISE(FAIL,'Testfout'); END");
  await assert.rejects(send(2), /Testfout/);
  assert.equal(totals().version, 1);
  db.exec('DROP TRIGGER stop');
  assert.equal((await send(2)).updated, 2001);
  assert.equal(totals().version, 2);
});
