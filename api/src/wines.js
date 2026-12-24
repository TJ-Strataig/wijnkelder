// Wijnen, flessen, proefnotities, historie, verlanglijst, statistieken, export en foto's.
import { maybeLastBottle } from './sommelier.js';
import { mutation } from './mutation.js';
import { gdb } from './tenant.js';
import { removeShare } from './share.js';
import {
  HttpError, json, noContent, readJson, uuid, nowIso, str, num, bool, strArray, oneOf, isoDate, quantity,
  WINE_TYPES, BOTTLE_REMOVE_REASONS, signPhotoUrl, verifyPhotoSig, isValidPhotoKey, photoMeta, getOwnPhoto, thumbKey, deletePhotoFiles, PHOTO_BLOCK_SECONDS, rateLimit, safeHttpsUrl, logActivity, SECURITY_HEADERS, hasAiConfidence,
} from './util.js';
import { validateSlot, PLACE_SQL } from './locations.js';
import { attachTastingsToBottles, detachTastingsFromBottle, parseDetails, SOURCE as WIJNNOTITIES } from './tastingSync.js';
import { drinkStatus, currentYear } from './drinkStatus.js';
import { demoLabelSvg } from './demoLabel.js';
import { hasWindowMeta, windowMeta, overwritesConfirmed, sameWindow, WINDOW_CONFIRMED } from './drinkWindow.js';

// Fotosleutel uit invoer: alleen exact formaat, en de foto moet echt bestaan in de opslag.
async function photoKeyFromBody(env, v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (!isValidPhotoKey(v)) throw new HttpError(400, 'Ongeldige fotoverwijzing.');
  if (!(await getOwnPhoto(env, v))) throw new HttpError(400, 'Foto niet gevonden. Upload de foto opnieuw.');
  return v;
}

// Label "te controleren" (kolom needs_check, migratie 0012). Snel toegevoegde wijnen (AI-herkenning zonder controle)
// krijgen dit label tot iemand ze heeft nagekeken. Zolang de migratie nog niet is uitgevoerd, werkt de rest van de API
// gewoon; alleen het zetten of wissen van het label geeft dan een duidelijke melding.
let needsCheckReady = false;
export async function requireNeedsCheck(env) {
  if (needsCheckReady) return;
  const cols = (await env.DB.prepare('PRAGMA table_info(wines)').all()).results || [];
  if (!cols.some((c) => c.name === 'needs_check')) {
    throw new HttpError(503, 'Het label "te controleren" werkt pas na databasemigratie 0012 (zie README). Voeg de wijn tot die tijd toe via de gewone controle.');
  }
  needsCheckReady = true;
}

// Prijsbron-informatie wordt opnieuw opgebouwd uit een vaste set velden; links alleen https.
function sanitizePriceSource(src) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) return null;
  const out = {
    at: str(src.at, { max: 40 }),
    confidence: num(src.confidence, { min: 0, max: 1 }),
    reasoning: str(src.reasoning, { max: 1000 }),
    method: oneOf(src.method, ['web+ai', 'ai', 'manual'], { name: 'method' }) || 'manual',
    sources: (Array.isArray(src.sources) ? src.sources : []).slice(0, 5).map((x) => ({
      title: str(x?.title, { max: 200 }),
      url: safeHttpsUrl(x?.url),
    })).filter((x) => x.url),
  };
  return out;
}

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

function parseJsonField(v, fallback) {
  if (!v) return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
}

async function decorateWine(env, w) {
  return {
    ...w,
    grapes: parseJsonField(w.grapes, []),
    food_pairings: parseJsonField(w.food_pairings, []),
    tasting_profile: parseJsonField(w.tasting_profile, null),
    estimated_price_source: parseJsonField(w.estimated_price_source, null),
    aging_wine: !!w.aging_wine,
    favorite: !!w.favorite,
    needs_check: !!w.needs_check,
    label_image_url: w.label_image_key ? await signPhotoUrl(env, w.label_image_key) : null,
    back_image_url: w.back_image_key ? await signPhotoUrl(env, w.back_image_key) : null,
  };
}

