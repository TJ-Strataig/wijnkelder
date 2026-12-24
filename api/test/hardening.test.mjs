// Maatregelen uit de review van december 2026: verse passkey, overal uitloggen, foto's (link, kleine versie, opruimen), limieten, CSP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { PHOTO_BLOCK_SECONDS, rateLimit, signPhotoUrl, thumbKey } from '../src/util.js';
import { makeEnv, makeHouseholds, seedUser, seedPasskey, confirmFor, call, req } from './harness.mjs';

const post = (env, path, user, body = {}) => call(worker, env, path, { method: 'POST', token: user.token, body });
const JPEG = (n = 1) => new Uint8Array(200).fill(n).map((v, i) => [0xff, 0xd8, 0xff][i] ?? v).buffer;
async function upload(env, user, n) {
  const r = await worker.fetch(req('/api/photos', { method: 'POST', token: user.token, body: JPEG(n), headers: { 'Content-Type': 'image/jpeg' } }), env, {});
  assert.equal(r.status, 201);
  return r.json();
}
const uploadThumb = (env, user, key, body = JPEG(9)) => worker.fetch(req(`/api/thumbs/${encodeURIComponent(key)}`, { method: 'POST', token: user.token, body, headers: { 'Content-Type': 'image/jpeg' } }), env, {});

test('een sessie alleen geeft geen blijvende toegang: nieuwe passkey, koppeling en uitnodiging vragen een verse passkey', async () => {
  const env = makeEnv({ WIJNNOTITIES_REDIRECT: 'https://wijnnotities.pages.dev/#/k' });
  const tije = await seedUser(env);
  const angela = await seedUser(env, { name: 'Angela' });
  const authorize = { client: 'wijnnotities', redirect_uri: 'https://wijnnotities.pages.dev/#/k', state: 'state-1234567890abcdef', code_challenge: 'c'.repeat(43), code_challenge_method: 'S256' };
  const guarded = [['/api/auth/passkeys/options', {}, 200], ['/api/links/claude', {}, 201], ['/api/links/authorize', authorize, 200], ['/api/admin/invites', { name: 'X' }, 201]];
  for (const [path, body, ok] of guarded) {
    assert.equal((await post(env, path, tije, body)).status, 403, path);
    const confirm = await confirmFor(worker, env, tije);
    assert.equal((await post(env, path, tije, { ...body, confirm })).status, ok, path);
    assert.equal((await post(env, path, tije, { ...body, confirm })).status, 400, `${path}: een bevestiging werkt één keer`);
  }
  // Bevestiging van of met de passkey van een ander, met een verkeerde oorsprong of handtekening, of een gewone login-challenge.
  const claude = (confirm) => post(env, '/api/links/claude', tije, { confirm }).then((r) => r.status);
  const options = async (user) => (await post(env, '/api/auth/confirm/options', user)).json;
  assert.equal(await claude(await confirmFor(worker, env, angela)), 403);
  assert.equal(await claude(angela.passkey.answer(await options(tije))), 403);
  assert.equal(await claude(tije.passkey.answer(await options(tije), { origin: 'https://evil.example' })), 403);
  const forged = tije.passkey.answer(await options(tije));
  const other = await seedPasskey(env, tije);
  forged.response.response.signature = other.answer(await options(tije)).response.response.signature;
  assert.equal(await claude(forged), 403);
  const login = (await call(worker, env, '/api/auth/login/options', { method: 'POST', body: {} })).json;
  assert.equal(await claude(tije.passkey.answer(login)), 400);
  // En andersom: een bevestiging is geen login.
  assert.equal((await call(worker, env, '/api/auth/login/verify', { method: 'POST', body: tije.passkey.answer(await options(tije)) })).status, 400);
  // Een mislukte bevestiging beëindigt de sessie niet; gewoon inloggen werkt nog.
  assert.equal((await call(worker, env, '/api/auth/me', { token: tije.token })).status, 200);
  const again = (await call(worker, env, '/api/auth/login/options', { method: 'POST', body: {} })).json;
  assert.equal((await call(worker, env, '/api/auth/login/verify', { method: 'POST', body: tije.passkey.answer(again) })).status, 200);
});

