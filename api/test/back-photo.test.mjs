import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call, req } from './harness.mjs';

// Foto van voor- en achterkant: herkenning, opslag bij wijn en wachtrij, Sommelier-chat en koppel-API.
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
const FRONT = 'data:image/jpeg;base64,' + Buffer.from('voorkant').toString('base64');
const BACK = 'data:image/png;base64,' + Buffer.from('achterkant').toString('base64');
const RECOGNIZED = { name: 'Reserva', producer: 'Muga', type: 'rood', vintage: 2019, grapes: ['Tempranillo'], confidence: 0.9 };

function mockAnthropic() {
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    assert.ok(String(url).startsWith('https://api.anthropic.com/'), String(url));
    const body = JSON.parse(opts.body);
    seen.push(body);
    if (body.tools) { // Sommelier-chat: eerst etiket herkennen, dan antwoorden
      const last = body.messages[body.messages.length - 1];
      const hasToolResult = Array.isArray(last.content) && last.content.some((c) => c.type === 'tool_result');
      return Response.json(hasToolResult
        ? { content: [{ type: 'text', text: 'Herkend: Muga Reserva 2019.' }], stop_reason: 'end_turn' }
        : { content: [{ type: 'tool_use', id: 'tu_1', name: 'herken_etiket', input: {} }], stop_reason: 'tool_use' });
    }
    if (body.max_tokens <= 20) return Response.json({ content: [{ type: 'text', text: '{"wine": true}' }] });
    return Response.json({ content: [{ type: 'text', text: JSON.stringify(RECOGNIZED) }] });
  };
  return seen;
}
const images = (body) => body.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((c) => c.type === 'image');

async function upload(env, user, byte = 1) {
  const r = await call(worker, env, '/api/photos', { method: 'POST', token: user.token, body: new Uint8Array(200).fill(byte).buffer, headers: { 'Content-Type': 'image/jpeg' } });
  assert.equal(r.status, 201, r.text);
  return r.json.key;
}

test('herkennen: voor- en achterkant gaan samen naar de AI; achterkant is optioneel', async () => {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-api03-' + 'A'.repeat(40) });
  const u = await seedUser(env);
  const seen = mockAnthropic();
  let r = await call(worker, env, '/api/ai/recognize', { method: 'POST', token: u.token, body: { image: FRONT, back_image: BACK } });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.wine.name, 'Reserva');
  const sent = images(seen.at(-1));
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((i) => i.source.media_type), ['image/jpeg', 'image/png']);
  assert.match(JSON.stringify(seen.at(-1).messages), /Foto 1 is de voorkant.*foto 2 de achterkant/);
  r = await call(worker, env, '/api/ai/recognize', { method: 'POST', token: u.token, body: { image: FRONT } });
  assert.equal(r.status, 200); assert.equal(images(seen.at(-1)).length, 1);
  assert.doesNotMatch(JSON.stringify(seen.at(-1).messages), /foto 2/);
  for (const back_image of ['geen-foto', 'data:image/svg+xml;base64,AAAA', 42]) {
    assert.equal((await call(worker, env, '/api/ai/recognize', { method: 'POST', token: u.token, body: { image: FRONT, back_image } })).status, 400);
  }
  const log = env.DB.raw.prepare("SELECT details FROM activity WHERE action = 'ai.recognize' ORDER BY rowid").all().map((x) => JSON.parse(x.details).photos);
  assert.deepEqual(log, [2, 1]);
});

