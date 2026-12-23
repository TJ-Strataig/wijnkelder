// Schuivende tabbladbalk: pijlen alleen aan de kant waar nog onderdelen buiten beeld staan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Element } from './view-fixture.mjs';

globalThis.document ??= {};
document.createElement = (tag) => new Element(tag);
globalThis.Node ??= Element;
const { scrollHint } = await import('../../web/js/tabs.js');

test('pijlen volgen de schuifstand en het actieve onderdeel komt in beeld', () => {
  let resized;
  globalThis.ResizeObserver = class { constructor(fn) { resized = fn; } observe() {} };
  const listeners = {};
  const nodes = [];
  const item = (active, offsetLeft) => ({ offsetLeft, offsetWidth: 100, classList: { contains: () => active }, contains: () => false });
  const bar = {
    children: [item(false, 0), item(true, 250), item(false, 500)], scrollLeft: 0, scrollWidth: 600, clientWidth: 300,
    prepend: (n) => nodes.unshift(n), append: (n) => nodes.push(n),
    addEventListener: (name, fn) => { listeners[name] = fn; },
  };
  scrollHint(bar);
  const shown = () => nodes.map((n) => / on\b/.test(` ${n.className ?? ''} ${n.attrs.class ?? ''}`));
  resized();
  assert.equal(bar.scrollLeft, 150);
  assert.deepEqual(shown(), [true, true]);
  bar.scrollLeft = 0; listeners.scroll();
  assert.deepEqual(shown(), [false, true]);
  bar.scrollLeft = 300; listeners.scroll();
  assert.deepEqual(shown(), [true, false]);
  bar.scrollLeft = 0; bar.clientWidth = 600; resized();
  assert.deepEqual(shown(), [false, false]);
});
