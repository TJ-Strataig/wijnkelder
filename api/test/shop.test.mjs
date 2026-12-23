import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { priceOnPage, verifyWines } from '../src/shop.js';
import { HttpError, json, keepAlive } from '../src/util.js';
import { makeEnv, seedUser, call } from './harness.mjs';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const NEBBIOLO = 'https://henribloem.nl/product/alberto-voerzio-langhe-nebbiolo-2023/';
const nebbioloText = 'Alberto Voerzio Langhe Nebbiolo 2023 €27,95 Beschikbaarheid: Op voorraad. Lekker bij wildgerechten.';
const nebbiolo = { naam: 'Alberto Voerzio Langhe Nebbiolo 2023', jaargang: 2023, type: 'rood', herkomst: 'Piemonte, Italië', prijs: 27.95, voorraad: 'op_voorraad', voorraad_tekst: 'Beschikbaarheid: Op voorraad', url: NEBBIOLO, waarom: 'Past bij wild.' };
const fetched = (url, text) => ({ type: 'web_fetch_tool_result', tool_use_id: 's1', content: { type: 'web_fetch_result', url, content: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: text } } } });
const answer = (wijnen) => ({ type: 'text', text: JSON.stringify({ wijnen }) });
const local = { onlyShops: true, maxPrice: null };

test('prijs moet letterlijk op de pagina staan', () => {
  assert.ok(priceOnPage('41,90 €', 41.9)); assert.ok(priceOnPage('€ 1.250,00', 1250)); assert.ok(priceOnPage('nu € 27 per fles', 27)); assert.ok(priceOnPage('27,-', 27));
  assert.ok(!priceOnPage('€ 127,95', 27.95)); assert.ok(!priceOnPage('€ 27,95', 27)); assert.ok(!priceOnPage('uit 2027', 27));
});

test('alleen wijnen van een echt geopende productpagina; onbevestigde gegevens blijven leeg', () => {
  const pages = [{ url: NEBBIOLO, text: nebbioloText }];
  assert.deepEqual(verifyWines([nebbiolo], pages, local), [{ name: nebbiolo.naam, producer: null, vintage: 2023, type: 'rood', region: 'Piemonte, Italië', price: 27.95, stock: 'op_voorraad', shop: 'Henri Bloem', local: true, url: NEBBIOLO, why: 'Past bij wild.' }]);
  assert.equal(verifyWines([nebbiolo], [], local).length, 0, 'niet geopend');
  assert.equal(verifyWines([{ ...nebbiolo, naam: 'Barolo Riserva' }], pages, local).length, 0, 'andere wijn dan op de pagina');
  assert.equal(verifyWines([{ ...nebbiolo, voorraad: 'niet_leverbaar' }], pages, local).length, 0, 'niet leverbaar');
  assert.equal(verifyWines([nebbiolo], pages, { onlyShops: true, maxPrice: 20 }).length, 0, 'boven budget');
  const [w] = verifyWines([{ ...nebbiolo, prijs: 19.95, jaargang: 2019, voorraad_tekst: 'Ruim voorradig' }], pages, local);
  assert.deepEqual([w.price, w.vintage, w.stock], [null, null, 'onbekend']);
  assert.equal(verifyWines([{ ...nebbiolo, prijs: 'gratis', waarom: {}, producent: 5 }], pages, local)[0].price, null, 'verkeerde soorten breken niets');
  const list = 'https://henribloem.nl/product-category/rode-wijn/';
  assert.equal(verifyWines([{ ...nebbiolo, url: list }], [{ url: list, text: nebbioloText }], local).length, 0, 'overzichtspagina telt niet');
  const other = 'https://henribloem.nl.voorbeeld.test/product/x';
  assert.equal(verifyWines([{ ...nebbiolo, url: other }], [{ url: other, text: nebbioloText }], local).length, 0, 'nagemaakt domein is geen vaste winkel');
  assert.equal(verifyWines([{ ...nebbiolo, url: 'http://henribloem.nl/product/x' }], [{ url: 'http://henribloem.nl/product/x', text: nebbioloText }], local).length, 0, 'alleen https');
});

