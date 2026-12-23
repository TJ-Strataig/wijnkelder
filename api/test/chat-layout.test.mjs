import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../../web/css/app.css', import.meta.url), 'utf8');

test('iPhone-app: de pagina is minstens schermhoog, zodat het onderste menu niet omhoog schuift', () => {
  assert.match(css, /@media \(display-mode: standalone\) \{\s*html \{ min-height: min\(100lvh, calc\(100% \+ env\(safe-area-inset-top\)\)\); \}/);
});
