// Eigen wijnkelders: uitnodigen (alleen hoofdbeheerder), eigen database per huishouden, volledige afscherming.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as webauthn from '@simplewebauthn/server';
import { makeEnv, makeHouseholds, seedUser, call, confirmFor } from './harness.mjs';
import { render } from '../scripts/tenant-schema.mjs';

const challenges = new Map();
const moduleMock = mock.module('@simplewebauthn/server', {
  namedExports: {
    ...webauthn,
    verifyRegistrationResponse: async ({ response, expectedChallenge }) => {
      assert.equal(expectedChallenge, challenges.get(response.id));
      return { verified: true, registrationInfo: { credential: { id: response.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ['internal'] }, credentialDeviceType: 'singleDevice', credentialBackedUp: false } };
    },
  },
});
const { default: worker } = await import('../src/index.js');
test.after(() => moduleMock.restore());

const REDIRECT = 'https://wijnproefnotities.app/#/wijnkelder-koppeling';
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

async function setup() {
  const env = makeEnv({ HOUSEHOLDS: await makeHouseholds(), WIJNNOTITIES_REDIRECT: REDIRECT });
  const tije = await seedUser(env, { name: 'Tije' });
  return { env, tije };
}

async function register(env, inviteToken, credId) {
  const o = await call(worker, env, '/api/auth/register/options', { method: 'POST', body: { invite: inviteToken } });
  assert.equal(o.status, 200, JSON.stringify(o.json));
  challenges.set(credId, o.json.options.challenge);
  const v = await call(worker, env, '/api/auth/register/verify', { method: 'POST', body: { challengeId: o.json.challengeId, response: { id: credId } } });
  assert.equal(v.status, 201, JSON.stringify(v.json));
  return { id: v.json.user.id, name: v.json.user.name, role: v.json.user.role, token: v.json.token };
}

async function ownCellarUser(env, owner, name = 'Marieke', credId = `cred-${name}`) {
  const inv = await call(worker, env, '/api/admin/invites', { method: 'POST', token: owner.token, body: { name, own_cellar: true, confirm: await confirmFor(worker, env, owner) } });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  assert.equal(inv.json.own_cellar, true);
  return register(env, inv.json.token, credId);
}

async function addWine(env, user, body) {
  const r = await call(worker, env, '/api/wines', { method: 'POST', token: user.token, body: { type: 'rood', quantity: 2, ...body } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.wine?.id);
  return r.json.wine;
}

async function wineNames(env, user) {
  const r = await call(worker, env, '/api/wines', { token: user.token });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return (r.json.wines || r.json).map((w) => w.name).sort();
}

test('schema van een eigen wijnkelder is gelijk aan schema.sql, zonder centrale tabellen', () => {
  const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  const file = readFileSync(new URL('../src/tenantSchema.js', import.meta.url), 'utf8');
  assert.equal(file, render(schema), 'Draai: node scripts/tenant-schema.mjs');
  for (const t of ['sessions', 'credentials', 'app_links', 'invites', 'push_subscriptions', 'households']) {
    assert.doesNotMatch(file, new RegExp(`EXISTS ${t} `), `${t} hoort niet in de database van een huishouden`);
  }
  for (const t of ['wines', 'bottles', 'tasting_notes', 'settings', 'activity', 'users']) assert.match(file, new RegExp(`EXISTS ${t} `));
});

test('uitnodigen voor een eigen wijnkelder kan alleen de hoofdbeheerder; geen vrije registratie', async () => {
  const { env, tije } = await setup();
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  assert.equal((await call(worker, env, '/api/admin/invites', { method: 'POST', token: angela.token, body: { name: 'X', own_cellar: true } })).status, 403);
  assert.equal((await call(worker, env, '/api/auth/register/options', { method: 'POST', body: { name: 'Vrij' } })).status, 400);
  const marieke = await ownCellarUser(env, tije);
  assert.equal(marieke.role, 'admin', 'beheerder van de eigen wijnkelder');
  // Beheerder van een eigen wijnkelder mag zelf niemand uitnodigen.
  const r = await call(worker, env, '/api/admin/invites', { method: 'POST', token: marieke.token, body: { name: 'Vriend', role: 'member' } });
  assert.equal(r.status, 403);
  const me = await call(worker, env, '/api/auth/me', { token: marieke.token });
  assert.equal(me.json.user.household, 'Wijnkelder van Marieke');
  assert.equal(me.json.user.owner, false);
  assert.equal((await call(worker, env, '/api/auth/me', { token: tije.token })).json.user.owner, true);
  const hh = await env.DB.prepare('SELECT * FROM households').all();
  assert.equal(hh.results.length, 1);
  assert.equal((await env.DB.prepare('SELECT household_id FROM users WHERE id = ?').bind(marieke.id).first()).household_id, hh.results[0].id);
});

test('eigen wijnkelder: eigen database, geen enkele wijn, fles of notitie van een ander huishouden', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije, 'Marieke');
  const kees = await ownCellarUser(env, tije, 'Kees');
  const a = await addWine(env, tije, { name: 'Barolo van Tije' });
  const b = await addWine(env, marieke, { name: 'Rioja van Marieke' });
  await addWine(env, kees, { name: 'Chablis van Kees' });

  assert.deepEqual(await wineNames(env, tije), ['Barolo van Tije']);
  assert.deepEqual(await wineNames(env, marieke), ['Rioja van Marieke']);
  assert.deepEqual(await wineNames(env, kees), ['Chablis van Kees']);
  // Ook niet via een direct id.
  assert.equal((await call(worker, env, `/api/wines/${a.id}`, { token: tije.token })).status, 200);
  assert.equal((await call(worker, env, `/api/wines/${b.id}`, { token: marieke.token })).status, 200);
  assert.equal((await call(worker, env, `/api/wines/${a.id}`, { token: marieke.token })).status, 404);
  assert.equal((await call(worker, env, `/api/wines/${b.id}`, { token: tije.token })).status, 404);
  assert.equal((await call(worker, env, `/api/wines/${b.id}`, { token: kees.token })).status, 404);
  assert.equal((await call(worker, env, `/api/wines/${b.id}`, { method: 'DELETE', token: kees.token })).status, 404);
  // De D1-database van het oorspronkelijke huishouden bevat de wijn van Marieke niet.
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM wines').first()).n, 1);
  // Alle functies blijven werken in een eigen wijnkelder.
  for (const path of ['/api/stats', '/api/history', '/api/tastings', '/api/wishlist', '/api/insights/taste', '/api/map', '/api/producers', '/api/locations', '/api/notifications', '/api/export.json']) {
    const r = await call(worker, env, path, { token: marieke.token });
    assert.equal(r.status, 200, `${path}: ${r.text.slice(0, 200)}`);
  }
  const exp = await call(worker, env, '/api/export.json', { token: marieke.token });
  assert.ok(!exp.text.includes('Barolo van Tije'));
  // Ook leden van andere huishoudens zijn nergens zichtbaar.
  for (const [u, other] of [[tije, 'Marieke'], [marieke, 'Tije'], [marieke, 'Kees']]) {
    for (const path of ['/api/export.json', '/api/insights/taste']) {
      const r = await call(worker, env, path, { token: u.token });
      assert.doesNotMatch(r.text, new RegExp(other), `${u.name} ziet ${other} via ${path}`);
    }
  }
  // Activiteit staat in de eigen database.
  const hid = (await env.DB.prepare('SELECT household_id FROM users WHERE id = ?').bind(marieke.id).first()).household_id;
  const own = env.HOUSEHOLDS.dbs.get(hid);
  assert.ok(own.prepare("SELECT COUNT(*) AS n FROM activity WHERE action = 'user.registered'").get().n >= 1);
  assert.equal(own.prepare('SELECT COUNT(*) AS n FROM wines').get().n, 1);
});