// Smaakprofiel: alleen bekende velden met korte tekstlijsten.
function sanitizeTastingProfile(tp) {
  if (!tp || typeof tp !== 'object' || Array.isArray(tp)) return null;
  const out = {};
  for (const k of ['aromas', 'flavors']) if (tp[k]) out[k] = strArray(tp[k], { maxItems: 20, maxLen: 60 });
  if (tp.finish) out.finish = str(tp.finish, { max: 200 });
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

// Vertaalt de invoer naar databasevelden; wordt gebruikt bij aanmaken en bewerken.
const ORIGIN_FIELDS = ['producer', 'appellation', 'region', 'country'];

function wineFields(body) {
  const vintage = num(body.vintage, { min: 1800, max: 2100, int: true, name: 'Jaargang' });
  return {
    name: str(body.name, { max: 200, required: true, name: 'Naam' }),
    producer: str(body.producer, { max: 200 }),
    country: str(body.country, { max: 100 }),
    region: str(body.region, { max: 150 }),
    appellation: str(body.appellation, { max: 150 }),
    type: oneOf(body.type, WINE_TYPES, { name: 'Type', required: true }),
    vintage,
    grapes: JSON.stringify(strArray(body.grapes)),
    alcohol: num(body.alcohol, { min: 0, max: 30, name: 'Alcohol' }),
    volume_ml: num(body.volume_ml, { min: 50, max: 30000, int: true, name: 'Inhoud' }) ?? 750,
    sweetness: str(body.sweetness, { max: 40 }),
    body: str(body.body, { max: 40 }),
    tannin: str(body.tannin, { max: 40 }),
    acidity: str(body.acidity, { max: 40 }),
    aging_wine: bool(body.aging_wine),
    drink_from: num(body.drink_from, { min: 1800, max: 2200, int: true, name: 'Drinken vanaf' }),
    drink_until: num(body.drink_until, { min: 1800, max: 2200, int: true, name: 'Drinken tot' }),
    peak_from: num(body.peak_from, { min: 1800, max: 2200, int: true, name: 'Hoogtepunt vanaf' }),
    peak_until: num(body.peak_until, { min: 1800, max: 2200, int: true, name: 'Hoogtepunt tot' }),
    development: str(body.development, { max: 2000 }),
    serving_temp: str(body.serving_temp, { max: 40 }),
    decant_minutes: num(body.decant_minutes, { min: 0, max: 600, int: true, name: 'Decanteren' }),
    food_pairings: JSON.stringify(strArray(body.food_pairings, { maxItems: 40, maxLen: 80 })),
    description: str(body.description, { max: 4000 }),
    tasting_profile: sanitizeTastingProfile(body.tasting_profile),
    notes: str(body.notes, { max: 4000 }),
    favorite: bool(body.favorite),
    estimated_price: num(body.estimated_price, { min: 0, max: 1e6, name: 'Prijsindicatie' }),
    estimated_price_min: num(body.estimated_price_min, { min: 0, max: 1e6 }),
    estimated_price_max: num(body.estimated_price_max, { min: 0, max: 1e6 }),
    estimated_price_source: body.estimated_price_source ? JSON.stringify(sanitizePriceSource(body.estimated_price_source)) : null,
  };
}

async function bottleFields(env, body) {
  return {
    size_ml: num(body.size_ml, { min: 50, max: 30000, int: true, name: 'Inhoud' }) ?? 750,
    price: num(body.price, { min: 0, max: 1e6, name: 'Prijs' }),
    currency: str(body.currency, { max: 3 }) || 'EUR',
    gifted: bool(body.gifted),
    gifted_from: str(body.gifted_from, { max: 120 }),
    purchase_date: isoDate(body.purchase_date, { name: 'Aankoopdatum' }),
    purchase_place: str(body.purchase_place, { max: 150 }),
    location: str(body.location, { max: 120 }),
    slot_id: await validateSlot(env, body.slot_id),
  };
}

export const WINE_LIST_SQL = `
  SELECT w.*,
    (SELECT COUNT(*) FROM bottles b WHERE b.wine_id = w.id AND b.status = 'in_cellar') AS bottles_in_cellar,
    (SELECT COUNT(*) FROM bottles b WHERE b.wine_id = w.id) AS bottles_total,
    (SELECT AVG(rating) FROM tasting_notes t WHERE t.wine_id = w.id AND t.rating IS NOT NULL) AS avg_rating,
    (SELECT COUNT(*) FROM tasting_notes t WHERE t.wine_id = w.id) AS tasting_count,
    (SELECT SUM(COALESCE(price, 0)) FROM bottles b WHERE b.wine_id = w.id AND b.status = 'in_cellar') AS cellar_value,
    (SELECT SUM(COALESCE(b.price, w.estimated_price, 0)) FROM bottles b WHERE b.wine_id = w.id AND b.status = 'in_cellar') AS estimated_value,
    (SELECT COUNT(*) FROM bottles b WHERE b.wine_id = w.id AND b.status = 'in_cellar' AND b.price IS NULL AND w.estimated_price IS NULL) AS bottles_without_value,
    (SELECT GROUP_CONCAT(DISTINCT ${PLACE_SQL}) FROM bottles b WHERE b.wine_id = w.id AND b.status = 'in_cellar') AS locations,
    (SELECT MAX(gifted) FROM bottles b WHERE b.wine_id = w.id) AS any_gifted
  FROM wines w`;

export async function listWines(req, env) {
  const url = new URL(req.url);
  const includeEmpty = url.searchParams.get('all') === '1';
  const rows = (await env.DB.prepare(`${WINE_LIST_SQL} ORDER BY w.updated_at DESC`).all()).results;
  const wines = [];
  for (const r of rows) {
    if (!includeEmpty && r.bottles_in_cellar === 0) continue;
    wines.push(await decorateWine(env, r));
  }
  return json({ wines });
}

export async function getWine(req, env, { params }) {
  const w = await env.DB.prepare(`${WINE_LIST_SQL} WHERE w.id = ?`).bind(params.id).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  const bottles = (await env.DB.prepare(
    `SELECT b.*, ${PLACE_SQL} AS place, ua.name AS added_by_name, ur.name AS removed_by_name,
      s.name AS slot_name, r.name AS rack_name, l.name AS location_name,
      l.id AS cellar_location_id, r.id AS rack_id
    FROM bottles b LEFT JOIN users ua ON ua.id = b.added_by LEFT JOIN users ur ON ur.id = b.removed_by
    LEFT JOIN slots s ON s.id=b.slot_id LEFT JOIN racks r ON r.id=s.rack_id LEFT JOIN cellar_locations l ON l.id=r.location_id
     WHERE b.wine_id = ? ORDER BY b.status = 'in_cellar' DESC, b.added_at DESC`
  ).bind(params.id).all()).results;
  const tastings = (await env.DB.prepare(
    `SELECT t.*, u.name AS user_name FROM tasting_notes t JOIN users u ON u.id = t.user_id WHERE t.wine_id = ? ORDER BY t.tasted_at DESC`
  ).bind(params.id).all()).results;
  if (w.window_confirmed_by) w.window_confirmed_by_name = (await env.DB.prepare('SELECT name FROM users WHERE id = ?').bind(w.window_confirmed_by).first())?.name ?? null;
  return json({ wine: await decorateWine(env, w), bottles: bottles.map((b) => ({ ...b, gifted: !!b.gifted, location_structured: b.slot_id ? { location_id:b.cellar_location_id, location_name:b.location_name, rack_id:b.rack_id, rack_name:b.rack_name, slot_id:b.slot_id, slot_name:b.slot_name } : null })), tastings: tastings.map(publicTasting) });
}

// Normaliseert een tekst voor vergelijking: kleine letters, geen accenten, geen leestekens, geen dubbele spaties.
function normKey(v) {
  return String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

// Twee wijnen zijn "dezelfde fles" als wijnhuis, naam, jaargang, type, druiven en inhoud overeenkomen.
function sameWine(a, b) {
  const grapesA = [...new Set((Array.isArray(a.grapes) ? a.grapes : parseJsonField(a.grapes, [])).map(normKey))].sort().join('|');
  const grapesB = [...new Set((Array.isArray(b.grapes) ? b.grapes : parseJsonField(b.grapes, [])).map(normKey))].sort().join('|');
  return normKey(a.name) === normKey(b.name)
    && normKey(a.producer) === normKey(b.producer)
    && (a.vintage || null) === (b.vintage || null)
    && (a.type || 'rood') === (b.type || 'rood')
    && (grapesA === grapesB || !grapesA || !grapesB) // onbekende druiven blokkeren de match niet
    && (a.volume_ml || 750) === (b.volume_ml || 750);
}

// Zoekt een bestaande wijn die dezelfde fles is; geeft ook "bijna-duplicaten" terug (zelfde naam+wijnhuis, ander detail).
export async function findDuplicateWine(env, candidate) {
  // Voorselectie op jaargang (indexvriendelijk); de echte vergelijking gebeurt genormaliseerd in code (accenten/hoofdletters).
  const rows = (await env.DB.prepare(
    `SELECT w.id, w.name, w.producer, w.vintage, w.type, w.grapes, w.volume_ml, w.region, w.country,
            (SELECT COUNT(*) FROM bottles b WHERE b.wine_id = w.id AND b.status = 'in_cellar') AS bottles_in_cellar,
            (SELECT COUNT(*) FROM bottles b WHERE b.wine_id = w.id) AS bottles_total
     FROM wines w WHERE w.producer IS NOT NULL OR w.name IS NOT NULL LIMIT 5000`
  ).all()).results.filter((r) => normKey(r.name) === normKey(candidate.name) || normKey(r.producer) === normKey(candidate.producer));
  const exact = rows.find((r) => sameWine(r, candidate)) || null;
  const near = exact ? [] : rows.filter((r) => normKey(r.name) === normKey(candidate.name) && normKey(r.producer) === normKey(candidate.producer)).map((r) => ({
    ...r, grapes: parseJsonField(r.grapes, []),
    differences: [
      (r.vintage || null) !== (candidate.vintage || null) ? `jaargang ${r.vintage || 'n.v.'} i.p.v. ${candidate.vintage || 'n.v.'}` : null,
      (r.type || 'rood') !== (candidate.type || 'rood') ? `type ${r.type} i.p.v. ${candidate.type}` : null,
      (r.volume_ml || 750) !== (candidate.volume_ml || 750) ? `inhoud ${r.volume_ml || 750} ml i.p.v. ${candidate.volume_ml || 750} ml` : null,
    ].filter(Boolean),
  }));
  return { exact: exact ? { ...exact, grapes: parseJsonField(exact.grapes, []) } : null, near };
}

// POST /api/wines/check-duplicate — vooraf controleren (voor de melding in de app).
export async function checkDuplicate(req, env) {
  const body = await readJson(req, 20_000);
  if (!body.name) return json({ exact: null, near: [] });
  return json(await findDuplicateWine(env, { name: body.name, producer: body.producer, vintage: num(body.vintage, { min: 1800, max: 2100, int: true }), type: body.type, grapes: strArray(body.grapes), volume_ml: num(body.volume_ml, { min: 50, max: 30000, int: true }) }));
}

export async function createWine(req, env, { user, writes = mutation(env), complete }) {
  const body = await readJson(req, 200_000);
  const f = wineFields(body);
  // Zelfde wijnhuis in een andere schrijfwijze ("muga" vs "Bodegas Muga")? Neem de bestaande schrijfwijze over, tenzij de app zegt dat de typing bewust is.
  let producerAdjusted = null;
  if (f.producer && !body.producer_as_typed) { const { canonicalProducer } = await import('./producers.js'); const c = await canonicalProducer(env, f.producer); if (c.adjusted_from) { f.producer = c.producer; producerAdjusted = c.adjusted_from; } }
  // Dubbele wijn? Dan geen tweede record, tenzij de app expliciet zegt dat het bewust is (allow_duplicate) of wil bijboeken (merge_into).
  const needsCheck = body.needs_check === true;
  if (needsCheck) await requireNeedsCheck(env);
  const dup = await findDuplicateWine(env, { ...f, grapes: parseJsonField(f.grapes, []) });
  if (dup.exact && body.merge_into === dup.exact.id) {
    const merged = new Request(req.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(body.bottle || {}), quantity: body.quantity ?? 1, consumed: body.consumed, ...(needsCheck ? { needs_check: true } : {}) }) });
    return addBottles(merged, env, { user, params: { id: dup.exact.id }, writes, complete });
  }
  if (dup.exact && !body.allow_duplicate) {
    throw new HttpError(409, `Deze wijn staat al in de collectie: ${[dup.exact.producer, dup.exact.name, dup.exact.vintage].filter(Boolean).join(' ')} (${dup.exact.bottles_in_cellar} in de kelder). Voeg de flessen daar toe in plaats van een dubbel record.`, { duplicate: dup.exact });
  }
  const id = uuid();
  const labelKey = (await photoKeyFromBody(env, body.label_image_key)) ?? null;
  const backKey = (await photoKeyFromBody(env, body.back_image_key)) ?? null;
  // Zekerheid van de AI-herkenning waarmee de wijn is toegevoegd (0-1); alleen bewaren als de kolom er al is.
  const aiConfidence = num(body.ai_confidence, { min: 0, max: 1, name: 'AI-zekerheid' });
  const withConfidence = aiConfidence !== null && aiConfidence !== undefined && await hasAiConfidence(env) ? { ai_confidence: aiConfidence } : {};
  const window = await hasWindowMeta(env) ? windowMeta(null, f, body, user) : {};
  writes.insert('wines', { id, ...f, label_image_key: labelKey, back_image_key: backKey, created_by: user.id, ...(needsCheck ? { needs_check: 1 } : {}), ...withConfidence, ...window });

  // Flessen direct meenemen (aantal + aankoopgegevens), in de kelder of — met "consumed" — direct in de historie.
  const qty = quantity(body.quantity) ?? 1;
  const bf = await bottleFields(env, body.bottle || body);
  const consumed = consumedFields(body.consumed);
  if (consumed && qty === 0) throw new HttpError(400, 'Een gedronken wijn moet minstens een fles hebben.');
  insertBottles(writes, user, id, qty, bf, consumed);
  writes.activity(user, consumed ? 'wine.created_consumed' : 'wine.created', 'wine', id, { name: f.name, quantity: qty, place: consumed?.place, producer_adjusted_from: producerAdjusted, ...(needsCheck ? { needs_check: true } : {}) });
  complete?.(id);
  await writes.commit();
  const res = await getWine(req, env, { params: { id } });
  if (!producerAdjusted) return res;
  const data = await res.json(); return json({ ...data, producer_adjusted: { from: producerAdjusted, to: f.producer } });
}

