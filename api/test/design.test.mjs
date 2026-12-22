import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const web = (path) => readFileSync(new URL(`../../web/${path}`, import.meta.url), 'utf8');

test('Galerij is het enige ontwerp: vast op <body>, zonder keuzeknop, met licht en donker', () => {
  const html = web('index.html');
  assert.match(html, /<body class="design-gallery">/);
  assert.doesNotMatch(html, /design-toggle/);
  assert.match(html, /id="theme-toggle"/);
  const css = web('css/app.css');
  assert.doesNotMatch(css, /design-(modern|classic)/);
  assert.match(css, /^body\.design-gallery \{/m);
  assert.match(css, /^\[data-theme="dark"\] body\.design-gallery \{/m);
});
