import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from './harness.mjs';
import { setGeocodeDelay, cleanPlace, countryCode, geocodeAttempts } from '../src/origin.js';

setGeocodeDelay(0);

// Nep-netwerk: Nominatim en AI-antwoorden simuleren
const realFetch = globalThis.fetch;
function mockNet({ geo = true, ai } = {}) {
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes('nominatim')) return new Response(JSON.stringify(geo ? [{ lat: '45.19', lon: '-0.75', display_name: 'Pauillac, Gironde, Frankrijk' }] : []), { headers: { 'Content-Type': 'application/json' } });
    if (u.includes('anthropic')) return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(ai) }] }), { headers: { 'Content-Type': 'application/json' } });
    throw new Error('onverwacht netwerkverzoek: ' + u);
  };
}
test.afterEach(() => { globalThis.fetch = realFetch; });

test('kaart: geocoding vult coördinaten, precisie van precies naar grof, handmatig plaatsen gevalideerd', async () => {
  const env = makeEnv(); const u = await seedUser(env);
  const w = (await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Lafite', producer: 'Château Lafite Rothschild', type: 'rood', country: 'Frankrijk', region: 'Bordeaux', appellation: 'Pauillac', quantity: 2 } })).json.wine;
  let m = await call(worker, env, '/api/map', { token: u.token });
  assert.equal(m.json.located.length, 0); assert.equal(m.json.missing.length, 1);
  mockNet({ geo: true });
  const g = await call(worker, env, '/api/map/geocode', { method: 'POST', token: u.token, body: {} });
  assert.equal(g.status, 200); assert.equal(g.json.results[0].ok, true); assert.equal(g.json.results[0].precision, 'producer'); assert.equal(g.json.remaining, 0);
  m = await call(worker, env, '/api/map', { token: u.token });
  assert.equal(m.json.located.length, 1); assert.equal(m.json.located[0].bottles, 2); assert.equal(m.json.located[0].lat, 45.19);
  // handmatig verplaatsen: bereik gecontroleerd
  assert.equal((await call(worker, env, `/api/wines/${w.id}/location`, { method: 'PUT', token: u.token, body: { latitude: 999, longitude: 0 } })).status, 400);
  assert.equal((await call(worker, env, `/api/wines/${w.id}/location`, { method: 'PUT', token: u.token, body: { latitude: 44.8, longitude: -0.6 } })).status, 200);
  m = await call(worker, env, '/api/map', { token: u.token });
  assert.equal(m.json.located[0].precision, 'manual');
  // zonder login niets
  assert.equal((await call(worker, env, '/api/map')).status, 401);
  assert.equal((await call(worker, env, '/api/producers')).status, 401);
});

test('wijnhuizen: lijst, profiel via AI wordt gesaneerd en gekoppeld, notities alleen voor ingelogden', async () => {
  const env = makeEnv(); const u = await seedUser(env);
  const key = 'sk-ant-api03-' + 'A'.repeat(40);
  await call(worker, env, '/api/ai/settings', { method: 'PUT', token: u.token, body: { provider: 'anthropic', model: 'claude-sonnet-4-5', api_key: key } });
  await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Rood', producer: 'Domaine Test', type: 'rood', country: 'Frankrijk', region: 'Bourgogne', quantity: 1 } });
  await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Wit', producer: 'domaine test', type: 'wit', country: 'Frankrijk', region: 'Bourgogne', quantity: 3 } });
  const list = await call(worker, env, '/api/producers', { token: u.token });
  assert.equal(list.status, 200);
  assert.ok(list.json.producers.length >= 1);
  mockNet({ geo: true, ai: { description: 'Een familiedomein in Bourgogne.', founded: '1850', owner: 'Familie Test', winemaker: 'Jan Test', hectares: 12, philosophy: 'biologisch', signature_wines: ['Grand Cru', 'javascript:alert(1)'], website: 'javascript:alert(1)', address: 'Beaune', latitude: 47.02, longitude: 4.84, country: 'Frankrijk', region: 'Bourgogne', confidence: 0.9 } });
  const prof = await call(worker, env, '/api/producers/profile', { method: 'POST', token: u.token, body: { name: 'Domaine Test' } });
  assert.equal(prof.status, 200);
  assert.equal(prof.json.profile.website, null, 'javascript:-website moet weggegooid worden');
  assert.equal(prof.json.profile.latitude, 47.02);
  assert.equal(prof.json.profile.signature_wines.length, 2); // tekst, geen link — mag blijven
  const get = await call(worker, env, '/api/producers/by-name?name=Domaine%20Test', { token: u.token });
  assert.equal(get.json.wines.length, 2, 'beide wijnen (ook met andere hoofdletters) horen bij dit wijnhuis');
  // wijnen zonder coördinaten kregen die van het wijnhuis
  const m = await call(worker, env, '/api/map', { token: u.token });
  assert.equal(m.json.located.length, 2);
  // notities
  const pid = prof.json.profile.id;
  assert.equal((await call(worker, env, `/api/producers/${pid}`, { method: 'PATCH', token: u.token, body: { notes: 'Bezocht in 2024', website: 'http://onveilig' } })).status, 200);
  const again = await call(worker, env, '/api/producers/by-name?name=Domaine%20Test', { token: u.token });
  assert.equal(again.json.profile.notes, 'Bezocht in 2024');
  assert.equal(again.json.profile.website, null);
  // export bevat producenten
  const ex = await call(worker, env, '/api/export.json', { token: u.token });
  assert.equal(ex.json.producers.length, 1);
});

test('kaart: AI-tekst wordt een zoekbare plaatsnaam, gezocht binnen het land', () => {
  assert.equal(cleanPlace("Piemonte (Monferrato, Montegrosso d'Asti)"), 'Piemonte');
  assert.equal(cleanPlace("Pays d'Oc IGP (Indication Géographique Protégée)"), "Pays d'Oc");
  assert.equal(cleanPlace('Chassagne-Montrachet 1er Cru AOC – Clos Saint-Jean'), 'Chassagne-Montrachet');
  assert.equal(cleanPlace('Médoc AOC – Cru Bourgeois'), 'Médoc');
  assert.equal(cleanPlace('Deutscher Qualitätswein Rheinhessen (biologisch, DE-ÖKO-022)'), 'Rheinhessen');
  assert.equal(cleanPlace('Qualitätswein aus Österreich (Niederösterreich), biologisch'), null);
  assert.equal(cleanPlace('Estate Wine of Origin Stellenbosch (WO Stellenbosch)'), 'Stellenbosch');
  assert.equal(cleanPlace("Barbera d'Asti DOCG Superiore"), "Barbera d'Asti");
  assert.equal(cleanPlace('Vinho Verde DOC'), 'Vinho Verde');
  assert.equal(cleanPlace('Vinho do Porto'), 'Vinho do Porto', 'kleine letters "do" is geen classificatie');
  assert.equal(cleanPlace('Douro DOC (Denominação de Origem Controlada)'), 'Douro');
  assert.equal(cleanPlace('IGP Comté Tolosan'), 'Comté Tolosan');
  assert.equal(cleanPlace('Garzón (departement Maldonado)'), 'Garzón');
  assert.equal(countryCode('Italië'), 'it'); assert.equal(countryCode('Zuid-Afrika'), 'za'); assert.equal(countryCode('Oostenrijk'), 'at'); assert.equal(countryCode('Atlantis'), null);
  const a = geocodeAttempts({ producer: 'Tenuta La Graziosa (Bianco Roberto)', appellation: "Barbera d'Asti DOCG", region: "Piemonte (Monferrato, Montegrosso d'Asti)", country: 'Italië' });
  assert.deepEqual(a.map((x) => [x.precision, x.q, x.cc]), [
    ['producer', "Tenuta La Graziosa, Barbera d'Asti", 'it'], ['appellation', "Barbera d'Asti, Piemonte", 'it'], ['region', 'Piemonte', 'it'], ['country', 'Italië', 'it'],
  ]);
  // onbekend land: de landnaam gaat mee in de zoekvraag; dubbele vragen vallen weg
  const b = geocodeAttempts({ producer: null, appellation: 'Atlantis', region: 'Atlantis', country: 'Atlantis' });
  assert.deepEqual(b.map((x) => [x.precision, x.q, x.cc]), [['appellation', 'Atlantis, Atlantis', null], ['country', 'Atlantis', null]]);
});

test('kaart: niet-gevonden wijnen blokkeren de rij niet; een weigering van de kaartdienst markeert niets', async () => {
  const env = makeEnv(); const u = await seedUser(env);
  const add = async (name, extra) => (await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name, type: 'rood', quantity: 1, ...extra } })).json.wine;
  const lost = [];
  for (let i = 0; i < 3; i++) lost.push(await add(`Onvindbaar ${i}`, { country: 'Atlantis', region: `Nergens ${i}` }));
  const found = await add('Vindbaar', { country: 'Frankrijk', region: 'Bourgogne' });
  // vaste volgorde van toevoegen (in de test vallen ze anders in dezelfde seconde)
  for (const [i, w] of [...lost, found].entries()) await env.DB.prepare('UPDATE wines SET created_at = ? WHERE id = ?').bind(`2026-01-0${i + 1} 10:00:00`, w.id).run();
  const queries = [];
  let mode = 'ok';
  globalThis.fetch = async (url) => {
    const u2 = new URL(String(url));
    queries.push({ q: u2.searchParams.get('q'), cc: u2.searchParams.get('countrycodes') });
    if (mode === 'blocked') return new Response('Too Many Requests', { status: 429 });
    const hit = u2.searchParams.get('countrycodes') === 'fr';
    return new Response(JSON.stringify(hit ? [{ lat: '47.0', lon: '4.8', display_name: 'Bourgogne, Frankrijk' }] : []), { headers: { 'Content-Type': 'application/json' } });
  };
  // eerste ronde: de drie onvindbare wijnen (oudste eerst) → gemarkeerd als niet gevonden
  let g = await call(worker, env, '/api/map/geocode', { method: 'POST', token: u.token, body: {} });
  assert.equal(g.status, 200);
  assert.deepEqual(g.json.results.map((r) => r.ok), [false, false, false]);
  assert.equal(g.json.remaining, 1, 'alleen de vindbare wijn staat nog open');
  // tweede ronde pakt de volgende wijn in plaats van opnieuw dezelfde drie
  g = await call(worker, env, '/api/map/geocode', { method: 'POST', token: u.token, body: {} });
  assert.deepEqual(g.json.results.map((r) => [r.wine_id, r.ok, r.precision]), [[found.id, true, 'region']]);
  assert.equal(g.json.remaining, 0);
  assert.ok(queries.some((q) => q.q === 'Bourgogne' && q.cc === 'fr'), 'binnen het land gezocht, zonder landnaam in de tekst');
  const m = await call(worker, env, '/api/map', { token: u.token });
  assert.equal(m.json.located.length, 1);
  assert.deepEqual(m.json.missing.map((w) => w.unfound), [true, true, true]);
  // herkomst wijzigen → markering vervalt, de wijn staat weer open
  const w0 = (await call(worker, env, `/api/wines/${lost[0].id}`, { token: u.token })).json.wine;
  assert.equal((await call(worker, env, `/api/wines/${lost[0].id}`, { method: 'PUT', token: u.token, body: { ...w0, country: 'Frankrijk' } })).status, 200);
  g = await call(worker, env, '/api/map/geocode', { method: 'POST', token: u.token, body: {} });
  assert.equal(g.json.results.length, 1); assert.equal(g.json.results[0].wine_id, lost[0].id); assert.equal(g.json.results[0].ok, true);
  // kaartdienst weigert: stoppen, niets als "niet gevonden" markeren
  const w1 = (await call(worker, env, `/api/wines/${lost[1].id}`, { token: u.token })).json.wine;
  await call(worker, env, `/api/wines/${lost[1].id}`, { method: 'PUT', token: u.token, body: { ...w1, country: 'Frankrijk' } });
  mode = 'blocked';
  g = await call(worker, env, '/api/map/geocode', { method: 'POST', token: u.token, body: {} });
  assert.equal(g.status, 200);
  assert.equal(g.json.unavailable, true);
  assert.deepEqual(g.json.results, []);
  assert.equal(g.json.remaining, 1, 'de wijn blijft openstaan voor een volgende poging');
  const after = await call(worker, env, '/api/map', { token: u.token });
  assert.equal(after.json.missing.find((w) => w.id === lost[1].id).unfound, false);
});

