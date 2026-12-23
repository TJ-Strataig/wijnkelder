import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { chatJson, chatWithTools } from '../src/ai.js';
import { makeEnv, seedUser, call } from './harness.mjs';
import { recognitionCorrections } from '../../web/js/util.js';

test('handmatige herkenningscorrecties bevatten alleen gewijzigde, ingevulde velden', () => {
  assert.deepEqual(recognitionCorrections(
    { name: 'Chardonnay', type: 'wit', vintage: 2022, producer: '', grapes: ['Chardonnay'] },
    { name: 'Chardonnay', type: 'rood', vintage: 2022, producer: 'Domaine', grapes: ['Merlot'] },
  ), { type: 'wit', grapes: ['Chardonnay'] });
});

test('Anthropic-modelijst gebruikt actuele modellen en de nieuwe standaard', async (t) => {
  const env = makeEnv();
  const user = await seedUser(env);
  t.after(() => env.DB.raw.close());
  env.AI_API_KEY = `sk-ant-api03-${'A'.repeat(40)}`;

  const response = await call(worker, env, '/api/ai/settings', { token: user.token });
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.json.providers), ['anthropic']);
  assert.deepEqual(response.json.providers.anthropic.models.map((model) => model.id), [
    'claude-sonnet-5-6',
    'claude-opus-5-6',
  ]);
  assert.equal(response.json.active.model, 'claude-sonnet-5-6');
  const openAi = await call(worker, env, '/api/ai/settings', {
    method: 'PUT',
    token: user.token,
    body: { provider: 'openai', model: 'gpt-4o-mini', api_key: `sk-${'A'.repeat(40)}` },
  });
  assert.equal(openAi.status, 400);
});

test('Anthropic 5.6-verzoeken laten temperature weg voor JSON- en tool-calls', async (t) => {
  const env = makeEnv();
  const user = await seedUser(env);
  t.after(() => env.DB.raw.close());
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  let sent;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    return Response.json({ content: [{ type: 'text', text: '{"ok":true}' }] });
  };

  for (const model of ['claude-sonnet-5-6', 'claude-opus-5-6']) {
    const saved = await call(worker, env, '/api/ai/settings', {
      method: 'PUT',
      token: user.token,
      body: { provider: 'anthropic', model, api_key: `sk-ant-api03-${'A'.repeat(40)}` },
    });
    assert.equal(saved.status, 200);

    await chatJson(env, [{ role: 'user', content: 'test' }]);
    assert.equal(sent.model, model);
    assert.equal(Object.hasOwn(sent, 'temperature'), false);

    await chatWithTools(env, {
      system: 'test',
      messages: [{ role: 'user', content: 'test' }],
      tools: [{ name: 'test', description: 'test', input_schema: { type: 'object', properties: {} } }],
    });
    assert.equal(sent.model, model);
    assert.equal(Object.hasOwn(sent, 'temperature'), false);
  }
});

test('Vanavond kan een geldig JSON-advies uit tekst met extra accolades uitlezen', async (t) => {
  const env = makeEnv();
  const user = await seedUser(env);
  t.after(() => env.DB.raw.close());
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  await call(worker, env, '/api/ai/settings', {
    method: 'PUT',
    token: user.token,
    body: { provider: 'anthropic', model: 'claude-sonnet-5-6', api_key: `sk-ant-api03-${'A'.repeat(40)}` },
  });
  await call(worker, env, '/api/wines', {
    method: 'POST',
    token: user.token,
    body: { name: 'Testwijn', type: 'rood', quantity: 1 },
  });
  globalThis.fetch = async () => Response.json({
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'Hier is het advies: {"summary":"Past bij een saus {met kruiden}.","picks":[]} Noot: {intern gecontroleerd}' }],
  });

  const response = await call(worker, env, '/api/sommelier/tonight', { method: 'POST', token: user.token, body: {} });
  assert.equal(response.status, 200);
  assert.equal(response.json.summary, 'Past bij een saus {met kruiden}.');
  assert.deepEqual(response.json.picks, []);
});

