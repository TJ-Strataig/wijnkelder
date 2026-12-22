import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

// Galerij: de balk "Fles openen" staat op de telefoon in het vaste menu en mag daar nooit blijven hangen.
const wrap = el('div', { id: 'bottomnav-wrap' });
globalThis.document = { body: el('body', {}, wrap), getElementById: (id) => (id === 'bottomnav-wrap' ? wrap : null) };
const dialogs = [];
let inCellar = 2;
const detail = () => ({ wine: { id: 'w1', name: 'Musar', type: 'rood', grapes: [], favorite: 0 }, tastings: [], bottles: Array.from({ length: inCellar }, (_, i) => ({ id: `b${i}`, status: 'in_cellar' })) });
await mock.module('../../web/js/util.js', { namedExports: { ...util, el, clear, modal: (title) => dialogs.push(title), toast() {}, field: (label, node) => el('label', {}, label, node), input: (attrs) => el('input', attrs), select: (_options, attrs) => el('select', attrs), checkbox: () => ({ input: el('input'), wrap: el('label') }) } });
await mock.module('../../web/js/api.js', { namedExports: { photoUrl: (url) => url, api: { get: async () => detail(), post: async () => ({}) } } });
await mock.module('../../web/js/data.js', { namedExports: { invalidateWines() {} } });
await mock.module('../../web/js/lightbox.js', { namedExports: { zoomable: (img) => img } });
await mock.module('../../web/js/aiReview.js', { namedExports: { reviewDialog() {} } });
await mock.module('../../web/js/views/producers.js', { namedExports: { producerPanel: () => el('div') } });
const { render } = await import('../../web/js/views/wine.js');
const design = (name) => { globalThis.localStorage = { getItem: (key) => (key === 'wijnkelder.design' ? name : null) }; };
const bars = () => wrap.querySelectorAll('.open-bar');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
async function open(name, connected = true) {
  design(name);
  const main = el('main');
  if (connected) document.body.append(main);
  return { main, view: await render(main, { params: ['w1'], navigate() {} }) };
}

test('de balk staat één keer in het menu, werkt en volgt de voorraad', async () => {
  const { main, view } = await open('gallery');
  assert.equal(bars().length, 1);
  assert.match(bars()[0].textContent, /2\s+flessen op voorraad/);
  await button(wrap, 'Fles openen').click();
  assert.equal(dialogs.length, 1);
  inCellar = 1;
  await button(main, '☆ Favoriet').click(); await flush();
  assert.equal(bars().length, 1);
  assert.match(bars()[0].textContent, /1\s+fles op voorraad/);
  inCellar = 0;
  await button(main, '☆ Favoriet').click(); await flush();
  assert.equal(bars().length, 0);
  inCellar = 2;
  view.destroy();
});

test('de balk verdwijnt bij het verlaten van de pagina en komt niet van een verlaten pagina', async () => {
  const first = await open('gallery');
  first.view.destroy();
  assert.equal(bars().length, 0);
  const current = await open('gallery');
  const late = await open('gallery', false);
  late.view.destroy();
  assert.equal(bars().length, 1);
  current.view.destroy();
  assert.equal(bars().length, 0);
});

test('Modern en Klassiek hebben geen balk', async () => {
  for (const name of ['modern', 'classic']) {
    const { main, view } = await open(name);
    assert.equal(bars().length + main.querySelectorAll('.open-bar').length, 0);
    view.destroy();
  }
});