// Veel wijnen tegelijk (Claude-connector): dezelfde controles als createWine/addBottles, maar met één keer de bestaande
// wijnen en producenten laden en één transactie voor alles. Zo blijft één aanroep ruim onder de 50 D1-queries per
// verzoek van het gratis Cloudflare-plan. items: [{ ...wijnvelden, quantity, bottle, needs_check }].
// onDuplicate: 'merge' = flessen bijboeken op de bestaande wijn, 'skip' = overslaan.
export async function createWinesBulk(env, user, items, { onDuplicate = 'merge', via = null } = {}) {
  if (items.some((i) => i.needs_check === true)) await requireNeedsCheck(env);
  const withConfidence = await hasAiConfidence(env);
  const withWindow = await hasWindowMeta(env);
  const { producerMatcher } = await import('./producers.js');
  const matchProducer = await producerMatcher(env);
  const existing = (await env.DB.prepare(
    `SELECT w.id, w.name, w.producer, w.vintage, w.type, w.grapes, w.volume_ml FROM wines w LIMIT 5000`
  ).all()).results;
  const writes = mutation(env);
  const results = [];
  let bottlesTotal = 0;
  for (const [index, body] of items.entries()) {
    try {
      const f = wineFields(body);
      let adjustedFrom = null;
      if (f.producer) { const c = matchProducer(f.producer); if (c.canonical && c.canonical !== f.producer) { adjustedFrom = f.producer; f.producer = c.canonical; } }
      const qty = quantity(body.quantity) ?? 1;
      const bf = await bottleFields(env, { ...(body.bottle || {}), slot_id: undefined });
      const needsCheck = body.needs_check === true;
      const dup = existing.find((r) => sameWine(r, { ...f, grapes: parseJsonField(f.grapes, []) }));
      if (dup && onDuplicate === 'skip') { results.push({ index, status: 'skipped', wine_id: dup.id, name: f.name, producer: f.producer, vintage: f.vintage }); continue; }
      if (dup) {
        if (qty < 1) { results.push({ index, status: 'skipped', wine_id: dup.id, name: f.name, producer: f.producer, vintage: f.vintage }); continue; }
        insertBottles(writes, user, dup.id, qty, bf, null);
        writes.update('wines', { updated_at: nowIso(), ...(needsCheck ? { needs_check: 1 } : {}) }, 'id = ?', [dup.id]);
        writes.activity(user, 'bottles.added', 'wine', dup.id, { name: dup.name, quantity: qty, ...(needsCheck ? { needs_check: true } : {}), ...(via ? { via } : {}) });
        results.push({ index, status: 'merged', wine_id: dup.id, name: dup.name, producer: dup.producer, vintage: dup.vintage, quantity: qty });
      } else {
        const id = uuid();
        const conf = num(body.ai_confidence, { min: 0, max: 1, name: 'AI-zekerheid' });
        writes.insert('wines', { id, ...f, label_image_key: null, back_image_key: null, created_by: user.id, ...(needsCheck ? { needs_check: 1 } : {}), ...(conf !== null && withConfidence ? { ai_confidence: conf } : {}), ...(withWindow ? windowMeta(null, f, body, user) : {}) });
        insertBottles(writes, user, id, qty, bf, null);
        writes.activity(user, 'wine.created', 'wine', id, { name: f.name, quantity: qty, producer_adjusted_from: adjustedFrom, ...(needsCheck ? { needs_check: true } : {}), ...(via ? { via } : {}) });
        existing.push({ id, name: f.name, producer: f.producer, vintage: f.vintage, type: f.type, grapes: f.grapes, volume_ml: f.volume_ml });
        results.push({ index, status: 'created', wine_id: id, name: f.name, producer: f.producer, vintage: f.vintage, quantity: qty, ...(adjustedFrom ? { producer_adjusted_from: adjustedFrom } : {}) });
      }
      bottlesTotal += qty;
    } catch (e) {
      if (!(e instanceof HttpError) || e.status >= 500) throw e;
      results.push({ index, status: 'error', name: typeof body.name === 'string' ? body.name.slice(0, 200) : null, error: e.message });
    }
  }
  if (results.some((r) => r.status === 'created' || r.status === 'merged')) await writes.commit();
  return { results, bottles: bottlesTotal };
}

