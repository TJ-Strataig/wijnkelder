// Openbare demo: pincode, looptijd, blokkade na drie fouten, en vooral: een bezoeker kan niets wijzigen en ziet niets echts.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeEnv, makeHouseholds, seedUser, call } from './harness.mjs';
import worker from '../src/index.js';
import { DEMO_HOUSEHOLD, readOnlyDb } from '../src/demo.js';
import { DEMO_WINES } from '../src/demoData.js';

async function setup({ days = 7, pin = '4821', open = true } = {}) {
  const env = makeEnv({ HOUSEHOLDS: await makeHouseholds(), AI_API_KEY: 'sk-ant-echt-geheim-echt-geheim' });
  const tije = await seedUser(env, { name: 'Tije' });
  const r = await call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body: { name: 'Echte wijn', producer: 'Echt huis', type: 'rood', quantity: 1 } });
  assert.equal(r.status, 200);
  if (open) assert.equal((await openDemo(env, tije, { days, pin })).status, 201);
  return { env, tije, wine: r.json.wine };
}
const openDemo = (env, owner, body) => call(worker, env, '/api/admin/demo', { method: 'POST', token: owner.token, body });
const login = (env, pin) => call(worker, env, '/api/demo/login', { method: 'POST', body: { pin } });
const state = async (env, owner) => (await call(worker, env, '/api/admin/demo', { token: owner.token })).json.demo;
const dump = (db) => JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(({ name }) => [name, db.prepare(`SELECT * FROM ${name}`).all()]));

test('openen, inloggen met de pincode en rondkijken in alleen de verzonnen kelder', async () => {
  const { env, tije } = await setup();
  assert.deepEqual((await call(worker, env, '/api/demo/status')).json, { open: true });
  const r = await login(env, '4821');
  assert.equal(r.status, 200);
  const list = await call(worker, env, '/api/wines?all=1', { token: r.json.token });
  assert.equal(list.json.wines.length, DEMO_WINES.length);
  assert.ok(!list.text.includes('Echte wijn'));
  const photo = await call(worker, env, list.json.wines[0].label_image_url);
  assert.equal(photo.headers.get('Content-Type'), 'image/svg+xml');
  assert.match(photo.text, /^<svg /);
  const demo = await state(env, tije);
  assert.equal(demo.logins, 1);
  assert.ok(!JSON.stringify(demo).includes('pin'));
});

test('drie foute pogingen blokkeren de demo, ook voor wie al binnen was; heropenen vraagt een nieuwe pincode', async () => {
  const { env, tije } = await setup();
  const visitor = (await login(env, '4821')).json;
  assert.match((await login(env, '0000')).json.error, /Nog 2 pogingen/);
  assert.match((await login(env, '0001')).json.error, /Nog 1 poging;/);
  const third = await login(env, '0002');
  assert.equal(third.status, 403);
  assert.equal(third.json.closed, true);
  assert.equal((await login(env, '4821')).status, 403); // de juiste pincode helpt niet meer
  assert.equal((await call(worker, env, '/api/wines', { token: visitor.token })).status, 401);
  assert.equal((await state(env, tije)).state, 'blocked');
  assert.equal((await call(worker, env, '/api/notifications', { token: tije.token })).json.notifications[0].title, 'Demo geblokkeerd');

  assert.match((await openDemo(env, tije, { days: 3, pin: '4821' })).json.error, /andere pincode/);
  assert.equal((await openDemo(env, tije, { days: 3, pin: '9137' })).status, 201);
  assert.equal((await login(env, '9137')).status, 200);
  assert.equal((await call(worker, env, '/api/wines', { token: visitor.token })).status, 401); // oud bezoek blijft buiten
});

test('een goede pincode zet de teller terug; onvolledige invoer telt niet; tegelijk raden geeft geen extra pogingen', async () => {
  const { env, tije } = await setup();
  for (let i = 0; i < 3; i++) {
    await login(env, '0000'); await login(env, '0001');
    assert.equal((await login(env, '4821')).status, 200);
  }
  for (const pin of ['12', '', null, 4821, '48211', 'abcd']) assert.equal((await login(env, pin)).status, 400);
  assert.equal((await state(env, tije)).failed, 0);
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => login(env, String(1000 + i))));
  assert.equal(results.filter((r) => /Nog \d/.test(r.json.error)).length, 2);
  assert.equal((await state(env, tije)).failed, 3);
});

