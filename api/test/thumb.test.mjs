import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { el } from './view-fixture.mjs';

const uploads = [], shrunk = [], session = { demo: false };
await mock.module('../../web/js/util.js', { namedExports: { el, shrinkImage: async (blob, side) => { shrunk.push(side); return { blob: 'klein' }; } } });
await mock.module('../../web/js/api.js', { namedExports: { session, photoUrl: (p) => `https://api${p}`, api: { uploadThumb: async (key, blob) => { uploads.push([key, blob]); } } } });
await mock.module('../../web/js/lightbox.js', { namedExports: { zoomable: (img, full) => { img.full = full; return img; } } });
const { bottleThumb, thumbImg } = await import('../../web/js/thumb.js');
globalThis.fetch = async (url) => { assert.ok(!url.includes('size=')); return { ok: true, blob: async () => 'groot' }; };
const path = (n) => `/api/photos/labels%2F${n}.jpg?exp=1&sig=a`;
const load = async (img, size) => { Object.assign(img, { naturalWidth: size, naturalHeight: 10 }); for (const f of [img.events.load].flat()) await f(); await new Promise((r) => setTimeout(r)); };

test('lijstfoto: vraagt de kleine versie en maakt die één keer als het origineel binnenkomt', async () => {
  const img = thumbImg(path('a'));
  assert.equal(img.attrs.src, `https://api${path('a')}&size=thumb`);
  await load(thumbImg(path('klein')), 640);
  assert.deepEqual(uploads, []);
  await load(img, 1600);
  await load(thumbImg(path('a')), 1600);
  assert.deepEqual(uploads, [['labels/a.jpg', 'klein']]);
  assert.deepEqual(shrunk, [640]);
  session.demo = true;
  await load(thumbImg(path('demo')), 1600);
  assert.equal(uploads.length, 1, 'in de demo wordt nooit iets geschreven');
});

test('vergroten opent de volledige foto', () => {
  const box = bottleThumb({ name: 'X', type: 'rood', label_image_url: path('b') }, { zoom: true });
  assert.equal(box.children[0].full, `https://api${path('b')}`);
});