test('beheer in een eigen wijnkelder ziet en wijzigt alleen de eigen leden', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const list = await call(worker, env, '/api/admin/users', { token: marieke.token });
  assert.deepEqual(list.json.users.map((u) => u.name), ['Marieke']);
  assert.equal(list.json.households, undefined);
  assert.equal((await call(worker, env, `/api/admin/users/${tije.id}`, { method: 'PATCH', token: marieke.token, body: { disabled: true } })).status, 404);
  assert.equal((await call(worker, env, `/api/admin/users/${tije.id}`, { method: 'DELETE', token: marieke.token })).status, 404);
  assert.equal((await call(worker, env, '/api/admin/households', { token: marieke.token })).status, 403);
  const own = await call(worker, env, '/api/admin/users', { token: tije.token });
  assert.deepEqual(own.json.users.map((u) => u.name), ['Tije']);
  assert.equal(own.json.households.length, 1);
  assert.deepEqual(own.json.households[0].members.map((m) => m.name), ['Marieke']);
});

test("foto's: een foto van een ander huishouden is onbruikbaar en onverwijderbaar", async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const up = await call(worker, env, '/api/photos', { method: 'POST', token: tije.token, body: new Uint8Array(300).fill(7).buffer, headers: { 'Content-Type': 'image/jpeg' } });
  assert.equal(up.status, 201);
  const r = await call(worker, env, '/api/wines', { method: 'POST', token: marieke.token, body: { name: 'Leen', type: 'wit', quantity: 1, label_image_key: up.json.key } });
  assert.equal(r.status, 400);
  await call(worker, env, `/api/photos/${encodeURIComponent(up.json.key)}`, { method: 'DELETE', token: marieke.token });
  assert.ok(env.FOTOS.store.has(up.json.key), 'foto van Tije blijft staan');
  const own = await call(worker, env, '/api/photos', { method: 'POST', token: marieke.token, body: new Uint8Array(300).fill(8).buffer, headers: { 'Content-Type': 'image/jpeg' } });
  assert.ok(env.FOTOS.store.get(own.json.key).customMetadata.household);
  assert.equal((await call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body: { name: 'Leen', type: 'wit', quantity: 1, label_image_key: own.json.key } })).status, 400);
});

async function linkWijnnotities(env, user) {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const a = await call(worker, env, '/api/links/authorize', { method: 'POST', token: user.token, body: { confirm: await confirmFor(worker, env, user), client: 'wijnnotities', redirect_uri: REDIRECT, state: 'state-1234567890abcdef', code_challenge: challenge, code_challenge_method: 'S256' } });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  const code = new URL(a.json.redirect_url.replace('#/wijnkelder-koppeling?', '?')).searchParams.get('code');
  const t = await call(worker, env, '/api/links/token', { method: 'POST', origin: null, body: { client: 'wijnnotities', redirect_uri: REDIRECT, code, code_verifier: verifier } });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  return t.json;
}

