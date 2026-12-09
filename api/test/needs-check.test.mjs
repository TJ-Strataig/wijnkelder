import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';

const base = { name: 'Rioja Reserva', producer: 'Muga', type: 'rood', vintage: 2019 };

// Eerst zonder kolom: de controle op de kolom wordt pas onthouden als hij bestaat.
test('te controleren: zonder migratie 0012 werkt gewone invoer en geeft snelle invoer een duidelijke melding', async () => {
  const env = makeEnv(); const u = await seedUser(env);
  env.DB.raw.exec('ALTER TABLE wines DROP COLUMN needs_check');
  const plain = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { ...base, quantity: 1 } });
  assert.equal(plain.status, 200);
  assert.equal(plain.json.wine.needs_check, false);
  const quick = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { ...base, name: 'Gran Reserva', quantity: 1, needs_check: true } });
  assert.equal(quick.status, 503);
  assert.match(quick.json.error, /migratie 0012/);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM wines WHERE name = 'Gran Reserva'").first()).n, 0, 'niets half opgeslagen');
  const chk = await call(worker, env, `/api/wines/${plain.json.wine.id}/check`, { method: 'POST', token: u.token, body: {} });
  assert.equal(chk.status, 503);
});

test('te controleren: snelle invoer zet het label, bijboeken markeert de bestaande wijn, Gecontroleerd haalt het weg', async () => {
  const env = makeEnv(); const u = await seedUser(env);
  const quick = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { ...base, quantity: 3, bottle: { purchase_place: 'Gall & Gall' }, needs_check: true } });
  assert.equal(quick.status, 200);
  assert.equal(quick.json.wine.needs_check, true);
  assert.equal(quick.json.wine.bottles_in_cellar, 3);
  const list = await call(worker, env, '/api/wines', { token: u.token });
  assert.equal(list.json.wines.find((w) => w.id === quick.json.wine.id).needs_check, true);

  // Gecontroleerd → label weg, en in het activiteitenlog
  const ok = await call(worker, env, `/api/wines/${quick.json.wine.id}/check`, { method: 'POST', token: u.token, body: { checked: true } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.wine.needs_check, false);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM activity WHERE action = 'wine.checked'").first()).n, 1);

  // Dezelfde wijn nog eens snel ingevoerd: 409 met duplicaat, daarna bijboeken met label → bestaande wijn weer te controleren
  const dup = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { ...base, quantity: 2, needs_check: true } });
  assert.equal(dup.status, 409);
  const merged = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { ...base, quantity: 2, needs_check: true, merge_into: dup.json.duplicate.id } });
  assert.equal(merged.status, 200);
  assert.equal(merged.json.wine.id, quick.json.wine.id);
  assert.equal(merged.json.wine.bottles_in_cellar, 5);
  assert.equal(merged.json.wine.needs_check, true);

  // Gewone invoer en gewoon bijboeken laten het label ongemoeid
  await call(worker, env, `/api/wines/${quick.json.wine.id}/check`, { method: 'POST', token: u.token, body: {} });
  const add = await call(worker, env, `/api/wines/${quick.json.wine.id}/bottles`, { method: 'POST', token: u.token, body: { quantity: 1 } });
  assert.equal(add.json.wine.needs_check, false);
  const normal = await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { ...base, name: 'Prado Enea', quantity: 1 } });
  assert.equal(normal.json.wine.needs_check, false);

  // Handmatig weer op "te controleren" zetten kan ook; onbekende wijn → 404; zonder sessie → 401
  const again = await call(worker, env, `/api/wines/${normal.json.wine.id}/check`, { method: 'POST', token: u.token, body: { checked: false } });
  assert.equal(again.json.wine.needs_check, true);
  assert.equal((await call(worker, env, '/api/wines/bestaat-niet/check', { method: 'POST', token: u.token, body: {} })).status, 404);
  assert.equal((await call(worker, env, `/api/wines/${normal.json.wine.id}/check`, { method: 'POST', body: {} })).status, 401);
});

test('te controleren: kolom staat in schema en in migratie 0012', async () => {
  const [schema, migration] = await Promise.all([
    readFile(new URL('../schema.sql', import.meta.url), 'utf8'),
    readFile(new URL('../migrations/0012_te_controleren.sql', import.meta.url), 'utf8'),
  ]);
  assert.match(schema, /needs_check\s+INTEGER NOT NULL DEFAULT 0/);
  assert.match(migration, /ALTER TABLE wines ADD COLUMN needs_check INTEGER NOT NULL DEFAULT 0/);
});
