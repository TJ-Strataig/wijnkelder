import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as util from '../../web/js/util.js';
import { el, clear, button } from './view-fixture.mjs';

// Kelder: selectiemodus op de tegels met dezelfde acties als het Wijnoverzicht (verwijderen, AI-check met model en effort).
const calls = [];
const errors = [];
const db = new Map();
const wine = (id, extra = {}) => ({ id, name: `Wijn ${id}`, producer: 'Huis', type: 'rood', vintage: 2019, grapes: [], bottles_in_cellar: 2, bottles_total: 2, updated_at: '2026-12-01 10:00:00', ...extra });
function seed() {
  db.clear();
  for (const w of [wine('a'), wine('b', { bottles_total: 4 }), wine('c', { type: 'wit' })]) db.set(w.id, w);
}
const store = new Map();
globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
await mock.module('../../web/js/util.js', { namedExports: {
  ...util, el, clear,
  select: (_options, attrs) => el('select', attrs),
  checkbox: (label, attrs) => { const input = el('input', { type: 'checkbox', ...attrs }); return { input, wrap: el('label', {}, input, label) }; },
  debounce: (fn) => fn,
  toast: (message, type) => { if (type === 'error') errors.push(message); },
  confirmDialog: async () => true,
  modal() {},
} });
await mock.module('../../web/js/api.js', { namedExports: {
  photoUrl: (url) => url,
  api: {
    get: async (path) => {
      calls.push({ method: 'GET', path });
      if (path === '/api/ai/settings') return { active: { provider: 'anthropic', model: 'claude-sonnet-5-5', efforts: {} }, models: [
        { id: 'claude-sonnet-5-5', label: 'Sonnet', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'high' },
        { id: 'claude-opus-5-5', label: 'Opus', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' }] };
      const id = path.split('/').pop();
      return { wine: { ...db.get(id) } };
    },
    put: async (path, body) => { calls.push({ method: 'PUT', path, body }); const id = path.split('/').pop(); db.set(id, { ...db.get(id), ...body }); return { wine: db.get(id) }; },
    del: async (path) => { calls.push({ method: 'DELETE', path }); db.delete(path.split('/').pop()); return { ok: true }; },
    post: async (path, body) => {
      calls.push({ method: 'POST', path, body });
      if (path === '/api/ai/review') return { wine_id: body.wine_id, model: body.model, effort: body.effort, photos: 0, confidence: 0.77, note: null, changes: [{ field: 'description', from: null, to: 'Fris' }] };
      throw new Error(`Unexpected ${path}`);
    },
  },
} });
await mock.module('../../web/js/data.js', { namedExports: { loadWines: async () => [...db.values()].map((w) => ({ ...w })), invalidateWines() {} } });
const { render, wineCard, applyFilters } = await import('../../web/js/views/cellar.js');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
const cards = (main) => main.querySelectorAll('.wine-card');
const cardOf = (main, id) => cards(main).find((c) => c.attrs.dataset?.id === id);

test('kelder: zonder selectiemodus zijn tegels links naar de wijnpagina', () => {
  const card = wineCard(wine('x'));
  assert.equal(card.tag, 'a');
  assert.equal(card.attrs.href, '#/wijn/x');
  const sel = wineCard(wine('x'), { select: { checked: false, onToggle() {} } });
  assert.equal(sel.tag, 'div');
  assert.equal(sel.attrs.role, 'checkbox');
});

test('kelder: selecteren, AI-check met gekozen model en effort, voorstel opslaan, bulk verwijderen', async () => {
  seed(); calls.length = 0; errors.length = 0; store.clear();
  const main = el('main');
  await render(main);
  await flush();
  const bar = main.querySelector('.overview-bulk');
  assert.equal(bar.hidden, true);
  assert.equal(cards(main)[0].tag, 'a', 'normaal: links');
  await button(main, 'Selecteren').click();
  assert.equal(main.querySelector('.cellar-select-bar').hidden, false);
  assert.equal(cardOf(main, 'a').attrs.role, 'checkbox');
  await cardOf(main, 'a').click();
  await cardOf(main, 'c').fire('keydown', { key: ' ', preventDefault() {} });
  assert.equal(bar.hidden, false);
  assert.match(bar.textContent, /2 geselecteerd/);
  assert.equal(cardOf(main, 'a').attrs['aria-checked'], 'true');

  const [modelSel, effortSel] = bar.querySelectorAll('select');
  modelSel.value = 'claude-opus-5-5'; await modelSel.fire('change');
  effortSel.value = 'low';
  await button(main, 'AI-check').click(); await flush();
  const reviews = calls.filter((c) => c.path === '/api/ai/review').map((c) => [c.body.wine_id, c.body.model, c.body.effort]).sort();
  assert.deepEqual(reviews, [['a', 'claude-opus-5-5', 'low'], ['c', 'claude-opus-5-5', 'low']]);
  const results = main.querySelector('.overview-results');
  assert.match(results.textContent, /Alle 2 voorstellen opslaan/);
  await button(results, 'Alle 2 voorstellen opslaan').click(); await flush();
  assert.deepEqual(calls.filter((c) => c.method === 'PUT').map((c) => [c.path, c.body.description]).sort(), [['/api/wines/a', 'Fris'], ['/api/wines/c', 'Fris']]);
  // de tegel toont meteen de nieuwe AI-zekerheid
  assert.match(cardOf(main, 'a').textContent, /77%/);

  // alles zichtbaar selecteren en verwijderen: b heeft historie en blijft staan
  const all = main.querySelector('.cellar-select-bar').querySelector('input');
  all.checked = true; await all.fire('change');
  assert.match(bar.textContent, /3 geselecteerd/);
  await button(bar, 'Verwijderen').click(); await flush();
  assert.deepEqual(calls.filter((c) => c.method === 'DELETE').map((c) => c.path).sort(), ['/api/wines/a', '/api/wines/c']);
  assert.deepEqual(cards(main).map((c) => c.attrs.dataset?.id), ['b']);
  assert.match(bar.textContent, /1 geselecteerd/);

  // Klaar: selectiemodus uit, selectie leeg, tegels weer links
  await button(main.querySelector('.cellar-select-bar'), 'Klaar').click();
  assert.equal(bar.hidden, true);
  assert.equal(cards(main)[0].tag, 'a');
  assert.deepEqual(errors, []);
});

test('kelder: sorteren op datum van toevoegen, nieuwste of oudste eerst', () => {
  const list = [
    wine('midden', { created_at: '2026-10-01 09:00:00', updated_at: '2026-12-09 10:00:00' }),
    wine('nieuw', { created_at: '2026-12-10 21:48:30', updated_at: '2026-12-10 21:48:30' }),
    wine('oud', { created_at: '2026-09-07 06:35:08', updated_at: '2026-12-10 22:00:00' }),
  ];
  const base = { q: '', types: [], showEmpty: true };
  assert.deepEqual(applyFilters(list, { ...base, sort: 'added' }).map((w) => w.id), ['nieuw', 'midden', 'oud']);
  assert.deepEqual(applyFilters(list, { ...base, sort: 'addedAsc' }).map((w) => w.id), ['oud', 'midden', 'nieuw']);
  // "Laatst gewijzigd" blijft op de wijzigingsdatum sorteren
  assert.deepEqual(applyFilters(list, { ...base, sort: 'recent' }).map((w) => w.id), ['oud', 'nieuw', 'midden']);
});

test('datum: een SQLite-tijdstip is UTC, dus vlak voor middernacht UTC is het in Nederland al de volgende dag', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Amsterdam';
  try {
    assert.equal(util.fmtDate('2026-12-09 23:30:00'), '10 dec 2026');
    assert.equal(util.fmtDate('2026-12-09'), '9 dec 2026');
    assert.equal(util.fmtDate('2026-12-09T23:30:00.000Z'), '10 dec 2026');
  } finally {
    if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz;
  }
});
