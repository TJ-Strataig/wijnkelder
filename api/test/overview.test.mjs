import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

// Wijnoverzicht: selecteren, bulk verwijderen (historie blijft staan), inline bewerken en AI-check met modelkeuze.
const calls = [];
const errors = [];
let confirmAnswer = true;
const db = new Map();
const wine = (id, extra = {}) => ({ id, name: `Wijn ${id}`, producer: 'Huis', type: 'rood', vintage: 2019, grapes: [], bottles_in_cellar: 2, bottles_total: 2, updated_at: '2026-12-01 10:00:00', ...extra });
function seed() {
  db.clear();
  for (const w of [wine('a'), wine('b', { bottles_total: 4 }), wine('c', { name: 'Chablis', type: 'wit' }), wine('leeg', { bottles_in_cellar: 0, bottles_total: 1 })]) db.set(w.id, w);
}
await mock.module('../../web/js/util.js', { namedExports: {
  ...util, el, clear,
  select: (_options, attrs) => el('select', attrs),
  checkbox: (label, attrs) => { const input = el('input', { type: 'checkbox', ...attrs }); return { input, wrap: el('label', {}, input, label) }; },
  debounce: (fn) => fn,
  toast: (message, type) => { if (type === 'error') errors.push(message); },
  confirmDialog: async () => confirmAnswer,
  modal() {},
} });
await mock.module('../../web/js/api.js', { namedExports: {
  session: {}, photoUrl: (url) => url,
  api: {
    get: async (path) => {
      calls.push({ method: 'GET', path });
      if (path === '/api/ai/settings') return { active: { provider: 'anthropic', model: 'claude-sonnet-5-6', efforts: { 'claude-opus-5-6': 'xhigh' } }, models: [
        { id: 'claude-sonnet-5-6', label: 'Sonnet', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'high' },
        { id: 'claude-opus-5-6', label: 'Opus', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' },
        { id: 'claude-haiku-4-5', label: 'Haiku' }] };
      const id = path.split('/').pop();
      return { wine: { ...db.get(id), label_image_key: 'labels/x.jpg' } };
    },
    put: async (path, body) => { calls.push({ method: 'PUT', path, body }); const id = path.split('/').pop(); db.set(id, { ...db.get(id), ...body }); return { wine: db.get(id) }; },
    del: async (path) => { calls.push({ method: 'DELETE', path }); db.delete(path.split('/').pop()); return { ok: true }; },
    post: async (path, body) => {
      calls.push({ method: 'POST', path, body });
      if (path === '/api/ai/review') {
        if (body.wine_id === 'c') return { wine_id: 'c', model: body.model, photos: 1, confidence: 0.9, note: null, changes: [] };
        return { wine_id: body.wine_id, model: body.model, photos: 2, confidence: 0.8, note: 'Aangevuld.', changes: [
          { field: 'description', from: null, to: 'Kruidig' }, { field: 'drink_until', from: null, to: 2032 },
        ] };
      }
      throw new Error(`Unexpected ${path}`);
    },
  },
} });
await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => [...db.values()].map((w) => ({ ...w })), invalidateWines() {} } });
const { render } = await import('../../web/js/views/overview.js');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
const rowIds = (main) => main.querySelectorAll('tbody')[0].querySelectorAll('tr').map((tr) => tr.attrs.dataset?.id).filter(Boolean);
const rowOf = (main, id) => main.querySelectorAll('tbody')[0].querySelectorAll('tr').find((tr) => tr.attrs.dataset?.id === id);
const tick = async (main, id) => { const cb = rowOf(main, id).querySelector('input'); cb.checked = true; await cb.fire('change'); };

test('overzicht: lijst, filter op lege wijnen, selecteren en bulk verwijderen; wijnen met historie blijven staan', async () => {
  seed(); calls.length = 0; errors.length = 0;
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  await flush();
  assert.deepEqual(rowIds(main).sort(), ['a', 'b', 'c'], 'zonder lege wijnen');
  assert.match(main.textContent, /3 wijnen · 6 flessen in de kelder/);
  const bulk = main.querySelector('.overview-bulk');
  assert.equal(bulk.hidden, true);
  await tick(main, 'a'); await tick(main, 'b');
  assert.equal(bulk.hidden, false);
  assert.match(bulk.textContent, /2 geselecteerd/);
  await button(main, 'Verwijderen').click(); await flush();
  assert.deepEqual(calls.filter((c) => c.method === 'DELETE').map((c) => c.path), ['/api/wines/a'], 'b heeft historie en wordt niet verwijderd');
  assert.deepEqual(rowIds(main).sort(), ['b', 'c']);
  assert.match(main.querySelector('.overview-bulk').textContent, /1 geselecteerd/);
  confirmAnswer = false;
  await button(main, 'Verwijderen').click(); await flush();
  assert.ok(errors.some((e) => /historie/.test(e)), 'alleen wijnen met historie: melding, geen dialoog');
  confirmAnswer = true;
});

