// Verhuizing naar een ander adres: van een passkey op het oude adres naar een nieuwe passkey op het nieuwe, zonder buitensluiting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { makeEnv, seedUser, seedPasskey, createPasskey, confirmFor, call } from './harness.mjs';

const OLD = 'https://tj-strataig.github.io', NEW = 'https://wijnkelder.wijnproefnotities.app';
const NEW_RP = 'wijnkelder.wijnproefnotities.app';
const env2 = () => makeEnv({ ORIGIN: `${OLD},${NEW}` });
const post = (env, path, origin, body = {}, token) => call(worker, env, path, { method: 'POST', origin, body, token });
async function setup() {
  const env = env2();
  const user = await seedUser(env);
  user.passkey = await seedPasskey(env, user);
  return { env, user };
}
const start = async (env, user, prefs = {}) => post(env, '/api/auth/move', OLD, { ...user.passkey.answer((await post(env, '/api/auth/login/options', OLD)).json, { origin: OLD }), prefs });
const count = async (env, table) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;

test('verhuizen: oude passkey geeft een code, de code een nieuwe passkey voor hetzelfde account', async () => {
  const { env, user } = await setup();
  const before = await count(env, 'users');
  const s = await start(env, user, { 'wijnkelder.theme': 'dark', 'kwaad': 'x', 'wijnkelder.n': 5 });
  assert.equal(s.status, 200, s.text);
  assert.deepEqual(Object.keys(s.json), ['code'], 'geen sessie op het oude adres');
  // Afbreken en opnieuw proberen kan: de code blijft geldig tot de passkey er is.
  await post(env, '/api/auth/move/options', NEW, { code: s.json.code });
  const o = await post(env, '/api/auth/move/options', NEW, { code: s.json.code });
  assert.equal(o.json.options.rp.id, NEW_RP);
  assert.equal(o.json.name, user.name);
  const answer = { code: s.json.code, ...createPasskey(o.json, NEW) };
  const v = await post(env, '/api/auth/move/verify', NEW, answer);
  assert.equal(v.status, 201, v.text);
  assert.equal(v.json.user.id, user.id);
  assert.deepEqual(v.json.prefs, { 'wijnkelder.theme': 'dark' });
  assert.equal((await call(worker, env, '/api/auth/me', { token: v.json.token, origin: NEW })).status, 200);
  assert.equal(await count(env, 'users'), before);
  assert.equal(await count(env, 'credentials'), 2, 'de oude passkey blijft als terugvaloptie');
  assert.equal((await post(env, '/api/auth/move/verify', NEW, answer)).status, 400);
  assert.equal((await post(env, '/api/auth/move/options', NEW, { code: s.json.code })).status, 400, 'eenmalig');
  // Het oude adres werkt nog met de oude passkey.
  const login = (await post(env, '/api/auth/login/options', OLD)).json;
  assert.equal((await post(env, '/api/auth/login/verify', OLD, user.passkey.answer(login, { origin: OLD }))).status, 200);
});

