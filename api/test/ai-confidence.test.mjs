import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';
import { confidencePct, confidenceClass, confidenceMatches, compareConfidence, CONFIDENCE_FILTERS } from '../../web/js/confidence.js';

// AI-zekerheid per wijn (migratie 0013): bewaard bij toevoegen, bijgewerkt na een AI-check, filter en sortering in de app.
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

test('AI-zekerheid: bewaard bij toevoegen, ongeldig geweigerd, niet gewist bij bewerken', async () => {
  const env = makeEnv();
  const u = await seedUser(env);
  let r = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Crianza', type: 'rood', quantity: 1, ai_confidence: 0.72 } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.wine.ai_confidence, 0.72);
  const id = r.json.wine.id;
  const list = await call(worker, env, '/api/wines', { token: u.token });
  assert.equal(list.json.wines.find((w) => w.id === id).ai_confidence, 0.72);
  // handmatig bewerken laat de zekerheid staan (ook als de app het veld meestuurt)
  r = await call(worker, env, `/api/wines/${id}`, { method: 'PUT', token: u.token, body: { ...r.json.wine, name: 'Crianza Reserva', ai_confidence: 0.1 } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.wine.ai_confidence, 0.72);
  // zonder AI: leeg
  r = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Handmatig', type: 'wit', quantity: 1 } });
  assert.equal(r.json.wine.ai_confidence, null);
  r = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Fout', type: 'wit', quantity: 1, ai_confidence: 85 } });
  assert.equal(r.status, 400);
});

test('AI-zekerheid: een AI-check werkt de zekerheid bij zonder "gewijzigd" te verschuiven', async () => {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-api03-' + 'A'.repeat(40) });
  const u = await seedUser(env);
  const created = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Barolo', type: 'rood', quantity: 1, ai_confidence: 0.4 } });
  const { id, updated_at: before } = created.json.wine;
  globalThis.fetch = async () => Response.json({ content: [{ type: 'text', text: JSON.stringify({ name: 'Barolo', type: 'rood', confidence: 0.93 }) }] });
  const r = await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: id, use_photos: false } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.confidence, 0.93);
  const after = await call(worker, env, `/api/wines/${id}`, { token: u.token });
  assert.equal(after.json.wine.ai_confidence, 0.93);
  assert.equal(after.json.wine.updated_at, before);
  // een antwoord zonder (geldige) zekerheid laat de bestaande waarde staan
  globalThis.fetch = async () => Response.json({ content: [{ type: 'text', text: JSON.stringify({ name: 'Barolo', confidence: 7 }) }] });
  await call(worker, env, '/api/ai/review', { method: 'POST', token: u.token, body: { wine_id: id, use_photos: false } });
  assert.equal((await call(worker, env, `/api/wines/${id}`, { token: u.token })).json.wine.ai_confidence, 0.93);
});

test('AI-zekerheid in de app: percentage, kleur, filter en sortering', () => {
  const w = (c) => ({ ai_confidence: c });
  assert.equal(confidencePct(w(0.726)), 73);
  assert.equal(confidencePct(w(null)), null);
  assert.equal(confidencePct({}), null);
  assert.deepEqual([0.95, 0.75, 0.55, 0.3].map((c) => confidenceClass(confidencePct(w(c)))), ['ok', '', 'warn', 'bad']);
  const wines = [w(0.95), w(0.69), w(0.7), w(0.3), w(null)];
  const pcts = (f) => wines.filter((x) => confidenceMatches(x, f)).map(confidencePct);
  assert.deepEqual(pcts(''), [95, 69, 70, 30, null]);
  assert.deepEqual(pcts('lt50'), [30]);
  assert.deepEqual(pcts('lt70'), [69, 30]);
  assert.deepEqual(pcts('gte70'), [95, 70]);
  assert.deepEqual(pcts('gte90'), [95]);
  assert.deepEqual(pcts('none'), [null]);
  assert.deepEqual([...wines].sort(compareConfidence).map(confidencePct), [30, 69, 70, 95, null]);
  for (const [value] of CONFIDENCE_FILTERS) assert.ok(value === '' || value === 'none' || /^(lt|gte)\d+$/.test(value));
});
