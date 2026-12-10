import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';

// AI-check van een bestaande wijn: modelkeuze per actie, opgeslagen foto's mee, alleen een voorstel (niets opgeslagen).
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
const KEY = 'sk-ant-api03-' + 'A'.repeat(40);

function mockAnthropic(answer) {
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    assert.ok(String(url).startsWith('https://api.anthropic.com/'), String(url));
    const body = JSON.parse(opts.body);
    seen.push(body);
    return Response.json({ content: [{ type: 'text', text: JSON.stringify(answer) }] });
  };
  return seen;
}
const images = (body) => body.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'image');

async function upload(env, user, byte) {
  const r = await call(worker, env, '/api/photos', { method: 'POST', token: user.token, body: new Uint8Array(300).fill(byte).buffer, headers: { 'Content-Type': 'image/jpeg' } });
  assert.equal(r.status, 201, r.text);
  return r.json.key;
}

async function setup({ photos = true } = {}) {
  const env = makeEnv({ AI_API_KEY: KEY });
  const u = await seedUser(env);
  const keys = photos ? { label_image_key: await upload(env, u, 1), back_image_key: await upload(env, u, 2) } : {};
  const r = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: {
    name: 'Reserva', producer: 'muga', type: 'rood', vintage: 2019, region: 'Rioja', grapes: ['Tempranillo'], drink_from: 2022, drink_until: 2026,
    description: 'Oud', aging_wine: true, notes: 'eigen notitie', quantity: 1, ...keys,
  } });
  assert.equal(r.status, 200, r.text);
  return { env, u, wine: r.json.wine };
}

const ANSWER = {
  name: 'Reserva', producer: 'Muga', type: 'rood', vintage: 2019, region: 'Rioja', appellation: 'Rioja DOCa Reserva',
  grapes: ['Tempranillo', 'Garnacha'], drink_from: 2023, drink_until: 2035, description: 'Elegant en kruidig.',
  aging_wine: null, country: null, sweetness: '', review_note: 'Appellatie en drinkvenster aangevuld.', confidence: 0.85,
};

test('AI-check: voorstel met alleen echte wijzigingen; gekozen model en beide foto\'s gaan mee; niets opgeslagen', async () => {
  const { env, u, wine } = await setup();
  const seen = mockAnthropic(ANSWER);
  const r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, model: 'claude-opus-5-5' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].model, 'claude-opus-5-5');
  assert.equal(images(seen[0]).length, 2);
  assert.match(JSON.stringify(seen[0].messages), /Foto 1 is de voorkant/);
  assert.equal(r.json.model, 'claude-opus-5-5');
  assert.equal(r.json.photos, 2);
  assert.equal(r.json.note, 'Appellatie en drinkvenster aangevuld.');
  const fields = r.json.changes.map((c) => c.field).sort();
  // producer "muga" → "Muga" telt niet (alleen hoofdletters); null/leeg = laten staan; aging_wine null = laten staan
  assert.deepEqual(fields, ['appellation', 'description', 'drink_from', 'drink_until', 'grapes'].sort());
  const grapes = r.json.changes.find((c) => c.field === 'grapes');
  assert.deepEqual(grapes.from, ['Tempranillo']);
  assert.deepEqual(grapes.to, ['Tempranillo', 'Garnacha']);
  const after = await call(worker, env, `/api/wines/${wine.id}`, { token: u.token });
  assert.equal(after.json.wine.description, 'Oud', 'de check slaat niets op');
  assert.equal(after.json.wine.drink_until, 2026);
});

test('AI-check: zonder modelkeuze het model uit de instellingen; onbekend model geweigerd zonder AI-aanroep', async () => {
  const { env, u, wine } = await setup({ photos: false });
  const seen = mockAnthropic(ANSWER);
  let r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id } });
  assert.equal(r.status, 200, r.text);
  assert.equal(seen[0].model, 'claude-sonnet-5-5');
  assert.equal(images(seen[0]).length, 0);
  assert.equal(r.json.photos, 0);
  r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, model: 'gpt-4o' } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Kies een model van Anthropic/);
  r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: 'bestaat-niet' } });
  assert.equal(r.status, 404);
  assert.equal(seen.length, 1, 'geen extra AI-aanroepen');
});