// Gegevens voor flessen die direct naar de historie gaan (bijv. gedronken in een restaurant of meteen na aankoop).
// { reason, date, place, occasion, note }. Proefnotities maak je in Wijnnotities, niet meer hier.
export const TASTING_MOVED = 'Proefnotities maak je voortaan in Wijnnotities. Haal het vinkje voor de proefnotitie weg en probeer opnieuw.';
function consumedFields(c) {
  if (c === undefined || c === null) return null;
  if (typeof c !== 'object' || Array.isArray(c)) throw new HttpError(400, 'Gegevens over de gedronken fles moeten een object zijn.');
  if (c.tasting !== undefined && c.tasting !== null) throw new HttpError(400, TASTING_MOVED);
  const reason = oneOf(c.reason, BOTTLE_REMOVE_REASONS, { name: 'Reden' }) || 'consumed';
  const date = isoDate(c.date, { name: 'Datum' }) || nowIso().slice(0, 10);
  const place = str(c.place, { max: 150 });
  const occasion = str(c.occasion, { max: 200 });
  const note = str(c.note, { max: 1000 });
  const parts = [place ? `Gedronken bij ${place}` : null, occasion, note].filter(Boolean);
  return { reason, date, place, occasion, note: parts.join(' · ') || null };
}

function insertBottles(writes, user, wineId, qty, bf, consumed) {
  const ids = [];
  for (let i = 0; i < qty; i++) {
    const bid = uuid(); ids.push(bid);
    writes.insert('bottles', { id: bid, wine_id: wineId, ...bf, added_by: user.id, ...(consumed ? {
      status: consumed.reason, location: null, slot_id: null, purchase_date: bf.purchase_date || consumed.date,
      purchase_place: bf.purchase_place || consumed.place, removed_by: user.id,
      removed_at: consumed.date, removed_reason: consumed.reason, removed_note: consumed.note,
    } : {}) });
  }
  return ids;
}

export async function updateWine(req, env, { user, params, via }) {
  const existing = await env.DB.prepare('SELECT * FROM wines WHERE id = ?').bind(params.id).first();
  if (!existing) throw new HttpError(404, 'Wijn niet gevonden.');
  const body = await readJson(req, 200_000);
  const f = wineFields(body);
  if (overwritesConfirmed(existing, f, body)) throw new HttpError(409, WINDOW_CONFIRMED, { window_confirmed: true });
  if (await hasWindowMeta(env)) Object.assign(f, windowMeta(existing, f, body, user));
  const cols = Object.keys(f);
  // Andere herkomst → oude speld (of "niet gevonden") vervalt; de kaart zoekt de locatie opnieuw op. Handmatig geplaatst blijft staan.
  const originChanged = ORIGIN_FIELDS.some((k) => (existing[k] ?? null) !== (f[k] ?? null)) && existing.geo_precision !== 'manual';
  const sets = cols.map((c) => `${c} = ?`).join(', ') + (originChanged ? ', latitude = NULL, longitude = NULL, geo_label = NULL, geo_precision = NULL' : '');
  const labelKey = await photoKeyFromBody(env, body.label_image_key);
  const backKey = await photoKeyFromBody(env, body.back_image_key);
  await env.DB.prepare(
    `UPDATE wines SET ${sets}${labelKey === undefined ? '' : ', label_image_key = ?'}${backKey === undefined ? '' : ', back_image_key = ?'}, updated_at = ? WHERE id = ?`
  ).bind(...cols.map((c) => f[c]), ...(labelKey === undefined ? [] : [labelKey]), ...(backKey === undefined ? [] : [backKey]), nowIso(), params.id).run();
  // Andere inhoud voor de wijn → de flessen in de kelder met de oude maat gaan mee. Een fles met een afwijkende maat en de historie blijven staan.
  const oldVolume = existing.volume_ml ?? 750;
  if (num(body.volume_ml) !== null && f.volume_ml !== oldVolume) {
    await env.DB.prepare("UPDATE bottles SET size_ml = ? WHERE wine_id = ? AND status = 'in_cellar' AND COALESCE(size_ml, 750) = ?").bind(f.volume_ml, params.id, oldVolume).run();
  }
  await logActivity(env, user.id, 'wine.updated', 'wine', params.id, { name: f.name, ...(via ? { via } : {}) });
  return getWine(req, env, { params });
}