test('overal uitloggen: beëindigt de sessies en desgewenst alle koppelingen, alleen van dit lid', async () => {
  const env = makeEnv();
  const tije = await seedUser(env), angela = await seedUser(env, { name: 'Angela' });
  const key = async (user) => (await post(env, '/api/links/claude', user, { confirm: await confirmFor(worker, env, user) })).json.token;
  const works = async (token) => (await call(worker, env, '/mcp', { method: 'POST', token, origin: null, body: { jsonrpc: '2.0', id: 1, method: 'ping' } })).status;
  const mine = await key(tije), hers = await key(angela);
  const token2 = 'a'.repeat(64);
  env.DB.raw.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, absolute_expires_at) SELECT ?, user_id, expires_at, absolute_expires_at FROM sessions WHERE user_id = ?')
    .run(Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token2))).toString('hex'), tije.id);
  assert.equal((await post(env, '/api/auth/logout-everywhere', tije, { links: false })).status, 200);
  assert.equal((await call(worker, env, '/api/auth/me', { token: token2 })).status, 401);
  assert.equal(await works(mine), 200, 'zonder keuze blijft de koppeling bestaan');
  env.DB.raw.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, absolute_expires_at) VALUES (?, ?, '2999-01-01', '2999-01-01')")
    .run(Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token2))).toString('hex'), tije.id);
  assert.equal((await post(env, '/api/auth/logout-everywhere', { token: token2 }, { links: true })).status, 200);
  assert.equal(await works(mine), 401);
  assert.equal(await works(hers), 200);
  assert.equal((await call(worker, env, '/api/auth/me', { token: angela.token })).status, 200);
});

test('fotolink: gelijk binnen een blok van 6 uur, geldig tussen 6 en 12 uur', async () => {
  const env = makeEnv(), key = `labels/${crypto.randomUUID()}.jpg`;
  const block = PHOTO_BLOCK_SECONDS * 1000, start = 80_000 * block;
  const first = await signPhotoUrl(env, key, start);
  assert.equal(await signPhotoUrl(env, key, start + block - 1), first);
  assert.notEqual(await signPhotoUrl(env, key, start + block), first);
  const exp = Number(first.match(/exp=(\d+)/)[1]) * 1000;
  assert.equal(exp - start, 2 * block);
});

test('kleine foto: origineel tot hij bestaat, één keer te plaatsen, alleen bij een eigen foto', async () => {
  const env = makeEnv({ HOUSEHOLDS: await makeHouseholds() });
  const u = await seedUser(env);
  const { key, url } = await upload(env, u, 1);
  const get = async (path) => { const r = await worker.fetch(req(path, { origin: null }), env, {}); return [r.status, new Uint8Array(await r.arrayBuffer())[10], r.headers.get('Cache-Control')]; };
  assert.deepEqual(await get(`${url}&size=thumb`), [200, 1, 'private, max-age=300']);
  assert.equal((await uploadThumb(env, u, key, new Uint8Array(200).buffer)).status, 415);
  assert.equal((await uploadThumb(env, u, key, new Uint8Array(200_001).fill(0xff).buffer)).status, 413);
  assert.equal((await uploadThumb(env, u, `labels/${crypto.randomUUID()}.jpg`)).status, 404);
  assert.equal((await uploadThumb(env, u, thumbKey(key))).status, 400);
  assert.equal((await uploadThumb(env, { token: undefined }, key)).status, 401);
  // Een lid van een andere wijnkelder kan er geen kleine foto bij zetten.
  const h = crypto.randomUUID(), other = await seedUser(env, { name: 'Marieke' });
  env.DB.raw.prepare('INSERT INTO households (id, name) VALUES (?, ?)').run(h, 'Marieke');
  env.DB.raw.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(h, other.id);
  assert.equal((await uploadThumb(env, other, key)).status, 404);
  assert.equal((await uploadThumb(env, u, key)).status, 204);
  assert.equal((await uploadThumb(env, u, key, JPEG(7))).status, 204);
  assert.deepEqual(await get(`${url}&size=thumb`), [200, 9, `private, max-age=${PHOTO_BLOCK_SECONDS}`]);
  assert.equal((await get(url))[1], 1, 'zonder size blijft het origineel');
  assert.equal((await get(`${url.replace(/sig=.{3}/, 'sig=AAA')}&size=thumb`))[0], 403);
  // Verwijderen neemt beide mee.
  assert.equal((await call(worker, env, `/api/photos/${encodeURIComponent(key)}`, { method: 'DELETE', token: u.token })).status, 204);
  assert.equal(env.FOTOS.store.size, 0);
});