test('overzicht: een rij direct bewerken slaat alleen die velden op en laat foto\'s ongemoeid', async () => {
  seed(); calls.length = 0; errors.length = 0;
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  await flush();
  await rowOf(main, 'c').querySelector('button').click();
  const editing = rowOf(main, 'c');
  const name = editing.querySelectorAll('input').find((i) => i.attrs['aria-label'] === 'Naam');
  const until = editing.querySelectorAll('input').find((i) => i.attrs['aria-label'] === 'Drinken tot');
  name.value = 'Chablis Premier Cru'; until.value = '2030';
  await button(editing, 'Opslaan').click(); await flush();
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.path, '/api/wines/c');
  assert.equal(put.body.name, 'Chablis Premier Cru');
  assert.equal(put.body.drink_until, 2030);
  assert.equal(put.body.type, 'wit');
  assert.equal(put.body.label_image_key, undefined, 'foto blijft zoals hij is');
  assert.match(main.textContent, /Chablis Premier Cru/);
  assert.deepEqual(errors, []);
});

test('overzicht: AI-check voor de selectie met gekozen model en effort; voorstel per wijn opslaan', async () => {
  seed(); calls.length = 0; errors.length = 0;
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  await flush();
  const [modelSel, effortSel] = main.querySelector('.overview-bulk').querySelectorAll('select');
  assert.equal(modelSel.value, 'claude-sonnet-5-6', 'standaard het model uit Instellingen');
  assert.equal(effortSel.value, 'high', 'standaard-effort van Sonnet');
  modelSel.value = 'claude-haiku-4-5'; await modelSel.fire('change');
  assert.equal(effortSel.disabled, true, 'Haiku 4.5 heeft geen effort');
  modelSel.value = 'claude-opus-5-6'; await modelSel.fire('change');
  assert.equal(effortSel.value, 'xhigh', 'de in Instellingen bewaarde effort voor Opus');
  effortSel.value = 'low';
  await tick(main, 'a'); await tick(main, 'c');
  await button(main, 'AI-check').click(); await flush();
  const reviews = calls.filter((c) => c.path === '/api/ai/review');
  assert.deepEqual(reviews.map((c) => [c.body.wine_id, c.body.model, c.body.effort]).sort(), [['a', 'claude-opus-5-6', 'low'], ['c', 'claude-opus-5-6', 'low']]);
  const results = main.querySelector('.overview-results');
  assert.match(results.textContent, /2 wijzigingen/);
  assert.match(results.textContent, /Geen wijzigingen/);
  assert.equal(calls.filter((c) => c.method === 'PUT').length, 0, 'nog niets opgeslagen');
  // drinkvenster uitvinken, alleen de beschrijving overnemen
  const job = results.querySelectorAll('.ai-job').find((n) => /Wijn a/.test(n.textContent));
  const untilBox = job.querySelectorAll('input').find((i) => i.attrs['aria-label'] === 'Drinken tot overnemen');
  untilBox.checked = false; await untilBox.fire('change');
  await button(job, 'Opslaan').click(); await flush();
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.path, '/api/wines/a');
  assert.equal(put.body.description, 'Kruidig');
  assert.equal(put.body.drink_until, undefined);
  assert.match(results.textContent, /Opgeslagen \(1 veld\)/);
  assert.deepEqual(errors, []);
});

test('overzicht: AI-zekerheid als kolom en als filter; een AI-check werkt het percentage meteen bij', async () => {
  seed(); calls.length = 0; errors.length = 0;
  db.set('a', { ...db.get('a'), ai_confidence: 0.45 });
  db.set('b', { ...db.get('b'), ai_confidence: 0.92 });
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  await flush();
  const conf = main.querySelectorAll('select').find((s) => s.attrs['aria-label'] === 'AI-zekerheid');
  conf.value = 'lt70'; await conf.fire('change');
  assert.deepEqual(rowIds(main), ['a']);
  assert.match(main.querySelector('tbody').textContent, /45%/);
  conf.value = 'none'; await conf.fire('change');
  assert.deepEqual(rowIds(main), ['c']);
  // AI-check op c (antwoord: zekerheid 90%) → c heeft nu een percentage en valt uit "zonder AI-zekerheid"
  await tick(main, 'c');
  await button(main, 'AI-check').click(); await flush();
  assert.deepEqual(rowIds(main), []);
  conf.value = 'gte90'; await conf.fire('change');
  assert.deepEqual(rowIds(main).sort(), ['b', 'c']);
  assert.deepEqual(errors, []);
});

test('overzicht: kolom Toegevoegd sorteert op datum van toevoegen', async () => {
  seed(); calls.length = 0; errors.length = 0;
  db.set('a', { ...db.get('a'), created_at: '2026-11-02 08:00:00' });
  db.set('b', { ...db.get('b'), created_at: '2026-09-07 06:35:08' });
  db.set('c', { ...db.get('c'), created_at: '2026-12-10 21:48:30' });
  const main = el('main');
  await render(main, { query: new URLSearchParams() });
  await flush();
  const head = button(main, 'Toegevoegd');
  await head.click();
  assert.deepEqual(rowIds(main), ['b', 'a', 'c'], 'oudste eerst');
  await head.click();
  assert.deepEqual(rowIds(main), ['c', 'a', 'b'], 'nieuwste eerst');
  assert.deepEqual(errors, []);
});
