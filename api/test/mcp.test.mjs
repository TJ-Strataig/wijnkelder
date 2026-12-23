import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call, confirmFor } from './harness.mjs';

// Claude-connector (MCP): alleen met een eigen Claude-sleutel, alleen lezen, nergens anders bruikbaar.
const WEB = 'https://tj-strataig.github.io';

async function setup() {
  const env = makeEnv({ WIJNNOTITIES_REDIRECT: 'https://wijnnotities.pages.dev/#/k' });
  const tije = await seedUser(env, { name: 'Tije' });
  return { env, tije };
}

async function newClaudeKey(env, user, { write = false } = {}) {
  const r = await call(worker, env, '/api/links/claude', { method: 'POST', token: user.token, body: { write, confirm: await confirmFor(worker, env, user) } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json;
}

// Zoals Claude (server-naar-server): geen Origin-header.
let nextId = 1;
async function rpc(env, token, method, params, { headers = {}, origin = null } = {}) {
  const body = { jsonrpc: '2.0', id: nextId++, method, ...(params === undefined ? {} : { params }) };
  return call(worker, env, '/mcp', { method: 'POST', origin, token, body, headers });
}
async function tool(env, token, name, args = {}) {
  const r = await rpc(env, token, 'tools/call', { name, arguments: args });
  assert.equal(r.status, 200, r.text);
  return r.json.result;
}

async function seedWine(env, user, body) {
  const r = await call(worker, env, '/api/wines', { method: 'POST', token: user.token, body });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.wine;
}

test('mcp: zonder geldige Claude-sleutel geen toegang, ook niet met een sessie- of Wijnnotities-sleutel', async () => {
  const { env, tije } = await setup();
  let r = await rpc(env, null, 'tools/list');
  assert.equal(r.status, 401);
  assert.match(r.headers.get('WWW-Authenticate') || '', /^Bearer/);
  assert.doesNotMatch(r.text, /wijnen|Barolo/);
  // sessiesleutel van de webapp
  r = await rpc(env, tije.token, 'tools/list');
  assert.equal(r.status, 401);
  // geraden sleutel in het juiste formaat
  r = await rpc(env, `wkc_${'A'.repeat(43)}`, 'tools/list');
  assert.equal(r.status, 401);
  // Wijnnotities-sleutel (andere client) in Claude-formaat werkt niet: direct in de database gezet met client wijnnotities
  const fake = `wkc_${'B'.repeat(43)}`;
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fake)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  env.DB.raw.prepare("INSERT INTO app_links (id, user_id, client, token_hash, expires_at) VALUES ('x', ?, 'wijnnotities', ?, '2999-01-01T00:00:00.000Z')").run(tije.id, hash);
  r = await rpc(env, fake, 'tools/list');
  assert.equal(r.status, 401);
  // en een Claude-sleutel werkt niet op de gewone API of de Wijnnotities-koppel-API
  const key = await newClaudeKey(env, tije);
  assert.equal((await call(worker, env, '/api/wines', { token: key.token })).status, 401);
  assert.equal((await call(worker, env, '/api/link/wines', { token: key.token, origin: null })).status, 401);
  assert.equal((await call(worker, env, '/api/auth/me', { token: key.token })).status, 401);
});

test('mcp: sleutel aanmaken kan alleen ingelogd; wordt één keer getoond, als hash bewaard en is intrekbaar', async () => {
  const { env, tije } = await setup();
  assert.equal((await call(worker, env, '/api/links/claude', { method: 'POST' })).status, 401);
  const key = await newClaudeKey(env, tije);
  assert.match(key.token, /^wkc_[A-Za-z0-9_-]{43}$/);
  assert.equal(key.mcp_url, 'https://wijnkelder-api.example.workers.dev/mcp');
  assert.ok(Date.parse(key.expires_at) > Date.now() + 170 * 86400e3);
  const stored = env.DB.raw.prepare('SELECT token_hash, client FROM app_links WHERE id = ?').get(key.id);
  assert.equal(stored.client, 'claude');
  assert.notEqual(stored.token_hash, key.token);
  assert.doesNotMatch(JSON.stringify(env.DB.raw.prepare('SELECT * FROM app_links').all()), new RegExp(key.token.slice(4)));
  const list = await call(worker, env, '/api/links', { token: tije.token });
  assert.deepEqual(list.json.links.map((l) => l.app), ['Claude (connector, alleen lezen)']);
  assert.ok(!JSON.stringify(list.json).includes(key.token), 'het overzicht toont de sleutel niet opnieuw');
  assert.equal((await rpc(env, key.token, 'ping')).status, 200);
  // intrekken
  assert.equal((await call(worker, env, `/api/links/${key.id}`, { method: 'DELETE', token: tije.token })).status, 200);
  assert.equal((await rpc(env, key.token, 'ping')).status, 401);
  // maximaal 3 tegelijk
  for (let i = 0; i < 3; i++) await newClaudeKey(env, tije);
  assert.equal((await call(worker, env, '/api/links/claude', { method: 'POST', token: tije.token, body: { write: true } })).status, 409, 'max 3, beide soorten samen');
});

test('mcp: sleutel stopt bij een uitgeschakeld lid of na de vervaldatum', async () => {
  const { env, tije } = await setup();
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  const key = await newClaudeKey(env, angela);
  assert.equal((await rpc(env, key.token, 'ping')).status, 200);
  env.DB.raw.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(angela.id);
  assert.equal((await rpc(env, key.token, 'ping')).status, 401);
  const k2 = await newClaudeKey(env, tije);
  env.DB.raw.prepare("UPDATE app_links SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(k2.id);
  assert.equal((await rpc(env, k2.token, 'ping')).status, 401);
});

test('mcp: browserverzoeken, andere methoden en te veel foute pogingen worden geweigerd', async () => {
  const { env, tije } = await setup();
  const key = await newClaudeKey(env, tije);
  // ook met geldige sleutel: niet vanuit een browser (ook niet vanaf de eigen webapp)
  assert.equal((await rpc(env, key.token, 'ping', undefined, { origin: WEB })).status, 403);
  assert.equal((await rpc(env, key.token, 'ping', undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(worker, env, '/mcp', { method: 'GET', origin: null, token: key.token })).status, 405);
  assert.equal((await call(worker, env, '/mcp', { method: 'DELETE', origin: null, token: key.token })).status, 405);
  // niet-ondersteunde protocolversie
  assert.equal((await rpc(env, key.token, 'ping', undefined, { headers: { 'MCP-Protocol-Version': '1999-01-01' } })).status, 400);
  // ongeldige JSON
  const bad = await call(worker, env, '/mcp', { method: 'POST', origin: null, token: key.token, body: '{nope', headers: { 'Content-Type': 'application/json' } });
  assert.equal(bad.status, 400); assert.equal(bad.json.error.code, -32700);
  // brute force: na 20 foute pogingen per IP 429, ook voor wie daarna wel een geldige-ogende sleutel probeert
  let last;
  for (let i = 0; i < 21; i++) last = await rpc(env, `wkc_${String(i).padStart(43, 'x')}`, 'ping');
  assert.equal(last.status, 429);
});

test('mcp: initialize, tools/list (alleen leestools) en meldingen volgens het protocol', async () => {
  const { env, tije } = await setup();
  const key = await newClaudeKey(env, tije);
  let r = await rpc(env, key.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.result.protocolVersion, '2025-06-18');
  assert.equal(r.json.result.serverInfo.name, 'wijnkelder');
  assert.deepEqual(r.json.result.capabilities, { tools: { listChanged: false } });
  // onbekende versie → server kiest een eigen ondersteunde versie
  r = await rpc(env, key.token, 'initialize', { protocolVersion: '2099-01-01', capabilities: {} });
  assert.equal(r.json.result.protocolVersion, '2025-06-18');
  // melding: 202 zonder inhoud
  const n = await call(worker, env, '/mcp', { method: 'POST', origin: null, token: key.token, body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  assert.equal(n.status, 202); assert.equal(n.text, '');
  r = await rpc(env, key.token, 'tools/list');
  const tools = r.json.result.tools;
  assert.deepEqual(tools.map((t) => t.name), ['zoek_wijnen', 'wijn_details', 'kelder_overzicht', 'historie', 'proefnotities', 'wijnhuis']);
  for (const t of tools) {
    assert.equal(t.annotations.readOnlyHint, true, t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.equal(t.inputSchema.type, 'object');
  }
  // onbekende methode en tool
  r = await rpc(env, key.token, 'resources/list');
  assert.equal(r.json.error.code, -32601);
  r = await rpc(env, key.token, 'tools/call', { name: 'verwijder_wijn', arguments: { id: 'x' } });
  assert.equal(r.json.error.code, -32602);
});

test('mcp: tools lezen de kelder; argumenten worden gecontroleerd; niets wordt gewijzigd', async () => {
  const { env, tije } = await setup();
  const year = new Date().getUTCFullYear();
  const barolo = await seedWine(env, tije, { name: 'Barolo', producer: 'G.D. Vajra', type: 'rood', country: 'Italië', region: 'Piemonte', vintage: 2018, grapes: ['Nebbiolo'], drink_from: 2022, drink_until: year, quantity: 2, price: 45, notes: 'Voor een speciale avond', location: 'Kelder rek A' });
  await seedWine(env, tije, { name: 'Chablis', producer: 'William Fèvre', type: 'wit', country: 'Frankrijk', region: 'Bourgogne', vintage: 2021, grapes: ['Chardonnay'], drink_from: 2023, drink_until: year + 3, quantity: 1 });
  await seedWine(env, tije, { name: 'Oude Rioja', producer: 'Muga', type: 'rood', country: 'Spanje', region: 'Rioja', vintage: 2005, drink_until: year - 2, quantity: 1 });
  const bottle = env.DB.raw.prepare('SELECT id FROM bottles WHERE wine_id = ? LIMIT 1').get(barolo.id).id;
  env.DB.raw.prepare("UPDATE bottles SET status = 'consumed', removed_at = '2026-11-01T19:00:00.000Z', removed_reason = 'consumed', removed_by = ? WHERE id = ?").run(tije.id, bottle);
  env.DB.raw.prepare("INSERT INTO tasting_notes (id, wine_id, bottle_id, user_id, tasted_at, rating, nose, paired_with) VALUES ('t1', ?, ?, ?, '2026-11-01', 93, 'teer en rozen', 'hertenstoof')").run(barolo.id, bottle, tije.id);
  env.DB.raw.prepare("INSERT INTO producers (id, name, name_key, description, notes) VALUES ('p1', 'G.D. Vajra', 'g d vajra', 'Familiebedrijf in Vergne.', 'Bezocht in 2024')").run();
  const key = await newClaudeKey(env, tije);
  const before = JSON.stringify([env.DB.raw.prepare('SELECT * FROM wines ORDER BY id').all(), env.DB.raw.prepare('SELECT * FROM bottles ORDER BY id').all(), env.DB.raw.prepare('SELECT * FROM tasting_notes').all()]);

  let res = await tool(env, key.token, 'zoek_wijnen', {});
  assert.equal(res.isError, false);
  assert.deepEqual(res.structuredContent.wijnen.map((w) => w.naam), ['Oude Rioja', 'Barolo', 'Chablis'], 'standaard: wat het eerst op moet');
  assert.deepEqual(JSON.parse(res.content[0].text), res.structuredContent);
  res = await tool(env, key.token, 'zoek_wijnen', { druif: 'nebbiolo' });
  assert.deepEqual(res.structuredContent.wijnen.map((w) => [w.naam, w.flessen_in_kelder, w.drinkstatus]), [['Barolo', 1, 'snel_drinken']]);
  res = await tool(env, key.token, 'zoek_wijnen', { tekst: 'speciale avond' });
  assert.deepEqual(res.structuredContent.wijnen.map((w) => w.naam), ['Barolo'], 'zoekt ook in eigen notities');
  res = await tool(env, key.token, 'zoek_wijnen', { land: 'frankrijk', type: 'wit' });
  assert.deepEqual(res.structuredContent.wijnen.map((w) => w.naam), ['Chablis']);
  res = await tool(env, key.token, 'zoek_wijnen', { drinkstatus: 'over_hoogtepunt' });
  assert.deepEqual(res.structuredContent.wijnen.map((w) => w.naam), ['Oude Rioja']);
  for (const [old, names] of [['over_datum', ['Oude Rioja']], ['laatste_jaar', ['Barolo']], ['op_dronk', ['Chablis']], ['nog_te_jong', []]]) {
    res = await tool(env, key.token, 'zoek_wijnen', { drinkstatus: old });
    assert.deepEqual(res.structuredContent.wijnen.map((w) => w.naam), names, `oude naam ${old} blijft werken`);
  }

  res = await tool(env, key.token, 'wijn_details', { id: barolo.id });
  const d = res.structuredContent;
  assert.equal(d.naam, 'Barolo'); assert.equal(d.eigen_notities, 'Voor een speciale avond');
  assert.equal(d.flessen.length, 1); assert.equal(d.flessen[0].prijs, 45); assert.equal(d.flessen[0].locatie, 'Kelder rek A');
  assert.deepEqual(d.eerder_uit_de_kelder.map((b) => b.reden), ['gedronken']);
  assert.deepEqual(d.proefnotities.map((t) => [t.score, t.door, t.gegeten]), [[93, 'Tije', 'hertenstoof']]);
  for (const forbidden of ['label_image_key', 'back_image_key', 'created_by', 'added_by', 'user_id', 'token', 'email']) assert.ok(!(forbidden in d), forbidden);
  assert.doesNotMatch(res.content[0].text, /label_image|token_hash|credential/);

  res = await tool(env, key.token, 'kelder_overzicht');
  assert.equal(res.structuredContent.wijnen, 3); assert.equal(res.structuredContent.flessen, 3);
  assert.deepEqual(res.structuredContent.dit_jaar_opdrinken.map((w) => w.naam), ['Barolo']);
  assert.deepEqual(res.structuredContent.over_hoogtepunt.map((w) => w.naam), ['Oude Rioja']);

  res = await tool(env, key.token, 'historie', { reden: 'consumed' });
  assert.deepEqual(res.structuredContent.flessen.map((b) => [b.wijn.naam, b.door, b.score]), [['Barolo', 'Tije', 93]]);
  res = await tool(env, key.token, 'proefnotities', { min_score: 90 });
  assert.equal(res.structuredContent.proefnotities[0].wijn.naam, 'Barolo');
  res = await tool(env, key.token, 'wijnhuis', { naam: 'G.D. Vajra' });
  assert.equal(res.structuredContent.profiel.eigen_notities, 'Bezocht in 2024');
  assert.deepEqual(res.structuredContent.wijnen.map((w) => w.naam), ['Barolo']);

  // foute argumenten: nette foutmelding in het resultaat, geen crash
  for (const [name, args] of [['zoek_wijnen', { limiet: 500 }], ['zoek_wijnen', { type: 'cola' }], ['zoek_wijnen', { onbekend: 1 }], ['wijn_details', {}], ['wijn_details', { id: 'bestaat-niet' }], ['historie', { sinds: '1 november' }], ['wijnhuis', { naam: 'Onbekend Huis' }]]) {
    res = await tool(env, key.token, name, args);
    assert.equal(res.isError, true, `${name} ${JSON.stringify(args)}`);
  }
  // SQL-achtige invoer is gewoon tekst
  res = await tool(env, key.token, 'zoek_wijnen', { tekst: "'; DROP TABLE wines; --" });
  assert.equal(res.structuredContent.gevonden, 0);

  const after = JSON.stringify([env.DB.raw.prepare('SELECT * FROM wines ORDER BY id').all(), env.DB.raw.prepare('SELECT * FROM bottles ORDER BY id').all(), env.DB.raw.prepare('SELECT * FROM tasting_notes').all()]);
  assert.equal(after, before, 'de tools wijzigen niets');
});

test('mcp: sleutel werkt in X-API-Key en in Authorization (met of zonder Bearer); duidelijke melding zonder sleutel', async () => {
  const { env, tije } = await setup();
  const { token } = await newClaudeKey(env, tije);
  const ok = async (headers) => {
    const r = await rpc(env, null, 'tools/list', undefined, { headers });
    assert.equal(r.status, 200, `${JSON.stringify(headers)} → ${r.text}`);
    assert.ok(r.json.result.tools.length);
  };
  await ok({ 'X-API-Key': token });
  await ok({ 'x-api-key': ` ${token} ` });
  await ok({ 'X-API-Key': `Bearer ${token}` });
  await ok({ Authorization: `Bearer ${token}` });
  await ok({ Authorization: `bearer ${token}` });
  await ok({ Authorization: token });
  // gebruikt: last_used_at gevuld
  assert.ok(env.DB.raw.prepare("SELECT last_used_at FROM app_links WHERE client = 'claude'").get().last_used_at);

  let r = await rpc(env, null, 'tools/list');
  assert.equal(r.status, 401);
  assert.match(r.json.error.message, /Geen sleutel ontvangen.*X-API-Key/);
  r = await rpc(env, null, 'tools/list', undefined, { headers: { 'X-API-Key': `wkc_${'C'.repeat(43)}` } });
  assert.equal(r.status, 401);
  assert.match(r.json.error.message, /Ongeldige, verlopen of ingetrokken/);
  // andere sleutelsoorten in X-API-Key werken niet
  r = await rpc(env, null, 'tools/list', undefined, { headers: { 'X-API-Key': tije.token } });
  assert.equal(r.status, 401);
  // en X-API-Key geeft geen toegang tot de gewone API
  assert.equal((await call(worker, env, '/api/wines', { headers: { 'X-API-Key': token } })).status, 401);
});

test('mcp: alleen-lezen-sleutel ziet en mag geen schrijftools; sleutel "lezen en wijzigen" wel', async () => {
  const { env, tije } = await setup();
  const wine = await seedWine(env, tije, { name: 'Barolo', type: 'rood', quantity: 1 });
  const bottle = env.DB.raw.prepare('SELECT id FROM bottles WHERE wine_id = ?').get(wine.id).id;
  const ro = await newClaudeKey(env, tije);
  const rw = await newClaudeKey(env, tije, { write: true });
  assert.equal(ro.write, false); assert.equal(rw.write, true);
  assert.deepEqual(env.DB.raw.prepare('SELECT client FROM app_links ORDER BY client').all().map((r) => r.client), ['claude', 'claude-rw']);
  const links = (await call(worker, env, '/api/links', { token: tije.token })).json.links.map((l) => l.app).sort();
  assert.deepEqual(links, ['Claude (connector, alleen lezen)', 'Claude (connector, lezen en wijzigen)']);

  let r = await rpc(env, ro.token, 'tools/list');
  assert.ok(!r.json.result.tools.some((t) => ['fles_afboeken', 'afboeking_terugdraaien', 'wijn_bewerken'].includes(t.name)));
  for (const [name, args] of [['fles_afboeken', { fles_id: bottle, reden: 'consumed' }], ['wijn_bewerken', { wijn_id: wine.id, favoriet: true }], ['afboeking_terugdraaien', { fles_id: bottle }]]) {
    r = await rpc(env, ro.token, 'tools/call', { name, arguments: args });
    assert.equal(r.json.error.code, -32602, name);
  }
  assert.equal(env.DB.raw.prepare('SELECT status FROM bottles WHERE id = ?').get(bottle).status, 'in_cellar');
  assert.equal(env.DB.raw.prepare('SELECT favorite FROM wines WHERE id = ?').get(wine.id).favorite, 0);

  r = await rpc(env, rw.token, 'tools/list');
  const tools = Object.fromEntries(r.json.result.tools.map((t) => [t.name, t]));
  assert.equal(Object.keys(tools).length, 10);
  for (const n of ['fles_afboeken', 'afboeking_terugdraaien', 'wijn_bewerken', 'wijnen_toevoegen']) assert.equal(tools[n].annotations.readOnlyHint, false, n);
  assert.equal(tools.fles_afboeken.annotations.destructiveHint, true);
  assert.deepEqual(tools.wijn_bewerken.inputSchema.properties.drinken_tot.type, ['integer', 'null'], 'nullable gepubliceerd als JSON-schema');
  assert.ok(!JSON.stringify(r.json.result).includes('nullable'));
  r = await rpc(env, rw.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  assert.match(r.json.result.instructions, /fles_afboeken/);
  assert.doesNotMatch(r.json.result.instructions, /Alles is alleen-lezen/);
  // een schrijfsleutel werkt ook niet buiten /mcp
  assert.equal((await call(worker, env, `/api/wines/${wine.id}`, { method: 'PUT', token: rw.token, body: { name: 'x', type: 'rood' } })).status, 401);
  assert.equal((await call(worker, env, '/api/link/wines', { token: rw.token, origin: null })).status, 401);
});

test('mcp: fles afboeken en terugdraaien via de app-functies, met logboek "via Claude"', async () => {
  const { env, tije } = await setup();
  const wine = await seedWine(env, tije, { name: 'Barolo', producer: 'Vajra', vintage: 2018, type: 'rood', quantity: 2 });
  const rw = (await newClaudeKey(env, tije, { write: true })).token;
  const d = (await tool(env, rw, 'wijn_details', { id: wine.id })).structuredContent;
  assert.equal(d.flessen.length, 2);
  const fles = d.flessen[0].id;
  assert.match(fles, /^[0-9a-f-]{36}$/);

  let res = await tool(env, rw, 'fles_afboeken', { fles_id: fles, reden: 'consumed', datum: '2026-12-01', notitie: 'Met kerst' });
  assert.equal(res.isError, false, res.content[0].text);
  assert.equal(res.structuredContent.nog_in_kelder, 1);
  assert.equal(res.structuredContent.afgeboekt.wijn, 'Vajra Barolo 2018');
  const b = env.DB.raw.prepare('SELECT status, removed_at, removed_reason, removed_note, removed_by FROM bottles WHERE id = ?').get(fles);
  assert.deepEqual({ ...b }, { status: 'consumed', removed_at: '2026-12-01', removed_reason: 'consumed', removed_note: 'Met kerst', removed_by: tije.id });
  const act = env.DB.raw.prepare("SELECT user_id, details FROM activity WHERE action = 'bottle.removed'").get();
  assert.equal(act.user_id, tije.id);
  assert.deepEqual(JSON.parse(act.details), { name: 'Barolo', reason: 'consumed', via: 'Claude' });

  // al afgeboekt, onbekende fles, toekomstige datum, ongeldige reden
  for (const args of [{ fles_id: fles, reden: 'consumed' }, { fles_id: 'bestaat-niet', reden: 'consumed' }, { fles_id: d.flessen[1].id, reden: 'consumed', datum: '2999-01-01' }, { fles_id: d.flessen[1].id, reden: 'opgedronken' }, { fles_id: d.flessen[1].id }]) {
    res = await tool(env, rw, 'fles_afboeken', args);
    assert.equal(res.isError, true, JSON.stringify(args));
  }
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM bottles WHERE status = 'in_cellar'").get().n, 1);

  // terugdraaien
  const gone = (await tool(env, rw, 'wijn_details', { id: wine.id })).structuredContent.eerder_uit_de_kelder;
  assert.equal(gone[0].id, fles);
  res = await tool(env, rw, 'afboeking_terugdraaien', { fles_id: fles });
  assert.equal(res.isError, false, res.content[0].text);
  assert.equal(res.structuredContent.nog_in_kelder, 2);
  assert.equal(env.DB.raw.prepare('SELECT status FROM bottles WHERE id = ?').get(fles).status, 'in_cellar');
  assert.deepEqual(JSON.parse(env.DB.raw.prepare("SELECT details FROM activity WHERE action = 'bottle.restored'").get().details), { via: 'Claude' });
  res = await tool(env, rw, 'afboeking_terugdraaien', { fles_id: fles });
  assert.equal(res.isError, true, 'ligt al in de kelder');
});

test('mcp: wijn bewerken wijzigt alleen de opgegeven velden', async () => {
  const { env, tije } = await setup();
  const wine = await seedWine(env, tije, {
    name: 'Chablis', producer: 'William Fèvre', type: 'wit', country: 'Frankrijk', region: 'Bourgogne', appellation: 'Chablis Premier Cru',
    vintage: 2021, grapes: ['Chardonnay'], alcohol: 12.5, drink_from: 2023, drink_until: 2027, food_pairings: ['oesters'], description: 'Strak en mineraal.',
    notes: 'Gekocht in Chablis', tasting_profile: { aromas: ['citrus', 'vuursteen'], finish: 'lang' }, estimated_price: 32, quantity: 1,
  });
  env.DB.raw.prepare("UPDATE wines SET latitude = 47.8, longitude = 3.8, geo_precision = 'appellation' WHERE id = ?").run(wine.id);
  const rw = (await newClaudeKey(env, tije, { write: true })).token;
  const row = () => ({ ...env.DB.raw.prepare('SELECT * FROM wines WHERE id = ?').get(wine.id) });
  const before = row();

  let res = await tool(env, rw, 'wijn_bewerken', { wijn_id: wine.id, drinken_tot: 2030, past_bij: ['oesters', 'zeebaars'], favoriet: true, eigen_notities: null });
  assert.equal(res.isError, false, res.content[0].text);
  assert.deepEqual(res.structuredContent.gewijzigd.sort(), ['drinken_tot', 'eigen_notities', 'favoriet', 'past_bij']);
  const after = row();
  assert.equal(after.drink_until, 2030);
  assert.equal(after.food_pairings, JSON.stringify(['oesters', 'zeebaars']));
  assert.equal(after.favorite, 1);
  assert.equal(after.notes, null);
  for (const k of Object.keys(before)) {
    if (['drink_until', 'window_source', 'window_at', 'food_pairings', 'favorite', 'notes', 'updated_at'].includes(k)) continue;
    assert.deepEqual(after[k], before[k], `veld ${k} mag niet veranderen`);
  }
  assert.deepEqual(JSON.parse(env.DB.raw.prepare("SELECT details FROM activity WHERE action = 'wine.updated'").get().details), { name: 'Chablis', via: 'Claude' });

  // herkomst wijzigen → kaartlocatie wordt opnieuw gezocht (zoals in de app)
  res = await tool(env, rw, 'wijn_bewerken', { wijn_id: wine.id, appellatie: 'Chablis Grand Cru' });
  assert.equal(res.isError, false);
  assert.equal(row().latitude, null);

  for (const args of [{ wijn_id: wine.id }, { wijn_id: wine.id, naam: null }, { wijn_id: wine.id, type: 'cola' }, { wijn_id: wine.id, drinken_van: 2031 },
    { wijn_id: wine.id, alcohol: 'veel' }, { wijn_id: wine.id, druiven: 'Chardonnay' }, { wijn_id: wine.id, label_image_key: 'x' }, { wijn_id: 'bestaat-niet', favoriet: true }]) {
    res = await tool(env, rw, 'wijn_bewerken', args);
    assert.equal(res.isError, true, JSON.stringify(args));
  }
  assert.equal(row().drink_from, 2023);
});

test('mcp: schrijftools zijn begrensd per sleutel', async () => {
  const { env, tije } = await setup();
  const wine = await seedWine(env, tije, { name: 'Huiswijn', type: 'rood', quantity: 1 });
  const rw = (await newClaudeKey(env, tije, { write: true })).token;
  for (let i = 0; i < 100; i++) assert.equal((await tool(env, rw, 'wijn_bewerken', { wijn_id: wine.id, favoriet: i % 2 === 0 })).isError, false, `wijziging ${i + 1}`);
  const res = await tool(env, rw, 'wijn_bewerken', { wijn_id: wine.id, favoriet: true });
  assert.equal(res.isError, true);
  assert.match(res.content[0].text, /Te veel/);
  // lezen blijft werken
  assert.equal((await tool(env, rw, 'zoek_wijnen', {})).isError, false);
});

test('mcp: verzoeken zijn begrensd per sleutel, per uur en per dag', async () => {
  const { env, tije } = await setup();
  for (const [prefix, limit] of [['mcp', 300], ['mcp-day', 2000]]) {
    const { token } = await newClaudeKey(env, tije);
    assert.equal((await rpc(env, token, 'ping')).status, 200);
    // teller van deze sleutel op één onder de grens zetten: het laatste verzoek mag nog, het volgende niet
    const { key } = await env.DB.prepare("SELECT key FROM rate_limits WHERE key LIKE ? AND count = 1").bind(`${prefix}:%`).first();
    await env.DB.prepare('UPDATE rate_limits SET count = ? WHERE key = ?').bind(limit - 1, key).run();
    assert.equal((await rpc(env, token, 'ping')).status, 200, `${prefix}: verzoek ${limit}`);
    assert.equal((await rpc(env, token, 'ping')).status, 429, `${prefix}: verzoek ${limit + 1}`);
    await env.DB.prepare('DELETE FROM rate_limits').run();
  }
});

test('mcp: bestaande sleutel omzetten naar lezen en wijzigen (en terug), alleen door het lid zelf', async () => {
  const { env, tije } = await setup();
  const angela = await seedUser(env, { name: 'Angela' });
  const wine = await seedWine(env, tije, { name: 'Barolo', type: 'rood', quantity: 1 });
  const key = await newClaudeKey(env, tije);
  const names = async () => (await rpc(env, key.token, 'tools/list')).json.result.tools.map((t) => t.name);
  assert.ok(!(await names()).includes('wijn_bewerken'));
  const path = `/api/links/${key.id}/claude-write`;

  // niet zonder login, niet door een ander lid, niet met de Claude-sleutel zelf, niet zonder geldige waarde
  assert.equal((await call(worker, env, path, { method: 'POST', body: { write: true } })).status, 401);
  assert.equal((await call(worker, env, path, { method: 'POST', token: angela.token, body: { write: true, confirm: await confirmFor(worker, env, angela) } })).status, 404);
  assert.equal((await call(worker, env, path, { method: 'POST', token: key.token, body: { write: true } })).status, 401);
  assert.equal((await call(worker, env, path, { method: 'POST', token: tije.token, body: { write: 'ja' } })).status, 400);
  assert.ok(!(await names()).includes('wijn_bewerken'));

  assert.equal((await call(worker, env, path, { method: 'POST', token: tije.token, body: { write: true } })).status, 403, 'meer rechten vraagt een passkey');
  let r = await call(worker, env, path, { method: 'POST', token: tije.token, body: { write: true, confirm: await confirmFor(worker, env, tije) } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.app, 'Claude (connector, lezen en wijzigen)');
  assert.ok((await names()).includes('wijn_bewerken'), 'zelfde sleutel ziet nu de schrijftools');
  assert.equal((await tool(env, key.token, 'wijn_bewerken', { wijn_id: wine.id, favoriet: true })).isError, false);
  assert.ok(env.DB.raw.prepare("SELECT 1 FROM activity WHERE action = 'link.updated' AND user_id = ?").get(tije.id));

  r = await call(worker, env, path, { method: 'POST', token: tije.token, body: { write: false } });
  assert.equal(r.status, 200);
  assert.ok(!(await names()).includes('wijn_bewerken'));
  assert.equal((await rpc(env, key.token, 'tools/call', { name: 'wijn_bewerken', arguments: { wijn_id: wine.id, favoriet: false } })).json.error.code, -32602);

  // een Wijnnotities-koppeling of ingetrokken sleutel kan niet worden omgezet
  env.DB.raw.prepare("INSERT INTO app_links (id, user_id, client, token_hash, expires_at) VALUES ('wn', ?, 'wijnnotities', 'h', '2999-01-01T00:00:00.000Z')").run(tije.id);
  assert.equal((await call(worker, env, '/api/links/wn/claude-write', { method: 'POST', token: tije.token, body: { write: true, confirm: await confirmFor(worker, env, tije) } })).status, 404);
  assert.equal(env.DB.raw.prepare("SELECT client FROM app_links WHERE id = 'wn'").get().client, 'wijnnotities');
  await call(worker, env, `/api/links/${key.id}`, { method: 'DELETE', token: tije.token });
  assert.equal((await call(worker, env, path, { method: 'POST', token: tije.token, body: { write: true, confirm: await confirmFor(worker, env, tije) } })).status, 404);
});

test('mcp: wijnen_toevoegen voegt veel wijnen tegelijk toe in één transactie, boekt dubbele bij en blijft onder de querylimiet', async () => {
  const { env, tije } = await setup();
  const muga = await seedWine(env, tije, { name: 'Reserva', producer: 'Bodegas Muga', vintage: 2019, type: 'rood', quantity: 2 });
  const ro = (await newClaudeKey(env, tije)).token;
  const rw = (await newClaudeKey(env, tije, { write: true })).token;
  const wijnen = [
    { naam: 'Reserva', producent: 'bodegas muga', jaargang: 2019, aantal: 3, prijs: 24.5, locatie: 'Rek A' },
    { naam: 'Viña Ardanza', producent: 'La Rioja Alta', jaargang: 2016, druiven: ['Tempranillo', 'Garnacha'], land: 'Spanje', aantal: 6, aankoopdatum: '2024-03-01', winkel: 'Wijnkoperij', zekerheid: 0.9 },
    { naam: 'Viña Ardanza', producent: 'La Rioja Alta', jaargang: 2016, druiven: ['Tempranillo', 'Garnacha'], aantal: 1 },
    { naam: 'Riesling Kabinett', producent: 'Dr. Loosen', jaargang: 2021, type: 'wit', inhoud_ml: 375, gekregen_van: 'Angela' },
  ];
  // alleen met een schrijfsleutel
  assert.equal((await rpc(env, ro, 'tools/call', { name: 'wijnen_toevoegen', arguments: { wijnen } })).json.error.code, -32602);

  let queries = 0;
  const prepare = env.DB.prepare; env.DB.prepare = (...a) => { queries++; return prepare(...a); };
  const batch = env.DB.batch; let batches = 0, batched = 0; env.DB.batch = (stmts) => { batches++; batched += stmts.length; return batch(stmts); };
  let r;
  try { r = await tool(env, rw, 'wijnen_toevoegen', { wijnen }); } finally { env.DB.prepare = prepare; env.DB.batch = batch; }
  assert.equal(r.isError, false, JSON.stringify(r));
  const d = r.structuredContent;
  assert.deepEqual({ t: d.toegevoegd, b: d.bijgeboekt, f: d.fouten, n: d.flessen }, { t: 2, b: 2, f: 0, n: 11 });
  assert.equal(d.wijnen[0].status, 'bijgeboekt');
  assert.equal(d.wijnen[0].wijn_id, muga.id);
  assert.equal(d.wijnen[2].wijn_id, d.wijnen[1].wijn_id, 'dezelfde wijn twee keer in de lijst = bijboeken');
  assert.equal(batches, 1, 'één transactie');
  const reads = queries - batched + batches; // een batch telt bij D1 als één query
  assert.ok(reads <= 20, `${reads} queries`);

  const rows = env.DB.raw.prepare("SELECT w.name, w.needs_check, w.ai_confidence, w.volume_ml, COUNT(b.id) AS n, MIN(b.price) AS price, MIN(b.location) AS loc, MAX(b.gifted_from) AS gift FROM wines w JOIN bottles b ON b.wine_id = w.id WHERE b.status = 'in_cellar' GROUP BY w.id ORDER BY w.name").all();
  assert.deepEqual(rows.map((x) => ({ ...x })), [
    { name: 'Reserva', needs_check: 1, ai_confidence: null, volume_ml: 750, n: 5, price: 24.5, loc: 'Rek A', gift: null },
    { name: 'Riesling Kabinett', needs_check: 1, ai_confidence: null, volume_ml: 375, n: 1, price: null, loc: null, gift: 'Angela' },
    { name: 'Viña Ardanza', needs_check: 1, ai_confidence: 0.9, volume_ml: 750, n: 7, price: null, loc: null, gift: null },
  ]);
  const log = env.DB.raw.prepare("SELECT action, details FROM activity WHERE action IN ('wine.created', 'bottles.added') AND details LIKE '%Claude%'").all();
  assert.equal(log.length, 4, 'elke wijziging in het logboek met "via Claude"');

  // overslaan bij dubbel
  r = await tool(env, rw, 'wijnen_toevoegen', { wijnen: [wijnen[3]], bij_dubbel: 'overslaan' });
  assert.equal(r.structuredContent.overgeslagen, 1);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM bottles WHERE status = 'in_cellar'").get().n, 13);
});

test('mcp: wijnen_toevoegen controleert elke wijn; fouten per wijn, te veel flessen of wijnen geweigerd', async () => {
  const { env, tije } = await setup();
  const rw = (await newClaudeKey(env, tije, { write: true })).token;
  let r = await tool(env, rw, 'wijnen_toevoegen', { wijnen: [{ naam: 'A', onbekend: 1 }] });
  assert.equal(r.isError, true); assert.match(r.content[0].text, /wijnen\[0\]: Onbekend argument/);
  r = await tool(env, rw, 'wijnen_toevoegen', { wijnen: [{ producent: 'X' }] });
  assert.match(r.content[0].text, /wijnen\[0\]: naam is verplicht/);
  r = await tool(env, rw, 'wijnen_toevoegen', { wijnen: Array.from({ length: 51 }, (_, i) => ({ naam: `W${i}` })) });
  assert.match(r.content[0].text, /1 tot 50/);
  r = await tool(env, rw, 'wijnen_toevoegen', { wijnen: [{ naam: 'A', aantal: 400 }, { naam: 'B', aantal: 300 }] });
  assert.match(r.content[0].text, /Maximaal 600 flessen/);
  r = await tool(env, rw, 'wijnen_toevoegen', { wijnen: [{ naam: 'A', aankoopdatum: '2999-01-01' }] });
  assert.match(r.content[0].text, /niet in de toekomst/);
  r = await tool(env, rw, 'wijnen_toevoegen', { wijnen: [{ naam: 'A', drinken_van: 2030, drinken_tot: 2025 }] });
  assert.match(r.content[0].text, /drinkvenster/);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM wines').get().n, 0, 'niets toegevoegd');
  // gepubliceerd schema: geneste nullable velden als JSON-schema
  const list = await rpc(env, rw, 'tools/list');
  const t = list.json.result.tools.find((x) => x.name === 'wijnen_toevoegen');
  assert.deepEqual(t.inputSchema.properties.wijnen.items.properties.jaargang.type, ['integer', 'null']);
  assert.ok(!JSON.stringify(t).includes('nullable'));
});

test('mcp: bron van het drinkvenster, en een bevestigd venster wijzigt alleen met uitdrukkelijke instemming', async () => {
  const { env, tije } = await setup();
  const rw = (await newClaudeKey(env, tije, { write: true })).token;
  const add = await tool(env, rw, 'wijnen_toevoegen', { wijnen: [
    { naam: 'Schatting', drinken_van: 2024, drinken_tot: 2028 }, { naam: 'Eigen lijst', drinken_van: 2024, drinken_tot: 2028, venster_bron: 'zelf' }, { naam: 'Leeg' },
  ] });
  const [ai, own, empty] = add.structuredContent.wijnen.map((w) => w.wijn_id);
  const source = async (id) => { const { sinds, ...rest } = (await tool(env, rw, 'wijn_details', { id })).structuredContent.drinkvenster_bron; return rest; };
  assert.deepEqual(await source(ai), { bron: 'ai', zekerheid: null, bevestigd: false });
  assert.deepEqual(await source(own), { bron: 'zelf', zekerheid: null, bevestigd: true });
  assert.deepEqual(await source(empty), { bron: 'onbekend', zekerheid: null, bevestigd: false });

  assert.equal((await tool(env, rw, 'wijn_bewerken', { wijn_id: ai, drinken_tot: 2027 })).isError, false);
  assert.equal((await source(ai)).bron, 'ai');
  const refused = await tool(env, rw, 'wijn_bewerken', { wijn_id: own, drinken_tot: 2027 });
  assert.equal(refused.isError, true);
  assert.match(JSON.stringify(refused), /bevestigd door de gebruiker/);
  assert.equal((await tool(env, rw, 'wijn_bewerken', { wijn_id: own, favoriet: true })).isError, false, 'andere velden mogen wel');
  assert.equal((await tool(env, rw, 'wijn_bewerken', { wijn_id: own, drinken_tot: 2027, venster_bron: 'wijnhuis', bevestigd_venster_vervangen: true })).isError, false);
  assert.deepEqual(await source(own), { bron: 'wijnhuis', zekerheid: null, bevestigd: true });
});
