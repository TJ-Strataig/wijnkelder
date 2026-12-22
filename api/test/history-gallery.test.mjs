import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

// Gedronken en Proefnotities: ontwerp Galerij toont dezelfde gegevens als de andere ontwerpen, met de flesfoto erbij.
const note = (extra) => ({ id: 't1', wine_id: 'w1', user_name: 'Tije', tasted_at: '2026-12-09', rating: 91, nose: 'Leer', palate: 'Kruidig', notes: 'Mooi op dronk', would_buy_again: 1, source: 'wijnnotities', type: 'rood', wine_name: 'Musar', producer: 'Château Musar', vintage: 2016, ...extra });
const tastings = [note(), note({ id: 't2', user_name: 'Angela', rating: 88, notes: 'Fijn', source: null }), note({ id: 't3', wine_id: 'w2', wine_name: 'Riesling', producer: 'Apostelhoeve', type: 'wit', rating: null })];
const bottles = [
  { id: 'b1', wine_id: 'w1', status: 'consumed', name: 'Musar', producer: 'Château Musar', vintage: 2016, type: 'rood', region: 'Bekavallei', price: 40, rating: 90, removed_at: '2026-12-09', removed_by_name: 'Tije', removed_note: 'Bij het lam', label_image_url: '/foto/w1', tastings: tastings.slice(0, 2) },
  { id: 'b2', wine_id: 'w2', status: 'consumed', name: 'Riesling', type: 'wit', removed_at: '2026-12-01', tastings: [] },
  { id: 'b3', wine_id: 'w3', status: 'gifted_away', name: 'Port', type: 'port', removed_at: '2026-09-01', tastings: [] },
];
const activity = [{ at: '2026-12-09 10:00:00', user_name: 'Tije', action: 'bottle.removed', details: { name: 'Musar' } }, { at: '2026-12-08 10:00:00', user_name: null, action: 'wine.created', details: {} }];
let wines = async () => [{ id: 'w1', label_image_url: '/foto/w1' }];
await mock.module('../../web/js/util.js', { namedExports: { ...util, el, clear, select: (_options, attrs) => el('select', attrs) } });
await mock.module('../../web/js/api.js', { namedExports: { photoUrl: (url) => url, api: { get: async (path) => (path === '/api/tastings' ? { tastings } : { bottles, activity }) } } });
await mock.module('../../web/js/data.js', { namedExports: { loadWines: () => wines(), invalidateWines() {} } });
await mock.module('../../web/js/lightbox.js', { namedExports: { zoomable: (img) => img } });
const { render } = await import('../../web/js/views/history.js');
const { heading } = await import('../../web/js/design.js');
const { renderTabs } = await import('../../web/js/tabs.js');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
const design = (name) => { globalThis.localStorage = { getItem: (key) => (key === 'wijnkelder.design' ? name : null) }; };
async function open(name, tab) {
  design(name);
  const main = el('main');
  await render(main); await flush();
  if (tab) { await button(main, tab).click(); await flush(); }
  return main;
}

test('Gedronken: elk gegeven uit Modern staat ook in Galerij', async () => {
  for (const name of ['modern', 'gallery']) {
    const text = (await open(name)).textContent;
    for (const part of ['Musar', 'Château Musar', '2016', 'Bekavallei', 'Bij het lam', 'Angela', 'Mooi op dronk', 'Fijn', 'Weggegeven', 'Proefnotitie maken in Wijnnotities']) assert.ok(text.includes(part), `${name}: ${part}`);
  }
  const main = await open('gallery');
  assert.equal(main.querySelectorAll('.g-item').length, 3);
  assert.equal(main.querySelectorAll('.history-item').length, 0);
  assert.equal(main.querySelectorAll('img').length, 1);
  assert.equal(main.querySelectorAll('.no-photo').length, 2);
  const toggle = main.querySelector('.bottle-note');
  await toggle.click();
  assert.equal(toggle.attrs['aria-expanded'], 'true');
  assert.equal(main.querySelector('.g-note').hidden, false);
});

test('Proefnotities: per proefmoment één foto met alle notities, ook als de kelderlijst niet laadt', async () => {
  const main = await open('gallery', 'Proefnotities');
  assert.equal(main.querySelectorAll('.g-item').length, 2);
  assert.equal(main.querySelectorAll('.g-note').length, 3);
  assert.equal(main.querySelectorAll('img').length, 1);
  for (const part of ['91', '88', 'Leer', 'Kruidig', 'Opnieuw kopen', 'Gemaakt in de wijnkelder', 'Wijnnotities openen']) assert.ok(main.textContent.includes(part), part);
  const before = wines;
  wines = async () => { throw new Error('offline'); };
  try { assert.equal((await open('gallery', 'Proefnotities')).querySelectorAll('.g-note').length, 3); } finally { wines = before; }
});

test('Activiteit: Galerij groepeert per dag, Modern houdt de tabel', async () => {
  const main = await open('gallery', 'Activiteit');
  assert.equal(main.querySelectorAll('.g-log').length, 2);
  assert.ok(main.textContent.includes('haalde een fles uit de kelder') && main.textContent.includes('Systeem'));
  assert.equal(main.querySelectorAll('.g-log').length + (await open('modern', 'Activiteit')).querySelectorAll('.g-log').length, 2);
});

test('koppen zonder emoji alleen in Galerij; een element als label blijft ongemoeid', () => {
  const label = el('span', { text: 'Beoordelen' });
  design('gallery');
  assert.equal(heading('❤️ Favorieten'), 'Favorieten');
  assert.equal(heading('3 flessen'), '3 flessen');
  assert.equal(heading(label), label);
  design('modern');
  assert.equal(heading('❤️ Favorieten'), '❤️ Favorieten');
});

test('tabblad met teller: Galerij haalt alleen de emoji weg, de teller blijft', async () => {
  const label = async (name) => {
    design(name);
    const main = el('main');
    await renderTabs(main, { path: '/x', query: new URLSearchParams(), tabs: [{ key: 'a', label: ['🗂️ Beoordelen', el('span', { class: 'badge', text: '3' })], render() {} }] });
    return main.querySelector('button').textContent;
  };
  assert.match(await label('gallery'), /^Beoordelen\s+3$/);
  assert.match(await label('modern'), /^🗂️ Beoordelen\s+3$/);
});
