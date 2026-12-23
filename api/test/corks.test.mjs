import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el } from './view-fixture.mjs';

await mock.module('../../web/js/util.js', { namedExports: { ...util, el } });
const { corkCount, corkSummary } = await import('../../web/js/corks.js');
const many = (n, status) => Array.from({ length: n }, () => ({ status }));

test('kurkteller: één kurk met het aantal gedronken flessen, flessen in de kelder tellen niet mee', () => {
  const row = corkCount([...many(1, 'gifted_away'), ...many(75, 'consumed'), ...many(4, 'in_cellar')], { type: 'wit' });
  assert.deepEqual(row.querySelectorAll('.cork').map((c) => c.attrs.class), ['cork tint-wit']);
  assert.equal(row.querySelector('.cork-number').textContent, '75');
  assert.ok(row.textContent.includes('en 1 weggegeven'));
  assert.equal(corkCount(many(2, 'in_cellar')), null);
  assert.equal(corkCount([]), null);
});

test('kurkteller: niets gedronken, dan een omtrek met het aantal afgeboekte flessen', () => {
  const row = corkCount(many(2, 'gifted_away'));
  assert.equal(row.querySelector('.cork').attrs.class, 'cork cork-other');
  assert.equal(row.querySelector('.cork-number').textContent, '2');
  assert.ok(row.textContent.includes('afgeboekt') && !row.textContent.includes('gedronken'));
});

test('kurkteller: elke reden heeft een eigen telling, een onbekende reden telt als anders', () => {
  assert.equal(corkSummary([...many(2, 'sold'), ...many(1, 'damaged'), ...many(1, 'other'), ...many(1, 'onbekend')]), '2 verkocht, 1 beschadigd, 2 anders afgeboekt');
});
