import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { costOf, recordCost, DEFAULT_BUDGET, DEFAULT_PERSON } from '../src/aiCost.js';
import { makeEnv, makeHouseholds, seedUser, call } from './harness.mjs';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

async function setup(t) {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-' + 'a'.repeat(40) });
  t.after(() => env.DB.raw.close());
  return { env, owner: await seedUser(env) };
}
const mock = (...answers) => { const sent = []; globalThis.fetch = async (url, opts) => { sent.push(JSON.parse(opts.body)); return Response.json(answers[Math.min(sent.length, answers.length) - 1]); }; return sent; };
const text = (s, usage) => ({ content: [{ type: 'text', text: s }], stop_reason: 'end_turn', usage });
const costs = async (env, u) => (await call(worker, env, '/api/ai/costs', { token: u.token })).json;
const enrich = (env, u) => call(worker, env, '/api/ai/enrich', { method: 'POST', token: u.token, body: { name: 'Barolo' } });

test('kosten: invoer, uitvoer, hergebruik en webzoekopdrachten tegen het tarief van het model', () => {
  assert.equal(costOf('claude-sonnet-5-6', { input_tokens: 1e6, output_tokens: 1e6 }), 12e6);
  assert.equal(costOf('claude-opus-5-6', { input_tokens: 1000, cache_creation_input_tokens: 1000, cache_read_input_tokens: 1000, output_tokens: 100 }), 4000 + 5000 + 200 + 2000);
  assert.equal(costOf('claude-sonnet-5-6', { server_tool_use: { web_search_requests: 3 } }), 30_000);
  assert.ok(costOf('onbekend-model', { input_tokens: 1000 }) > costOf('claude-opus-5-6', { input_tokens: 1000 }), 'onbekend model telt niet als gratis');
  assert.equal(costOf('claude-sonnet-5-6', undefined), 0);
});

test('elke AI-actie telt mee; een herhaalpoging kost wel geld maar is geen extra keer', async (t) => {
  const { env, owner } = await setup(t);
  mock(text('onzin', { input_tokens: 1000, output_tokens: 100 }), text('{"name":"Barolo"}', { input_tokens: 1000, output_tokens: 100 }));
  assert.equal((await enrich(env, owner)).status, 200);
  const c = await costs(env, owner);
  assert.deepEqual(c.own.items, [{ action: 'aanvullen', model: 'claude-sonnet-5-6', usd: 0.006, times: 1 }]);
  assert.equal(c.own.today, 0.006); assert.equal(c.all.budget, DEFAULT_BUDGET);
});

test('dagbudget op: geen nieuwe AI-actie, tot de hoofdbeheerder het verhoogt; gisteren telt niet mee', async (t) => {
  const { env, owner } = await setup(t);
  const sent = mock(text('{"name":"Barolo"}', { input_tokens: 10, output_tokens: 10 }));
  await recordCost(env, { action: 'check', model: 'claude-opus-5-6', usage: { output_tokens: 150_000 } }); // $ 3
  const r = await enrich(env, owner);
  assert.equal(r.status, 429); assert.match(r.json.error, /AI-budget van vandaag is op/);
  assert.equal(sent.length, 0, 'er gaat niets naar Anthropic');
  assert.equal((await call(worker, env, '/api/ai/budget', { method: 'PUT', token: owner.token, body: { usd: 5 } })).json.all.budget, 5);
  assert.equal((await enrich(env, owner)).status, 200);
  for (const usd of [0, 1000, null, 'veel']) assert.equal((await call(worker, env, '/api/ai/budget', { method: 'PUT', token: owner.token, body: { usd } })).status, 400);
  env.DB.raw.exec("DELETE FROM settings WHERE key = 'ai_budget'; UPDATE rate_limits SET key = replace(key, substr(key, 5, 10), '2020-01-01') WHERE key LIKE 'k:%'");
  assert.equal((await enrich(env, owner)).status, 200);
});

test('ook na de eerste AI-actie van de dag werkt de volgende, voor lid en hoofdbeheerder', async (t) => {
  const { env, owner } = await setup(t);
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  mock(text('{"name":"Müller-Thurgau"}', { input_tokens: 1000, output_tokens: 100 }));
  const image = 'data:image/jpeg;base64,AAAA';
  for (const u of [angela, angela, owner, owner]) {
    const r = await call(worker, env, '/api/ai/recognize', { method: 'POST', token: u.token, body: { image, back_image: image } });
    assert.equal(r.status, 200, r.text);
  }
});