export async function deleteWine(req, env, { user, params }) {
  // Volledig verwijderen mag alleen als er geen flessenhistorie is; anders blijft de wijn in de historie zichtbaar.
  const w = await env.DB.prepare('SELECT id, name, label_image_key, back_image_key FROM wines WHERE id = ?').bind(params.id).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  const consumed = (await env.DB.prepare("SELECT COUNT(*) AS n FROM bottles WHERE wine_id = ? AND status != 'in_cellar'").bind(params.id).first()).n;
  if (consumed > 0) {
    throw new HttpError(409, 'Deze wijn heeft historie. Verwijder de flessen via "fles verwijderen" zodat de historie behouden blijft.');
  }
  await deletePhotoFiles(env, [w.label_image_key, w.back_image_key].filter(Boolean)).catch(() => {});
  await env.DB.prepare('DELETE FROM wines WHERE id = ?').bind(params.id).run();
  await removeShare(env, params.id);
  await logActivity(env, user.id, 'wine.deleted', 'wine', params.id, { name: w.name });
  return json({ ok: true });
}

export async function toggleFavorite(req, env, { user, params }) {
  const body = await readJson(req, 1000);
  await env.DB.prepare('UPDATE wines SET favorite = ?, updated_at = ? WHERE id = ?').bind(bool(body.favorite), nowIso(), params.id).run();
  return json({ ok: true });
}

// POST /api/wines/:id/check — label "te controleren" weghalen ({ checked: true }, standaard) of weer zetten ({ checked: false }).
export async function setChecked(req, env, { user, params }) {
  const body = await readJson(req, 1000);
  await requireNeedsCheck(env);
  const w = await env.DB.prepare('SELECT id, name FROM wines WHERE id = ?').bind(params.id).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  const checked = body.checked !== false;
  await env.DB.prepare('UPDATE wines SET needs_check = ?, updated_at = ? WHERE id = ?').bind(checked ? 0 : 1, nowIso(), w.id).run();
  await logActivity(env, user.id, checked ? 'wine.checked' : 'wine.needs_check', 'wine', w.id, { name: w.name });
  return getWine(req, env, { params });
}

// POST /api/wines/:id/window — knop "Klopt" bij het drinkvenster: { confirmed: true|false, years: [vanaf, hoogtepunt vanaf,
// hoogtepunt tot, tot] }. De jaren zijn wat de gebruiker op het scherm zag; is het venster intussen gewijzigd, dan telt de
// bevestiging niet.
export async function confirmWindow(req, env, { user, params }) {
  const body = await readJson(req, 1000);
  if (typeof body.confirmed !== 'boolean') throw new HttpError(400, 'Ongeldige keuze.');
  if (!(await hasWindowMeta(env))) throw new HttpError(503, 'Een drinkvenster bevestigen kan pas na databasemigratie 0017 (zie README).');
  const w = await env.DB.prepare('SELECT * FROM wines WHERE id = ?').bind(params.id).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  if (!sameWindow(w, body.years)) throw new HttpError(409, 'Het drinkvenster is intussen gewijzigd. Vernieuw de pagina.');
  if (body.years.every((y) => y === null)) throw new HttpError(400, 'Deze wijn heeft nog geen drinkvenster.');
  const res = await env.DB.prepare('UPDATE wines SET window_confirmed_at = ?, window_confirmed_by = ? WHERE id = ? AND drink_from IS ? AND peak_from IS ? AND peak_until IS ? AND drink_until IS ?')
    .bind(body.confirmed ? nowIso() : null, body.confirmed ? user.id : null, w.id, w.drink_from, w.peak_from, w.peak_until, w.drink_until).run();
  if (res.meta.changes !== 1) throw new HttpError(409, 'Het drinkvenster is intussen gewijzigd. Vernieuw de pagina.');
  await logActivity(env, user.id, body.confirmed ? 'wine.window_confirmed' : 'wine.window_unconfirmed', 'wine', w.id, { name: w.name });
  return getWine(req, env, { params });
}

// ---- flessen ---------------------------------------------------------------

export async function addBottles(req, env, { user, params, writes = mutation(env), complete }) {
  const w = await env.DB.prepare('SELECT id, name FROM wines WHERE id = ?').bind(params.id).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  const body = await readJson(req, 50_000);
  const qty = quantity(body.quantity, { min: 1 }) ?? 1;
  const bf = await bottleFields(env, body);
  const consumed = consumedFields(body.consumed);
  // Bijgeboekt via snelle invoer: de AI vond dat het dezelfde wijn is; ook die wijn moet dan even nagekeken worden.
  const needsCheck = body.needs_check === true;
  if (needsCheck) await requireNeedsCheck(env);
  insertBottles(writes, user, w.id, qty, bf, consumed);
  writes.update('wines', { updated_at: nowIso(), ...(needsCheck ? { needs_check: 1 } : {}) }, 'id = ?', [w.id]);
  writes.activity(user, consumed ? 'bottles.added_consumed' : 'bottles.added', 'wine', w.id, { name: w.name, quantity: qty, gifted: !!bf.gifted, place: consumed?.place, ...(needsCheck ? { needs_check: true } : {}) });
  complete?.(w.id);
  await writes.commit();
  return getWine(req, env, { params });
}

