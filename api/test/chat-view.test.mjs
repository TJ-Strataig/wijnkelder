import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import * as util from '../../web/js/util.js';
import { el, clear } from './view-fixture.mjs';

const posts = []; let messages = [], decision, invalidated = 0, rec;
await mock.module('../../web/js/util.js', { namedExports: { ...util, el, clear, toast: () => {} } });
await mock.module('../../web/js/api.js', { namedExports: { session: { user: { name: 'Test' } }, photoUrl: (u) => u, api: {
  get: async () => ({ messages }), del: async () => ({}),
  post: async (path, body) => { posts.push([path, body]); return { proposal: decision }; },
} } });
await mock.module('../../web/js/data.js', { namedExports: { invalidateWines: () => { invalidated++; } } });
await mock.module('../../web/js/photos.js', { namedExports: { labelPhotoPicker: () => ({}) } });
await mock.module('../../web/js/lightbox.js', { namedExports: { zoomable: (n) => n } });
globalThis.window = { matchMedia: () => ({ matches: false }), SpeechRecognition: class { constructor() { rec = this; } start() {} } };
globalThis.requestAnimationFrame = () => {};
globalThis.document = { body: el('body') };
const { render } = await import('../../web/js/views/chat.js');

async function open() {
  posts.length = 0; invalidated = 0;
  const main = el('main');
  main.classList.add = main.classList.remove = () => {};
  const area = () => main.querySelectorAll('textarea')[0];
  await render(main);
  Object.assign(area(), { style: {}, focus() {} });
  const button = (match) => main.querySelectorAll('button').find((b) => match(b));
  return { main, area, button };
}
const fire = (node, type) => [node.events[type]].flat()[0]({ preventDefault() {} });

test('voorstel in de chat: niets uitgevoerd tot Bevestigen, daarna geen knoppen meer', async () => {
  const proposal = { id: 'p1', tool: 'fles_afboeken', title: '1 fles Muga afboeken', lines: ['Reden: gedronken'], state: 'open' };
  messages = [{ role: 'assistant', content: 'Klopt dit?', actions: [{ tool: 'voorstel', proposal }] }];
  decision = { ...proposal, state: 'uitgevoerd', result: 'Afgeboekt, nog 2 in de kelder', wine_id: 'w1' };
  const { main, button } = await open();
  assert.match(main.textContent, /1 fles Muga afboeken.*Reden: gedronken.*Nog niet uitgevoerd/);
  assert.equal(posts.length, 0);
  await fire(button((b) => b.textContent === 'Bevestigen'), 'click');
  assert.deepEqual(posts, [['/api/sommelier/chat/voorstel', { id: 'p1', akkoord: true }]]);
  assert.equal(invalidated, 1);
  assert.match(main.textContent, /✓ Afgeboekt, nog 2/);
  assert.equal(button((b) => b.textContent === 'Bevestigen'), undefined);
});

test('spraak komt in het invoerveld, zonder dubbele tekst en zonder te versturen', async () => {
  messages = [];
  const { area, button } = await open();
  area().value = 'Vraag:';
  fire(button((b) => b.attrs['aria-label'] === 'Spreek in'), 'click');
  const result = (text, isFinal) => Object.assign([{ transcript: text }], { isFinal });
  rec.onresult({ results: [result('boek een fles', true)] });
  rec.onresult({ results: [result('boek een fles', true), result(' muga af', true)] });
  assert.equal(area().value, 'Vraag: boek een fles muga af');
  rec.onend();
  assert.equal(area().value, 'Vraag: boek een fles muga af');
  assert.equal(posts.length, 0);
});

test('wijn die te koop is: kaart met prijs, voorraad en veilige link naar de winkel', async () => {
  const wine = { name: 'Langhe Nebbiolo 2023', producer: 'Alberto Voerzio', vintage: 2023, region: 'Piemonte', price: 27.95, stock: 'op_voorraad', shop: 'Henri Bloem', url: 'https://henribloem.nl/product/x/', why: 'Past bij wild.' };
  messages = [{ role: 'assistant', content: 'Gevonden.', actions: [{ tool: 'zoek_te_koop', shop_wines: [wine, { ...wine, price: null, stock: 'onbekend', url: 'javascript:alert(1)' }] }] }];
  const { main } = await open();
  assert.match(main.textContent, /Alberto Voerzio Langhe Nebbiolo 2023 € 27,95 · Piemonte · op voorraad volgens de winkel/);
  assert.match(main.textContent, /prijs niet gevonden · Piemonte · voorraad niet vermeld/);
  const links = main.querySelectorAll('a').filter((a) => /Bekijk bij/.test(a.textContent));
  assert.equal(links.length, 1); assert.equal(links[0].attrs.href, wine.url); assert.equal(links[0].attrs.rel, 'noopener noreferrer');
});
