import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';
import { drinkNowGroups, drinkNowOrder, drinkReason } from '../../web/js/drinkNow.js';

const wine = (id, from, until, extra = {}) => ({ id, name: `Wijn ${id}`, producer: 'Huis', type: 'rood', vintage: 2019, grapes: [], drink_from: from, drink_until: until, bottles_in_cellar: 2, bottles_total: 2, ...extra });
const december = new Date(2026, 11, 22);

test('wat het dichtst bij het einde van zijn venster ligt gaat voor; te jong, onbekend en op doen niet mee', () => {
  const wines = [
    wine('ok', 2024, 2032), wine('peak', 2022, 2032, { peak_from: 2025, peak_until: 2028 }), wine('volgend', 2022, 2027), wine('ditjaar', 2020, 2026),
    wine('oud', 2015, 2020), wine('net', 2018, 2025), wine('jong', 2030, 2040), wine('onbekend', null, null), wine('op', 2020, 2026, { bottles_in_cellar: 0 }),
  ];
  assert.deepEqual(drinkNowOrder(wines, december).map((x) => x.wine.id), ['ditjaar', 'net', 'volgend', 'oud', 'peak', 'ok']);
  // In januari gaat het zojuist verlopen venster voor een venster dat nog een heel jaar loopt.
  assert.deepEqual(drinkNowOrder([wine('b', 2020, 2027), wine('a', 2020, 2026)], new Date(2027, 0, 2)).map((x) => x.wine.id), ['a', 'b']);
});

test('de reden klopt met het venster', () => {
  assert.equal(drinkReason(wine('a', 2020, 2026), december), 'Drinkvenster eindigt dit jaar');
  assert.equal(drinkReason(wine('a', 2020, 2027), december), 'Drinkvenster eindigt in 2027');
  assert.match(drinkReason(wine('a', 2020, 2024), december), /liep tot en met 2024/);
  assert.match(drinkReason(wine('a', 2020, 2032, { peak_from: 2025, peak_until: 2028 }), december), /Nu op z'n best, drinken tot en met 2032/);
});

test('elk groepje heeft zo mogelijk verschillende types en geen wijn komt dubbel voor', () => {
  const wines = [wine('r1', 2020, 2026), wine('r2', 2020, 2026), wine('r3', 2020, 2026), wine('w1', 2020, 2027, { type: 'wit' }), wine('w9', 2010, 2015, { type: 'rose' })];
  const groups = drinkNowGroups(wines, { now: december });
  assert.deepEqual(groups[0].map((w) => w.id), ['r1', 'w1', 'r2']);
  assert.deepEqual(groups.flat().map((w) => w.id).sort(), ['r1', 'r2', 'r3', 'w1', 'w9']);
  assert.deepEqual(drinkNowGroups([wine('jong', 2030, 2040)], { now: december }), []);
});

test('startscherm: Openen gaat via de gewone afboekdialoog en daarna klopt de voorraad', async () => {
  const year = new Date().getFullYear();
  const db = new Map([wine('a', 2020, year), wine('b', 2020, year), wine('c', 2020, year), wine('d', 2020, year + 1)].map((w) => [w.id, w]));
  const posts = [], dialogs = [];
  const store = new Map();
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  await mock.module('../../web/js/util.js', { namedExports: { ...util, el, clear, toast() {}, debounce: (fn) => fn, modal: (d) => dialogs.push(d),
    field: (label, node) => el('label', {}, label, node), input: (a) => el('input', a), select: (_o, a) => el('select', a), checkbox: (l, a) => { const input = el('input', a); return { input, wrap: el('label', {}, input, l) }; } } });
  await mock.module('../../web/js/api.js', { namedExports: { session: {}, photoUrl: (u) => u, api: {
    get: async (path) => { const w = db.get(path.split('/').pop()); return { wine: w, bottles: Array.from({ length: w.bottles_in_cellar }, (_, i) => ({ id: `${w.id}${i}`, status: 'in_cellar' })), tastings: [] }; },
    post: async (path, body) => { posts.push([path, body.reason]); db.get(path.split('/')[3]).bottles_in_cellar--; return {}; },
  } } });
  await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => [...db.values()].map((w) => ({ ...w })), invalidateWines() {} } });
  const { render } = await import('../../web/js/views/cellar.js');
  const main = el('main');
  await render(main);
  const names = () => main.querySelectorAll('.now-name').map((n) => n.textContent.trim());
  assert.deepEqual(names(), ['Wijn a 2019', 'Wijn b 2019', 'Wijn c 2019']);
  await button(main, 'Andere flessen').click();
  assert.deepEqual(names(), ['Wijn d 2019']);
  await button(main, 'Andere flessen').click();
  await button(main.querySelector('.drink-now'), 'Openen').click();
  assert.equal(posts.length, 0, 'openen boekt pas af na bevestigen');
  await dialogs[0].actions.find((a) => a.label === 'Bevestigen').onClick();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(posts, [['/api/wines/a/bottles/a0/remove', 'consumed']]);
  assert.match(main.textContent, /7 flessen, 4 wijnen/);
  assert.equal(main.querySelectorAll('.drink-now').length, 1);
});