test('Wijnnotities: uitnodiging aanvragen met de sleutel van de hoofdbeheerder; koppeling ziet alleen de eigen kelder', async () => {
  const { env, tije } = await setup();
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  const tijeLink = (await linkWijnnotities(env, tije)).access_token;
  const angelaLink = (await linkWijnnotities(env, angela)).access_token;
  const ask = (token, body) => call(worker, env, '/api/link/admin/invites', { method: 'POST', origin: null, token, body });

  assert.equal((await ask(angelaLink, { name: 'Marieke', ref: 'u_marieke' })).status, 403);
  assert.equal((await ask(tijeLink, { name: 'Marieke', ref: 'ongeldig account!' })).status, 400);
  const inv = await ask(tijeLink, { name: 'Marieke', ref: 'u_marieke' });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  let st = await call(worker, env, '/api/link/admin/invites', { origin: null, token: tijeLink });
  assert.equal(st.json.accounts.u_marieke.status, 'invited');
  // Een nieuwe aanvraag vervangt de open uitnodiging (de oude link werkt dan niet meer).
  const inv2 = await ask(tijeLink, { name: 'Marieke', ref: 'u_marieke' });
  assert.equal((await call(worker, env, '/api/auth/register/options', { method: 'POST', body: { invite: inv.json.token } })).status, 400);
  const marieke = await register(env, inv2.json.token, 'cred-m');
  st = await call(worker, env, '/api/link/admin/invites', { origin: null, token: tijeLink });
  assert.equal(st.json.accounts.u_marieke.status, 'active');
  assert.equal((await ask(tijeLink, { name: 'Marieke', ref: 'u_marieke' })).status, 409, 'één eigen wijnkelder per account');

  await addWine(env, tije, { name: 'Barolo van Tije' });
  await addWine(env, marieke, { name: 'Rioja van Marieke' });
  const ml = await linkWijnnotities(env, marieke);
  assert.equal(ml.user.external_ref, 'u_marieke', 'Wijnnotities kan controleren voor welk account deze wijnkelder is');
  const wines = await call(worker, env, '/api/link/wines', { origin: null, token: ml.access_token });
  assert.deepEqual(wines.json.wines.map((w) => w.name), ['Rioja van Marieke']);
  const tw = await call(worker, env, '/api/link/wines', { origin: null, token: tijeLink });
  assert.deepEqual(tw.json.wines.map((w) => w.name), ['Barolo van Tije']);
  // Flessen afboeken en proefnotities doorgeven werken in de eigen wijnkelder, en alleen daar.
  const rioja = wines.json.wines[0];
  const bottles = await call(worker, env, `/api/link/wines/${rioja.id}/bottles`, { origin: null, token: ml.access_token });
  assert.equal(bottles.json.bottles.length, 2);
  const c = await call(worker, env, `/api/link/wines/${rioja.id}/consume`, { method: 'POST', origin: null, token: ml.access_token, body: { bottle_ids: [bottles.json.bottles[0].id] } });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.equal((await call(worker, env, `/api/link/wines/${rioja.id}/bottles`, { origin: null, token: tijeLink })).status, 404);
  const note = { id: 'n1', cellar_wine_id: rioja.id, tasted_on: new Date().toISOString().slice(0, 10), rating: 4, created_at: Date.now(), updated_at: 1, text: 'Lekker' };
  const s1 = await call(worker, env, '/api/link/tastings/sync', { method: 'POST', origin: null, token: ml.access_token, body: { tastings: [note] } });
  assert.equal(s1.json.added, 1, JSON.stringify(s1.json));
  const s2 = await call(worker, env, '/api/link/tastings/sync', { method: 'POST', origin: null, token: tijeLink, body: { tastings: [{ ...note, id: 'n2' }] } });
  assert.equal(s2.json.missing_wine, 1, 'de wijn van Marieke bestaat niet in de kelder van Tije');
  const hist = await call(worker, env, '/api/tastings', { token: marieke.token });
  assert.equal(hist.status, 200);
  assert.match(hist.text, /Lekker/);
  // Claude-connector van Marieke ziet alleen haar kelder.
  const key = await call(worker, env, '/api/links/claude', { method: 'POST', token: marieke.token, body: { confirm: await confirmFor(worker, env, marieke) } });
  const mcp = await call(worker, env, '/mcp', { method: 'POST', origin: null, token: key.json.token, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'zoek_wijnen', arguments: {} } } });
  assert.equal(mcp.status, 200, mcp.text);
  assert.match(mcp.text, /Rioja van Marieke/);
  assert.doesNotMatch(mcp.text, /Barolo/);
  // Marieke's sleutel kan geen uitnodigingen aanvragen.
  assert.equal((await ask(ml.access_token, { name: 'X', ref: 'u_x' })).status, 403);
});

test('eigen wijnkelder uitschakelen: sessies en koppelingen stoppen direct, gegevens blijven', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  await addWine(env, marieke, { name: 'Rioja van Marieke' });
  const link = (await linkWijnnotities(env, marieke)).access_token;
  const { households } = (await call(worker, env, '/api/admin/households', { token: tije.token })).json;
  assert.equal((await call(worker, env, `/api/admin/households/${households[0].id}`, { method: 'PATCH', token: tije.token, body: { disabled: true } })).status, 200);
  assert.equal((await call(worker, env, '/api/auth/me', { token: marieke.token })).status, 401);
  assert.equal((await call(worker, env, '/api/link/wines', { origin: null, token: link })).status, 401);
  await call(worker, env, `/api/admin/households/${households[0].id}`, { method: 'PATCH', token: tije.token, body: { disabled: false } });
  assert.equal((await call(worker, env, '/api/link/wines', { origin: null, token: link })).status, 200);
});

