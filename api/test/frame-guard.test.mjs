import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const code = await readFile(new URL('../../web/js/frame-guard.js', import.meta.url), 'utf8');

function run({ framed, topThrows = false, navigationBlocked = false }) {
  const classes = new Set();
  const replaced = [];
  const self = {};
  const top = framed ? {
    get location() {
      if (navigationBlocked) throw new Error('SecurityError');
      return { replace: (u) => replaced.push(u) };
    },
  } : self;
  const window = { self, location: { href: 'https://tj-strataig.github.io/wijnkelder/#/koppelen' } };
  Object.defineProperty(window, 'top', { get() { if (topThrows) throw new Error('SecurityError'); return top; } });
  self.self = self;
  runInNewContext(code, { window, document: { documentElement: { classList: { add: (c) => classes.add(c) } } } });
  return { classes, replaced };
}

test('frame-guard: gewoon geopend doet niets', () => {
  const r = run({ framed: false });
  assert.equal(r.classes.size, 0);
  assert.equal(r.replaced.length, 0);
});

test('frame-guard: in een frame verbergen en als hoofdvenster openen', () => {
  const r = run({ framed: true });
  assert.deepEqual([...r.classes], ['framed']);
  assert.deepEqual(r.replaced, ['https://tj-strataig.github.io/wijnkelder/#/koppelen']);
});

test('frame-guard: verborgen ook als navigeren of top lezen niet mag', () => {
  assert.deepEqual([...run({ framed: true, navigationBlocked: true }).classes], ['framed']);
  assert.deepEqual([...run({ framed: true, topThrows: true }).classes], ['framed']);
});

test('frame-guard: geladen vóór de stylesheet en de app, met CSS die alles verbergt', async () => {
  const html = await readFile(new URL('../../web/index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../../web/css/app.css', import.meta.url), 'utf8');
  const guard = html.indexOf('<script src="js/frame-guard.js"></script>');
  assert.ok(guard > 0, 'frame-guard.js staat in index.html');
  assert.ok(guard < html.indexOf('css/app.css') && guard < html.indexOf('js/app.js'), 'frame-guard.js draait als eerste');
  assert.doesNotMatch(html.slice(guard - 30, guard + 60), /type="module"|defer|async/);
  assert.match(css, /html\.framed, html\.framed body \{ display: none !important;/);
});