test('dagbedrag per persoon: stopt alleen die persoon, niet de hoofdbeheerder; instelbaar', async (t) => {
  const { env, owner } = await setup(t);
  const angela = await seedUser(env, { name: 'Angela', role: 'member' }), bram = await seedUser(env, { name: 'Bram', role: 'member' });
  const sent = mock(text('{"name":"Barolo"}', { input_tokens: 10, output_tokens: 10 }));
  const spend = (u, usd) => recordCost({ ...env, AI_USER_ID: u.id }, { action: 'check', model: 'claude-sonnet-5-6', usage: { output_tokens: usd * 1e5 } });
  const save = (body) => call(worker, env, '/api/ai/budget', { method: 'PUT', token: owner.token, body });
  await spend(angela, DEFAULT_PERSON); await spend(owner, 1.5);
  const r = await enrich(env, angela);
  assert.equal(r.status, 429); assert.match(r.json.error, /Je AI-budget van \$ 1,00 voor vandaag is op/);
  assert.equal(sent.length, 0);
  assert.equal((await costs(env, angela)).own_budget, 1);
  for (const u of [bram, owner]) assert.equal((await enrich(env, u)).status, 200);
  assert.equal((await save({ usd: 4, person: 1.5 })).json.all.person, 1.5);
  assert.equal((await enrich(env, angela)).status, 200);
  assert.equal((await save({ usd: 5 })).json.all.person, 1.5, 'zonder bedrag per persoon blijft het staan');
  for (const person of [0, 6, 'veel']) assert.equal((await save({ usd: 5, person })).status, 400, String(person));
  assert.equal((await save({ usd: 1 })).json.all.person, 1, 'nooit meer dan het gezamenlijke budget');
});

test('ieder ziet alleen de eigen kosten; de hoofdbeheerder ziet alle gebruikers, ook van eigen wijnkelders', async (t) => {
  const { env, owner } = await setup(t);
  env.HOUSEHOLDS = await makeHouseholds();
  const angela = await seedUser(env, { name: 'Angela', role: 'member' }), guest = await seedUser(env, { name: 'Marieke' }); // beheerder van haar eigen wijnkelder
  const hid = crypto.randomUUID();
  env.DB.raw.prepare('INSERT INTO households (id, name) VALUES (?, ?)').run(hid, 'Kelder Marieke');
  env.DB.raw.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(hid, guest.id);
  mock(text('{"name":"Barolo"}', { input_tokens: 1000 }));
  for (const u of [angela, angela, guest]) assert.equal((await enrich(env, u)).status, 200);
  await recordCost(env, { action: 'vanavond', model: 'claude-sonnet-5-6', usage: { input_tokens: 500 } }); // cron: geen gebruiker

  for (const [u, total] of [[angela, 0.004], [guest, 0.002]]) {
    const c = await costs(env, u);
    assert.deepEqual(Object.keys(c).sort(), ['days', 'own', 'own_budget'], 'geen gezamenlijk budget en geen andere gebruikers');
    assert.equal(c.own.total, total); assert.equal(c.own.items.length, 1);
    assert.equal((await call(worker, env, '/api/ai/budget', { method: 'PUT', token: u.token, body: { usd: 50 } })).status, 403);
  }
  const { own, all } = await costs(env, owner);
  assert.equal(own.total, 0); assert.equal(all.total.toFixed(4), '0.0070');
  assert.deepEqual(all.users.map((u) => [u.name, u.household, u.total]), [['Angela', null, 0.004], ['Marieke', 'Kelder Marieke', 0.002], ['Automatisch (weektip)', null, 0.001], ['Tije', null, 0]]);
  assert.equal((await call(worker, env, '/api/ai/costs')).status, 401);
});

test('de cron bewaart kosten van de laatste weken en ruimt oude op', async (t) => {
  const { env } = await setup(t);
  await recordCost(env, { action: 'chat', model: 'claude-sonnet-5-6', usage: { output_tokens: 10 } });
  const count = () => env.DB.raw.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE 'k:%'").get().n;
  const age = (days) => env.DB.raw.prepare("UPDATE rate_limits SET window_start = ? WHERE key LIKE 'k:%'").run(Math.floor(Date.now() / 1000) - days * 86400);
  globalThis.fetch = async () => new Response('', { status: 503 });
  age(30); await worker.scheduled({}, env, {}); assert.equal(count(), 2);
  age(36); await worker.scheduled({}, env, {}); assert.equal(count(), 0);
});

test('de chat laat Anthropic de vaste instructie en het gesprek hergebruiken; wisselende tekst staat erachter', async (t) => {
  const { env, owner } = await setup(t);
  const sent = mock({ content: [{ type: 'tool_use', id: 't1', name: 'wachtrij_status', input: {} }], stop_reason: 'tool_use', usage: { output_tokens: 10 } }, text('Er staat niets in de wachtrij.', { output_tokens: 10 }));
  await call(worker, env, '/api/sommelier/chat', { method: 'POST', token: owner.token, body: { text: 'Welke wijn staat in de wachtrij?' } });
  assert.equal(sent.length, 2);
  for (const body of sent) {
    assert.deepEqual(body.cache_control, { type: 'ephemeral' });
    assert.deepEqual(body.system.map((p) => !!p.cache_control), [true, false]);
    assert.ok(!body.system[0].text.includes('Je praat nu met')); assert.match(body.system[1].text, /Je praat nu met Tije/);
  }
  assert.equal(JSON.stringify(sent[0].system) + JSON.stringify(sent[0].tools), JSON.stringify(sent[1].system) + JSON.stringify(sent[1].tools));
  assert.equal((await costs(env, owner)).own.items[0].times, 1, 'twee beurten zijn één vraag');
});