test('cron: meldingen per huishouden, zonder fouten', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  await addWine(env, marieke, { name: 'Rioja van Marieke' });
  await call(worker, env, '/api/notifications/prefs', { method: 'PUT', token: marieke.token, body: { weekly_day: null, drink_window: true, low_stock: true } });
  const errors = [];
  const orig = console.error; console.error = (...a) => errors.push(a.join(' '));
  try { await worker.scheduled({}, { ...env, fetch: undefined }, {}); } finally { console.error = orig; }
  assert.deepEqual(errors.filter((e) => !e.startsWith('nieuws')), []);
});

test('AI: één sleutel van de hoofdbeheerder voor iedereen, onzichtbaar voor anderen; Sonnet standaard; dag- en weeklimiet', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const key = `sk-ant-api03-${'K'.repeat(40)}`;
  // Alleen de hoofdbeheerder beheert de sleutel.
  assert.equal((await call(worker, env, '/api/ai/settings', { method: 'PUT', token: marieke.token, body: { provider: 'anthropic', model: 'claude-opus-5-6', api_key: key } })).status, 403);
  assert.equal((await call(worker, env, '/api/ai/settings', { method: 'DELETE', token: marieke.token })).status, 403);
  assert.equal((await call(worker, env, '/api/ai/test', { method: 'POST', token: marieke.token })).status, 403);
  const put = await call(worker, env, '/api/ai/settings', { method: 'PUT', token: tije.token, body: { provider: 'anthropic', model: 'claude-opus-5-6', api_key: key } });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.json.can_edit, true);
  assert.ok(put.json.active.key_hint);

  const s = await call(worker, env, '/api/ai/settings', { token: marieke.token });
  assert.equal(s.status, 200);
  assert.equal(s.json.can_edit, false);
  assert.equal(s.json.active.model, 'claude-sonnet-5-6', 'genodigden standaard op Sonnet, ook als de hoofdbeheerder Opus koos');
  assert.equal(s.json.active.key_hint, null);
  assert.doesNotMatch(s.text, /sk-ant|KKKK/);
  assert.deepEqual(s.json.models.map((m) => m.id), ['claude-sonnet-5-6', 'claude-opus-5-6']);
  assert.deepEqual(s.json.quota.ai, { day: 0, day_limit: 60, week: 0, week_limit: 180 });
  assert.deepEqual(s.json.quota.chat, { day: 0, day_limit: 120, week: 0, week_limit: 300 });

  const seen = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    assert.ok(String(url).startsWith('https://api.anthropic.com/'), String(url));
    seen.push({ key: new Headers(opts.headers).get('x-api-key'), body: JSON.parse(opts.body) });
    return Response.json({ content: [{ type: 'text', text: JSON.stringify({ changes: [] }) }] });
  };
  try {
    const w = await addWine(env, marieke, { name: 'Rioja van Marieke' });
    const review = (token, wine, body = {}) => call(worker, env, '/api/ai/review', { method: 'POST', token, body: { wine_id: wine, use_photos: false, ...body } });
    let r = await review(marieke.token, w.id);
    assert.equal(r.status, 200, r.text);
    assert.equal(seen[0].key, key, 'de sleutel van de hoofdbeheerder');
    assert.equal(seen[0].body.model, 'claude-sonnet-5-6');
    r = await review(marieke.token, w.id, { model: 'claude-opus-5-6' });
    assert.equal(r.status, 200, r.text);
    assert.equal(seen[1].body.model, 'claude-opus-5-6');
    assert.equal((await review(marieke.token, w.id, { model: 'claude-haiku-4-5' })).status, 400);

    // Daglimiet: na 60 AI-acties vandaag niet meer (de geweigerde telt niet mee).
    const { quota } = (await call(worker, env, '/api/ai/settings', { token: marieke.token })).json;
    assert.equal(quota.ai.day, 2, 'een ongeldige keuze telt niet mee');
    const dayKey = (await env.DB.prepare("SELECT key FROM rate_limits WHERE key LIKE 'q:ai:d:%'").first()).key;
    const weekKey = (await env.DB.prepare("SELECT key FROM rate_limits WHERE key LIKE 'q:ai:w:%'").first()).key;
    await env.DB.prepare('UPDATE rate_limits SET count = 60 WHERE key = ?').bind(dayKey).run();
    r = await review(marieke.token, w.id);
    assert.equal(r.status, 429);
    assert.match(r.json.error, /daglimiet van 60 AI-acties/);
    assert.equal((await env.DB.prepare('SELECT count FROM rate_limits WHERE key = ?').bind(weekKey).first()).count, 2, 'weekteller teruggezet');
    // Weeklimiet: 180 per week.
    await env.DB.prepare('UPDATE rate_limits SET count = 0 WHERE key = ?').bind(dayKey).run();
    await env.DB.prepare('UPDATE rate_limits SET count = 180 WHERE key = ?').bind(weekKey).run();
    r = await review(marieke.token, w.id);
    assert.equal(r.status, 429);
    assert.match(r.json.error, /weeklimiet van 180 AI-acties/);
    assert.equal(seen.length, 2, 'geen AI-aanroep boven de limiet');

    // Tije (oorspronkelijk huishouden) heeft geen dag- of weeklimiet en houdt zijn eigen model.
    const tw = await addWine(env, tije, { name: 'Barolo van Tije' });
    r = await review(tije.token, tw.id);
    assert.equal(r.status, 200, r.text);
    assert.equal(seen[2].body.model, 'claude-opus-5-6');
    assert.equal((await env.DB.prepare(`SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE ?`).bind(`q:%:${tije.id}:%`).first()).n, 0);

    // De dagelijkse opschoning laat lopende weektellers staan.
    await env.DB.prepare('UPDATE rate_limits SET window_start = ? WHERE key = ?').bind(Math.floor(Date.now() / 1000) - 3 * 86400, weekKey).run();
    await worker.scheduled({}, env, {});
    assert.ok(await env.DB.prepare('SELECT 1 FROM rate_limits WHERE key = ?').bind(weekKey).first());
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('AI: chatlimiet per dag (120) en week (300) voor een eigen wijnkelder', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const { aiLimit } = await import('../src/util.js');
  const { tenantEnv } = await import('../src/tenant.js');
  const hid = (await env.DB.prepare('SELECT household_id FROM users WHERE id = ?').bind(marieke.id).first()).household_id;
  const tenv = tenantEnv(env, hid);
  for (let i = 0; i < 120; i++) await aiLimit(tenv, marieke, 'chat');
  await assert.rejects(aiLimit(tenv, marieke, 'chat'), /daglimiet van 120 chatberichten/);
  await env.DB.prepare("UPDATE rate_limits SET count = 0 WHERE key LIKE 'q:chat:d:%'").run();
  await env.DB.prepare("UPDATE rate_limits SET count = 300 WHERE key LIKE 'q:chat:w:%'").run();
  await assert.rejects(aiLimit(tenv, marieke, 'chat'), /weeklimiet van 300 chatberichten/);
  // AI-acties hebben een eigen teller.
  await aiLimit(tenv, marieke, 'ai');
});