test('wijn: achterkant bewaren, tonen, vervangen en opruimen', async () => {
  const env = makeEnv();
  const u = await seedUser(env);
  const front = await upload(env, u, 1), back = await upload(env, u, 2);
  let r = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Reserva', type: 'rood', label_image_key: front, back_image_key: back, quantity: 1 } });
  assert.equal(r.status, 200, r.text);
  const id = r.json.wine.id;
  assert.match(r.json.wine.label_image_url, /^\/api\/photos\/labels%2F/); assert.match(r.json.wine.back_image_url, /^\/api\/photos\/labels%2F/);
  // Ongeldige of niet-bestaande sleutel
  assert.equal((await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'X', type: 'rood', back_image_key: 'labels/../x.jpg' } })).status, 400);
  assert.equal((await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'X', type: 'rood', back_image_key: 'labels/11111111-2222-3333-4444-555555555555.jpg' } })).status, 400);
  // Een foto die aan een wijn hangt kan niet los worden verwijderd.
  assert.equal((await call(worker, env, `/api/photos/${encodeURIComponent(back)}`, { method: 'DELETE', token: u.token })).status, 409);
  // Achterkant vervangen en weer leegmaken via bewerken.
  const back2 = await upload(env, u, 3);
  r = await call(worker, env, `/api/wines/${id}`, { method: 'PUT', token: u.token, body: { name: 'Reserva', type: 'rood', back_image_key: back2 } });
  assert.equal(env.DB.raw.prepare('SELECT back_image_key FROM wines WHERE id = ?').get(id).back_image_key, back2);
  r = await call(worker, env, `/api/wines/${id}`, { method: 'PUT', token: u.token, body: { name: 'Reserva', type: 'rood' } });
  assert.equal(env.DB.raw.prepare('SELECT back_image_key FROM wines WHERE id = ?').get(id).back_image_key, back2, 'niet meegestuurd = ongewijzigd');
  r = await call(worker, env, `/api/wines/${id}`, { method: 'PUT', token: u.token, body: { name: 'Reserva', type: 'rood', back_image_key: null } });
  assert.equal(env.DB.raw.prepare('SELECT back_image_key FROM wines WHERE id = ?').get(id).back_image_key, null);
  // Wijn zonder historie verwijderen ruimt beide foto's op.
  const w2 = (await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Weg', type: 'wit', label_image_key: await upload(env, u, 4), back_image_key: await upload(env, u, 5), quantity: 0 } })).json.wine;
  const keys = env.DB.raw.prepare('SELECT label_image_key, back_image_key FROM wines WHERE id = ?').get(w2.id);
  assert.equal((await call(worker, env, `/api/wines/${w2.id}`, { method: 'DELETE', token: u.token })).status, 200);
  assert.equal(env.FOTOS.store.has(keys.label_image_key), false); assert.equal(env.FOTOS.store.has(keys.back_image_key), false);
});

