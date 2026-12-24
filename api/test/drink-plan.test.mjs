import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';
import { buildPlan, planMonths, usualPace } from '../../web/js/drinkPlan.js';

const wine = (id, from, until, n = 1, extra = {}) => ({ id, name: `Wijn ${id}`, type: 'rood', grapes: [], drink_from: from, drink_until: until, bottles_in_cellar: n, ...extra });
const now = new Date(2026, 11, 10);
const ids = (plan) => plan.months.map((m) => m.wines.map((w) => w.id));

test('nooit meer flessen dan er liggen, elke wijn hooguit één keer per maand', () => {
  const plan = buildPlan([wine('a', 2020, 2026, 2), wine('op', 2020, 2026, 0), wine('b', 2020, 2030, 1)], { months: 12, perMonth: 3, now });
  assert.deepEqual(ids(plan).filter((m) => m.length), [['a', 'b'], ['a']]);
  assert.equal(plan.due, 2); assert.equal(plan.duePlanned, 2);
});

test('wat eerst op moet komt eerst; een wijn komt niet vóór het begin van zijn venster', () => {
  const plan = buildPlan([wine('later', 2020, 2032), wine('jong', 2027, 2035), wine('nu', 2018, 2026), wine('veel later jong', 2029, 2040)], { months: 3, perMonth: 1, now });
  assert.deepEqual(ids(plan), [['nu'], ['later'], ['jong']]);
  assert.deepEqual(plan.months.map((m) => [m.year, m.month]), [[2026, 11], [2027, 0], [2027, 1]]);
});

test('bij gelijke haast wisselen types en wijnen af', () => {
  const plan = buildPlan([wine('r1', 2020, 2026, 3), wine('r2', 2020, 2026, 1), wine('w', 2020, 2026, 1, { type: 'wit' })], { months: 3, perMonth: 2, now });
  assert.deepEqual(ids(plan), [['r1', 'w'], ['r2', 'r1'], ['r1']]);
});

test('het tekort en het benodigde tempo kloppen', () => {
  const plan = buildPlan([wine('a', 2015, 2020, 5), wine('b', 2020, 2026, 5), wine('c', 2020, 2027, 9), wine('x', null, null)], { months: 3, perMonth: 2, now });
  assert.equal(plan.due, 10, 'eind februari 2027 is een venster tot 2027 nog open');
  assert.equal(plan.neededPace, 4);
  assert.ok(plan.duePlanned <= 6);
  assert.equal(plan.withoutWindow, 1);
});

test('vanaf de 21e begint het plan bij de volgende maand; het tempo komt uit de laatste drie hele maanden', () => {
  assert.deepEqual(planMonths(3, new Date(2026, 11, 22)), [{ year: 2027, month: 0 }, { year: 2027, month: 1 }, { year: 2027, month: 2 }]);
  assert.equal(usualPace([{ label: '2026-12', n: 40 }, { label: '2026-11', n: 5 }, { label: '2026-09', n: 4 }, { label: '2026-08', n: 90 }], now), 3);
  assert.equal(usualPace([], now), null);
});

test('scherm: periode en tempo wisselen, na openen verdwijnt de fles uit het plan', async () => {
  const year = new Date().getFullYear();
  let stock = [wine('a', 2015, year - 1), wine('b', 2015, year - 1)];
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  await mock.module('../../web/js/util.js', { namedExports: { ...util, el, clear } });
  await mock.module('../../web/js/api.js', { namedExports: { session: {}, photoUrl: (u) => u, api: { get: async () => ({ consumedPerMonth: [] }) } } });
  await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => stock, invalidateWines() {} } });
  await mock.module('../../web/js/views/wine.js', { namedExports: { openBottle: async (id, reload) => { stock = stock.filter((w) => w.id !== id); await reload(); } } });
  const { render } = await import('../../web/js/views/plan.js');
  const main = el('main');
  await render(main);
  assert.match(main.textContent, /4 flessen per maand/);
  assert.equal(main.querySelectorAll('.now-item').length, 2);
  await button(main, '12 maanden').click();
  assert.equal(button(main, '12 maanden').attrs['aria-pressed'], 'true');
  for (let i = 0; i < 9; i++) await button(main, '−').click();
  assert.match(main.textContent, /1 fles per maand/);
  assert.equal(JSON.parse(store.get('wijnkelder.plan')).pace, 1);
  assert.equal(main.querySelectorAll('.plan-month').length, 2);
  await button(main, 'Openen').click();
  assert.equal(main.querySelectorAll('.now-item').length, 1);
  assert.match(main.textContent, /Alle 1 fles/);
});