test('gesprek wissen en wachtrij opruimen verwijderen hun foto\'s, behalve foto\'s die nog in gebruik zijn', async () => {
  const env = makeEnv();
  const u = await seedUser(env), other = await seedUser(env, { name: 'Angela' });
  const k = {};
  for (const [i, name] of ['chat', 'chatBack', 'wine', 'queue', 'hers', 'skipped', 'skippedChat'].entries()) k[name] = (await upload(env, u, i + 1)).key;
  await uploadThumb(env, u, k.chat);
  const has = (name) => env.FOTOS.store.has(k[name]);
  assert.equal((await post(env, '/api/wines', u, { name: 'X', type: 'rood', label_image_key: k.wine })).status, 200);
  const msg = env.DB.raw.prepare("INSERT INTO chat_messages (id, user_id, role, content, image_key, back_image_key) VALUES (?, ?, 'user', 'foto', ?, ?)");
  msg.run('1', u.id, k.chat, k.chatBack); msg.run('2', u.id, k.wine, k.queue); msg.run('3', other.id, k.hers, k.skippedChat); msg.run('4', u.id, k.hers, null);
  const item = env.DB.raw.prepare('INSERT INTO intake_queue (id, status, label_image_key, back_image_key, created_by) VALUES (?, ?, ?, ?, ?)');
  item.run('q1', 'recognized', k.queue, null, u.id); item.run('q2', 'skipped', k.skipped, k.skippedChat, u.id); item.run('q3', 'approved', k.wine, null, u.id);
  assert.equal((await call(worker, env, '/api/sommelier/chat', { method: 'DELETE', token: u.token })).status, 200);
  assert.deepEqual(['chat', 'chatBack', 'wine', 'queue', 'hers'].map(has), [false, false, true, true, true]);
  assert.equal(env.FOTOS.store.has(thumbKey(k.chat)), false);
  assert.equal((await post(env, '/api/intake/cleanup', u)).json.removed, 2);
  assert.deepEqual(['skipped', 'skippedChat', 'wine', 'queue'].map(has), [false, true, true, true]);
});

test('limiet: gelijktijdige verzoeken komen er samen niet overheen; na het venster begint hij opnieuw', async () => {
  const env = makeEnv();
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => rateLimit(env, 'x', 5, 60)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 5);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.status === 429));
  env.DB.raw.exec("UPDATE rate_limits SET window_start = window_start - 60 WHERE key = 'x'");
  await rateLimit(env, 'x', 5, 60);
  assert.equal(env.DB.raw.prepare("SELECT count FROM rate_limits WHERE key = 'x'").get().count, 1);
});

test('CSP: de app praat alleen met de eigen API en noemt geen adres met jokerteken op workers.dev', () => {
  const read = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');
  const api = read('config.js').match(/export const API_BASE = '([^']+)'/)[1];
  const csp = read('index.html').match(/Content-Security-Policy"\s+content="([^"]+)"/)[1];
  const directive = (name) => csp.split(';').map((d) => d.trim().split(/\s+/)).find((d) => d[0] === name).slice(1);
  assert.deepEqual(directive('connect-src'), ["'self'", api]);
  assert.deepEqual(directive('img-src').filter((s) => s.includes('workers.dev')), [api]);
});
