// Locatie per fles: keuzelijst uit Rekken & vakken, opslaan per fles en tonen bij de wijn.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seedUser, call } from './harness.mjs';
import * as util from '../../web/js/util.js';
import { el } from './view-fixture.mjs';

let places = { locations: [], racks: [], slots: [] }, failing = false;
await mock.module('../../web/js/util.js', { namedExports: { ...util, el, input: (attrs) => el('input', attrs) } });
await mock.module('../../web/js/api.js', { namedExports: { api: { get: async () => { if (failing) throw new Error('offline'); return places; } } } });
const { placeOptions, placePicker, invalidatePlaces } = await import('../../web/js/cellarPlace.js');
const { default: worker } = await import('../src/index.js');

const BUILT = {
  locations: [{ id: 'l2', name: 'Klimaatkast' }, { id: 'l1', name: 'Kelder' }],
  racks: [{ id: 'r1', location_id: 'l1', name: 'Rek A' }, { id: 'r2', location_id: 'l1', name: 'Rek B' }],
  slots: [{ id: 's10', rack_id: 'r1', name: 'A10' }, { id: 's2', rack_id: 'r1', name: 'A2' }],
};
async function picker(current, data = BUILT) {
  places = data; invalidatePlaces();
  const p = placePicker(current); await p.ready;
  const holder = p.node.children[1];
  return { ...p, control: holder.children[0], hint: p.node.children[2] };
}
const labels = (select) => select.children.map((o) => o.textContent);

test('keuzelijst: vakken in natuurlijke volgorde, en een rek of locatie zonder onderdelen als geheel', () => {
  assert.deepEqual(placeOptions(BUILT).map((o) => [o.label, o.slot_id, o.location]), [
    ['Kelder › Rek A › A2', 's2', null], ['Kelder › Rek A › A10', 's10', null],
    ['Kelder › Rek B', null, 'Kelder › Rek B'], ['Klimaatkast', null, 'Klimaatkast'],
  ]);
});

test('keuzelijst: huidige plek staat gekozen, oude vrije tekst blijft staan tot je iets kiest', async () => {
  const slot = await picker({ slot_id: 's10', location: 'oude tekst' });
  assert.deepEqual(slot.values(), { slot_id: 's10', location: null });
  const old = await picker({ location: 'Onder de trap' });
  assert.equal(labels(old.control).at(-1), 'Onder de trap');
  assert.deepEqual(old.values(), { slot_id: null, location: 'Onder de trap' });
  old.control.value = '1';
  assert.deepEqual(old.values(), { slot_id: 's2', location: null });
  old.control.value = '0';
  assert.deepEqual(old.values(), { slot_id: null, location: null });
  assert.deepEqual((await picker({ location: 'Klimaatkast' })).values(), { slot_id: null, location: 'Klimaatkast' });
});

test('keuzelijst: niets opgebouwd geeft een tekstveld, en laden mislukt wist de plek niet', async () => {
  const empty = await picker({ location: 'Schuur' }, { locations: [], racks: [], slots: [] });
  assert.equal(empty.control.tag, 'input');
  assert.equal(empty.hint.hidden, false);
  assert.deepEqual(empty.values(), { slot_id: null, location: 'Schuur' });
  failing = true;
  const offline = await picker({ slot_id: 's2', place: 'Kelder › Rek A › A2' });
  failing = false;
  assert.deepEqual(offline.values(), { slot_id: 's2', location: null });
  assert.equal(labels(offline.control).at(-1), 'Kelder › Rek A › A2');
});

test('flessen van één wijn op verschillende plekken; wijn en kelderlijst tonen de plek', async (t) => {
  const env = makeEnv();
  t.after(() => env.DB.raw.close());
  const { token } = await seedUser(env);
  const send = async (path, method = 'GET', body) => { const r = await call(worker, env, path, { method, token, body }); assert.ok(r.status < 300, r.text); return r.json ?? r.text; };
  const loc = await send('/api/locations', 'POST', { name: 'Kelder' });
  const rack = await send(`/api/locations/${loc.id}/racks`, 'POST', { name: 'Rek A' });
  const a1 = await send(`/api/racks/${rack.id}/slots`, 'POST', { name: 'A1' }), a2 = await send(`/api/racks/${rack.id}/slots`, 'POST', { name: 'A2' });
  const { wine, bottles } = await send('/api/wines', 'POST', { name: 'Testwijn', type: 'rood', quantity: 3, bottle: { slot_id: a1.id, location: null } });
  assert.deepEqual(bottles.map((b) => b.place), Array(3).fill('Kelder › Rek A › A1'));
  const put = (n, body) => send(`/api/wines/${wine.id}/bottles/${bottles[n].id}`, 'PUT', body);
  let r = await put(0, { slot_id: a2.id, location: null });
  assert.equal(r.bottles.find((b) => b.id === bottles[0].id).place, 'Kelder › Rek A › A2');
  assert.deepEqual(r.wine.locations.split(',').sort(), ['Kelder › Rek A › A1', 'Kelder › Rek A › A2']);
  assert.equal((await put(0, { price: 9 })).bottles.find((b) => b.id === bottles[0].id).slot_id, a2.id, 'andere velden wijzigen laat de plek staan');
  // Gedronken flessen blijven buiten "ook de andere flessen".
  await send(`/api/wines/${wine.id}/bottles/${bottles[2].id}/remove`, 'POST', { reason: 'consumed' });
  r = await put(0, { slot_id: a2.id, location: null, place_all: true });
  assert.equal(r.wine.locations, 'Kelder › Rek A › A2');
  assert.equal(r.bottles.find((b) => b.id === bottles[2].id).slot_id, a1.id);
  // Nieuwe naam van het vak werkt meteen door.
  await send(`/api/slots/${a2.id}`, 'PUT', { name: 'Boven' });
  assert.equal((await send('/api/wines')).wines[0].locations, 'Kelder › Rek A › Boven');
  // Direct naar de historie: geen plek in de kelder.
  r = await send('/api/wines', 'POST', { name: 'Uit eten', type: 'wit', quantity: 1, bottle: { slot_id: a1.id }, consumed: { reason: 'consumed' } });
  assert.equal(r.bottles[0].slot_id, null);
});