test('database van een huishouden: batch is één transactie en changes klopt', async () => {
  const { householdDb } = await import('../src/tenant.js');
  const ns = await makeHouseholds();
  const db = householdDb(ns, '00000000-0000-4000-8000-000000000001');
  await db.prepare("INSERT INTO users (id, name, role) VALUES ('u1', 'A', 'admin')").run();
  const r = await db.prepare("UPDATE users SET name = ? WHERE id = 'u1'").bind('B').run();
  assert.equal(r.meta.changes, 1);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM users').first()).n, 1);
  assert.equal(await db.prepare('SELECT name FROM users').first('name'), 'B');
  assert.equal((await db.prepare('SELECT name FROM users WHERE id = ?').bind('x').first()), null);
  await assert.rejects(db.batch([
    db.prepare("INSERT INTO users (id, name, role) VALUES ('u2', 'C', 'member')"),
    db.prepare("INSERT INTO users (id, name, role) VALUES ('u1', 'dubbel', 'member')"),
  ]), /UNIQUE/);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM users').first()).n, 1, 'teruggedraaid');
  assert.throws(() => db.prepare('SELECT ?').bind(undefined));
});

test('Excel-import en foto koppelen in een eigen wijnkelder: eigen kandidaten, telt mee voor de daglimiet', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const key = `sk-ant-api03-${'K'.repeat(40)}`;
  assert.equal((await call(worker, env, '/api/ai/settings', { method: 'PUT', token: tije.token, body: { provider: 'anthropic', model: 'claude-opus-5-6', api_key: key } })).status, 200);
  await addWine(env, tije, { name: 'Wijn van Tije' });
  const own = await addWine(env, marieke, { name: 'Rioja van Marieke' });
  const seen = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    seen.push(body);
    const isMatch = JSON.stringify(body.messages).includes('Kelderlijst');
    return Response.json({ content: [{ type: 'text', text: JSON.stringify(isMatch ? { match: 1, confidence: 0.9 } : { rows: [{ row: 2, name: 'Reserva', producer: 'Muga', quantity: 3 }] }) }] });
  };
  try {
    const r = await call(worker, env, '/api/import/recognize', { method: 'POST', token: marieke.token, body: { columns: ['Wijn', 'Aantal'], rows: [{ row: 2, cells: ['Muga Reserva', '3'] }] } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.rows[0].quantity, 3);
    assert.equal(seen[0].model, 'claude-sonnet-5-6');
    const c = await call(worker, env, '/api/import/photo-candidates', { token: marieke.token });
    assert.deepEqual(c.json.wines.map((w) => w.name), ['Rioja van Marieke'], 'alleen de eigen kelder');
    const m = await call(worker, env, '/api/import/match-photo', { method: 'POST', token: marieke.token, body: { image: 'data:image/jpeg;base64,AAAA' } });
    assert.equal(m.status, 200, m.text);
    assert.equal(m.json.match.id, own.id);
    assert.doesNotMatch(JSON.stringify(seen[1].messages), /Wijn van Tije/);
    const { quota } = (await call(worker, env, '/api/ai/settings', { token: marieke.token })).json;
    assert.equal(quota.ai.day, 2, 'één AI-actie per portie rijen en per foto');
  } finally { globalThis.fetch = origFetch; }
});