test('Vanavond vraagt een compact JSON-antwoord opnieuw op als de AI onleesbare tekst terugstuurt', async (t) => {
  const env = makeEnv();
  const user = await seedUser(env);
  t.after(() => env.DB.raw.close());
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  await call(worker, env, '/api/ai/settings', {
    method: 'PUT',
    token: user.token,
    body: { provider: 'anthropic', model: 'claude-sonnet-5-6', api_key: `sk-ant-api03-${'A'.repeat(40)}` },
  });
  await call(worker, env, '/api/wines', {
    method: 'POST',
    token: user.token,
    body: { name: 'Testwijn', type: 'rood', quantity: 1 },
  });
  const tokenLimits = [];
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    tokenLimits.push(request.max_tokens);
    return Response.json({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: tokenLimits.length === 1 ? 'Dit is geen JSON' : '{"summary":"Hersteld advies","picks":[]}' }],
    });
  };

  const response = await call(worker, env, '/api/sommelier/tonight', { method: 'POST', token: user.token, body: {} });
  assert.equal(response.status, 200);
  assert.equal(response.json.summary, 'Hersteld advies');
  // Sonnet 5.6 denkt standaard op effort medium: 3000 tokens extra ruimte bovenop 1200 en 2400.
  assert.deepEqual(tokenLimits, [4200, 5400]);
});

test('uitgebreid wijnadvies herhaalt een AI-antwoord dat geen JSON is', async (t) => {
  const env = makeEnv();
  const user = await seedUser(env);
  t.after(() => env.DB.raw.close());
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  await call(worker, env, '/api/ai/settings', {
    method: 'PUT',
    token: user.token,
    body: { provider: 'anthropic', model: 'claude-sonnet-5-6', api_key: `sk-ant-api03-${'A'.repeat(40)}` },
  });
  await call(worker, env, '/api/wines', {
    method: 'POST',
    token: user.token,
    body: { name: 'Testwijn', type: 'rood', quantity: 1 },
  });
  const tokenLimits = [];
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    tokenLimits.push(request.max_tokens);
    return Response.json({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: tokenLimits.length === 1 ? 'Geen geldig antwoord' : '{"summary":"Past goed bij het gerecht","suggestions":[]}' }],
    });
  };

  const response = await call(worker, env, '/api/ai/pair', {
    method: 'POST',
    token: user.token,
    body: { dish: 'lamsrack' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.summary, 'Past goed bij het gerecht');
  assert.deepEqual(response.json.suggestions, []);
  assert.deepEqual(tokenLimits, [3900, 5000]);
});

test('fotoherkenning gebruikt en bewaart handmatige correcties', async (t) => {
  const env = makeEnv();
  const user = await seedUser(env);
  t.after(() => env.DB.raw.close());
  t.after(() => { globalThis.fetch = realFetch; });
  const realFetch = globalThis.fetch;
  await call(worker, env, '/api/ai/settings', {
    method: 'PUT',
    token: user.token,
    body: { provider: 'anthropic', model: 'claude-sonnet-5-6', api_key: `sk-ant-api03-${'A'.repeat(40)}` },
  });

  let sent;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body);
    return Response.json({ content: [{ type: 'text', text: JSON.stringify({ name: 'Red wine', type: 'rood', vintage: 2022 }) }] });
  };
  const response = await call(worker, env, '/api/ai/recognize', {
    method: 'POST',
    token: user.token,
    body: {
      image: `data:image/jpeg;base64,${'A'.repeat(400)}`,
      corrections: { name: 'White wine', type: 'wit' },
    },
  });
  assert.equal(response.status, 200);
  assert.match(sent.messages[0].content[0].text, /"type":"wit"/);
  assert.equal(response.json.wine.name, 'White wine');
  assert.equal(response.json.wine.type, 'wit');
  const invalid = await call(worker, env, '/api/ai/recognize', {
    method: 'POST',
    token: user.token,
    body: { image: `data:image/jpeg;base64,${'A'.repeat(400)}`, corrections: { type: 'dessertwijn' } },
  });
  assert.equal(invalid.status, 400);
});

