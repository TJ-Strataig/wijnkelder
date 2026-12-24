// Zet bij publicatie de SHA-256 van elk bestand uit SHELL in web/sw.js (INTEGRITY). Alleen via deploy.yml, vlak voor het
// uploaden; in de repository blijft de lijst leeg. Als laatste draaien: daarna mag geen webbestand meer wijzigen.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function withIntegrity(sw, read) {
  const shell = [...sw.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const hashes = Object.fromEntries(shell.map((url) => {
    const file = url === './' ? './index.html' : url.split('?')[0];
    return [url, `sha256-${createHash('sha256').update(read(file)).digest('base64')}`];
  }));
  const empty = 'const INTEGRITY = {};';
  if (!sw.includes(empty)) throw new Error('INTEGRITY ontbreekt of is al gevuld in web/sw.js.');
  return sw.replace(empty, () => `const INTEGRITY = ${JSON.stringify(hashes)};`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const web = new URL('../../web/', import.meta.url);
  const target = new URL('sw.js', web);
  writeFileSync(target, withIntegrity(readFileSync(target, 'utf8'), (file) => readFileSync(new URL(file, web))));
}
