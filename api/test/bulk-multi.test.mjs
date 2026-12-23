import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

// Bulk: veel foto's tegelijk kiezen → per fles voorkant + achterkant koppelen → corrigeren → toevoegen en herkennen.
const calls = [];
const errors = [];
const toasts = [];
const b64 = (name) => Buffer.from(name).toString('base64');
const nameOf = (dataUrl) => (dataUrl ? Buffer.from(dataUrl.split(',')[1], 'base64').toString() : null);
await mock.module('../../web/js/util.js', { namedExports: {
  ...util, el, clear, input: (attrs) => el('input', attrs),
  field: (label, node) => el('label', {}, label, node),
  select: (_options, attrs) => el('select', attrs),
  checkbox: (label, attrs) => { const input = el('input', attrs); return { input, wrap: el('label', {}, input, label) }; },
  shrinkImage: async (file) => {
    if (file.name === 'kapot') throw new Error('onleesbaar');
    return { dataUrl: `data:image/jpeg;base64,${b64(file.name)}`, blob: Object.assign(new Blob(['photo']), { name: file.name }) };
  },
  toast: (message, type) => { (type === 'error' ? errors : toasts).push(message); },
} });
await mock.module('../../web/js/api.js', { namedExports: {
  session: {}, photoUrl: (url) => url,
  api: {
    get: async () => ({ counts: { recognized: 0, pending: 0, failed: 0 } }),
    upload: async (blob) => ({ key: `labels/${blob.name}.jpg` }),
    post: async (path, body) => {
      calls.push({ path, body });
      if (path === '/api/ai/recognize') return { wine: { name: `Wijn ${nameOf(body.image)}`, type: 'rood', confidence: 0.9 } };
      throw new Error(`Unexpected request: ${path}`);
    },
  },
} });
await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => [], invalidateWines() {} } });
await mock.module('../../web/js/views/wine.js', { namedExports: { destinationForm: () => ({ node: el('div'), values: () => null }), duplicateDialog: async () => null } });
globalThis.window = { location: { hash: '#/toevoegen' }, history: { replaceState() {} } };
const { render, groupPhotos } = await import('../../web/js/views/bulk.js');
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };

test('groupPhotos koppelt op volgorde, respecteert "geen achterkant" en de stand "alleen voorkanten"', () => {
  const p = (id, solo = false) => ({ id, solo });
  assert.deepEqual(groupPhotos([p('a'), p('b'), p('c'), p('d'), p('e')]).map((g) => g.map((x) => x.id)), [['a', 'b'], ['c', 'd'], ['e']]);
  assert.deepEqual(groupPhotos([p('a', true), p('b'), p('c')]).map((g) => g.map((x) => x.id)), [['a'], ['b', 'c']]);
  assert.deepEqual(groupPhotos([p('a'), p('b'), p('c')], true).map((g) => g.map((x) => x.id)), [['a'], ['b'], ['c']]);
  assert.deepEqual(groupPhotos([]), []);
});

test('veel foto\'s tegelijk: koppelen, corrigeren en in één keer toevoegen; herkenning met voor- en achterkant', async () => {
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  const multi = main.querySelectorAll('input').find((input) => input.attrs.type === 'file' && input.attrs.multiple);
  assert.ok(multi, 'er is een bestandskiezer voor meerdere foto\'s');
  multi.files = ['a-voor', 'a-achter', 'b-achter', 'b-voor', 'c-voor', 'kapot', 'd-voor', 'd-achter'].map((name) => ({ type: 'image/jpeg', name }));
  await multi.fire('change'); await flush();

  assert.deepEqual(errors, ['1 foto kon niet worden gelezen en is overgeslagen.']);
  assert.match(main.textContent, /7 foto's → 4 flessen/);
  // b staat omgekeerd: omdraaien
  const groups = () => main.querySelectorAll('.multi-group');
  await groups()[1].querySelectorAll('button').find((b) => b.textContent.includes('Wissel')).click();
  // c heeft geen achterkant: d-voor schuift door naar een eigen fles met d-achter
  await groups()[2].querySelectorAll('button').find((b) => b.textContent.includes('Geen achterkant')).click();
  assert.match(main.textContent, /7 foto's → 4 flessen/);
  assert.equal(groups().length, 4);

  await button(main, '4 flessen toevoegen').click(); await flush();
  assert.equal(groups().length, 0, 'de keuze is leeg na toevoegen');
  const recognized = calls.filter((c) => c.path === '/api/ai/recognize').map((c) => [nameOf(c.body.image), nameOf(c.body.back_image)]);
  assert.deepEqual(recognized.sort(), [['a-voor', 'a-achter'], ['b-voor', 'b-achter'], ['c-voor', null], ['d-voor', 'd-achter']]);
  assert.equal(main.querySelectorAll('[aria-label="Aantal flessen"]').length, 4, 'alle vier staan klaar om snel toe te voegen');
  assert.ok(toasts.some((t) => t.startsWith('4 flessen toegevoegd')));
  assert.equal(errors.length, 1);
});

test('veel foto\'s tegelijk: "alleen voorkanten" maakt van elke foto een fles', async () => {
  calls.length = 0;
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  const multi = main.querySelectorAll('input').find((input) => input.attrs.type === 'file' && input.attrs.multiple);
  const only = main.querySelector('[name="fronts-only"]');
  only.checked = true; await only.fire('change');
  multi.files = ['x', 'y', 'z'].map((name) => ({ type: 'image/jpeg', name }));
  await multi.fire('change'); await flush();
  assert.match(main.textContent, /3 foto's → 3 flessen/);
  await button(main, '3 flessen toevoegen').click(); await flush();
  assert.deepEqual(calls.filter((c) => c.path === '/api/ai/recognize').map((c) => c.body.back_image ?? null), [null, null, null]);
});