test('na het gekozen aantal dagen gaat de demo vanzelf dicht, en sluiten werkt meteen', async () => {
  const { env, tije } = await setup({ days: 2 });
  const { token } = (await login(env, '4821')).json;
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 86400e3 - 60_000 });
  try {
    assert.equal((await call(worker, env, '/api/wines', { token })).status, 200);
    mock.timers.tick(120_000);
    assert.equal((await call(worker, env, '/api/wines', { token })).status, 401);
    assert.equal((await login(env, '4821')).status, 403);
    assert.deepEqual((await call(worker, env, '/api/demo/status')).json, { open: false });
  } finally { mock.timers.reset(); }
  await openDemo(env, tije, { days: 1, pin: '1111' });
  const again = (await login(env, '1111')).json;
  assert.equal((await call(worker, env, '/api/admin/demo', { method: 'DELETE', token: tije.token })).json.demo.state, 'closed');
  assert.equal((await call(worker, env, '/api/wines', { token: again.token })).status, 401);
});

test('alleen de hoofdbeheerder opent de demo, met een geldige pincode en looptijd', async () => {
  const { env, tije } = await setup({ open: false });
  const angela = await seedUser(env, { name: 'Lid', role: 'member' });
  assert.equal((await openDemo(env, angela, { days: 1, pin: '1234' })).status, 403);
  const other = await seedUser(env, { name: 'Marieke' });
  await env.DB.prepare('INSERT INTO households (id, name) VALUES (?, ?)').bind('11111111-1111-4111-8111-111111111111', 'Marieke').run();
  await env.DB.prepare('UPDATE users SET household_id = ? WHERE id = ?').bind('11111111-1111-4111-8111-111111111111', other.id).run();
  assert.equal((await openDemo(env, other, { days: 1, pin: '1234' })).status, 403);
  for (const body of [{ days: 0, pin: '1234' }, { days: 91, pin: '1234' }, { days: 1.5, pin: '1234' }, { pin: '1234' }, { days: 1, pin: '123' }, { days: 1, pin: 1234 }, { days: 1 }]) {
    assert.equal((await openDemo(env, tije, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await login(env, '1234')).status, 403);
  assert.equal((await state(env, tije)).state, 'never');
});

// Alle routes uit de router, met een echte wijn uit de demo in het pad.
const ROUTES = [...readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').matchAll(/^route\('(\w+)',\s*'([^']+)', [^\n]*/gm)]
  .filter(([line]) => !line.includes("auth: false") && !line.includes("auth: 'link'")).map(([, method, path]) => ({ method, path }));

test('geen enkele route wijzigt iets voor een bezoeker, en geen AI of andere dienst wordt aangeroepen', async () => {
  const { env, wine } = await setup();
  const { token } = (await login(env, '4821')).json;
  const own = env.HOUSEHOLDS.dbs.get(DEMO_HOUSEHOLD);
  const before = [dump(own), dump(env.DB.raw), env.FOTOS.store.size];
  const outside = mock.method(globalThis, 'fetch', async () => { throw new Error('geen verbinding naar buiten in de demo'); });
  try {
    assert.ok(ROUTES.length > 90);
    const bottle = own.prepare("SELECT id FROM bottles WHERE wine_id = 'demo-ejemplo' LIMIT 1").get().id;
    for (const { method, path } of ROUTES) {
      for (const id of ['demo-ejemplo', wine.id]) {
        const url = path.replace(':bottleId', bottle).replace(/:key\+/, 'labels/x.jpg').replace(/:\w+/g, id);
        const body = method === 'GET' || method === 'DELETE' ? undefined
          : { name: 'Hack', type: 'rood', quantity: 1, reason: 'consumed', favorite: true, dish: 'lam', wine_id: id, guests: 4, courses: [{ dish: 'vis' }], text: 'hoi', image: 'data:image/jpeg;base64,AAAA', pin: '1234', days: 1, role: 'admin' };
        const r = await call(worker, env, url, { method, token, body });
        assert.ok(r.status < 500, `${method} ${path}: ${r.status} ${r.text}`);
        assert.ok(!/Echte wijn|Echt huis|Tije|geheim/.test(r.text), `${method} ${path} lekt echte gegevens`);
        if (path.startsWith('/api/admin') || ['PUT', 'PATCH', 'DELETE'].includes(method)) assert.equal(r.status, 403, `${method} ${path}`);
      }
    }
    assert.equal(outside.mock.callCount(), 0);
  } finally { outside.mock.restore(); }
  assert.deepEqual([dump(own), dump(env.DB.raw), env.FOTOS.store.size], before);
});

test('elk scherm heeft inhoud en de sommelier geeft voorbeelden uit de demokelder', async () => {
  const { env } = await setup();
  const { token } = (await login(env, '4821')).json;
  const get = async (path) => { const r = await call(worker, env, path, { token }); assert.equal(r.status, 200, `${path}: ${r.text}`); return r.json; };
  const post = async (path, body) => { const r = await call(worker, env, path, { method: 'POST', token, body }); assert.equal(r.status, 200, `${path}: ${r.text}`); return r.json; };
  const stats = await get('/api/stats');
  for (const key of ['drinkNow', 'drinkSoon', 'pastPeak', 'tooYoung', 'drinkable']) assert.ok(stats[key].length, key);
  const taste = await get('/api/insights/taste');
  assert.deepEqual(taste.perUser.map((p) => p.user.name), ['Sophie', 'Daan']);
  assert.match(JSON.stringify(await get('/api/gifts')), /Oom Karel/);
  assert.equal((await get('/api/map')).missing.length, 0); // anders zou de kaart willen gaan zoeken
  assert.equal((await get('/api/intake')).counts.recognized, 1);
  assert.equal((await get('/api/sommelier/chat')).messages.length, 2);
  assert.ok((await get('/api/history')).bottles.length > 10);
  for (const path of ['/api/occupancy', '/api/wishlist', '/api/targets', '/api/insights/year', '/api/insights/values', '/api/insights/price-quality', '/api/producers', '/api/producers/varianten', '/api/export.json']) await get(path);
  const year = new Date().getFullYear();
  assert.equal((await post('/api/sommelier/tonight', { dish: 'lamsrack' })).picks.length, 3);
  const menu = await post('/api/sommelier/dinner', { guests: 8, courses: [{ name: 'Voor', dish: 'oesters' }, { name: 'Hoofd', dish: 'stoofvlees met aardappelen' }, { name: 'Na', dish: 'chocoladetaart' }] });
  assert.deepEqual(menu.courses.map((c) => c.wine.type), ['mousserend', 'rood', 'port']);
  assert.ok((await post('/api/ai/pair', { dish: 'zalm' })).suggestions.length);
  assert.match((await post('/api/sommelier/chat', { text: 'Welke wijnen moeten snel gedronken worden?' })).reply, /voorbeeldantwoord/);
  assert.equal((await post('/api/ai/recognize', { image: 'x' })).wine.vintage, year - 3);
});

test('de alleen-lezen database laat alleen SELECT toe', async () => {
  const db = readOnlyDb({ prepare: (sql) => sql });
  assert.equal(db.prepare('SELECT 1'), 'SELECT 1');
  for (const sql of ['INSERT INTO wines DEFAULT VALUES', ' update wines set name = 1', 'WITH x AS (SELECT 1) DELETE FROM wines', 'DROP TABLE wines', 'PRAGMA foreign_keys = OFF']) assert.throws(() => db.prepare(sql), /demo/, sql);
  await assert.rejects(db.batch([]), /demo/);
});

test('een verzonnen, verlopen of verminkt demotoken komt nergens in, ook niet via de koppel- en Claude-routes', async () => {
  const { env } = await setup();
  const { token } = (await login(env, '4821')).json;
  for (const bad of ['demo.', 'demo.x', `${token}x`, token.slice(0, -1), 'demo.' + 'A'.repeat(43)]) assert.equal((await call(worker, env, '/api/wines', { token: bad })).status, 401, bad);
  assert.equal((await call(worker, env, '/api/link/wines', { token })).status, 401);
  assert.ok((await call(worker, env, '/mcp', { method: 'POST', token, origin: null, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).status >= 400);
});
