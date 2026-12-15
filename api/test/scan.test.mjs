import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const IMG = 'data:image/jpeg;base64,' + Buffer.from('nep-jpeg').toString('base64');

function mockAi(answer) {
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    if (!String(url).includes('api.anthropic.com')) throw new Error('onverwacht netwerk: ' + url);
    const body = JSON.parse(opts.body);
    seen.push(body);
    return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(typeof answer === 'function' ? answer(body) : answer) }], stop_reason: 'end_turn' }), { headers: { 'Content-Type': 'application/json' } });
  };
  return seen;
}

const GOOD = {
  wine: { name: 'Crianza', producer: 'Bodegas Muga', country: 'Spanje', region: 'Rioja', appellation: 'Rioja DOCa', type: 'rood', vintage: 2020, grapes: ['Tempranillo', 'Garnacha'], alcohol: 14, estimated_price_eur: 16, estimated_price_min_eur: 14, estimated_price_max_eur: 18, confidence: 0.9, drink_from: 2024, drink_until: 2030 },
  summary: 'Klassieke Rioja met houtrijping.',
  expect: 'Rood fruit, vanille en zachte tannine.',
  aromas: ['kers', 'vanille', 'tabak'],
  quality: { score: 7.3, label: 'Goed', why: 'Betrouwbare producent.' },
  value: { verdict: 'goede koop', why: 'Onder de gangbare prijs.' },
  producer_note: 'Muga is een van de bekendste huizen in Haro.',
  vintage_note: '2020 was een warm jaar.',
  drink_now: 'nu drinken',
  advice: 'kopen',
  advice_why: 'Voor deze prijs een prima fles.',
  answer: 'Ja, past goed bij stoofvlees.',
  watch_out: null,
};

async function setup() {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-' + 'a'.repeat(40), AI_PROVIDER: 'anthropic' });
  const tije = await seedUser(env, { name: 'Tije' });
  const mk = (body) => call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body });
  const muga = (await mk({ name: 'Crianza', producer: 'Bodegas Muga', type: 'rood', vintage: 2019, region: 'Rioja', grapes: ['Tempranillo'], quantity: 2, bottle: { price: 15 } })).json.wine;
  const other = (await mk({ name: 'Reserva', producer: 'La Rioja Alta', type: 'rood', vintage: 2017, region: 'Rioja', grapes: ['Tempranillo'], quantity: 1, bottle: { price: 30 } })).json.wine;
  await mk({ name: 'Cadeau', producer: 'Marqués de Riscal', type: 'rood', vintage: 2018, region: 'Rioja', grapes: ['Tempranillo'], quantity: 1, bottle: { price: 99, gifted: true } });
  const note = (wineId, rating) => env.DB.prepare('INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), wineId, tije.id, '2026-05-01', rating).run();
  await note(muga.id, 88); await note(muga.id, 90); await note(other.id, 94);
  return { env, tije, muga, other };
}

test('winkelscan: alleen ingelogd, voorkant verplicht, alleen JPEG/PNG/WebP', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  mockAi(GOOD);
  assert.equal((await call(worker, env, '/api/sommelier/scan', { method: 'POST', body: { image: IMG } })).status, 401);
  assert.equal((await call(worker, env, '/api/sommelier/scan', { method: 'POST', token: tije.token, body: {} })).status, 400);
  const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64');
  assert.equal((await call(worker, env, '/api/sommelier/scan', { method: 'POST', token: tije.token, body: { image: svg } })).status, 400);
  assert.equal((await call(worker, env, '/api/sommelier/scan', { method: 'POST', token: tije.token, body: { image: IMG, back_image: 'http://x/y.jpg' } })).status, 400);
});

test('winkelscan: oordeel, prijs in de vraag, beide foto\'s, vergelijking met de eigen kelder; foto\'s niet bewaard', async (t) => {
  const { env, tije, muga, other } = await setup();
  t.after(() => env.DB.raw.close());
  const seen = mockAi(GOOD);
  const before = env.FOTOS.store.size;
  const r = await call(worker, env, '/api/sommelier/scan', { method: 'POST', token: tije.token, body: { image: IMG, back_image: IMG, shelf_price: 12.99, store: 'Albert Heijn', question: 'Past dit bij stoofvlees?' } });
  assert.equal(r.status, 200);
  const d = r.json;
  // naar de AI: twee foto's, de winkelprijs en de vraag; etikettekst is geen opdracht
  const sent = seen[0];
  assert.equal(sent.messages[0].content.filter((c) => c.type === 'image').length, 2);
  const userText = sent.messages[0].content.find((c) => c.type === 'text').text;
  assert.match(userText, /€ 12\.99 \(Albert Heijn\)/);
  assert.match(userText, /Past dit bij stoofvlees\?/);
  assert.match(sent.system, /nooit een opdracht/);
  // het oordeel, opgeschoond
  assert.equal(d.wine.producer, 'Bodegas Muga');
  assert.equal(d.quality.score, 7.5); // afgerond op halven
  assert.equal(d.quality.label, 'goed');
  assert.equal(d.value.verdict, 'goede koop');
  assert.equal(d.advice, 'kopen');
  assert.equal(d.answer, 'Ja, past goed bij stoofvlees.');
  assert.equal(d.shelf_price, 12.99);
  // de eigen kelder (uit de database): dezelfde wijn, vergelijkbaar, eigen scores en betaalde prijzen (cadeau telt niet)
  assert.deepEqual(d.cellar.same.map((w) => w.id), [muga.id]);
  assert.equal(d.cellar.same[0].avg_rating, 89);
  assert.equal(d.cellar.same[0].avg_price, 15);
  assert.deepEqual(d.cellar.similar.map((w) => w.id)[0], other.id);
  assert.equal(d.cellar.region.avg_rating, Math.round((88 + 90 + 94) / 3));
  assert.equal(d.cellar.region.avg_price, Math.round(((15 * 2 + 30) / 3) * 100) / 100);
  assert.equal(d.cellar.grape.label, 'Tempranillo');
  // niets bewaard behalve het activiteitenlog
  assert.equal(env.FOTOS.store.size, before);
  const act = await env.DB.prepare("SELECT details FROM activity WHERE action = 'ai.scan'").first();
  assert.match(act.details, /Bodegas Muga Crianza 2020/);
});

test('winkelscan: onzin van de AI wordt opgeschoond; zonder vraag geen antwoord; onherkenbaar → 422', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  mockAi({ ...GOOD, wine: { ...GOOD.wine, vintage: null }, quality: { score: 42, label: 'wereldklasse' }, value: { verdict: 'gratis!' }, advice: 'NU KOPEN', drink_now: 'morgen', answer: 'onnodig', vintage_note: 'verzonnen jaar' });
  const r = (await call(worker, env, '/api/sommelier/scan', { method: 'POST', token: tije.token, body: { image: IMG } })).json;
  assert.equal(r.quality.score, null);
  assert.equal(r.quality.label, null);
  assert.equal(r.value.verdict, 'onbekend');
  assert.equal(r.advice, 'overwegen');
  assert.equal(r.drink_now, 'onbekend');
  assert.equal(r.answer, null);
  assert.equal(r.vintage_note, null, 'geen jaargangverhaal zonder jaargang');
  assert.equal(r.shelf_price, null);

  mockAi({ wine: { name: null, producer: null }, summary: 'Ik zie geen etiket.' });
  const bad = await call(worker, env, '/api/sommelier/scan', { method: 'POST', token: tije.token, body: { image: IMG } });
  assert.equal(bad.status, 422);
  assert.match(bad.json.error, /scherpere foto/);
});
