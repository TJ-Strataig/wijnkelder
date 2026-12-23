import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { withIntegrity } from '../scripts/sw-integrity.mjs';

test('service worker isolates caches, starts from the shell without waiting for the network', async () => {
  const code = await readFile(new URL('../../web/sw.js', import.meta.url), 'utf8');
  const scope = 'https://example.test/wijnkelder/';
  const listeners = {};
  const stores = new Map([['another-app-cache', new Map()], ['wijnkelder-shell-v10', new Map()]]);
  const key = (request) => new URL(typeof request === 'string' ? request : request.url, scope).href;
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        addAll: async (urls) => { for (const url of urls) store.set(key(url), new Response('shell')); },
        put: async (request, response) => store.set(key(request), response),
        match: async (request) => store.get(key(request))?.clone(),
      };
    },
  };
  let network = async () => new Response('good');
  runInNewContext(code, { URL, Response, console, Request: function (url) { this.url = new URL(url, scope).href; }, caches, fetch: (...args) => network(...args), self: {
    location: new URL(scope), registration: { scope },
    clients: { claim: async () => {} }, skipWaiting: async () => {},
    addEventListener: (name, listener) => { listeners[name] = listener; },
  } });
  async function event(name, request) {
    const pending = [];
    let response;
    listeners[name]({ request, waitUntil: (promise) => pending.push(promise), respondWith: (promise) => { response = promise; } });
    const result = await response;
    await Promise.all(pending);
    return result;
  }
  await event('install');
  await event('activate');
  assert.ok(stores.has('another-app-cache'));
  assert.ok(!stores.has('wijnkelder-shell-v10'));
  const request = (path, mode = 'cors') => ({ method: 'GET', url: new URL(path, scope).href, mode });
  const asset = request('js/app.js');
  // Een server die nooit antwoordt, houdt de start niet op.
  network = () => new Promise(() => {});
  assert.equal(await (await event('fetch', asset)).text(), 'shell');
  assert.equal(await (await event('fetch', request('./', 'navigate'))).text(), 'shell');
  assert.equal(await (await event('fetch', request('offline-page', 'navigate'))).text(), 'shell');
  // Niet in de schil: live, en nooit bewaard (anders blijft een oud bestand hangen).
  network = async () => new Response('live');
  assert.equal(await (await event('fetch', request('icons/ander.png'))).text(), 'live');
  assert.ok(![...stores.values()].some((store) => store.has(key('icons/ander.png'))));
  // Heeft het apparaat de lokale opslag gewist, dan komt de app van de server.
  stores.clear();
  assert.equal(await (await event('fetch', asset)).text(), 'live');
  assert.equal(await event('fetch', request('/another-app/index.html')), undefined);
  assert.equal(await event('fetch', request('https://api.example.test/wines')), undefined);
  assert.equal(await event('fetch', { ...asset, method: 'POST' }), undefined);
});

test('de offline-lijst bevat elk script van de webapp en alleen bestaande bestanden', async () => {
  const web = new URL('../../web/', import.meta.url);
  const shell = (await readFile(new URL('sw.js', web), 'utf8')).match(/const SHELL = \[([\s\S]*?)\];/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1));
  const scripts = (await readdir(new URL('js/', web), { recursive: true })).filter((f) => f.endsWith('.js')).map((f) => `./js/${f.replaceAll('\\', '/')}`);
  assert.deepEqual(scripts.filter((f) => !shell.includes(f)), []);
  for (const path of shell) if (path !== './') await readFile(new URL(path.split('?')[0], web));
});

test('publicatie: elk bestand van de schil krijgt het juiste controlegetal, na het zetten van de versie', async () => {
  const web = new URL('../../web/', import.meta.url);
  const sw = await readFile(new URL('sw.js', web), 'utf8');
  const read = (file) => readFileSync(new URL(file, web));
  const out = withIntegrity(sw, read);
  const urls = [];
  const listeners = {};
  runInNewContext(out, { URL, console, Request: function (url, init) { urls.push([url, init.integrity]); }, caches: { open: async () => ({ addAll: async () => {} }) },
    self: { skipWaiting: async () => {}, addEventListener: (n, f) => { listeners[n] = f; } } });
  let done; listeners.install({ waitUntil: (p) => { done = p; } }); await done;
  assert.ok(urls.length > 50);
  const hash = (file) => `sha256-${createHash('sha256').update(read(file)).digest('base64')}`;
  for (const [url, integrity] of urls) assert.equal(integrity, hash(url === './' ? 'index.html' : url.split('?')[0]), url);
  assert.throws(() => withIntegrity(out, read), /INTEGRITY/);
  const deploy = await readFile(new URL('../../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  const at = ['GITHUB_SHA::7', 'sw-integrity.mjs', 'actions/upload-pages-artifact'].map((x) => deploy.indexOf(x));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2]);
});