test('AI-check: foto\'s overslaan kan; de instellingen tonen de kiesbare modellen', async () => {
  const { env, u, wine } = await setup();
  const seen = mockAnthropic({ ...ANSWER, aging_wine: false, type: 'onzin' });
  const r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, use_photos: false, model: 'claude-haiku-4-5' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(images(seen[0]).length, 0);
  const fields = r.json.changes.map((c) => c.field);
  assert.ok(fields.includes('aging_wine'), 'expliciet false is een wijziging');
  assert.ok(!fields.includes('type'), 'ongeldig type wordt genegeerd');
  const s = await call(worker, env, '/api/ai/settings', { token: u.token });
  assert.deepEqual(s.json.models.map((m) => m.id), ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-4-5']);
  assert.equal(s.json.active.model, 'claude-sonnet-5-5');
});

test('AI-check: effort per actie gaat mee als output_config.effort, met extra ruimte in max_tokens', async () => {
  const { env, u, wine } = await setup({ photos: false });
  const seen = mockAnthropic(ANSWER);
  let r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, model: 'claude-opus-5-5', effort: 'xhigh' } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(seen[0].output_config, { effort: 'xhigh' });
  assert.equal(seen[0].max_tokens, 2200 + 10000);
  assert.equal(r.json.effort, 'xhigh');
  // zonder keuze: niets meesturen (API-standaard), wel de standaard van het model melden
  r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, model: 'claude-opus-5-5' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(seen[1].output_config, undefined);
  assert.equal(seen[1].max_tokens, 2200 + 3000);
  assert.equal(r.json.effort, 'medium');
  // Haiku 4.5 kent geen effort: geen output_config, en een gekozen effort wordt geweigerd zonder AI-aanroep
  r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, model: 'claude-haiku-4-5' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(seen[2].output_config, undefined);
  assert.equal(seen[2].max_tokens, 2200);
  assert.equal(r.json.effort, null);
  r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, model: 'claude-haiku-4-5', effort: 'low' } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /geen effort-instelling/);
  r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, effort: 'turbo' } });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Kies een effort/);
  assert.equal(seen.length, 3, 'geen AI-aanroep bij een ongeldige keuze');
});

test('Instellingen: effort per model bewaren; geldt voor alle AI-functies met dat model', async () => {
  const { env, u, wine } = await setup({ photos: false });
  const key = `sk-ant-api03-${'B'.repeat(40)}`;
  const put = (body) => call(worker, env, '/api/ai/settings', { method: 'PUT', token: u.token, body: { provider: 'anthropic', api_key: key, ...body } });
  let r = await put({ model: 'claude-opus-5-5', effort: 'high' });
  assert.equal(r.status, 200, r.text);
  r = await put({ model: 'claude-sonnet-5-5', effort: 'low' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.active.efforts, { 'claude-opus-5-5': 'high', 'claude-sonnet-5-5': 'low' });
  assert.equal(r.json.active.effort, 'low');
  const sonnet = r.json.models.find((m) => m.id === 'claude-sonnet-5-5');
  assert.deepEqual(sonnet.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(sonnet.default_effort, 'high');
  assert.equal(r.json.models.find((m) => m.id === 'claude-haiku-4-5').efforts, undefined);

  assert.equal((await put({ model: 'claude-haiku-4-5', effort: 'low' })).status, 400);
  assert.equal((await put({ model: 'claude-sonnet-5-5', effort: 'turbo' })).status, 400);

  const seen = mockAnthropic(ANSWER);
  r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(seen[0].output_config, { effort: 'low' }, 'opgeslagen effort voor Sonnet');
  r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, model: 'claude-opus-5-5' } });
  assert.deepEqual(seen[1].output_config, { effort: 'high' }, 'opgeslagen effort voor Opus');
  assert.equal(r.json.effort, 'high');

  // zonder effort-veld blijft de keuze staan; leeg = terug naar de standaard van het model
  r = await put({ model: 'claude-sonnet-5-5' });
  assert.equal(r.json.active.effort, 'low');
  r = await put({ model: 'claude-sonnet-5-5', effort: '' });
  assert.equal(r.json.active.effort, 'high');
  assert.deepEqual(r.json.active.efforts, { 'claude-opus-5-5': 'high' });
});

test('AI: een antwoord dat alleen uit nadenken bestaat (max_tokens) geeft een duidelijke melding', async () => {
  const { env, u, wine } = await setup({ photos: false });
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: '' }] }); };
  const r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: wine.id, effort: 'max' } });
  assert.equal(r.status, 502);
  assert.match(r.json.error, /lagere effort/);
  assert.equal(calls, 1, 'geen dure herhaalpoging');
});
