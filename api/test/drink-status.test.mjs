import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { drinkStatus, currentYear, DRINK_STATUS_LABELS } from '../src/drinkStatus.js';
import { drinkStatus as webStatus } from '../../web/js/util.js';
import { makeEnv, seedUser, call } from './harness.mjs';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
const WEB_KEYS = { past: 'over_hoogtepunt', soon: 'snel_drinken', peak: 'op_zijn_best', ok: 'kan_nu', young: 'te_jong' };
const w = (drink_from, peak_from, peak_until, drink_until) => ({ drink_from, peak_from, peak_until, drink_until });

test('drinkstatus: grenzen van het venster', () => {
  const cases = [
    [w(null, null, null, null), 'onbekend'],
    [w(2020, 2021, 2023, 2025), 'over_hoogtepunt'],
    [w(2020, 2022, 2026, 2026), 'snel_drinken'], // ook al is 2026 nog hoogtepunt
    [w(2020, 2022, 2027, 2027), 'snel_drinken'],
    [w(2020, 2024, 2026, 2028), 'op_zijn_best'],
    [w(2020, 2021, 2025, 2028), 'kan_nu'],
    [w(2025, 2028, 2030, 2035), 'kan_nu'],
    [w(2027, 2028, 2030, 2035), 'te_jong'],
    [w(2020, null, null, 2030), 'kan_nu'], // zonder hoogtepunt beweren we niet dat hij op z'n best is
    [w(null, 2028, null, null), 'te_jong'],
    [w(null, null, 2024, null), 'over_hoogtepunt'],
  ];
  for (const [wine, expected] of cases) assert.equal(drinkStatus(wine, 2026), expected, JSON.stringify(wine));
});

test('drinkstatus: webapp en API geven voor elk venster dezelfde status en woorden', () => {
  const years = [null, 2024, 2025, 2026, 2027, 2028];
  for (const a of years) for (const b of years) for (const c of years) for (const d of years) {
    const wine = w(a, b, c, d), web = webStatus(wine, 2026), api = drinkStatus(wine, 2026);
    assert.equal(web ? WEB_KEYS[web.key] : 'onbekend', api, JSON.stringify(wine));
    if (web) assert.ok(web.label.startsWith(DRINK_STATUS_LABELS[api]), web.label);
  }
});

test('het jaar volgt de Nederlandse kalender', () => {
  assert.equal(currentYear(new Date('2026-12-31T22:30:00Z')), 2026);
  assert.equal(currentYear(new Date('2026-12-31T23:30:00Z')), 2027);
});

async function chatTool(env, token, name, input) {
  let result, step = 0;
  globalThis.fetch = async (_url, opts) => {
    const body = JSON.parse(opts.body);
    if (step++ === 0) return new Response(JSON.stringify({ content: [{ type: 'tool_use', id: 't', name, input }], stop_reason: 'tool_use' }));
    result = JSON.parse(body.messages.at(-1).content[0].content);
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'Zo veel wijnen.' }], stop_reason: 'end_turn' }));
  };
  const r = await call(worker, env, '/api/sommelier/chat', { method: 'POST', token, body: { text: 'Hoeveel wijnen liggen er in de kelder?' } });
  assert.equal(r.status, 200);
  return { result, action: r.json.actions[0].result };
}

test('Sommelier: echte aantallen boven de 40, filters, en dezelfde status als statistieken', async (t) => {
  const env = makeEnv(); const u = await seedUser(env);
  t.after(() => env.DB.raw.close());
  await call(worker, env, '/api/ai/settings', { method: 'PUT', token: u.token, body: { provider: 'anthropic', model: 'claude-sonnet-5-6', api_key: 'sk-ant-api03-' + 'A'.repeat(40) } });
  const y = currentYear();
  const add = async (body) => { const r = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { quantity: 1, ...body } }); assert.ok(r.status < 300, JSON.stringify(r.json)); };
  for (let i = 0; i < 45; i++) await add({ name: `Cuvée ${i}`, producer: `Huis ${i}`, type: 'rood', country: 'Frankrijk', region: 'Rhône', vintage: 2000 + (i % 20), quantity: i === 0 ? 2 : 1, drink_from: y - 2, drink_until: y + 5, peak_from: y, peak_until: y + 2, bottle: { price: 10 + i } });
  await add({ name: 'Langhe', producer: 'Vajra', type: 'rood', country: 'Italië', region: 'Piemonte', description: 'Doet aan een Rhône denken.', drink_from: y - 3, drink_until: y, peak_from: y - 2, peak_until: y });

  let { result, action } = await chatTool(env, u.token, 'zoek_kelder', { zoekterm: 'rhone' });
  assert.equal(result.gevonden, 45, 'telt alle treffers en niet de wijn waarvan alleen de beschrijving Rhône noemt');
  assert.equal(result.flessen_totaal, 46); assert.equal(result.getoond, 40); assert.equal(result.wijnen.length, 40);
  assert.equal(action, '45 wijn(en) gevonden, 40 bekeken');

  ({ result } = await chatTool(env, u.token, 'zoek_kelder', { limiet: 999 }));
  assert.equal(result.gevonden, 46); assert.equal(result.getoond, 46);
  ({ result } = await chatTool(env, u.token, 'zoek_kelder', { land: 'frankrijk', prijs_van: 20, prijs_tot: 24, sorteer: 'prijs_hoog' }));
  assert.deepEqual(result.wijnen.map((x) => x.prijs), [24, 23, 22, 21, 20]);
  ({ result } = await chatTool(env, u.token, 'zoek_kelder', { jaargang_van: 2003, jaargang_tot: 2003 }));
  assert.equal(result.gevonden, 3);
  ({ result } = await chatTool(env, u.token, 'zoek_kelder', { drinkstatus: ['snel_drinken', 'over_hoogtepunt'] }));
  assert.deepEqual(result.wijnen.map((x) => [x.wijn, x.drinkstatus]), [['Vajra · Langhe', 'Snel drinken']]);

  ({ result } = await chatTool(env, u.token, 'drinkvensters', {}));
  const stats = (await call(worker, env, '/api/stats', { token: u.token })).json;
  assert.deepEqual([result.op_zijn_best.aantal, result.snel_drinken.aantal, result.over_hoogtepunt.aantal, result.te_jong.aantal, result.kan_nu.aantal, result.onbekend.aantal], [45, 1, 0, 0, 0, 0]);
  assert.deepEqual([stats.drinkNow, stats.drinkSoon, stats.pastPeak, stats.tooYoung, stats.drinkable, stats.noWindow].map((l) => l.length), [45, 1, 0, 0, 0, 0], 'elke wijn in precies één lijst');
});