test('verhuizen: zonder geldige passkey of code gebeurt er niets', async () => {
  const { env, user } = await setup();
  const angela = await seedUser(env, { name: 'Angela' });
  angela.passkey = await seedPasskey(env, angela);
  // Bevestiging voor iets anders, verkeerde oorsprong, en een sessie zonder passkey.
  const confirm = (await post(env, '/api/auth/confirm/options', OLD, {}, user.token)).json;
  assert.equal((await post(env, '/api/auth/move', OLD, user.passkey.answer(confirm, { origin: OLD }))).status, 400);
  const login = (await post(env, '/api/auth/login/options', OLD)).json;
  assert.equal((await post(env, '/api/auth/move', OLD, user.passkey.answer(login, { origin: 'https://evil.example' }))).status, 401);
  assert.equal((await post(env, '/api/auth/move', OLD, {}, user.token)).status, 400);
  assert.equal((await post(env, '/api/auth/move/options', NEW, { code: 'raden' })).status, 400);
  // De code van de een maakt geen passkey voor de ander.
  const mine = (await start(env, user)).json.code, hers = (await start(env, angela)).json.code;
  const o = (await post(env, '/api/auth/move/options', NEW, { code: mine })).json;
  assert.equal((await post(env, '/api/auth/move/verify', NEW, { code: hers, ...createPasskey(o, NEW) })).status, 400);
  // Een passkey die op een ander adres is gemaakt, telt niet.
  const o2 = (await post(env, '/api/auth/move/options', NEW, { code: mine })).json;
  assert.equal((await post(env, '/api/auth/move/verify', NEW, { code: mine, ...createPasskey(o2, OLD) })).status, 400);
  // Verlopen en uitgeschakeld.
  const o3 = (await post(env, '/api/auth/move/options', NEW, { code: mine })).json;
  await env.DB.prepare("UPDATE challenges SET expires_at = '2020-01-01T00:00:00.000Z' WHERE kind = 'move'").run();
  assert.equal((await post(env, '/api/auth/move/verify', NEW, { code: mine, ...createPasskey(o3, NEW) })).status, 400);
  const fresh = (await start(env, user)).json.code;
  await env.DB.prepare('UPDATE users SET disabled = 1 WHERE id = ?').bind(user.id).run();
  assert.equal((await post(env, '/api/auth/move/options', NEW, { code: fresh })).status, 403);
  assert.equal((await start(env, user)).status, 401);
  assert.equal(await count(env, 'credentials'), 2);
});

test('verhuizen: passkeys horen bij hun eigen adres, ook bij inloggen en bevestigen', async () => {
  const { env, user } = await setup();
  assert.equal((await post(env, '/api/auth/login/options', OLD)).json.options.rpId, 'tj-strataig.github.io');
  const login = (await post(env, '/api/auth/login/options', NEW)).json;
  assert.equal(login.options.rpId, NEW_RP);
  assert.equal((await post(env, '/api/auth/login/verify', NEW, user.passkey.answer(login, { origin: OLD }))).status, 401);
  const again = (await post(env, '/api/auth/login/options', NEW)).json;
  assert.equal((await post(env, '/api/auth/login/verify', NEW, user.passkey.answer(again, { origin: NEW, rpId: NEW_RP }))).status, 200);
  assert.equal((await post(env, '/api/auth/login/options', 'https://evil.example')).status, 403);
  // Met één adres verandert er niets.
  const single = makeEnv();
  const tije = await seedUser(single);
  assert.equal((await post(single, '/api/links/claude', OLD, { confirm: await confirmFor(worker, single, tije) }, tije.token)).status, 201);
});

test('verhuizen: server en webapp noemen dezelfde adressen', () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  const origins = read('api/wrangler.toml').match(/^ORIGIN = "([^"]+)"/m)[1].split(',');
  const move = read('web/config.js').match(/MOVE = \{ from: '([^']+)', to: '([^']+)', active: (true|false) \}/);
  assert.deepEqual(origins, [`https://${move[1]}`, new URL(move[2]).origin]);
  assert.match(read('.github/workflows/deploy.yml'), new RegExp(`--domain ${new URL(move[2]).host}`));
});

test('overstapscherm: het oude adres stuurt pas door als de verhuizing aan staat', async () => {
  const { mock } = await import('node:test');
  const MOVE = { from: 'oud.example', to: 'https://nieuw.example/', active: false };
  await mock.module('../../web/config.js', { namedExports: { MOVE, API_BASE: '', COPYRIGHT: '' } });
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null };
  globalThis.location = { hostname: 'oud.example', hash: '#/wijn/1' };
  const { moveRedirect } = await import('../../web/js/views/move.js');
  assert.equal(moveRedirect('/wijn/1'), null);
  MOVE.active = true;
  assert.equal(moveRedirect('/wijn/1'), '#/verhuizen?next=%2Fwijn%2F1');
  assert.equal(moveRedirect('/verhuizen'), null);
  assert.equal(moveRedirect('/registreren', '#/registreren?invite=abc'), 'https://nieuw.example/#/registreren?invite=abc');
  store.set('wijnkelder.moved', '1');
  assert.equal(moveRedirect('/wijn/1'), 'https://nieuw.example/#/wijn/1');
  location.hostname = 'nieuw.example';
  assert.equal(moveRedirect('/wijn/1'), null);
});