export async function updateBottle(req, env, { user, params }) {
  const b = await env.DB.prepare('SELECT * FROM bottles WHERE id = ?').bind(params.bottleId).first();
  if (!b) throw new HttpError(404, 'Fles niet gevonden.');
  const body = await readJson(req, 20_000);
  const bf = await bottleFields(env, { ...b, ...body, gifted: body.gifted === undefined ? b.gifted : body.gifted });
  await env.DB.prepare(
    'UPDATE bottles SET size_ml = ?, price = ?, currency = ?, gifted = ?, gifted_from = ?, purchase_date = ?, purchase_place = ?, location = ?, slot_id = ? WHERE id = ?'
  ).bind(bf.size_ml, bf.price, bf.currency, bf.gifted, bf.gifted_from, bf.purchase_date, bf.purchase_place, bf.location, bf.slot_id, b.id).run();
  // "Ook de andere flessen": alle flessen van deze wijn in de kelder naar dezelfde plek.
  if (body.place_all === true) {
    await env.DB.prepare("UPDATE bottles SET location = ?, slot_id = ? WHERE wine_id = ? AND status = 'in_cellar'").bind(bf.location, bf.slot_id, b.wine_id).run();
  }
  // Maat gewijzigd en alle flessen in de kelder hebben nu die maat → ook de inhoud bij de wijn klopt dan niet meer.
  if (b.status === 'in_cellar' && bf.size_ml !== (b.size_ml ?? 750)) {
    await env.DB.prepare("UPDATE wines SET volume_ml = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM bottles WHERE wine_id = wines.id AND status = 'in_cellar' AND COALESCE(size_ml, 750) != ?)")
      .bind(bf.size_ml, b.wine_id, bf.size_ml).run();
  }
  await env.DB.prepare('UPDATE wines SET updated_at = ? WHERE id = ?').bind(nowIso(), b.wine_id).run();
  return getWine(req, env, { params: { id: b.wine_id } });
}

// "Verwijderen" = fles uit de kelder halen met een reden; de fles gaat naar de historie.
export async function removeBottle(req, env, { user, params, via }) {
  const b = await env.DB.prepare('SELECT b.*, w.name FROM bottles b JOIN wines w ON w.id = b.wine_id WHERE b.id = ?').bind(params.bottleId).first();
  if (!b) throw new HttpError(404, 'Fles niet gevonden.');
  if (b.status !== 'in_cellar') throw new HttpError(409, 'Deze fles is al uit de kelder.');
  const body = await readJson(req, 50_000);
  if (body.tasting !== undefined && body.tasting !== null) throw new HttpError(400, TASTING_MOVED);
  const reason = oneOf(body.reason, BOTTLE_REMOVE_REASONS, { name: 'Reden', required: true });
  const removedAt = isoDate(body.date) || nowIso().slice(0, 10);
  const note = str(body.note, { max: 1000 });
  const token = uuid();
  const writes = mutation(env, {
    claim: env.DB.prepare("UPDATE bottles SET removed_at = ? WHERE id = ? AND status = 'in_cellar'").bind(token, b.id),
    guard: "EXISTS (SELECT 1 FROM bottles WHERE id = ? AND removed_at = ? AND status = 'in_cellar')",
    bindings: [b.id, token], conflict: 'Deze fles is al uit de kelder.',
  });
  writes.update('wines', { updated_at: nowIso() }, 'id = ?', [b.wine_id]);
  writes.activity(user, 'bottle.removed', 'wine', b.wine_id, { name: b.name, reason, ...(via ? { via } : {}) });
  writes.update('bottles', { status: reason, removed_by: user.id, removed_at: removedAt, removed_reason: reason, removed_note: note }, 'id = ?', [b.id]);
  await writes.commit();
  if (reason === 'consumed') await attachTastingsToBottles(env, b.wine_id).catch((e) => console.error('notitie koppelen aan fles', e));
  const res = await getWine(req, env, { params: { id: b.wine_id } });
  const last = await maybeLastBottle(env, b.wine_id);
  if (!last) return res;
  const data = await res.json();
  return json({ ...data, last_bottle: last });
}

export async function restoreBottle(req, env, { user, params, via }) {
  const b = await env.DB.prepare('SELECT * FROM bottles WHERE id = ?').bind(params.bottleId).first();
  if (!b) throw new HttpError(404, 'Fles niet gevonden.');
  await env.DB.prepare("UPDATE bottles SET status = 'in_cellar', removed_by = NULL, removed_at = NULL, removed_reason = NULL, removed_note = NULL WHERE id = ?").bind(b.id).run();
  await detachTastingsFromBottle(env, b.id);
  await logActivity(env, user.id, 'bottle.restored', 'wine', b.wine_id, via ? { via } : undefined);
  return getWine(req, env, { params: { id: b.wine_id } });
}

// ---- proefnotities ---------------------------------------------------------
// Nieuwe proefnotities maak je in Wijnnotities. Notities bij kelderwijnen komen via de koppeling ook hier binnen
// (source = 'wijnnotities', zie tastingSync.js); die wijzig of verwijder je in Wijnnotities. Oudere notities die in de
// wijnkelder zijn gemaakt blijven leesbaar en verwijderbaar. Alle notities voeden de historie, de inzichten
// (smaakprofiel), de Sommelier en de Claude-connector.

/** Notitie voor de app: details als object, would_buy_again als boolean, interne velden weg. */
export function publicTasting(t) {
  const { external_id, external_updated_at, ...rest } = t;
  return { ...rest, source: t.source || null, details: parseDetails(t.details), would_buy_again: t.would_buy_again === null || t.would_buy_again === undefined ? null : !!t.would_buy_again };
}

export async function deleteTasting(req, env, { user, params }) {
  const t = await env.DB.prepare('SELECT * FROM tasting_notes WHERE id = ?').bind(params.tastingId).first();
  if (!t) throw new HttpError(404, 'Proefnotitie niet gevonden.');
  if (t.user_id !== user.id && user.role !== 'admin') throw new HttpError(403, 'Je kunt alleen je eigen notities verwijderen.');
  if (t.source === WIJNNOTITIES) {
    // Zolang de maker met Wijnnotities is gekoppeld, zou de notitie bij de volgende ronde terugkomen: verwijder hem daar.
    const linked = await gdb(env).prepare(
      "SELECT 1 FROM app_links WHERE user_id = ? AND client = 'wijnnotities' AND revoked_at IS NULL AND expires_at > ? LIMIT 1"
    ).bind(t.user_id, nowIso()).first();
    if (linked) throw new HttpError(409, 'Deze proefnotitie komt uit Wijnnotities. Wijzig of verwijder hem daar; de wijnkelder volgt vanzelf.');
  }
  await env.DB.prepare('DELETE FROM tasting_notes WHERE id = ?').bind(t.id).run();
  return json({ ok: true });
}

export async function listTastings(req, env) {
  const rows = (await env.DB.prepare(
    `SELECT t.*, u.name AS user_name, w.name AS wine_name, w.producer, w.vintage, w.type
     FROM tasting_notes t JOIN users u ON u.id = t.user_id JOIN wines w ON w.id = t.wine_id
     ORDER BY t.tasted_at DESC, t.created_at DESC LIMIT 500`
  ).all()).results;
  return json({ tastings: rows.map(publicTasting) });
}

// ---- historie --------------------------------------------------------------