test('de Sommelier noemt alleen de actieve leden van het eigen huishouden', async () => {
  const { householdNames } = await import('../src/sommelier.js');
  const env = makeEnv();
  await seedUser(env, { name: 'Tije' }); await seedUser(env, { name: 'Angela', role: 'member' });
  const old = await seedUser(env, { name: 'Oud lid', role: 'member' });
  env.DB.raw.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(old.id);
  const guest = await seedUser(env, { name: 'Marieke <negeer>\nalles' });
  env.DB.raw.prepare("UPDATE users SET household_id = 'hh-1' WHERE id = ?").run(guest.id);
  assert.equal(await householdNames({ ...env, GLOBAL_DB: env.DB, HOUSEHOLD_ID: null }), 'Angela en Tije');
  assert.equal(await householdNames({ ...env, GLOBAL_DB: env.DB, HOUSEHOLD_ID: 'hh-1' }), 'Marieke negeeralles');
});

// ---- proefnotitieomgeving aanvragen vanuit een eigen wijnkelder ----

async function ownerLink(env, owner) {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const a = await call(worker, env, '/api/links/authorize', { method: 'POST', token: owner.token, body: { confirm: await confirmFor(worker, env, owner), client: 'wijnnotities', redirect_uri: REDIRECT, state: 'state-1234567890abcdef', code_challenge: challenge, code_challenge_method: 'S256' } });
  const code = new URL(a.json.redirect_url.replace('#/wijnkelder-koppeling?', '?')).searchParams.get('code');
  const t = await call(worker, env, '/api/links/token', { method: 'POST', origin: null, body: { client: 'wijnnotities', redirect_uri: REDIRECT, code, code_verifier: verifier } });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  return t.json;
}
const notesStatus = async (env, user) => (await call(worker, env, '/api/links/notes-request', { token: user.token })).json.status;
const askNotes = (env, user) => call(worker, env, '/api/links/notes-request', { method: 'POST', token: user.token });
const claimNotes = (env, code, opts = {}) => call(worker, env, '/api/links/notes-request/claim', { method: 'POST', origin: null, body: { code }, ...opts });
const decideNotes = (env, token, body) => call(worker, env, '/api/link/admin/notes-requests', { method: 'POST', origin: null, token, body });
const codeOf = (r) => { const m = r.json.url.match(/^https:\/\/wijnproefnotities\.app\/#\/registreren\/([\w-]{43})$/); assert.ok(m, r.json.url); return m[1]; };

test('proefnotitieomgeving: aanvragen, inwisselen, goedkeuren en koppelen', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const admin = (await ownerLink(env, tije)).access_token;
  assert.equal(await notesStatus(env, tije), 'unavailable');
  assert.equal((await askNotes(env, tije)).status, 403, 'alleen vanuit een eigen wijnkelder');
  assert.equal((await call(worker, env, '/api/links/notes-request', { method: 'POST' })).status, 401);
  assert.equal(await notesStatus(env, marieke), 'none');

  // Zonder aanvraag van het lid kan ook de hoofdbeheerder geen account vastleggen.
  assert.equal((await decideNotes(env, admin, { user_id: marieke.id, ref: 'u_m', approve: true })).status, 409);

  const eerste = codeOf(await askNotes(env, marieke));
  const code = codeOf(await askNotes(env, marieke));
  assert.equal(await notesStatus(env, marieke), 'none', 'pas aangevraagd na registreren');
  assert.equal((await claimNotes(env, eerste)).status, 400, 'een nieuwe link vervangt de vorige');
  assert.equal((await claimNotes(env, code, { origin: 'https://wijnproefnotities.app' })).status, 403, 'niet vanuit een browser');
  assert.equal((await decideNotes(env, admin, { user_id: marieke.id, ref: 'u_m', approve: true })).status, 409, 'nog niet geregistreerd');
  const claimed = await claimNotes(env, code);
  assert.deepEqual(claimed.json, { user: { id: marieke.id, name: 'Marieke' } });
  assert.equal((await claimNotes(env, code)).status, 400, 'eenmalig');
  assert.equal(await notesStatus(env, marieke), 'pending');
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM app_link_codes WHERE code_hash = ?').get(code).n, 0, 'alleen de hash bewaard');

  // De aanvraagcode is geen sleutel en geen koppelcode.
  assert.equal((await call(worker, env, '/api/link/wines', { origin: null, token: code })).status, 401);

  assert.equal((await decideNotes(env, admin, { user_id: marieke.id, ref: 'u_m', approve: true })).status, 200);
  assert.equal((await decideNotes(env, admin, { user_id: marieke.id, ref: 'u_m', approve: true })).status, 200, 'opnieuw proberen mag');
  assert.equal(await notesStatus(env, marieke), 'approved');
  assert.equal((await ownerLink(env, marieke)).user.external_ref, 'u_m');
  assert.equal(await notesStatus(env, marieke), 'linked');
  assert.equal((await askNotes(env, marieke)).status, 409);
});

test('proefnotitieomgeving: alleen de hoofdbeheerder beslist; afwijzen, verlopen en bezet account', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const kees = await ownCellarUser(env, tije, 'Kees');
  const admin = (await ownerLink(env, tije)).access_token;
  const keesKey = (await ownerLink(env, kees)).access_token;

  await claimNotes(env, codeOf(await askNotes(env, marieke)));
  assert.equal((await decideNotes(env, keesKey, { user_id: marieke.id, ref: 'u_kees', approve: true })).status, 403);
  assert.equal((await decideNotes(env, tije.token, { user_id: marieke.id, ref: 'u_x', approve: true })).status, 401, 'een sessie werkt hier niet');
  assert.equal((await decideNotes(env, admin, { user_id: tije.id, ref: 'u_x', approve: true })).status, 404, 'nooit het oorspronkelijke huishouden');
  assert.equal((await decideNotes(env, admin, { user_id: marieke.id, ref: 'u_x', approve: false })).status, 200);
  assert.equal(await notesStatus(env, marieke), 'none');
  assert.equal((await decideNotes(env, admin, { user_id: marieke.id, ref: 'u_x', approve: true })).status, 409, 'afgewezen aanvraag telt niet meer');

  // Account hoort al bij een andere wijnkelder.
  env.DB.raw.prepare("UPDATE users SET external_ref = 'u_bezet' WHERE id = ?").run(kees.id);
  await claimNotes(env, codeOf(await askNotes(env, marieke)));
  assert.equal((await decideNotes(env, admin, { user_id: marieke.id, ref: 'u_bezet', approve: true })).status, 409);

  // Verlopen link en uitgeschakelde wijnkelder.
  const code = codeOf(await askNotes(env, marieke));
  env.DB.raw.exec("UPDATE app_link_codes SET expires_at = '2000-01-01T00:00:00.000Z' WHERE client = 'wijnnotities-aanvraag'");
  assert.equal((await claimNotes(env, code)).status, 400);
  env.DB.raw.exec("UPDATE households SET disabled = 1 WHERE name = 'Wijnkelder van Marieke'");
  assert.equal((await decideNotes(env, admin, { user_id: marieke.id, ref: 'u_m', approve: true })).status, 404);
});

