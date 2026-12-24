import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seedUser, call } from './harness.mjs';
import worker from '../src/index.js';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

async function setup() {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-' + 'a'.repeat(40) }); const u = await seedUser(env);
  const add = async (name, type, quantity) => (await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name, type, vintage: 2020, quantity } })).json.wine.id;
  const ids = { wit: await add('Chablis', 'wit', 2), rood: await add('Barolo', 'rood', 1) };
  const sent = [];
  let courses = [];
  globalThis.fetch = async (_url, opts) => { sent.push(opts.body); return Response.json({ content: [{ type: 'text', text: JSON.stringify({ summary: 'Van fris naar vol.', courses }) }] }); };
  const ask = (body) => call(worker, env, '/api/sommelier/dinner', { method: 'POST', token: u.token, body });
  return { env, ids, sent, ask, answer: (c) => { courses = c; } };
}

test('etentje: per gang een wijn, flessen naar aantal gasten en een tekort wordt gemeld', async () => {
  const { env, ids, sent, ask, answer } = await setup();
  answer([{ course: 2, wine_id: ids.rood, reason: 'Vol bij stoof.' }, { course: 1, wine_id: ids.wit, reason: 'Fris.', serve: '10 graden' }]);
  const r = await ask({ guests: 8, occasion: 'verjaardag', courses: [{ name: 'Voor', dish: 'oesters' }, { name: 'Leeg', dish: '' }, { name: 'Hoofd', dish: 'stoofpot' }] });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.courses.map((c) => [c.name, c.wine?.name, c.bottles, c.short]), [['Voor', 'Chablis', 2, 0], ['Hoofd', 'Barolo', 1, 1]]);
  for (const part of ['Aantal personen: 8', 'verjaardag', '1. Voor: oesters', '2. Hoofd: stoofpot', '2 fles(sen) nodig']) assert.ok(sent[0].includes(part), part);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM bottles WHERE status = 'in_cellar'").get().n, 3, 'er wordt niets afgeboekt');
});

test('etentje: verzonnen of al opgebruikte wijnen komen er niet door, "geen match" wel', async () => {
  const { ids, ask, answer } = await setup();
  answer([{ course: 1, wine_id: ids.rood, reason: 'a' }, { course: 2, wine_id: ids.rood, reason: 'b' }, { course: 3, wine_id: 'verzonnen', reason: 'c' }, { course: 4, wine_id: null, reason: 'Een Sauternes zou passen.' }]);
  const { json } = await ask({ guests: 2, courses: ['a', 'b', 'c', 'd'].map((dish) => ({ dish })) });
  assert.deepEqual(json.courses.map((c) => c.wine?.name ?? null), ['Barolo', null, null, null]);
  assert.match(json.courses[1].reason, /niet op voorraad/); assert.match(json.courses[2].reason, /niet op voorraad/);
  assert.equal(json.courses[3].reason, 'Een Sauternes zou passen.');
});

test('etentje: ongeldige invoer kost geen AI-tegoed', async () => {
  const { sent, ask } = await setup();
  for (const body of [{ guests: 0, courses: [{ dish: 'vis' }] }, { courses: [{ dish: 'vis' }] }, { guests: 4, courses: [] }, { guests: 4, courses: Array(7).fill({ dish: 'vis' }) }]) assert.equal((await ask(body)).status, 400, JSON.stringify(body));
  assert.equal(sent.length, 0);
});

test('scherm: gangen invullen, advies met tekort en lege gang tonen', async () => {
  const posts = [], toasts = [];
  await mock.module('../../web/js/util.js', { namedExports: { ...util, el, clear, input: (a) => el('input', a), field: (l, n) => el('label', {}, l, n), toast: (m) => toasts.push(m) } });
  await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => [], invalidateWines() {} } });
  await mock.module('../../web/js/api.js', { namedExports: { session: {}, photoUrl: (u) => u, api: { post: async (_p, b) => { posts.push(b); return { summary: 'Menu', guests: 8, bottles: 2, courses: [
    { name: 'Voorgerecht', dish: 'vis', wine: { id: 'w', name: 'Chablis', type: 'wit', bottles: 1 }, bottles: 1, short: 1, reason: 'Fris' }, { name: 'Dessert', dish: 'taart', wine: null, reason: 'Liever zoet' }] }; } } } });
  const { dinnerView } = await import('../../web/js/views/dinner.js');
  const body = el('div'); dinnerView(body);
  await button(body, 'Kies de wijnen').click();
  assert.equal(posts.length, 0); assert.equal(toasts.length, 1);
  const dishes = body.querySelectorAll('.course-row').map((r) => r.querySelectorAll('input')[1]);
  assert.equal(dishes.length, 3);
  dishes[0].value = 'vis'; dishes[2].value = 'taart';
  await button(body, 'Kies de wijnen').click();
  assert.deepEqual(posts[0].courses, [{ name: 'Voorgerecht', dish: 'vis' }, { name: 'Dessert', dish: 'taart' }]);
  for (const part of [/2 flessen nodig, 1 op voorraad/, /komt 1 fles tekort/, /Geen passende wijn in de kelder/, /Liever zoet/]) assert.match(body.textContent, part);
  for (let i = 0; i < 5; i++) await button(body, 'Gang toevoegen').click();
  assert.equal(body.querySelectorAll('.course-row').length, 6);
});