export async function history(req, env) {
  const bottles = (await env.DB.prepare(
    `SELECT b.id, b.wine_id, b.status, b.size_ml, b.price, b.gifted, b.gifted_from, b.purchase_date, b.purchase_place,
            b.added_at, b.removed_at, b.removed_reason, b.removed_note,
            w.name, w.producer, w.country, w.region, w.type, w.vintage, w.label_image_key,
            ua.name AS added_by_name, ur.name AS removed_by_name,
            (SELECT ROUND(AVG(rating)) FROM tasting_notes t WHERE t.bottle_id = b.id) AS rating
     FROM bottles b JOIN wines w ON w.id = b.wine_id
     LEFT JOIN users ua ON ua.id = b.added_by LEFT JOIN users ur ON ur.id = b.removed_by
     WHERE b.status != 'in_cellar' ORDER BY b.removed_at DESC, b.added_at DESC LIMIT 2000`
  ).all()).results;
  // Proefnotities bij de flessen (ook die uit Wijnnotities): per fles, oudste eerst.
  const notes = new Map();
  for (const t of (await env.DB.prepare(
    `SELECT t.*, u.name AS user_name FROM tasting_notes t JOIN users u ON u.id = t.user_id WHERE t.bottle_id IS NOT NULL ORDER BY t.tasted_at, t.created_at`
  ).all()).results) {
    (notes.get(t.bottle_id) || notes.set(t.bottle_id, []).get(t.bottle_id)).push(publicTasting(t));
  }
  const out = [];
  for (const b of bottles) {
    out.push({ ...b, gifted: !!b.gifted, tastings: notes.get(b.id) || [], label_image_url: b.label_image_key ? await signPhotoUrl(env, b.label_image_key) : null, label_image_key: undefined });
  }
  const activity = (await env.DB.prepare(
    'SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.at, u.name AS user_name FROM activity a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.at DESC LIMIT 200'
  ).all()).results;
  return json({ bottles: out, activity: activity.map((a) => ({ ...a, details: parseJsonField(a.details, null) })) });
}

// ---- statistieken ----------------------------------------------------------

export async function stats(req, env) {
  const q = async (sql) => (await env.DB.prepare(sql).all()).results;
  const [totals] = await q(`
    SELECT
      (SELECT COUNT(*) FROM bottles WHERE status = 'in_cellar') AS bottles,
      (SELECT COUNT(DISTINCT wine_id) FROM bottles WHERE status = 'in_cellar') AS wines,
      (SELECT COALESCE(SUM(price), 0) FROM bottles WHERE status = 'in_cellar') AS purchase_value,
      (SELECT COALESCE(SUM(COALESCE(b.price, w.estimated_price, 0)), 0) FROM bottles b JOIN wines w ON w.id = b.wine_id WHERE b.status = 'in_cellar') AS estimated_value,
      (SELECT COUNT(*) FROM bottles WHERE status = 'consumed') AS consumed,
      (SELECT COUNT(*) FROM bottles WHERE status = 'in_cellar' AND gifted = 1) AS gifted_bottles,
      (SELECT COUNT(*) FROM tasting_notes) AS tastings`);
  const byType = await q(`SELECT w.type AS label, COUNT(*) AS n FROM bottles b JOIN wines w ON w.id = b.wine_id WHERE b.status = 'in_cellar' GROUP BY w.type ORDER BY n DESC`);
  const byCountry = await q(`SELECT COALESCE(w.country, 'Onbekend') AS label, COUNT(*) AS n FROM bottles b JOIN wines w ON w.id = b.wine_id WHERE b.status = 'in_cellar' GROUP BY w.country ORDER BY n DESC LIMIT 12`);
  const byVintage = await q(`SELECT COALESCE(w.vintage, 0) AS label, COUNT(*) AS n FROM bottles b JOIN wines w ON w.id = b.wine_id WHERE b.status = 'in_cellar' GROUP BY w.vintage ORDER BY w.vintage`);
  const consumedPerMonth = await q(`SELECT substr(removed_at, 1, 7) AS label, COUNT(*) AS n FROM bottles WHERE status = 'consumed' AND removed_at IS NOT NULL GROUP BY label ORDER BY label DESC LIMIT 24`);
  const topRated = await q(`SELECT w.id, w.name, w.producer, w.vintage, w.type, AVG(t.rating) AS avg_rating, COUNT(t.id) AS n FROM tasting_notes t JOIN wines w ON w.id = t.wine_id WHERE t.rating IS NOT NULL GROUP BY w.id ORDER BY avg_rating DESC LIMIT 10`);
  const year = currentYear();
  const windows = await q(`
    SELECT w.id, w.name, w.producer, w.vintage, w.type, w.drink_from, w.drink_until, w.peak_from, w.peak_until, COUNT(b.id) AS bottles
    FROM wines w JOIN bottles b ON b.wine_id = w.id AND b.status = 'in_cellar'
    GROUP BY w.id`);
  // Elke wijn staat in precies één lijst.
  const withStatus = (s) => windows.filter((w) => drinkStatus(w, year) === s);
  const drinkNow = withStatus('op_zijn_best'), drinkSoon = withStatus('snel_drinken'), pastPeak = withStatus('over_hoogtepunt'), tooYoung = withStatus('te_jong');
  const drinkable = withStatus('kan_nu'), noWindow = withStatus('onbekend');
  return json({ totals, byType, byCountry, byVintage, consumedPerMonth, topRated, drinkNow, drinkSoon, pastPeak, tooYoung, drinkable, noWindow, year });
}

// ---- verlanglijst ----------------------------------------------------------

export async function listWishlist(req, env) {
  const items = (await env.DB.prepare('SELECT wl.*, u.name AS created_by_name FROM wishlist wl LEFT JOIN users u ON u.id = wl.created_by ORDER BY wl.created_at DESC').all()).results;
  return json({ items });
}

export async function addWishlist(req, env, { user }) {
  const body = await readJson(req, 10_000);
  const id = uuid();
  await env.DB.prepare('INSERT INTO wishlist (id, name, producer, vintage, type, note, max_price, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, str(body.name, { max: 200, required: true, name: 'Naam' }), str(body.producer, { max: 200 }),
      num(body.vintage, { min: 1800, max: 2100, int: true }), oneOf(body.type, WINE_TYPES, { name: 'Type' }),
      str(body.note, { max: 1000 }), num(body.max_price, { min: 0, max: 1e6 }), user.id).run();
  return json({ id }, 201);
}

export async function deleteWishlist(req, env, { params }) {
  await env.DB.prepare('DELETE FROM wishlist WHERE id = ?').bind(params.id).run();
  return json({ ok: true });
}

