import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { watchForUpdates } from '../../web/js/update.js';

async function start(controller) {
  const on = {}; const doc = {}; let checks = 0, bars = 0;
  globalThis.document = { visibilityState: 'visible', addEventListener: (n, f) => { doc[n] = f; } };
  const sw = { controller, addEventListener: (n, f) => { on[n] = f; }, register: async (_url, options) => { assert.equal(options.updateViaCache, 'none'); return { update: async () => { checks++; throw new Error('offline'); } }; } };
  await watchForUpdates(sw, { onUpdate: () => { bars++; } });
  return { on, doc, checks: () => checks, bars: () => bars };
}

test('nieuwe versie: melding bij een update, niet bij de eerste installatie; controle bij terugkeren', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const existing = await start({});
  existing.on.controllerchange();
  assert.equal(existing.bars(), 1);
  existing.doc.visibilitychange();
  document.visibilityState = 'hidden'; existing.doc.visibilitychange();
  assert.equal(existing.checks(), 1);
  const fresh = await start(null);
  fresh.on.controllerchange();
  assert.equal(fresh.bars(), 0);
  fresh.on.controllerchange();
  assert.equal(fresh.bars(), 1);
});

test('de publicatie geeft elke release een eigen cachenaam', async () => {
  const [deploy, sw] = await Promise.all(['../../.github/workflows/deploy.yml', '../../web/sw.js'].map((p) => readFile(new URL(p, import.meta.url), 'utf8')));
  assert.match(sw, /const CACHE = 'wijnkelder-shell-v\d+';/);
  assert.ok(deploy.indexOf('GITHUB_SHA::7') > 0 && deploy.indexOf('GITHUB_SHA::7') < deploy.indexOf('actions/upload-pages-artifact'));
});