test('wachtrij: achterkant gaat mee bij goedkeuren en wordt opgeruimd bij verwijderen', async () => {
  const env = makeEnv();
  const u = await seedUser(env);
  const front = await upload(env, u, 1), back = await upload(env, u, 2);
  assert.equal((await call(worker, env, '/api/intake', { method: 'POST', token: u.token, body: { back_image_key: back } })).status, 400, 'achterkant zonder voorkant');
  let r = await call(worker, env, '/api/intake', { method: 'POST', token: u.token, body: { label_image_key: front, back_image_key: back, wine: { name: 'Reserva', type: 'rood' }, bottle: { quantity: 1 } } });
  assert.equal(r.status, 201, r.text);
  const list = (await call(worker, env, '/api/intake', { token: u.token })).json.items;
  assert.ok(list[0].label_image_url && list[0].back_image_url);
  r = await call(worker, env, `/api/intake/${list[0].id}/approve`, { method: 'POST', token: u.token, body: { wine: { name: 'Reserva', type: 'rood' }, bottle: { quantity: 1 } } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual({ ...env.DB.raw.prepare('SELECT label_image_key, back_image_key FROM wines WHERE id = ?').get(r.json.wine_id) }, { label_image_key: front, back_image_key: back });
  // Niet goedgekeurd item verwijderen: beide losse foto's weg.
  const f2 = await upload(env, u, 3), b2 = await upload(env, u, 4);
  const id2 = (await call(worker, env, '/api/intake', { method: 'POST', token: u.token, body: { label_image_key: f2, back_image_key: b2 } })).json.id;
  assert.equal((await call(worker, env, `/api/intake/${id2}`, { method: 'DELETE', token: u.token })).status, 200);
  assert.equal(env.FOTOS.store.has(f2), false); assert.equal(env.FOTOS.store.has(b2), false);
});

test('Sommelier-chat: voor- en achterkant samen herkennen, bewaren en in de wachtrij zetten', async () => {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-api03-' + 'A'.repeat(40) });
  const u = await seedUser(env);
  const seen = mockAnthropic();
  const r = await call(worker, env, '/api/sommelier/chat', { method: 'POST', token: u.token, body: { text: 'Voeg deze wijn toe', image: FRONT, back_image: BACK, stage_for_cellar: true } });
  assert.equal(r.status, 200, r.text);
  const recognizeCall = seen.find((b) => !b.tools && b.max_tokens > 20);
  assert.equal(images(recognizeCall).length, 2, 'herken_etiket krijgt beide foto\'s');
  const msg = env.DB.raw.prepare("SELECT image_key, back_image_key FROM chat_messages WHERE role = 'user'").get();
  assert.ok(msg.image_key && msg.back_image_key && msg.image_key !== msg.back_image_key);
  const staged = env.DB.raw.prepare('SELECT label_image_key, back_image_key FROM intake_queue').get();
  assert.deepEqual({ ...staged }, { label_image_key: msg.image_key, back_image_key: msg.back_image_key });
  const hist = (await call(worker, env, '/api/sommelier/chat', { token: u.token })).json.messages.find((m) => m.role === 'user');
  assert.ok(hist.image_url && hist.back_image_url);
  // Gewoon fotobericht: de Sommelier zelf ziet beide foto's, en herken_etiket ook.
  seen.length = 0;
  const r2 = await call(worker, env, '/api/sommelier/chat', { method: 'POST', token: u.token, body: { text: 'Wat is dit?', image: FRONT, back_image: BACK } });
  assert.equal(r2.status, 200, r2.text);
  assert.equal(images(seen.find((b) => b.tools)).length, 2, 'de Sommelier ziet beide foto\'s');
  assert.equal(images(seen.find((b) => !b.tools && b.max_tokens > 20)).length, 2);
  // Achterkant zonder voorkant wordt geweigerd.
  assert.equal((await call(worker, env, '/api/sommelier/chat', { method: 'POST', token: u.token, body: { text: 'hoi', back_image: BACK } })).status, 400);
});

test('koppel-API: Wijnnotities kan de achterkant ophalen', async () => {
  const env = makeEnv({ WIJNNOTITIES_REDIRECT: 'https://wijnnotities.pages.dev/#/wijnkelder-koppeling' });
  const u = await seedUser(env);
  const front = await upload(env, u, 1), back = await upload(env, u, 9);
  const w = (await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Reserva', type: 'rood', label_image_key: front, back_image_key: back, quantity: 1 } })).json.wine;
  const token = 'wkl_' + 'b'.repeat(43);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map((x) => x.toString(16).padStart(2, '0')).join('');
  env.DB.raw.prepare("INSERT INTO app_links (id, user_id, client, token_hash, expires_at) VALUES ('l1', ?, 'wijnnotities', ?, '2999-01-01T00:00:00.000Z')").run(u.id, hash);
  const list = await call(worker, env, '/api/link/wines', { token, origin: null });
  assert.deepEqual(list.json.wines[0].back_photo, { type: 'jpg' });
  const res = await worker.fetch(req(`/api/link/wines/${w.id}/back-photo`, { token, origin: null }), env, {});
  assert.equal(res.status, 200); assert.equal(new Uint8Array(await res.arrayBuffer())[0], 9);
  const front1 = await worker.fetch(req(`/api/link/wines/${w.id}/photo`, { token, origin: null }), env, {});
  assert.equal(new Uint8Array(await front1.arrayBuffer())[0], 1);
});
