import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { el, clear, button } from './view-fixture.mjs';

const notices = [];
const calls = [];
let response;
await mock.module('../../web/js/util.js', { namedExports: { el, clear, toast: (...args) => notices.push(args) } });
await mock.module('../../web/js/api.js', { namedExports: {
  session: { user: { name: 'Tije' } },
  api: { post: async (path, payload) => { calls.push({ path, payload }); return response(path, payload); } },
} });
const confirm = { challengeId: 'c1', response: { id: 'passkey' } };
let confirmPasskey;
await mock.module('../../web/js/auth.js', { namedExports: { confirmPasskey: () => confirmPasskey() } });
const { render } = await import('../../web/js/views/connect.js');
const flush = () => new Promise((resolve) => setImmediate(resolve));
const REDIRECT = 'https://wijnnotities.pages.dev/#/wijnkelder-koppeling';
const query = (over = {}) => new URLSearchParams({ client: 'wijnnotities', redirect_uri: REDIRECT, state: 'state-1234567890abcdef', code_challenge: 'c'.repeat(43), code_challenge_method: 'S256', ...over });

let navigated;
beforeEach(() => {
  notices.length = 0; calls.length = 0; navigated = null;
  globalThis.location = { href: 'https://tj-strataig.github.io/wijnkelder/#/koppelen' };
  confirmPasskey = async () => confirm;
  response = async () => ({ redirect_url: `${REDIRECT}?code=x&state=state-1234567890abcdef` });
});

test('koppelpagina: toont wat er gedeeld wordt en stuurt na toestemming terug', async () => {
  const main = el('main');
  await render(main, { query: query(), navigate: (p) => { navigated = p; } });
  assert.match(main.textContent, /Wijnnotities wil koppelen/);
  assert.match(main.textContent, /ingelogd als Tije/);
  assert.match(main.textContent, /Aankoopprijzen/);
  assert.match(main.textContent, /wijnnotities\.pages\.dev/);
  await button(main, 'Wijnnotities toestaan').click();
  await flush();
  assert.deepEqual(calls, [{ path: '/api/links/authorize', payload: { client: 'wijnnotities', redirect_uri: REDIRECT, state: 'state-1234567890abcdef', code_challenge: 'c'.repeat(43), code_challenge_method: 'S256', confirm } }]);
  assert.equal(location.href, `${REDIRECT}?code=x&state=state-1234567890abcdef`);
});

test('koppelpagina: weigeren en ongeldige links sturen nergens heen', async () => {
  let main = el('main');
  await render(main, { query: query(), navigate: (p) => { navigated = p; } });
  button(main, 'Niet koppelen').click();
  assert.equal(navigated, '/kelder'); assert.equal(calls.length, 0);

  for (const bad of [{ client: 'andere-app' }, { redirect_uri: 'geen-url' }, { state: 'a b' }, { code_challenge: '' }]) {
    main = el('main');
    await render(main, { query: query(bad), navigate: () => {} });
    assert.match(main.textContent, /onvolledig of ongeldig/);
    assert.equal(main.textContent.includes('toestaan'), false);
  }
  // Fout van de server: knop weer bruikbaar, geen doorsturen.
  response = async () => { throw new Error('Ongeldig terugkeeradres.'); };
  main = el('main');
  await render(main, { query: query(), navigate: () => {} });
  const allow = button(main, 'Wijnnotities toestaan');
  await allow.click();
  await flush();
  assert.equal(location.href, 'https://tj-strataig.github.io/wijnkelder/#/koppelen');
  assert.deepEqual(notices.at(-1), ['Ongeldig terugkeeradres.', 'error']);
  assert.equal(allow.disabled, false);
});