test('kaart: herkomst wijzigen wist de oude speld, ander veld of handmatige plaatsing niet', async () => {
  const env = makeEnv(); const u = await seedUser(env);
  mockNet({ geo: true });
  const w = (await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: 'Lafite', producer: 'Château Lafite Rothschild', type: 'rood', country: 'Frankrijk', region: 'Bordeaux', quantity: 1 } })).json.wine;
  await call(worker, env, '/api/map/geocode', { method: 'POST', token: u.token, body: {} });
  const get = async () => (await call(worker, env, `/api/wines/${w.id}`, { token: u.token })).json.wine;
  let cur = await get();
  assert.equal(cur.latitude, 45.19);
  await call(worker, env, `/api/wines/${w.id}`, { method: 'PUT', token: u.token, body: { ...cur, notes: 'lekker' } });
  cur = await get();
  assert.equal(cur.latitude, 45.19, 'andere velden laten de speld staan');
  await call(worker, env, `/api/wines/${w.id}`, { method: 'PUT', token: u.token, body: { ...cur, region: 'Bourgogne' } });
  cur = await get();
  assert.equal(cur.latitude, null); assert.equal(cur.geo_precision, null);
  await call(worker, env, `/api/wines/${w.id}/location`, { method: 'PUT', token: u.token, body: { latitude: 47, longitude: 4.8 } });
  cur = await get();
  await call(worker, env, `/api/wines/${w.id}`, { method: 'PUT', token: u.token, body: { ...cur, country: 'Frankrijk ' } });
  cur = await get();
  assert.equal(cur.latitude, 47, 'handmatig geplaatst blijft staan');
});

test('kaart: tussen verzoeken aan de kaartdienst zit minstens de ingestelde pauze', async () => {
  const env = makeEnv(); const u = await seedUser(env);
  for (const region of ['Nergens A', 'Nergens B']) await call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name: region, type: 'rood', quantity: 1, country: 'Atlantis', region } });
  const at = [];
  globalThis.fetch = async () => { at.push(Date.now()); return new Response('[]', { headers: { 'Content-Type': 'application/json' } }); };
  setGeocodeDelay(40);
  try {
    await call(worker, env, '/api/map/geocode', { method: 'POST', token: u.token, body: {} });
  } finally { setGeocodeDelay(0); }
  assert.ok(at.length >= 4, `verwacht meerdere verzoeken, kreeg ${at.length}`);
  for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= 35, `pauze ${at[i] - at[i - 1]} ms`);
});