async function setup(t) {
  const env = makeEnv(); const u = await seedUser(env);
  t.after(() => env.DB.raw.close());
  await call(worker, env, '/api/ai/settings', { method: 'PUT', token: u.token, body: { provider: 'anthropic', model: 'claude-sonnet-5-5', api_key: 'sk-ant-api03-' + 'A'.repeat(40) } });
  return { env, u };
}
// Eerst vraagt de Sommelier om zoek_te_koop, dan volgen de webrondes, dan zijn antwoord.
function mockModel(web, input = { vraag: 'Rode wijn bij hertenbiefstuk', type: 'rood' }) {
  const calls = { web: [], toolResult: null };
  globalThis.fetch = async (url, opts) => {
    assert.match(String(url), /^https:\/\/api\.anthropic\.com\//);
    const body = JSON.parse(opts.body);
    const reply = (r, status = 200) => new Response(JSON.stringify(r), { status });
    if (body.tools?.some((x) => x.name === 'web_search')) { calls.web.push(body); const r = web[calls.web.length - 1]; return reply(r, r.error ? 400 : 200); }
    const last = body.messages.at(-1).content;
    if (Array.isArray(last) && last[0].type === 'tool_result') { calls.toolResult = JSON.parse(last[0].content); return reply({ content: [{ type: 'text', text: 'Dit vond ik bij de wijnwinkel.' }], stop_reason: 'end_turn' }); }
    return reply({ content: [{ type: 'tool_use', id: 't1', name: 'zoek_te_koop', input }], stop_reason: 'tool_use' });
  };
  return calls;
}
const ask = (env, u) => call(worker, env, '/api/sommelier/chat', { method: 'POST', token: u.token, body: { text: 'Zoek een wijn om te kopen bij hertenbiefstuk' } });

test('zoekt eerst alleen bij de vaste winkels, gaat door na een pauze en bewaart de gecontroleerde wijnen', async (t) => {
  const { env, u } = await setup(t);
  const calls = mockModel([
    { content: [{ type: 'text', text: 'Ik denk aan {Nebbiolo}.' }, fetched(NEBBIOLO, nebbioloText)], stop_reason: 'pause_turn' },
    { content: [answer([nebbiolo])], stop_reason: 'end_turn' },
  ]);
  const r = await ask(env, u);
  assert.equal(r.status, 200);
  assert.equal(calls.web.length, 2, 'geen tweede zoekronde nodig');
  for (const tool of calls.web[0].tools) assert.deepEqual(tool.allowed_domains, ['heinpost.nl', 'barrel-wijn.nl', 'henribloem.nl']);
  assert.match(calls.web[0].messages[0].content, /product-category\/rode-wijn/);
  assert.ok(!calls.web[0].messages[0].content.includes('Tije'));
  assert.deepEqual(calls.web[1].messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(r.json.actions[0].shop_wines[0].url, NEBBIOLO);
  const saved = await call(worker, env, '/api/sommelier/chat', { token: u.token });
  assert.equal(saved.json.messages.at(-1).actions[0].shop_wines[0].price, 27.95);
});

test('niets passends bij de vaste winkels: zoekt verder in Nederland en zegt dat erbij', async (t) => {
  const { env, u } = await setup(t);
  const url = 'https://wijnwinkel.voorbeeld.nl/langhe-nebbiolo';
  const calls = mockModel([
    { content: [answer([])], stop_reason: 'end_turn' },
    { content: [fetched(url, nebbioloText), answer([{ ...nebbiolo, url }])], stop_reason: 'end_turn' },
  ]);
  const r = await ask(env, u);
  assert.equal(calls.web.length, 2);
  assert.ok(!('allowed_domains' in calls.web[1].tools[0])); assert.equal(calls.web[1].tools[0].user_location.country, 'NL');
  assert.match(calls.toolResult.melding, /Hein Post, Barrel, Henri Bloem is niets gevonden dat goed past/);
  assert.equal(r.json.actions[0].shop_wines[0].shop, 'wijnwinkel.voorbeeld.nl');
});

test('webzoeken uitgeschakeld bij de aanbieder geeft een duidelijke melding', async (t) => {
  const { env, u } = await setup(t);
  const calls = mockModel([{ error: { type: 'invalid_request_error', message: 'Web search is not enabled for this organization.' } }]);
  const r = await ask(env, u);
  assert.equal(r.status, 200);
  assert.match(calls.toolResult.fout, /Claude Console/);
  assert.match(r.json.actions[0].result, /^fout:/);
});

test('keepAlive: snel antwoord ongewijzigd, traag antwoord met spaties vooraf, late fout herkenbaar', async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  assert.equal((await keepAlive(Promise.resolve(json({ a: 1 }, 201)))).status, 201);
  await assert.rejects(keepAlive(Promise.reject(new HttpError(429, 'Vol'))), /Vol/);
  const slow = await (await keepAlive(wait(40).then(() => json({ a: 1 })), { after: 5, every: 10 })).text();
  assert.match(slow, /^ {2,}\{/); assert.deepEqual(JSON.parse(slow), { a: 1 });
  const late = await (await keepAlive(wait(20).then(() => { throw new HttpError(502, 'Storing'); }), { after: 5, every: 10 })).json();
  assert.deepEqual(late, { error: 'Storing', late_status: 502 });
});

test('winkelzoeken blijft klein: weinig pagina\'s per ronde en één zoekopdracht per bericht', async (t) => {
  const { env, u } = await setup(t);
  let turns = 0;
  const calls = mockModel([{ content: [answer([])], stop_reason: 'end_turn' }, { content: [answer([])], stop_reason: 'end_turn' }]);
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (JSON.parse(opts.body).tools?.some((x) => x.name === 'web_search') || ++turns > 2) return inner(url, opts);
    return Response.json({ content: [{ type: 'tool_use', id: `t${turns}`, name: 'zoek_te_koop', input: { vraag: 'Rode wijn' } }], stop_reason: 'tool_use' });
  };
  await ask(env, u);
  assert.equal(calls.web.length, 2, 'twee rondes, daarna niet opnieuw');
  const [search, fetchTool] = calls.web[0].tools;
  assert.deepEqual([search.max_uses, fetchTool.max_uses, fetchTool.max_content_tokens], [3, 5, 6000]);
  assert.deepEqual(calls.web[0].cache_control, { type: 'ephemeral' });
});
