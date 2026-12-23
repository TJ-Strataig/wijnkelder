// Flesinhoud aanpassen: bij de wijn, per fles en in de keuzelijst.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seedUser, call } from './harness.mjs';
import * as util from '../../web/js/util.js';
import { el } from './view-fixture.mjs';

await mock.module('../../web/js/util.js', { namedExports: { ...util, el, select: (options, attrs) => el('select', attrs, options.map(([value, text]) => el('option', { value, text }))) } });
const { sizeSelect, setSize } = await import('../../web/js/bottleSize.js');

async function setup(t) {
  const env = makeEnv();
  t.after(() => env.DB.raw.close());
  const { token } = await seedUser(env);
  const send = async (path, method, body) => {
    const r = await call(worker, env, path, { method, token, body });
    assert.equal(r.status < 300, true, r.text);
    return r.json;
  };
  return { send, add: (body) => send('/api/wines', 'POST', { name: 'Testwijn', type: 'rood', volume_ml: 750, quantity: 2, bottle: { size_ml: 750, price: 12 }, ...body }) };
}
const { default: worker } = await import('../src/index.js');
const sizes = (r) => r.bottles.map((b) => b.size_ml).sort((a, b) => a - b);

test('inhoud bij de wijn aanpassen: flessen in de kelder met de oude maat gaan mee, de rest niet', async (t) => {
  const { send, add } = await setup(t);
  const { wine } = await add({ quantity: 3 });
  const r = await send(`/api/wines/${wine.id}/bottles`, 'POST', { quantity: 1, bottle: { size_ml: 375 } , size_ml: 375 });
  const standard = r.bottles.filter((b) => b.size_ml === 750);
  assert.equal(standard.length, 3);
  await send(`/api/wines/${wine.id}/bottles/${standard[0].id}/remove`, 'POST', { reason: 'consumed' });
  const after = await send(`/api/wines/${wine.id}`, 'PUT', { ...wine, volume_ml: 1500 });
  assert.equal(after.wine.volume_ml, 1500);
  assert.deepEqual(sizes(after), [375, 750, 1500, 1500]);
  assert.equal(after.bottles.find((b) => b.id === standard[0].id).size_ml, 750, 'historie blijft staan');
  // Andere velden wijzigen, zonder inhoud mee te sturen, raakt de flessen niet.
  const { volume_ml, ...rest } = after.wine;
  assert.deepEqual(sizes(await send(`/api/wines/${wine.id}`, 'PUT', { ...rest, notes: 'x' })), [375, 750, 1500, 1500]);
});

test('inhoud per fles aanpassen: de wijn volgt zodra alle flessen in de kelder die maat hebben', async (t) => {
  const { send, add } = await setup(t);
  const { wine, bottles } = await add();
  let r = await send(`/api/wines/${wine.id}/bottles/${bottles[0].id}`, 'PUT', { size_ml: 1500 });
  assert.equal(r.wine.volume_ml, 750);
  assert.deepEqual(sizes(r), [750, 1500]);
  r = await send(`/api/wines/${wine.id}/bottles/${bottles[1].id}`, 'PUT', { size_ml: 1500 });
  assert.equal(r.wine.volume_ml, 1500);
  assert.equal(r.bottles[0].price, 12);
});

test('keuzelijst: een ongebruikelijke maat blijft staan in plaats van een lege keuze', () => {
  const values = (node) => node.children.map((o) => Number(o.value));
  const node = sizeSelect(720);
  assert.equal(node.value, '720');
  assert.ok(values(node).includes(720));
  setSize(node, 1500);
  assert.equal(node.value, '1500');
  setSize(node, 720);
  assert.equal(values(node).filter((v) => v === 720).length, 1);
  assert.equal(sizeSelect(undefined).value, '750');
});
