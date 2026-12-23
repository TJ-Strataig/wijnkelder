import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el } from './view-fixture.mjs';

await mock.module('../../web/js/util.js', { namedExports: { ...util, el } });
const { corkRow, corkSummary } = await import('../../web/js/corks.js');
const many = (n, status, type) => Array.from({ length: n }, () => ({ status, type }));

test('kurkjes: één per afgeboekte fles, flessen in de kelder tellen niet mee', () => {
  const row = corkRow([...many(1, 'gifted_away'), ...many(3, 'consumed'), ...many(4, 'in_cellar')], { type: 'wit' });
  const corks = row.querySelectorAll('.cork');
  assert.equal(corks.length, 4);
  assert.deepEqual(corks.map((c) => c.attrs.class), [...Array(3).fill('cork tint-wit'), 'cork cork-other'], 'gedronken eerst, in de kleur van de wijn');
  assert.ok(row.textContent.includes('3 gedronken, 1 weggegeven'));
  assert.equal(corkRow(many(2, 'in_cellar')), null);
  assert.equal(corkRow([]), null);
});

test('kurkjes: boven de 60 staat de rest als getal, de telling blijft volledig', () => {
  const row = corkRow(many(75, 'consumed', 'rood'));
  assert.equal(row.querySelectorAll('.cork').length, 60);
  assert.equal(row.querySelector('.cork-rest').textContent, '+ 15');
  assert.ok(row.textContent.includes('75 gedronken'));
  assert.equal(corkRow(many(60, 'consumed', 'rood')).querySelector('.cork-rest'), undefined);
});

test('kurkjes: elke reden heeft een eigen telling, een onbekende reden telt als anders', () => {
  assert.equal(corkSummary([...many(2, 'sold'), ...many(1, 'damaged'), ...many(1, 'other'), ...many(1, 'onbekend')]), '2 verkocht, 1 beschadigd, 2 anders afgeboekt');
});
