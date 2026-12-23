import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

// Excel-import in de app: bestand kiezen → herkennen → controleren → importeren (met bijboeken bij een dubbele wijn),
// en daarna foto's koppelen aan wijnen zonder foto.
const calls = [];
const errors = [];
const toasts = [];
let duplicateOnce = true;
await mock.module('../../web/js/util.js', { namedExports: {
  ...util, el, clear,
  select: (options, attrs = {}) => { const s = el('select', attrs); for (const [v, l] of options) s.append(el('option', { value: v, text: l })); return s; },
  checkbox: (label, attrs) => { const input = el('input', { type: 'checkbox', ...attrs }); input.checked = !!attrs?.checked; return { input, wrap: el('label', {}, input, label) }; },
  shrinkImage: async (file) => ({ dataUrl: `data:image/jpeg;base64,${Buffer.from(file.name).toString('base64')}`, blob: Object.assign(new Blob(['photo']), { name: file.name }) }),
  toast: (message, type) => { (type === 'error' ? errors : toasts).push(message); },
} });
class ApiError extends Error { constructor(status, message, data) { super(message); this.status = status; this.data = data; } }
await mock.module('../../web/js/api.js', { namedExports: { session: {},
  photoUrl: (url) => url,
  api: {
    get: async (path) => {
      if (path === '/api/import/photo-candidates') return { wines: [{ id: 'w1', producer: 'Bodegas Muga', name: 'Reserva', vintage: 2019 }, { id: 'w2', producer: 'La Rioja Alta', name: 'Viña Ardanza', vintage: 2016 }] };
      return {};
    },
    upload: async (blob) => ({ key: `labels/${blob.name}.jpg` }),
    post: async (path, body) => {
      calls.push({ path, body });
      if (path === '/api/import/recognize') {
        return { rows: body.rows.map((r) => r.cells[0] === 'Totaal'
          ? { row: r.row, skip: true, skip_reason: 'Totaalregel' }
          : { row: r.row, skip: false, name: r.cells[0], producer: 'Muga', vintage: Number(r.cells[1]) || null, type: 'rood', quantity: Number(r.cells[2]), price: 12.5, location: 'Rek A', confidence: 0.9 }) };
      }
      if (path === '/api/wines') {
        if (body.name === 'Reserva' && duplicateOnce && !body.merge_into) { duplicateOnce = false; throw new ApiError(409, 'Bestaat al', { duplicate: { id: 'bestaand' } }); }
        return { wine: { id: `nieuw-${body.name}` } };
      }
      if (path === '/api/import/match-photo') return { match: { id: 'w2', producer: 'La Rioja Alta', name: 'Viña Ardanza', vintage: 2016 }, confidence: 0.95, read: { producer: 'La Rioja Alta', name: 'Viña Ardanza', vintage: 2016 } };
      if (path.endsWith('/photos')) return { ok: true };
      throw new Error(`Unexpected request: ${path}`);
    },
  },
} });
await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => [], invalidateWines() {} } });
await mock.module('../../web/js/views/wine.js', { namedExports: { destinationForm: () => ({ node: el('div'), values: () => null }), duplicateDialog: async () => null } });
globalThis.window = { location: { hash: '#/toevoegen?tab=import' }, history: { replaceState() {} } };
const { render } = await import('../../web/js/views/import.js');
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

test('Excel-import: CSV lezen, herkennen, controleren en importeren met het label te controleren', async () => {
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  const file = main.querySelectorAll('input').find((i) => i.attrs.type === 'file' && String(i.attrs.accept).includes('.xlsx'));
  assert.ok(file, 'bestandskiezer voor Excel');
  const csv = 'Mijn kelder\n\nWijn;Jaar;Aantal\nReserva;2019;6\nTotaal;;6\nArdanza;2016;2\n';
  file.files = [{ name: 'kelder.csv', arrayBuffer: async () => new TextEncoder().encode(csv).buffer }];
  await file.fire('change'); await flush();
  assert.match(main.textContent, /3 regels gevonden/);
  assert.match(main.textContent, /1 AI-actie/);

  await button(main, '3 regels herkennen').click(); await flush();
  const rec = calls.find((c) => c.path === '/api/import/recognize');
  assert.deepEqual(rec.body.columns, ['Wijn', 'Jaar', 'Aantal']);
  assert.deepEqual(rec.body.rows.map((r) => r.row), [4, 5, 6]);
  assert.match(main.textContent, /2 wijnen herkend in 3 regels/);
  assert.match(main.textContent, /Totaalregel/);

  await button(main, '2 wijnen importeren').click(); await flush();
  const creates = calls.filter((c) => c.path === '/api/wines');
  assert.equal(creates.length, 3, 'de dubbele wijn wordt nog een keer verstuurd om bij te boeken');
  assert.equal(creates[1].body.merge_into, 'bestaand');
  for (const c of creates) {
    assert.equal(c.body.needs_check, true);
    assert.equal(c.body.bottle.location, 'Rek A');
    assert.equal(c.body.bottle.price, 12.5);
  }
  assert.deepEqual(creates.map((c) => c.body.quantity), [6, 6, 2]);
  assert.ok(toasts.includes('2 wijnen geïmporteerd'));
  assert.match(main.textContent, /Bijgeboekt/);
  assert.deepEqual(errors, []);
});

test('Foto\'s koppelen: AI-voorstel, alle zekere koppelingen opslaan', async () => {
  calls.length = 0;
  const main = el('main');
  await render(main, { query: new URLSearchParams('importTab=photos') });
  assert.match(main.textContent, /2 wijnen in de kelder hebben nog geen foto/);
  const file = main.querySelectorAll('input').find((i) => i.attrs.type === 'file' && i.attrs.multiple);
  file.files = [{ name: 'fles1', type: 'image/jpeg' }];
  await file.fire('change'); await flush();
  assert.equal(calls.filter((c) => c.path === '/api/import/match-photo').length, 1);
  assert.match(main.textContent, /Gevonden: La Rioja Alta · Viña Ardanza · 2016 · 95%/);
  await button(main, 'zekere koppelingen opslaan').click(); await flush();
  const link = calls.find((c) => c.path.endsWith('/photos'));
  assert.equal(link.path, '/api/wines/w2/photos');
  assert.deepEqual(link.body, { label_image_key: 'labels/fles1.jpg', back_image_key: null });
  assert.match(main.textContent, /Gekoppeld aan La Rioja Alta/);
  assert.match(main.textContent, /1 wijn in de kelder heeft nog geen foto/);
});
