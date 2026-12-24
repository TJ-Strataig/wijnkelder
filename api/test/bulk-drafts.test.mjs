import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

const calls = [];
let finishApproval;
const approval = new Promise((resolve) => { finishApproval = resolve; });
await mock.module('../../web/js/util.js', { namedExports: {
  ...util, el, clear, input: (attrs) => el('input', attrs),
  field: (label, node) => el('label', {}, label, node),
  select: (_options, attrs) => el('select', attrs),
  checkbox: (label, attrs) => { const input = el('input', attrs); return { input, wrap: el('label', {}, input, label) }; },
  shrinkImage: async (file) => ({ dataUrl: `data:image/jpeg;base64,${Buffer.from(file.name).toString('base64')}`, blob: Object.assign(new Blob(['photo']), { name: file.name }) }),
  toast: (message, type) => { assert.notEqual(type, 'error', message); },
} });
await mock.module('../../web/js/api.js', { namedExports: {
  session: {}, photoUrl: (url) => url,
  api: {
    get: async () => ({ counts: { recognized: 0, pending: 0, failed: 0 } }),
    uploadPhoto: async () => ({ key: 'labels/test.jpg' }),
    upload: async (blob) => ({ key: `labels/${blob.name}.jpg` }),
    post: async (path, body) => {
      calls.push({ path, body });
      if (path === '/api/ai/recognize') return { wine: { name: 'Herkend', type: 'rood', confidence: 0.8 } };
      if (path === '/api/wines') { await approval; return { wine: { id: 'added', name: body.name } }; }
      throw new Error(`Unexpected request: ${path}`);
    },
  },
} });
await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => [], invalidateWines() {} } });
await mock.module('../../web/js/views/wine.js', { namedExports: {
  destinationForm: () => ({ node: el('div'), values: () => null }), duplicateDialog: async () => null,
} });
globalThis.window = { location: { hash: '#/toevoegen' }, history: { replaceState() {} } };
const { render } = await import('../../web/js/views/bulk.js');
const flush = () => new Promise((resolve) => setImmediate(resolve));
// Standaard is snelle invoer; deze tests gaan over "Per fles controleren".
const chooseMode = (main, mode) => { for (const r of main.querySelectorAll('[name="bulk-mode"]')) r.checked = r.value === mode; };

test('adding bottles retains corrected bulk fields and does not recreate a busy approval button', async () => {
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  chooseMode(main, 'controle');
  // Per fles: voorkant kiezen (eerste fotovakje) en "Fles toevoegen".
  const front = main.querySelectorAll('input').find((input) => input.attrs.type === 'file');
  const upload = async () => {
    front.files = [{ type: 'image/jpeg', name: 'photo.jpg' }]; await front.fire('change'); await flush();
    await button(main, 'Fles toevoegen').click(); await flush();
  };
  await upload();
  const name = main.querySelector('[placeholder="Naam *"]');
  const quantity = main.querySelector('[aria-label="Aantal"]');
  assert.ok(name && quantity, main.textContent);
  name.value = 'Mijn correctie'; quantity.value = '7';
  await upload();
  assert.equal(main.querySelector('[placeholder="Naam *"]'), name);
  assert.equal(name.value, 'Mijn correctie');
  assert.equal(quantity.value, '7');
  const approve = button(main, 'Goedkeuren en toevoegen');
  const inProgress = approve.click();
  await flush();
  assert.equal(approve.disabled, true);
  await upload();
  assert.ok(main.querySelectorAll('button').includes(approve));
  assert.equal(approve.disabled, true);
  assert.equal(calls.filter((call) => call.path === '/api/wines').length, 1);
  const saved = calls.find((call) => call.path === '/api/wines').body;
  assert.equal(saved.name, 'Mijn correctie');
  assert.equal(saved.quantity, 7);
  finishApproval();
  await inProgress;
});

test('bulk: voor- en achterkant van één fles blijven bij elkaar in herkenning en opslag', async () => {
  calls.length = 0;
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  chooseMode(main, 'controle');
  const [front, back] = main.querySelectorAll('input').filter((input) => input.attrs.type === 'file');
  const choose = async (input, name) => { input.files = [{ type: 'image/jpeg', name }]; await input.fire('change'); await flush(); };
  assert.equal(button(main, 'Fles toevoegen').disabled, true, 'zonder voorkant kan er geen fles bij');
  await choose(back, 'alleen-achter');
  assert.equal(button(main, 'Fles toevoegen').disabled, true, 'alleen een achterkant is niet genoeg');
  await choose(front, 'fles1-voor');
  await button(main, 'Fles toevoegen').click(); await flush();
  await choose(front, 'fles2-voor'); await choose(back, 'fles2-achter');
  await button(main, 'Fles toevoegen').click(); await flush(); await flush();
  const recognized = calls.filter((c) => c.path === '/api/ai/recognize').map((c) => c.body);
  const b64 = (name) => `data:image/jpeg;base64,${Buffer.from(name).toString('base64')}`;
  assert.deepEqual(recognized.map((r) => [r.image, r.back_image]), [[b64('fles1-voor'), b64('alleen-achter')], [b64('fles2-voor'), b64('fles2-achter')]]);
  // Goedkeuren van fles 2: beide sleutels mee naar de nieuwe wijn.
  const approves = main.querySelectorAll('button').filter((b) => b.textContent.includes('Goedkeuren en toevoegen'));
  await approves[1].click(); await flush();
  const saved = calls.filter((c) => c.path === '/api/wines').map((c) => c.body);
  assert.equal(saved.at(-1).label_image_key, 'labels/fles2-voor.jpg');
  assert.equal(saved.at(-1).back_image_key, 'labels/fles2-achter.jpg');
});