test('alleen de hoofdbeheerder kiest vrij; anderen krijgen Sonnet 5.6 of Opus 5.6 tot en met medium', async (t) => {
  const env = makeEnv();
  const tije = await seedUser(env, { name: 'Tije' });
  const angela = await seedUser(env, { name: 'Angela', role: 'member' });
  t.after(() => env.DB.raw.close());
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const seen = [];
  globalThis.fetch = async (_url, options) => { seen.push(JSON.parse(options.body)); return Response.json({ content: [{ type: 'text', text: '{"name":"Barolo"}' }] }); };
  const saved = await call(worker, env, '/api/ai/settings', { method: 'PUT', token: tije.token, body: { provider: 'anthropic', model: 'claude-opus-5-6', effort: 'max', api_key: `sk-ant-api03-${'A'.repeat(40)}` } });
  assert.equal(saved.status, 200);
  const { id } = (await call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body: { name: 'Barolo', type: 'rood', quantity: 1 } })).json.wine;
  const review = (user, body = {}) => call(worker, env, '/api/ai/review', { method: 'POST', token: user.token, body: { wine_id: id, ...body } });
  const enrich = (user) => call(worker, env, '/api/ai/enrich', { method: 'POST', token: user.token, body: { name: 'Barolo' } });

  // De instelling van de hoofdbeheerder (Opus op max) geldt niet voor een ander lid van hetzelfde huishouden.
  assert.equal((await enrich(angela)).status, 200);
  assert.equal(seen.at(-1).model, 'claude-sonnet-5-6');
  assert.equal(seen.at(-1).output_config, undefined);
  assert.equal((await enrich(tije)).status, 200);
  assert.deepEqual([seen.at(-1).model, seen.at(-1).output_config], ['claude-opus-5-6', { effort: 'max' }]);

  const { active, models, providers } = (await call(worker, env, '/api/ai/settings', { token: angela.token })).json;
  assert.deepEqual([active.model, active.effort, active.efforts], ['claude-sonnet-5-6', 'medium', {}]);
  assert.deepEqual(models.map((m) => [m.id, m.efforts.at(-1)]), [['claude-sonnet-5-6', 'max'], ['claude-opus-5-6', 'medium']]);
  assert.deepEqual(providers.anthropic.models, models);

  assert.equal((await review(angela, { model: 'claude-opus-5-6' })).json.effort, 'medium');
  assert.equal((await review(angela, { model: 'claude-opus-5-6', effort: 'medium' })).status, 200);
  assert.equal((await review(angela, { model: 'claude-sonnet-5-6', effort: 'high' })).status, 200);
  const calls = seen.length;
  for (const effort of ['high', 'xhigh', 'max']) {
    const r = await review(angela, { model: 'claude-opus-5-6', effort });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /Kies een effort: low, medium\./);
  }
  for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5']) assert.equal((await review(angela, { model })).status, 400);
  assert.equal(seen.length, calls, 'geweigerd zonder AI-aanroep');

  for (const model of ['claude-sonnet-5-6', 'claude-opus-5-6']) assert.equal((await review(tije, { model, effort: 'xhigh' })).status, 200);
});

test('5.5-modellen zijn vervallen: een opgeslagen keuze gaat met effort over naar 5.6, opnieuw kiezen kan niet', async (t) => {
  const env = makeEnv();
  const tije = await seedUser(env);
  t.after(() => env.DB.raw.close());
  const put = (body) => call(worker, env, '/api/ai/settings', { method: 'PUT', token: tije.token, body: { provider: 'anthropic', ...body } });
  const store = (change) => {
    const row = JSON.parse(env.DB.raw.prepare("SELECT value FROM settings WHERE key = 'ai'").get().value);
    env.DB.raw.prepare("UPDATE settings SET value = ? WHERE key = 'ai'").run(JSON.stringify({ ...row, ...change }));
  };
  const active = async () => (await call(worker, env, '/api/ai/settings', { token: tije.token })).json.active;
  assert.equal((await put({ model: 'claude-sonnet-5-6', api_key: `sk-ant-api03-${'A'.repeat(40)}` })).status, 200);

  store({ model: 'claude-opus-5-5', efforts: { 'claude-opus-5-5': 'xhigh' } });
  let a = await active();
  assert.deepEqual([a.model, a.effort, a.efforts], ['claude-opus-5-6', 'xhigh', { 'claude-opus-5-6': 'xhigh' }]);
  store({ model: 'claude-sonnet-5-5', efforts: { 'claude-sonnet-5-6': 'low', 'claude-sonnet-5-5': 'max' } });
  a = await active();
  assert.deepEqual([a.model, a.effort], ['claude-sonnet-5-6', 'low'], 'een eigen keuze voor 5.6 gaat voor');

  for (const model of ['claude-sonnet-5-5', 'claude-opus-5-5']) assert.equal((await put({ model })).status, 400);
});
