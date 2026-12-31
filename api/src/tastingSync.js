// Proefnotities uit Wijnnotities in de wijnkelder.
//
// Wijnnotities stuurt (met de koppelsleutel van het lid, zie links.js) steeds de volledige lijst van de
// niet-privé notities van dat lid bij kelderwijnen: na elke wijziging en één keer per dag. De wijnkelder werkt
// daarmee de eigen kopie bij (source = 'wijnnotities'): nieuwe notities erbij, gewijzigde bijwerken, ongewijzigde
// overslaan en notities die in Wijnnotities zijn verwijderd (of privé gemaakt) weghalen. Een notitie hoort altijd bij
// het lid van de sleutel; een andere persoon kan via deze route nooit een notitie krijgen.
//
// Daarna koppelt de wijnkelder elke notitie zonder fles aan een gedronken fles van dezelfde wijn (afgeboekt binnen
// 3 dagen van de proefdatum). Zo staat de notitie in de historie bij die fles. Proeven twee leden dezelfde fles,
// dan komen beide notities bij die ene fles.
import { HttpError, json, readJson, uuid, logActivity } from './util.js';

export const SOURCE = 'wijnnotities';
const MAX_NOTES = 2000;
const MAX_BODY = 4_000_000;
const MATCH_DAYS = 3;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const WINE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Meerkeuzevelden van het proefformulier in Wijnnotities (vrije tekst, maar kort).
const LEVELS = ['clarity', 'color_intensity', 'color_hue', 'nose_condition', 'nose_intensity', 'oak', 'development',
  'sweetness_level', 'acidity_level', 'alcohol_level', 'tannin_level', 'mouthfeel', 'body_level', 'flavor_intensity',
  'finish_level', 'quality'];

const txt = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const list = (v, maxItems = 30, max = 40) => (Array.isArray(v) ? [...new Set(v.map((x) => txt(x, max)).filter(Boolean))].slice(0, maxItems) : []);
const join = (parts, sep = ', ') => parts.filter(Boolean).join(sep) || null;
const validDate = (v) => typeof v === 'string' && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const msToSql = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

// D1 (gratis abonnement): maximaal 50 losse queries per aanroep, waarbij een batch als één telt, en maximaal 100
// parameters per query. Daarom: lijsten met json_each in één parameter opvragen en alle wijzigingen in één batch.
function chunks(arr, size = 90) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** Notitie uit Wijnnotities → rij voor tasting_notes (tekstvelden zo opgebouwd dat ook de Sommelier en Claude ze kunnen lezen). */
export function tastingFromNote(n) {
  const d = {};
  for (const k of LEVELS) { const v = txt(n[k], 60); if (v) d[k] = v; }
  const noseAromas = list(n.nose_aromas);
  const palateAromas = list(n.palate_aromas);
  const together = list(n.together, 20, 80);
  if (noseAromas.length) d.nose_aromas = noseAromas;
  if (palateAromas.length) d.palate_aromas = palateAromas;
  if (together.length) d.together = together;

  const stars = Number(n.rating);
  const rating = n.rating !== null && n.rating !== undefined && Number.isFinite(stars) && stars > 0 && stars <= 5 ? Math.round(stars * 20) : null;
  const created = Number.isFinite(Number(n.created_at)) && Number(n.created_at) > 0 ? Number(n.created_at) : null;
  const tastedAt = validDate(n.tasted_on) ? n.tasted_on : (created ? new Date(created).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));
  const conclusion = join([d.quality ? `Oordeel: ${d.quality}.` : null, txt(n.conclusion_note, 2000)], ' ');

  return {
    external_id: n.id,
    wine_id: n.cellar_wine_id,
    tasted_at: tastedAt,
    rating,
    appearance: join([join([d.clarity, d.color_intensity ? `intensiteit ${d.color_intensity}` : null, d.color_hue]), txt(n.color_note, 1000)], '. '),
    nose: join([
      join([d.nose_condition, d.nose_intensity ? `intensiteit ${d.nose_intensity}` : null, d.development, d.oak && d.oak !== 'geen' ? d.oak : null]),
      noseAromas.length ? `Aroma's: ${noseAromas.join(', ')}` : null, txt(n.nose_note, 1000)], '. '),
    palate: join([
      join([d.sweetness_level, d.acidity_level ? `zuur ${d.acidity_level}` : null, d.tannin_level ? `tannine ${d.tannin_level}` : null,
        d.alcohol_level ? `alcohol ${d.alcohol_level}` : null, d.body_level ? `body ${d.body_level}` : null, d.mouthfeel,
        d.flavor_intensity ? `smaakintensiteit ${d.flavor_intensity}` : null]),
      palateAromas.length ? `Aroma's: ${palateAromas.join(', ')}` : null, txt(n.palate_note, 1000)], '. '),
    finish: d.finish_level || null,
    notes: join([txt(n.text, 4000), conclusion], '\n\n'),
    occasion: txt(n.occasion, 200),
    paired_with: txt(n.food_pairing, 300),
    would_buy_again: n.buy_again === true || n.buy_again === 1 ? 1 : n.buy_again === false || n.buy_again === 0 ? 0 : null,
    details: Object.keys(d).length ? JSON.stringify(d) : null,
    external_updated_at: Number.isFinite(Number(n.updated_at)) ? Math.trunc(Number(n.updated_at)) : 0,
    created_at: created ? msToSql(created) : null,
  };
}

