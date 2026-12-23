import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

// Snelle bulk-invoer: herkennen → aantal → meteen in de kelder met needs_check; duplicaat → bijboeken.
const calls = [];
const errors = [];
let existingId = null;
await mock.module('../../web/js/util.js', { namedExports: {
  ...util, el, clear, input: (attrs) => el('input', attrs),
  field: (label, node) => el('label', {}, label, node),
  select: (_options, attrs) => el('select', attrs),
  checkbox: (label, attrs) => { const input = el('input', attrs); return { input, wrap: el('label', {}, input, label) }; },
  shrinkImage: async (file) => ({ dataUrl: `data:image/jpeg;base64,${Buffer.from(file.name).toString('base64')}`, blob: Object.assign(new Blob(['photo']), { name: file.name }) }),
  toast: (message, type) => { if (type === 'error') errors.push(message); },
} });
await mock.module('../../web/js/api.js', { namedExports: {
  session: {}, photoUrl: (url) => url,
  api: {
    get: async () => ({ counts: { recognized: 0, pending: 0, failed: 0 } }),
    upload: async (blob) => ({ key: `labels/${blob.name}.jpg` }),
    post: async (path, body) => {
      calls.push({ path, body });
      if (path === '/api/ai/recognize') {
        const name = body.image.includes(Buffer.from('rioja').toString('base64')) ? 'Rioja Reserva' : 'Chablis';
        return { wine: { name, producer: name === 'Chablis' ? 'Fèvre' : 'Muga', type: name === 'Chablis' ? 'wit' : 'rood', vintage: 2019, volume_ml: 750, confidence: name === 'Chablis' ? 0.4 : 0.9 } };
      }
      if (path === '/api/wines') {
        if (body.name === 'Rioja Reserva' && existingId && !body.merge_into) {
          throw Object.assign(new Error('Deze wijn staat al in de collectie'), { status: 409, data: { duplicate: { id: existingId, bottles_in_cellar: 2 } } });
        }
        const id = body.merge_into || `w-${calls.length}`;
        if (body.name === 'Rioja Reserva') existingId = id;
        return { wine: { id, name: body.name } };
      }
      throw new Error(`Unexpected request: ${path}`);
    },
  },
} });
await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => [], invalidateWines() {} } });
await mock.module('../../web/js/views/wine.js', { namedExports: {
  destinationForm: () => ({ node: el('div'), values: () => null }), duplicateDialog: async () => { throw new Error('snelle invoer vraagt niets'); },
} });
globalThis.window = { location: { hash: '#/toevoegen' }, history: { replaceState() {} } };
const { render } = await import('../../web/js/views/bulk.js');
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

test('snelle bulk-invoer: aantal kiezen en meteen toevoegen met het label "te controleren"; dezelfde wijn wordt bijgeboekt', async () => {
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  const modes = main.querySelectorAll('[name="bulk-mode"]');
  assert.deepEqual(modes.map((r) => [r.value, !!r.checked]), [['snel', true], ['controle', false], ['later', false]], 'snel is de standaard');
  const [front, back] = main.querySelectorAll('input').filter((input) => input.attrs.type === 'file');
  const choose = async (input, name) => { input.files = [{ type: 'image/jpeg', name }]; await input.fire('change'); await flush(); };
  const addBottle = async (f, b) => { await choose(front, f); if (b) await choose(back, b); await button(main, 'Fles toevoegen').click(); await flush(); };

  await addBottle('rioja', 'rioja-achter');
  await addBottle('chablis');
  // Geen volledig controleformulier, wel het aantal en een waarschuwing bij lage zekerheid
  assert.equal(main.querySelector('[placeholder="Naam *"]'), undefined, 'geen controleformulier in snelle modus');
  const qty = main.querySelectorAll('[aria-label="Aantal flessen"]');
  assert.equal(qty.length, 2);
  assert.match(main.textContent, /niet zeker van deze herkenning/);
  assert.ok(!button(main, 'Alle 2 herkende toevoegen').hidden);

  // Rioja: 3 flessen via de plus-knop, dan Toevoegen
  const plus = main.querySelector('[aria-label="Eén fles meer"]'); await plus.click(); await plus.click();
  assert.equal(qty[0].value, 3);
  await button(main, '✓ Toevoegen').click(); await flush();
  const first = calls.filter((c) => c.path === '/api/wines')[0].body;
  assert.equal(first.name, 'Rioja Reserva');
  assert.equal(first.needs_check, true);
  assert.equal(first.quantity, 3);
  assert.equal(first.bottle.quantity, 3);
  assert.equal(first.label_image_key, 'labels/rioja.jpg');
  assert.equal(first.back_image_key, 'labels/rioja-achter.jpg');

  // Nog een Rioja in dezelfde partij → server meldt duplicaat → automatisch bijboeken, zonder dialoog
  await addBottle('rioja');
  await button(main, 'Alle 2 herkende toevoegen').click(); await flush();
  const saved = calls.filter((c) => c.path === '/api/wines').map((c) => c.body);
  const merge = saved.find((b) => b.merge_into);
  assert.ok(merge, 'bijboeken op de bestaande wijn');
  assert.equal(merge.merge_into, existingId);
  assert.equal(merge.needs_check, true);
  assert.ok(saved.some((b) => b.name === 'Chablis' && b.needs_check === true && b.quantity === 1));
  assert.match(main.textContent, /bijgeboekt op de wijn die al in de kelder stond/);
  assert.deepEqual(errors, []);
});

test('snelle bulk-invoer: "Nu alles controleren" opent het volledige formulier zonder iets op te slaan', async () => {
  calls.length = 0;
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  const [front] = main.querySelectorAll('input').filter((input) => input.attrs.type === 'file');
  front.files = [{ type: 'image/jpeg', name: 'chablis' }]; await front.fire('change'); await flush();
  await button(main, 'Fles toevoegen').click(); await flush();
  await button(main, 'Nu alles controleren').click(); await flush();
  assert.ok(main.querySelector('[placeholder="Naam *"]'));
  assert.equal(calls.filter((c) => c.path === '/api/wines').length, 0);
});
