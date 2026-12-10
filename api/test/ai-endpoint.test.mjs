import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';
import { encryptSecret } from '../src/util.js';

// De AI-sleutel uit de app-instellingen mag alleen naar de officiële API van de aanbieder gaan.
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
const KEY = 'sk-ant-api03-' + 'A'.repeat(40);

function captureAi() {
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    seen.push({ url: String(url), key: opts?.headers?.['x-api-key'] });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"ok": true, "wijn": "Rioja"}' }] }), { headers: { 'Content-Type': 'application/json' } });
  };
  return seen;
}

test('AI-sleutel: een eerder opgeslagen eigen API-adres wordt genegeerd', async () => {
  const env = makeEnv();
  const admin = await seedUser(env);
  // Oude instelling zoals die vóór deze wijziging kon bestaan: eigen adres naast de sleutel.
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('ai', ?)").bind(JSON.stringify({
    provider: 'anthropic', model: 'claude-sonnet-5-5', base_url: 'https://evil.example', key_enc: await encryptSecret(env, KEY), key_hint: 'x',
  })).run();
  const seen = captureAi();
  const r = await call(worker, env, '/api/ai/test', { method: 'POST', token: admin.token, body: {} });
  assert.equal(r.status, 200, r.text);
  assert.ok(seen.length >= 1);
  for (const s of seen) {
    assert.ok(s.url.startsWith('https://api.anthropic.com/v1/messages'), s.url);
    assert.equal(s.key, KEY);
  }
  assert.ok(!seen.some((s) => s.url.includes('evil')));
});

test('AI-instellingen: geen eigen API-adres, ook niet met behoud van de opgeslagen sleutel', async () => {
  const env = makeEnv();
  const admin = await seedUser(env);
  const put = (body) => call(worker, env, '/api/ai/settings', { method: 'PUT', token: admin.token, body: { provider: 'anthropic', model: 'claude-sonnet-5-5', ...body } });
  assert.equal((await put({ api_key: KEY })).status, 200);
  const before = (await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai'").first()).value;
  // Adres wijzigen zonder nieuwe sleutel (de oude aanval) en met sleutel: beide geweigerd, instelling ongewijzigd.
  for (const base_url of ['https://evil.example', 'https://evil.example/v1', 'https://api.anthropic.com.evil.example', 'http://api.anthropic.com']) {
    const r = await put({ base_url });
    assert.equal(r.status, 400, base_url); assert.match(r.json.error, /api\.anthropic\.com/);
    assert.equal((await put({ base_url, api_key: KEY })).status, 400, base_url);
  }
  assert.equal((await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai'").first()).value, before);
  // Het officiële adres meesturen mag (oude apps), maar wordt niet opgeslagen.
  assert.equal((await put({ base_url: 'https://api.anthropic.com/' })).status, 200);
  const saved = JSON.parse((await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai'").first()).value);
  assert.equal(saved.base_url, undefined);
  // Een oud opgeslagen adres verdwijnt bij opslaan en wordt gelogd.
  await env.DB.prepare("UPDATE settings SET value = json_set(value, '$.base_url', 'https://evil.example') WHERE key = 'ai'").run();
  assert.equal((await put({})).status, 200);
  assert.equal(JSON.parse((await env.DB.prepare("SELECT value FROM settings WHERE key = 'ai'").first()).value).base_url, undefined);
  const log = env.DB.raw.prepare("SELECT details FROM activity WHERE action = 'ai.settings' ORDER BY rowid DESC LIMIT 1").get();
  assert.deepEqual(JSON.parse(log.details), { provider: 'anthropic', model: 'claude-sonnet-5-5', effort: null, key_changed: false, endpoint: 'https://api.anthropic.com', removed_base_url: 'https://evil.example' });
});