const CONTENT_COLS = ['wine_id', 'tasted_at', 'rating', 'appearance', 'nose', 'palate', 'finish', 'notes', 'occasion', 'paired_with', 'would_buy_again', 'details', 'external_updated_at'];

// Grote lijsten komen in één stroom met genummerde regels. Bewaar geen tussenstand
// in de database. Bij afbreken, dubbele regels of een onjuist totaal blijft alles staan.
async function readSnapshot(req) {
  const invalid = () => new HttpError(400, 'Onvolledige lijst proefnotities.');
  if (!req.body) throw invalid();
  const reader = req.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const tastings = [], ids = new Set();
  let bytes = 0, pending = '', revision, count;
  function accept(line) {
    const row = JSON.parse(line);
    if (!revision) {
      ({ revision, count } = row);
      if (!Number.isSafeInteger(revision) || revision < 1 || !Number.isInteger(count) || count < 1) throw invalid();
      if (count > 4000) throw new HttpError(413, 'Maximaal 4000 notities per lijst.');
      return;
    }
    if (row.offset !== tastings.length || !Array.isArray(row.notes) || !row.notes.length || row.notes.length > 100) throw invalid();
    for (const note of row.notes) {
      if (tastings.length >= count || typeof note?.id !== 'string' || !ID_RE.test(note.id) || ids.has(note.id)
          || typeof note.cellar_wine_id !== 'string' || !WINE_ID_RE.test(note.cellar_wine_id)) throw invalid();
      ids.add(note.id);
      tastings.push(note);
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8_000_000) throw new HttpError(413, 'Lijst proefnotities te groot.');
      const lines = (pending + decoder.decode(value, { stream: true })).split('\n');
      pending = lines.pop();
      for (const line of lines) accept(line);
    }
    if (pending || decoder.decode() || tastings.length !== count) throw invalid();
    return { revision, tastings };
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error instanceof HttpError ? error : invalid();
  }
}

/** POST /api/link/tastings/sync — de volledige lijst notities van dit lid bij kelderwijnen. */
export async function linkSyncTastings(req, env, { user }) {
  const streamed = req.headers.get('Content-Type') === 'application/x-ndjson';
  const body = streamed ? await readSnapshot(req) : await readJson(req, MAX_BODY);
  if (!Array.isArray(body.tastings)) throw new HttpError(400, 'Verwacht een lijst proefnotities.');
  if (!streamed && body.tastings.length > MAX_NOTES) throw new HttpError(413, `Maximaal ${MAX_NOTES} proefnotities per keer.`);

  const revision = body.revision;
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1)) {
    throw new HttpError(400, 'Ongeldig volgnummer voor de proefnotities.');
  }
  // Na een gelijktijdige wijziging de verschillen opnieuw bepalen, ook voor verwijderingen.
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await applySnapshot(env, user, body, revision ?? 0);
    if (response) return response;
  }
  throw new HttpError(409, 'De proefnotities zijn intussen gewijzigd. Probeer het opnieuw.');
}

