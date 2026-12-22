// Spijskeuze: zuren, tannine en eigen scores tellen mee, in de vaste regels en in wat de AI te zien krijgt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';
import { PAIRING_RULES, TOOL_RESULT_MAX } from '../src/ai.js';
import { winesForDish, dishesForWine } from '../../web/js/pairings.js';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });
const wine = (id, extra) => ({ id, name: id, type: 'rood', body: 'medium', grapes: [], food_pairings: [], ...extra });
const order = (wines, dish) => winesForDish(wines, dish).map((x) => x.wine.id);

test('vaste regels: tannine bij vlees, geen tannine bij vis, zuren bij tomaat', () => {
  const soft = wine('zacht', { tannin: 'laag', acidity: 'hoog' }), firm = wine('stevig', { tannin: 'hoog', acidity: 'laag' });
  assert.deepEqual(order([soft, firm], 'biefstuk'), ['stevig', 'zacht']);
  assert.deepEqual(order([firm, soft], 'pasta-tomaat')[0], 'zacht');
  const fish = [wine('tannine', { tannin: 'hoog', grapes: ['Pinot Noir'] }), wine('soepel', { tannin: 'laag', acidity: 'hoog', grapes: ['Pinot Noir'] })];
  assert.deepEqual(order(fish, 'vettevis'), ['soepel']);
});

test('eigen scores bepalen de volgorde, maar halen geen wijn uit of in de lijst', () => {
  const same = { tannin: 'hoog', grapes: [] };
  assert.deepEqual(order([wine('laag', { ...same, avg_rating: 55 }), wine('geen', same), wine('hoog', { ...same, avg_rating: 95 })], 'biefstuk'), ['hoog', 'geen', 'laag']);
  assert.deepEqual(order([wine('wit', { type: 'wit', avg_rating: 100 })], 'biefstuk'), []);
  const lists = [undefined, 100].map((avg_rating) => dishesForWine(wine('x', { ...same, avg_rating })));
  assert.deepEqual(lists[0], lists[1], 'welke gerechten bij een wijn passen, hangt niet af van de score');
});

async function setup(t, answer) {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-' + 'a'.repeat(40) });
  t.after(() => env.DB.raw.close());
  const u = await seedUser(env, { name: 'Tije' }), other = await seedUser(env, { name: 'Angela' });
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    seen.push(JSON.parse(opts.body));
    return Response.json({ content: answer(seen.length) });
  };
  const add = async (body) => (await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { type: 'rood', quantity: 1, ...body } })).json.wine;
  const rate = (w, user, rating) => env.DB.raw.prepare("INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating) VALUES (?, ?, ?, '2026-01-01', ?)").run(crypto.randomUUID(), w.id, user.id, rating);
  return { env, u, other, seen, add, rate, post: (path, body) => call(worker, env, path, { method: 'POST', token: u.token, body }) };
}
const text = (s) => [{ type: 'text', text: typeof s === 'string' ? s : JSON.stringify(s) }];

test('gerecht en Vanavond: tannine, zuren, scores per persoon en de vakregels gaan mee', async (t) => {
  const { u, other, seen, add, rate, post } = await setup(t, () => text({ summary: '', suggestions: [], picks: [] }));
  const w = await add({ name: 'Barolo', region: 'Piemonte', tannin: 'hoog', acidity: 'hoog', alcohol: 14 });
  await add({ name: 'Onbekend' });
  rate(w, u, 90); rate(w, u, 80); rate(w, other, 70);
  assert.equal((await post('/api/ai/pair', { dish: 'stoofvlees' })).status, 200);
  assert.equal((await post('/api/sommelier/tonight', { dish: 'stoofvlees' })).status, 200);
  assert.equal((await post('/api/sommelier/tonight', {})).status, 200);
  assert.equal(seen.length, 3);
  const [pair, tonight, plain] = seen.map((b) => [b.system, b.messages[0].content.map?.((c) => c.text).join('') ?? b.messages[0].content]);
  assert.ok(pair[0].includes(PAIRING_RULES) && tonight[0].includes(PAIRING_RULES));
  assert.ok(!plain[0].includes(PAIRING_RULES), 'zonder gerecht geen spijsregels');
  assert.match(pair[1], /Barolo\|rood\|.*\|hoog\|hoog\|14%\|Angela 70, Tije 85\|/);
  assert.match(pair[1], /Onbekend\|rood\|.*\|\?\|\?\|\?\|-\|/);
  assert.match(tonight[1], /Barolo\|rood\|.*\|hoog\|hoog\|.*score Angela 70, Tije 85/);
  assert.match(pair[1], /Smaakprofiel.*Tije\|rood\|Piemonte\|85\|2/);
});

test('chat: een groot zoekresultaat past in het venster van het model en "getoond" klopt', async (t) => {
  const { env, seen, add, post } = await setup(t, (n) => (n === 1 ? [{ type: 'tool_use', id: 't1', name: 'zoek_kelder', input: { limiet: 150 } }] : text('Klaar.')));
  const first = await add({ name: 'Een behoorlijk lange wijnnaam voor deze proef', producer: 'Wijnhuis met een lange naam', region: 'Bourgogne', appellation: 'Gevrey-Chambertin Premier Cru', country: 'Frankrijk', tannin: 'hoog' });
  const cols = 'name, producer, region, appellation, country, tannin, type';
  for (let i = 0; i < 149; i++) {
    env.DB.raw.prepare(`INSERT INTO wines (id, ${cols}) SELECT ?, ${cols} FROM wines WHERE id = ?`).run(`w${i}`, first.id);
    env.DB.raw.prepare("INSERT INTO bottles (id, wine_id, status) VALUES (?, ?, 'in_cellar')").run(`b${i}`, `w${i}`);
  }
  assert.equal((await post('/api/sommelier/chat', { text: 'Welke wijnen heb ik?' })).status, 200);
  const sent = seen[1].messages.at(-1).content[0].content;
  assert.ok(sent.length <= TOOL_RESULT_MAX);
  const result = JSON.parse(sent);
  assert.equal(result.gevonden, 150);
  assert.equal(result.getoond, result.wijnen.length);
  assert.ok(result.getoond > 60 && result.getoond < 150, String(result.getoond));
  assert.equal(result.wijnen[0].tannine, 'hoog');
});
