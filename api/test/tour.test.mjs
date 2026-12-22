// Rondleiding: start eenmalig na registratie, stappen wijzen naar bestaande onderdelen, kaart blijft in beeld.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { STEPS, fitHole, markTourPending, placeCard, takeTourPending } from '../../web/js/tour.js';

const web = (path) => readFile(new URL(`../../web/${path}`, import.meta.url), 'utf8');

test('de rondleiding start één keer, en alleen voor wie zich net heeft geregistreerd', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  assert.equal(takeTourPending({ id: 'bestaand' }), false);
  markTourPending({ id: 'nieuw' });
  assert.equal(takeTourPending({ id: 'bestaand' }), false);
  assert.equal(takeTourPending(null), false);
  assert.equal(takeTourPending({ id: 'nieuw' }), true);
  assert.equal(takeTourPending({ id: 'nieuw' }), false);
});

test('zonder opslag (privémodus) gaat registreren gewoon door', () => {
  globalThis.localStorage = { getItem() { throw new Error('geblokkeerd'); }, setItem() { throw new Error('geblokkeerd'); } };
  markTourPending({ id: 'nieuw' });
  assert.equal(takeTourPending({ id: 'nieuw' }), false);
});

test('elke stap wijst naar een bestaande route en een onderdeel dat nog bestaat', async () => {
  const app = await web('js/app.js');
  const sources = { '.cellar-head': 'cellar', '.chat-composer': 'chat', '#passkeys-card': 'settings', '#links-card': 'settings' };
  for (const step of STEPS) assert.ok(app.includes(`/^\\/${step.path.slice(1)}$/`), step.path);
  for (const [selector, view] of Object.entries(sources)) {
    assert.ok(STEPS.some((s) => s.target?.endsWith(selector)), selector);
    assert.match(await web(`js/views/${view}.js`), new RegExp(`(class|id): '[^']*${selector.slice(1)}`), selector);
  }
  assert.ok(app.includes("['/rekken'") && app.includes('tabs section-menu'));
});

test('de kaart valt nooit buiten het scherm en bedekt het uitgelichte onderdeel niet', () => {
  for (const view of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    const card = { width: Math.min(400, view.width - 24), height: 300 };
    for (const [top, height] of [[60, 100], [80, 900], [view.height - 190, 110]]) {
      const hole = fitHole({ left: 5, top, width: view.width - 10, height: Math.min(height, view.height - 2 - top) }, card, view);
      const pos = placeCard(hole, card, view);
      assert.ok(pos.left >= 0 && pos.top >= 0 && pos.left + card.width <= view.width && pos.top + card.height <= view.height);
      assert.ok(pos.top >= hole.top + hole.height || pos.top + card.height <= hole.top, `${view.height}/${top}`);
    }
  }
});