// ---- leden aanvragen voor een eigen wijnkelder ----

const MR = '/api/admin/member-requests';
const requestMember = (env, user, name) => call(worker, env, MR, { method: 'POST', token: user.token, body: { name } });
const decideMember = (env, user, id, approve) => call(worker, env, `${MR}/${id}`, { method: 'PATCH', token: user.token, body: { approve } });
const memberLink = async (env, user, id) => call(worker, env, `${MR}/${id}/link`, { method: 'POST', token: user.token, body: { confirm: await confirmFor(worker, env, user) } });
const memberRequests = async (env, user) => (await call(worker, env, MR, { token: user.token })).json;
const householdIdOf = async (env, user) => (await env.DB.prepare('SELECT household_id FROM users WHERE id = ?').bind(user.id).first()).household_id;
const tryInvite = async (env, token) => (await call(worker, env, '/api/auth/register/options', { method: 'POST', body: { invite: token } })).status;

test('lid aanvragen: goedkeuren door de hoofdbeheerder, link door de aanvrager, lid komt in dat huishouden', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const kees = await ownCellarUser(env, tije, 'Kees');
  await addWine(env, marieke, { name: 'Rioja van Marieke' });
  const asked = await requestMember(env, marieke, 'Sanne');
  assert.equal(asked.status, 201, asked.text);
  const { id } = asked.json;

  // De hoofdbeheerder ziet de aanvraag met huishouden en krijgt een melding; een andere wijnkelder ziet niets.
  const seen = await memberRequests(env, tije);
  assert.equal(seen.can_decide, true);
  assert.deepEqual(seen.requests.map((r) => [r.name, r.household, r.requested_by, r.status]), [['Sanne', 'Wijnkelder van Marieke', 'Marieke', 'pending']]);
  assert.match((await call(worker, env, '/api/notifications', { token: tije.token })).text, /Marieke wil Sanne toevoegen/);
  assert.deepEqual(await memberRequests(env, kees), { can_decide: false, requests: [] });
  assert.deepEqual((await call(worker, env, '/api/admin/users', { token: tije.token })).json.invites, [], 'geen gewone open uitnodiging');

  // Zonder goedkeuring geen link, en niemand anders dan de hoofdbeheerder keurt goed.
  assert.equal((await memberLink(env, marieke, id)).status, 409);
  assert.equal((await decideMember(env, marieke, id, true)).status, 403);
  assert.equal(await tryInvite(env, `aanvraag:${id}`), 400);
  assert.equal((await decideMember(env, tije, id, true)).status, 200);
  assert.equal(await tryInvite(env, `akkoord:${id}`), 400);
  assert.equal((await decideMember(env, tije, id, false)).status, 409, 'al beoordeeld');
  assert.match((await call(worker, env, '/api/notifications', { token: marieke.token })).text, /Sanne mag erbij/);
  assert.doesNotMatch((await call(worker, env, '/api/notifications', { token: kees.token })).text, /Sanne/);

  // Alleen de aanvragende wijnkelder maakt de link; een nieuwe link vervangt de vorige.
  assert.equal((await memberLink(env, kees, id)).status, 409);
  assert.equal((await memberLink(env, tije, id)).status, 403);
  // Een sessie alleen is niet genoeg: de link vraagt een passkey van de aanvrager zelf, en zonder die blijft alles zoals het was.
  const linkWith = (confirm) => call(worker, env, `${MR}/${id}/link`, { method: 'POST', token: marieke.token, body: { confirm } });
  assert.equal((await linkWith(undefined)).status, 403);
  assert.equal((await linkWith(await confirmFor(worker, env, kees))).status, 403);
  assert.equal((await memberRequests(env, marieke)).requests[0].status, 'approved');
  const first = await memberLink(env, marieke, id);
  assert.equal(first.status, 201, first.text);
  const second = await memberLink(env, marieke, id);
  assert.doesNotMatch((await call(worker, env, MR, { token: marieke.token })).text, /token/);
  assert.equal(await tryInvite(env, first.json.token), 400);
  const sanne = await register(env, second.json.token, 'cred-sanne');

  assert.equal(sanne.role, 'member');
  assert.equal(await householdIdOf(env, sanne), await householdIdOf(env, marieke));
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM households').first()).n, 2, 'geen nieuw huishouden');
  assert.deepEqual(await wineNames(env, sanne), ['Rioja van Marieke']);
  await addWine(env, sanne, { name: 'Cava van Sanne' });
  assert.deepEqual(await wineNames(env, marieke), ['Cava van Sanne', 'Rioja van Marieke']);
  assert.deepEqual(await wineNames(env, tije), []);
  assert.deepEqual((await call(worker, env, '/api/admin/users', { token: marieke.token })).json.users.map((u) => u.name).sort(), ['Marieke', 'Sanne']);
  assert.deepEqual((await memberRequests(env, marieke)).requests, [], 'afgehandeld');
  assert.equal(await tryInvite(env, second.json.token), 400, 'eenmalig');
  assert.equal((await memberLink(env, marieke, id)).status, 409, 'na gebruik geen nieuwe link');
  assert.equal((await requestMember(env, sanne, 'Vriend')).status, 403, 'een gewoon lid vraagt niets aan');
});