// ---- export ----------------------------------------------------------------

export async function exportAll(req, env) {
  const q = async (sql) => (await env.DB.prepare(sql).all()).results;
  const data = {
    exported_at: nowIso(),
    wines: (await q('SELECT * FROM wines')).map((w) => ({ ...w, grapes: parseJsonField(w.grapes, []), food_pairings: parseJsonField(w.food_pairings, []) })),
    bottles: await q('SELECT * FROM bottles'),
    tasting_notes: await q('SELECT * FROM tasting_notes'),
    wishlist: await q('SELECT * FROM wishlist'),
    producers: await q('SELECT * FROM producers'),
    users: await q('SELECT id, name, role FROM users WHERE household_id IS NULL'),
  };
  return json(data);
}

export async function exportCsv(req, env) {
  const rows = (await env.DB.prepare(
    `SELECT w.name, w.producer, w.country, w.region, w.appellation, w.type, w.vintage, w.grapes, w.alcohol, w.aging_wine, w.drink_from, w.drink_until, w.peak_from, w.peak_until,
            b.status, b.size_ml, b.price, b.gifted, b.gifted_from, b.purchase_date, b.purchase_place, b.location, b.added_at, b.removed_at, b.removed_reason
     FROM bottles b JOIN wines w ON w.id = b.wine_id ORDER BY w.name, b.added_at`
  ).all()).results;
  const cols = rows.length ? Object.keys(rows[0]) : [];
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // voorkomt formule-uitvoering in Excel/LibreOffice
    return /[",\n;']/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(';'), ...rows.map((r) => cols.map((c) => esc(c === 'grapes' ? parseJsonField(r[c], []).join(', ') : r[c])).join(';'))].join('\r\n');
  return new Response('\uFEFF' + csv, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="wijnkelder.csv"', ...SECURITY_HEADERS },
  });
}

// ---- foto's (R2) -----------------------------------------------------------

export async function uploadPhoto(req, env, { user }) {
  const ct = (req.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.includes(ct)) throw new HttpError(415, 'Alleen JPEG, PNG, WebP of HEIC-foto\'s zijn toegestaan.');
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > MAX_PHOTO_BYTES) throw new HttpError(413, 'Foto is te groot (max 8 MB).');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > MAX_PHOTO_BYTES) throw new HttpError(413, 'Foto is te groot (max 8 MB).');
  if (buf.byteLength < 100) throw new HttpError(400, 'Lege foto.');
  const ext = ct === 'image/png' ? 'png' : ct === 'image/webp' ? 'webp' : ct.startsWith('image/hei') ? 'heic' : 'jpg';
  const key = `labels/${uuid()}.${ext}`;
  await env.FOTOS.put(key, buf, { httpMetadata: { contentType: ct }, customMetadata: photoMeta(env, user) });
  return json({ key, url: await signPhotoUrl(env, key) }, 201);
}

// POST /api/thumbs/:key — kleine versie (JPEG) van een bestaande foto. De webapp maakt die zodra een lijst nog het
// origineel krijgt. Bestaat hij al, dan verandert er niets.
const MAX_THUMB_BYTES = 200_000;
export async function uploadThumb(req, env, { user, params }) {
  const key = decodeURIComponent(params.key);
  if (!isValidPhotoKey(key)) throw new HttpError(400, 'Ongeldige sleutel.');
  await rateLimit(env, `thumb:${user.id}`, 1000, 3600);
  if (Number(req.headers.get('Content-Length') || 0) > MAX_THUMB_BYTES) throw new HttpError(413, 'Kleine foto is te groot.');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > MAX_THUMB_BYTES) throw new HttpError(413, 'Kleine foto is te groot.');
  const start = new Uint8Array(buf.slice(0, 3));
  if (start[0] !== 0xff || start[1] !== 0xd8 || start[2] !== 0xff) throw new HttpError(415, 'Alleen JPEG is toegestaan.');
  if (!(await getOwnPhoto(env, key))) throw new HttpError(404, 'Foto niet gevonden.');
  if (!(await env.FOTOS.get(thumbKey(key)))) {
    await env.FOTOS.put(thumbKey(key), buf, { httpMetadata: { contentType: 'image/jpeg' }, customMetadata: photoMeta(env, user) });
  }
  return noContent();
}

export async function getPhoto(req, env, { params }) {
  const url = new URL(req.url);
  const key = decodeURIComponent(params.key);
  if (!key.startsWith('labels/') || key.includes('..')) throw new HttpError(400, 'Ongeldige sleutel.');
  const ok = await verifyPhotoSig(env, key, url.searchParams.get('exp'), url.searchParams.get('sig'));
  if (!ok) throw new HttpError(403, 'Link verlopen.');
  const demoSvg = demoLabelSvg(key); // de verzonnen flessen van de demo staan niet in de opslag
  const small = !demoSvg && url.searchParams.get('size') === 'thumb';
  const thumb = small ? await env.FOTOS.get(thumbKey(key)) : null;
  const obj = demoSvg ? { body: demoSvg, httpMetadata: { contentType: 'image/svg+xml' } } : thumb || await env.FOTOS.get(key);
  if (!obj) throw new HttpError(404, 'Foto niet gevonden.');
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg',
      // Foto's veranderen nooit onder dezelfde sleutel. Nog geen kleine versie: kort bewaren, zodat die er snel voor in de plaats komt.
      'Cache-Control': `private, max-age=${small && !thumb ? 300 : PHOTO_BLOCK_SECONDS}`,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

export async function deletePhoto(req, env, { params, user }) {
  const key = decodeURIComponent(params.key);
  if (!key.startsWith('labels/')) throw new HttpError(400, 'Ongeldige sleutel.');
  const inUse = await env.DB.prepare('SELECT id FROM wines WHERE label_image_key = ?1 OR back_image_key = ?1').bind(key).first();
  if (inUse) throw new HttpError(409, 'Foto is nog gekoppeld aan een wijn.');
  const queued = await env.DB.prepare("SELECT id FROM intake_queue WHERE (label_image_key = ?1 OR back_image_key = ?1) AND status <> 'rejected'").bind(key).first();
  if (queued) throw new HttpError(409, 'Foto hoort bij een item in de beoordelingswachtrij.');
  const chat = await env.DB.prepare('SELECT user_id FROM chat_messages WHERE image_key = ?1 OR back_image_key = ?1').bind(key).first();
  if (chat && chat.user_id !== user.id) throw new HttpError(403, 'Deze foto hoort bij het gesprek van iemand anders.');
  if (!(await getOwnPhoto(env, key))) return noContent(); // niet (meer) aanwezig, of van een ander huishouden
  await deletePhotoFiles(env, [key]);
  return noContent();
}