async function applySnapshot(env, user, body, revision) {
  const key = 'proefnotities:' + user.id;
  const previous = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  // De vorige app mag blijven schrijven tot de eerste genummerde lijst binnen is.
  const last = previous ? JSON.parse(previous.value).revision : 0;
  if (last && revision <= last) {
    return json({ skipped: true, received: 0, added: 0, updated: 0, removed: 0 });
  }
  const incoming = new Map();
  let invalid = 0;
  for (const n of body.tastings) {
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !ID_RE.test(n.id) || typeof n.cellar_wine_id !== 'string' || !WINE_ID_RE.test(n.cellar_wine_id)) { invalid++; continue; }
    incoming.set(n.id, n);
  }

  const wineNames = new Map();
  for (const part of chunks([...new Set([...incoming.values()].map((n) => n.cellar_wine_id))], 1000)) {
    const rows = (await env.DB.prepare(`SELECT id, name FROM wines WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(part)).all()).results;
    for (const r of rows) wineNames.set(r.id, r.name);
  }
  const existing = (await env.DB.prepare(
    'SELECT id, external_id, external_updated_at, wine_id, rating, tasted_at FROM tasting_notes WHERE user_id = ? AND source = ?'
  ).bind(user.id, SOURCE).all()).results;
  // Een lege lijst (of een met alleen onleesbare notities) zou alles wissen. Dat mag alleen als Wijnnotities uitdrukkelijk zegt dat er geen notities meer zijn.
  if (!incoming.size && existing.length && (invalid || body.confirm_empty !== true)) {
    throw new HttpError(409, 'Lege lijst geweigerd: er staan nog proefnotities. Stuur confirm_empty mee als ze echt weg mogen.');
  }
  const byExt = new Map(existing.map((r) => [r.external_id, r]));
  // Oude wijnkeldernotities van dit lid die naar Wijnnotities zijn overgezet (zie hieronder), in één keer opgezocht.
  const oldIds = [...new Set([...incoming.values()]
    .filter((n) => !byExt.has(n.id) && typeof n.cellar_tasting_id === 'string' && ID_RE.test(n.cellar_tasting_id))
    .map((n) => n.cellar_tasting_id))];
  const takeable = new Map();
  for (const part of chunks(oldIds, 1000)) {
    const rows = (await env.DB.prepare(
      `SELECT id, rating FROM tasting_notes WHERE user_id = ? AND source IS NULL AND id IN (SELECT value FROM json_each(?))`
    ).bind(user.id, JSON.stringify(part)).all()).results;
    for (const r of rows) takeable.set(r.id, r.rating);
  }

  // Eén transactie. Alleen de schrijver die nog dezelfde uitgangssituatie heeft,
  // mag de lijst vervangen. Het unieke kenmerk beschermt ook dubbele afleveringen.
  const value = JSON.stringify({ revision, write: uuid() });
  const claim = env.DB.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    WHERE settings.value = ?`).bind(key, value, previous?.value ?? null);
  const guard = 'EXISTS (SELECT 1 FROM settings WHERE key = ? AND value = ?)';
  const stmts = [claim];
  const keep = new Set();
  const added = [];
  const changes = [], transfers = [], inserts = [];
  let updated = 0, unchanged = 0, missingWine = 0;
  for (const n of incoming.values()) {
    if (!wineNames.has(n.cellar_wine_id)) { missingWine++; continue; }
    const t = tastingFromNote(n);
    const cur = byExt.get(n.id);
    // Een oude score (bijvoorbeeld 86) verschijnt als 4,5 sterren. Alleen een
    // andere sterwaardering mag de preciezere score in de kelder vervangen.
    const original = cur ? cur.rating : takeable.get(n.cellar_tasting_id);
    if (original != null && t.rating === Math.max(1, Math.round(original / 10)) * 10) t.rating = original;
    keep.add(n.id);
    if (cur) {
      if (cur.external_updated_at === t.external_updated_at && cur.wine_id === t.wine_id) { unchanged++; continue; }
      changes.push({ ...t, id: cur.id, reset: cur.wine_id !== t.wine_id || cur.tasted_at !== t.tasted_at });
      updated++;
      continue;
    }
    // Een overgezette oude notitie maar één keer overnemen.
    if (takeable.delete(n.cellar_tasting_id)) {
      transfers.push({ ...t, id: n.cellar_tasting_id });
      updated++;
      continue;
    }
    inserts.push({ ...t, id: uuid() });
    added.push({ wine_id: t.wine_id, name: wineNames.get(t.wine_id), rating: t.rating });
  }
  // Eigen kelders accepteren maximaal 200 opdrachten per transactie. Bij 4000
  // notities zijn dit hoogstens 127 schrijfopdrachten plus de claim en 45 wisopdrachten.
  const field = c => `json_extract(item.value, '$.${c}')`;
  const content = CONTENT_COLS.map(c => `${c} = ${field(c)}`).join(', ');
  for (const part of chunks(changes, 32)) {
    stmts.push(env.DB.prepare(`UPDATE tasting_notes SET ${content},
      bottle_id = CASE WHEN ${field('reset')} THEN NULL ELSE bottle_id END
      FROM json_each(?) AS item WHERE tasting_notes.id = ${field('id')} AND ${guard}`)
      .bind(JSON.stringify(part), key, value));
  }
  for (const part of chunks(transfers, 32)) {
    stmts.push(env.DB.prepare(`UPDATE tasting_notes SET ${content}, source = ?, external_id = ${field('external_id')}
      FROM json_each(?) AS item WHERE tasting_notes.id = ${field('id')} AND source IS NULL AND ${guard}`)
      .bind(SOURCE, JSON.stringify(part), key, value));
  }
  for (const part of chunks(inserts, 32)) {
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO tasting_notes
      (id, user_id, source, external_id, ${CONTENT_COLS.join(', ')}, created_at)
      SELECT ${field('id')}, ?, ?, ${field('external_id')}, ${CONTENT_COLS.map(field).join(', ')},
        COALESCE(${field('created_at')}, datetime('now')) FROM json_each(?) AS item WHERE ${guard}`)
      .bind(user.id, SOURCE, JSON.stringify(part), key, value));
  }
  // In Wijnnotities verwijderd, privé gemaakt of niet meer bij een kelderwijn: weg uit de wijnkelder.
  const gone = existing.filter((r) => !keep.has(r.external_id)).map((r) => r.id);
  for (const part of chunks(gone)) stmts.push(env.DB.prepare(`DELETE FROM tasting_notes WHERE id IN (${part.map(() => '?').join(', ')}) AND ${guard}`).bind(...part, key, value));
  const [result] = await env.DB.batch(stmts);
  if (!result.meta.changes) return null;

  const linked = await attachTastingsToBottles(env);
  if (added.length && added.length <= 5) {
    for (const a of added) await logActivity(env, user.id, 'tasting.added', 'wine', a.wine_id, { name: a.name, rating: a.rating, via: 'Wijnnotities' });
  } else if (added.length) {
    await logActivity(env, user.id, 'tastings.synced', 'tasting', null, { quantity: added.length, via: 'Wijnnotities' });
  }
  return json({ received: incoming.size, added: added.length, updated, unchanged, removed: gone.length, missing_wine: missingWine, invalid, linked_to_bottle: linked });
}

const dayNumber = (d) => Math.floor(Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`) / 86_400_000);

/**
 * Notities uit Wijnnotities zonder fles koppelen aan een gedronken fles van dezelfde wijn: de fles die het dichtst bij
 * de proefdatum is afgeboekt (hoogstens 3 dagen verschil) en nog geen notitie van dit lid heeft. Bij gelijke afstand
 * gaat de voorkeur naar een fles waar de ander al een notitie bij heeft (samen gedronken).
 * Veilig om vaak aan te roepen; zonder migratie 0015 doet het niets.
 */
export async function attachTastingsToBottles(env, wineId = null) {
  let open;
  try {
    open = (await env.DB.prepare(
      `SELECT id, user_id, wine_id, tasted_at FROM tasting_notes WHERE source = ? AND bottle_id IS NULL${wineId ? ' AND wine_id = ?' : ''} ORDER BY tasted_at, created_at`
    ).bind(...(wineId ? [SOURCE, wineId] : [SOURCE])).all()).results;
  } catch (e) {
    if (/no such column/i.test(String(e?.message))) return 0; // migratie 0015 nog niet uitgevoerd
    throw e;
  }
  if (!open.length) return 0;
  const wineIds = [...new Set(open.map((t) => t.wine_id))];
  const bottles = new Map();
  const taken = new Map(); // bottle_id → Set(user_id)
  for (const part of chunks(wineIds, 1000)) {
    const keys = JSON.stringify(part);
    for (const b of (await env.DB.prepare(`SELECT id, wine_id, removed_at FROM bottles WHERE status = 'consumed' AND removed_at IS NOT NULL AND wine_id IN (SELECT value FROM json_each(?))`).bind(keys).all()).results) {
      if (!DATE_RE.test(String(b.removed_at).slice(0, 10))) continue;
      (bottles.get(b.wine_id) || bottles.set(b.wine_id, []).get(b.wine_id)).push(b);
    }
    for (const t of (await env.DB.prepare(`SELECT bottle_id, user_id FROM tasting_notes WHERE bottle_id IS NOT NULL AND wine_id IN (SELECT value FROM json_each(?))`).bind(keys).all()).results) {
      (taken.get(t.bottle_id) || taken.set(t.bottle_id, new Set()).get(t.bottle_id)).add(t.user_id);
    }
  }
  const matches = [];
  for (const t of open) {
    const day = dayNumber(t.tasted_at);
    if (!Number.isFinite(day)) continue;
    let best = null;
    for (const b of bottles.get(t.wine_id) || []) {
      const users = taken.get(b.id);
      if (users?.has(t.user_id)) continue;
      const dist = Math.abs(dayNumber(b.removed_at) - day);
      if (dist > MATCH_DAYS) continue;
      const shared = users?.size ? 0 : 1;
      if (!best || dist < best.dist || (dist === best.dist && shared < best.shared)) best = { b, dist, shared };
    }
    if (!best) continue;
    (taken.get(best.b.id) || taken.set(best.b.id, new Set()).get(best.b.id)).add(t.user_id);
    matches.push({ ...t, bottle_id: best.b.id });
  }
  // Deze afgeleide koppelingen zijn onafhankelijk van de vervanging van de lijst.
  // Ook bij veel openstaande notities van verschillende leden blijft elke batch begrensd.
  for (const group of chunks(matches, 200 * 100)) {
    await env.DB.batch(chunks(group, 100).map(part => env.DB.prepare(`
      UPDATE tasting_notes SET bottle_id = json_extract(item.value, '$.bottle_id')
      FROM json_each(?) AS item WHERE tasting_notes.id = json_extract(item.value, '$.id')
        AND bottle_id IS NULL AND wine_id = json_extract(item.value, '$.wine_id')
        AND tasted_at = json_extract(item.value, '$.tasted_at')`).bind(JSON.stringify(part))));
  }
  return matches.length;
}

/** Fles terug in de kelder: notities uit Wijnnotities loskoppelen, zodat ze later bij de juiste fles komen. */
export async function detachTastingsFromBottle(env, bottleId) {
  try {
    await env.DB.prepare('UPDATE tasting_notes SET bottle_id = NULL WHERE bottle_id = ? AND source = ?').bind(bottleId, SOURCE).run();
  } catch (e) {
    if (!/no such column/i.test(String(e?.message))) throw e;
  }
}

/** details-kolom (JSON) veilig uitlezen. */
export function parseDetails(v) {
  if (!v) return null;
  try { const d = JSON.parse(v); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch { return null; }
}