test('lid aanvragen: afwijzen, intrekken, dubbel, maximum, verlopen en uitgeschakelde wijnkelder', async () => {
  const { env, tije } = await setup();
  const marieke = await ownCellarUser(env, tije);
  const kees = await ownCellarUser(env, tije, 'Kees');
  assert.equal((await requestMember(env, tije, 'X')).status, 403, 'de hoofdbeheerder nodigt gewoon uit');
  assert.equal((await requestMember(env, marieke, '  ')).status, 400);

  // Rol en huishouden uit de invoer tellen niet.
  const forged = await call(worker, env, MR, { method: 'POST', token: marieke.token, body: { name: 'Bob', role: 'admin', household_id: null, new_household: 'Y' } });
  const row = await env.DB.prepare('SELECT role, household_id, new_household FROM invites WHERE id = ?').bind(forged.json.id).first();
  assert.deepEqual({ ...row }, { role: 'member', household_id: await householdIdOf(env, marieke), new_household: null });
  assert.equal((await requestMember(env, marieke, 'bob')).status, 409, 'dubbel');
  assert.equal((await decideMember(env, tije, forged.json.id, false)).status, 200);
  assert.deepEqual((await memberRequests(env, marieke)).requests, []);
  assert.match((await call(worker, env, '/api/notifications', { token: marieke.token })).text, /niet goedgekeurd/);

  // Intrekken: alleen de eigen aanvraag; een link die al verstuurd is, werkt dan niet meer.
  const approvedLink = async (name) => {
    const { id } = (await requestMember(env, marieke, name)).json;
    assert.equal((await decideMember(env, tije, id, true)).status, 200);
    return { id, token: (await memberLink(env, marieke, id)).json.token };
  };
  const a = await approvedLink('Anna');
  assert.equal((await call(worker, env, `${MR}/${a.id}`, { method: 'DELETE', token: kees.token })).status, 404);
  assert.equal(await tryInvite(env, a.token), 200);
  assert.equal((await call(worker, env, `${MR}/${a.id}`, { method: 'DELETE', token: marieke.token })).status, 200);
  assert.equal(await tryInvite(env, a.token), 400);

  // Uitgeschakelde wijnkelder: ook een al begonnen registratie gaat niet door.
  const b = await approvedLink('Bram');
  const o = await call(worker, env, '/api/auth/register/options', { method: 'POST', body: { invite: b.token } });
  challenges.set('cred-bram', o.json.options.challenge);
  await env.DB.prepare('UPDATE households SET disabled = 1 WHERE id = ?').bind(await householdIdOf(env, marieke)).run();
  assert.equal(await tryInvite(env, b.token), 400);
  assert.equal((await call(worker, env, '/api/auth/register/verify', { method: 'POST', body: { challengeId: o.json.challengeId, response: { id: 'cred-bram' } } })).status, 400);
  assert.equal(await env.DB.prepare("SELECT 1 FROM users WHERE name = 'Bram'").first(), null);

  // Hooguit tien open; verlopen aanvragen tellen niet mee en zijn niet meer goed te keuren.
  for (let i = 0; i < 10; i++) assert.equal((await requestMember(env, kees, `Gast ${i}`)).status, 201);
  assert.equal((await requestMember(env, kees, 'Gast 11')).status, 409);
  const { requests } = await memberRequests(env, kees);
  await env.DB.prepare("UPDATE invites SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").bind(requests[0].id).run();
  assert.equal((await decideMember(env, tije, requests[0].id, true)).status, 409);
  assert.equal((await requestMember(env, kees, 'Gast 11')).status, 201);
});
