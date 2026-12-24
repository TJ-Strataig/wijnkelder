import { gdb, householdOf } from './tenant.js';
// Algemene hulpfuncties: antwoorden, CORS, beveiligingsheaders, validatie, hashing.

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

export function corsHeaders(env, req) {
  const origin = req.headers.get('Origin');
  const allowed = (env.ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  const headers = {
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Max-Age': '600',
  };
  if (origin && allowed.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extraHeaders },
  });
}

// Voor antwoorden die lang op zich laten wachten: een browser of telefoon kan een verbinding waarop niets gebeurt verbreken.
// Duurt het langer dan `after`, dan begint het antwoord alvast met spaties (geldig vóór JSON) tot de uitkomst er is. De status
// is dan al 200 verstuurd; een fout reist daarom mee als { error, late_status } en web/js/api.js maakt er weer een fout van.
export async function keepAlive(work, { after = 15_000, every = 10_000 } = {}) {
  const result = work.then((res) => ({ res }), (error) => ({ error }));
  let timer;
  const early = await Promise.race([result, new Promise((resolve) => { timer = setTimeout(resolve, after, null); })]);
  clearTimeout(timer);
  if (early?.error) throw early.error;
  if (early) return early.res;
  const encode = (text) => new TextEncoder().encode(text);
  const body = new ReadableStream({
    async start(controller) {
      controller.enqueue(encode(' '));
      timer = setInterval(() => controller.enqueue(encode(' ')), every);
      const { res, error } = await result;
      if (error && !(error instanceof HttpError)) console.error(error);
      const text = error ? JSON.stringify({ error: error instanceof HttpError ? error.message : 'Er ging iets mis op de server.', late_status: error instanceof HttpError ? error.status : 500 }) : await res.text();
      clearInterval(timer);
      try { controller.enqueue(encode(text)); controller.close(); } catch { /* de bezoeker is al weg */ }
    },
    cancel() { clearInterval(timer); },
  });
  // no-transform: anders kan compressie onderweg de spaties vasthouden.
  return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, 'Cache-Control': 'no-store, no-transform' } });
}

export function noContent(extraHeaders = {}) {
  return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...extraHeaders } });
}

export async function readJson(req, maxBytes = 1_000_000) {
  const ct = req.headers.get('Content-Type') || '';
  if (!ct.includes('application/json')) throw new HttpError(415, 'Verwacht JSON.');
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > maxBytes) throw new HttpError(413, 'Bericht te groot.');
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Bericht te groot.');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'Ongeldige JSON.');
  }
}

export function uuid() {
  return crypto.randomUUID();
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return b64url(buf);
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function nowIso() {
  return new Date().toISOString();
}

export function plusIso(ms) {
  return new Date(Date.now() + ms).toISOString();
}

// ---- validatie -------------------------------------------------------------

export const WINE_TYPES = ['rood', 'wit', 'rose', 'mousserend', 'port', 'dessert', 'versterkt', 'oranje', 'overig'];
export const BOTTLE_REMOVE_REASONS = ['consumed', 'gifted_away', 'sold', 'damaged', 'other'];

export function str(v, { max = 500, required = false, name = 'veld' } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${name} is verplicht.`);
    return null;
  }
  if (typeof v !== 'string') throw new HttpError(400, `${name} moet tekst zijn.`);
  const t = v.trim();
  if (t.length > max) throw new HttpError(400, `${name} is te lang (max ${max}).`);
  return t || null;
}

export function num(v, { min = -1e12, max = 1e12, int = false, name = 'getal' } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `${name} moet een getal zijn.`);
  if (n < min || n > max) throw new HttpError(400, `${name} valt buiten het toegestane bereik.`);
  return int ? Math.round(n) : n;
}

export function bool(v) {
  return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
}

export function jsonObject(v, { max, name }) {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, `${name} moet een object zijn.`);
  const text = JSON.stringify(v);
  if (text.length > max) throw new HttpError(400, `${name} is te groot (max ${max} tekens).`);
  return text;
}

export function quantity(v, { min = 0, max = 500, name = 'Aantal' } = {}) {
  if (v !== undefined && v !== null && typeof v !== 'number' && typeof v !== 'string') throw new HttpError(400, `${name} moet een geheel getal zijn.`);
  if (typeof v === 'string' && v !== '' && !v.trim()) throw new HttpError(400, `${name} moet een geheel getal zijn.`);
  const value = num(v, { min, max, name });
  if (value !== null && !Number.isInteger(value)) throw new HttpError(400, `${name} moet een geheel getal zijn.`);
  return value;
}

export function strArray(v, { maxItems = 30, maxLen = 80 } = {}) {
  if (!v) return [];
  if (typeof v === 'string') v = v.split(/[,;]/);
  if (!Array.isArray(v)) throw new HttpError(400, 'Verwacht een lijst.');
  return v
    .map((x) => String(x).trim())
    .filter(Boolean)
    .slice(0, maxItems)
    .map((x) => x.slice(0, maxLen));
}

export function oneOf(v, allowed, { name = 'veld', required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw new HttpError(400, `${name} is verplicht.`);
    return null;
  }
  if (!allowed.includes(v)) throw new HttpError(400, `${name} heeft een ongeldige waarde.`);
  return v;
}

export function isoDate(v, { name = 'datum' } = {}) {
  if (!v) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v) || Number.isNaN(Date.parse(v))) {
    throw new HttpError(400, `${name} is geen geldige datum.`);
  }
  return v.slice(0, 10);
}

// ---- rate limiting (eenvoudig, in D1) --------------------------------------

export async function rateLimit(env, key, limit, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  // Controleren en ophogen in één opdracht, zodat gelijktijdige verzoeken niet samen boven de limiet komen.
  const res = await gdb(env).prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN ?2 - window_start >= ?3 THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END
     WHERE ?2 - window_start >= ?3 OR count < ?4`
  ).bind(key, now, windowSeconds, limit).run();
  if (!res.meta.changes) throw new HttpError(429, 'Te veel verzoeken. Probeer het later opnieuw.');
}

// ---- AI-gebruik ----------------------------------------------------------------------------
// Angela en Tije (oorspronkelijk huishouden): zoals altijd per uur. Gebruikers van een eigen wijnkelder gebruiken de
// AI-sleutel van de hoofdbeheerder en hebben daarom een dag- en weeklimiet (kalenderdag en ISO-week, Nederlandse tijd).
export const AI_QUOTA = {
  ai: { day: 60, week: 180, label: 'AI-acties' },
  chat: { day: 120, week: 300, label: 'chatberichten' },
};
export const QUOTA_PREFIX = 'q:';

function quotaPeriods(now = new Date()) {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // maandag = 0
  d.setUTCDate(d.getUTCDate() - dow + 3); // donderdag van deze week bepaalt het ISO-jaar
  const year = d.getUTCFullYear();
  const week = 1 + Math.round((d - Date.UTC(year, 0, 4)) / (7 * 86400e3) - ((new Date(Date.UTC(year, 0, 4)).getUTCDay() + 6) % 7 - 3) / 7);
  return { day, week: `${year}-W${String(week).padStart(2, '0')}` };
}

function quotaKeys(kind, userId, now) {
  const p = quotaPeriods(now);
  return { day: `${QUOTA_PREFIX}${kind}:d:${userId}:${p.day}`, week: `${QUOTA_PREFIX}${kind}:w:${userId}:${p.week}` };
}

export async function aiUsage(env, userId, now = new Date()) {
  const out = {};
  for (const kind of Object.keys(AI_QUOTA)) {
    const k = quotaKeys(kind, userId, now);
    const rows = (await gdb(env).prepare('SELECT key, count FROM rate_limits WHERE key IN (?, ?)').bind(k.day, k.week).all()).results;
    const used = (key) => rows.find((r) => r.key === key)?.count || 0;
    out[kind] = { day: used(k.day), day_limit: AI_QUOTA[kind].day, week: used(k.week), week_limit: AI_QUOTA[kind].week };
  }
  return out;
}

// Telt één AI-actie ('ai') of één chatbericht ('chat'); gooit 429 als de limiet is bereikt (dan telt hij niet mee).
export async function aiLimit(env, user, kind = 'ai') {
  await (await import('./aiCost.js')).checkBudget(env);
  if (!householdOf(env)) {
    return kind === 'chat' ? rateLimit(env, `chat:${user.id}`, 120, 3600) : rateLimit(env, `ai:${user.id}`, 60, 3600);
  }
  const q = AI_QUOTA[kind];
  const k = quotaKeys(kind, user.id);
  const now = Math.floor(Date.now() / 1000);
  // Eén voorwaardelijke schrijfopdracht per teller: verhoogt alleen onder de limiet, dus ook bij gelijktijdige verzoeken
  // komt niemand erboven. De weekteller eerst; lukt de dagteller daarna niet, dan wordt de week teruggezet.
  const bump = (key, limit) => gdb(env).prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET count = count + 1 WHERE count < ?`
  ).bind(key, now, limit).run();
  const w = await bump(k.week, q.week);
  if (!w.meta.changes) throw new HttpError(429, `Je weeklimiet van ${q.week} ${q.label} is bereikt. Vanaf maandag kan het weer.`);
  const d = await bump(k.day, q.day);
  if (!d.meta.changes) {
    await gdb(env).prepare('UPDATE rate_limits SET count = count - 1 WHERE key = ? AND count > 0').bind(k.week).run();
    throw new HttpError(429, `Je daglimiet van ${q.day} ${q.label} is bereikt. Morgen kan het weer.`);
  }
}

export function clientIp(req) {
  return req.headers.get('CF-Connecting-IP') || 'unknown';
}

// ---- ondertekende foto-links ----------------------------------------------

export async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

// Alleen sleutels van dit exacte formaat worden ondertekend, opgeslagen of geserveerd.
export const PHOTO_KEY_RE = /^labels\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|heic)$/;

// Foto's staan in één bucket; bij een eigen wijnkelder hoort het huishouden in de metadata. Een foto van een ander
// huishouden telt als niet gevonden (ook al zijn de sleutels willekeurig en worden ze nooit gedeeld).
export function photoMeta(env, user, extra = {}) {
  const h = householdOf(env);
  return { uploadedBy: user.id, ...(h ? { household: h } : {}), ...extra };
}

export function photoBelongs(env, obj) {
  return !!obj && (obj.customMetadata?.household || null) === householdOf(env);
}

export async function getOwnPhoto(env, key) {
  const obj = await env.FOTOS.get(key);
  return photoBelongs(env, obj) ? obj : null;
}

// Kleine versie voor lijsten; staat naast het origineel in dezelfde bucket en wordt er altijd samen mee verwijderd.
export function thumbKey(key) {
  return key.replace(/^labels\//, 'thumbs/').replace(/\.[a-z]+$/, '.jpg');
}

export async function deletePhotoFiles(env, keys) {
  for (const key of keys) await env.FOTOS.delete([key, thumbKey(key)]);
}

// Verwijdert foto's waar geen wijn, wachtrij-item of chatbericht (meer) naar verwijst. Aanroepen nadat de rijen weg zijn.
export async function deleteUnusedPhotos(env, keys) {
  const unused = new Set(keys.filter(isValidPhotoKey));
  const all = [...unused];
  for (let i = 0; i < all.length; i += 90) {
    const part = all.slice(i, i + 90);
    const marks = part.map((_, n) => `?${n + 1}`).join(', ');
    for (const [table, front] of [['wines', 'label_image_key'], ['intake_queue', 'label_image_key'], ['chat_messages', 'image_key']]) {
      const rows = (await env.DB.prepare(`SELECT ${front} AS front, back_image_key AS back FROM ${table} WHERE ${front} IN (${marks}) OR back_image_key IN (${marks})`).bind(...part).all()).results;
      for (const r of rows) { unused.delete(r.front); unused.delete(r.back); }
    }
  }
  const files = [...unused].flatMap((key) => [key, thumbKey(key)]);
  for (let i = 0; i < files.length; i += 1000) await env.FOTOS.delete(files.slice(i, i + 1000)); // R2: hoogstens 1000 per keer
  return unused.size;
}

export function isValidPhotoKey(key) {
  return typeof key === 'string' && PHOTO_KEY_RE.test(key);
}

// Bericht met ondubbelzinnige scheiding (newline komt nooit in sleutel of exp voor), exp als geheel getal.
function photoMessage(key, exp) {
  return new TextEncoder().encode(`${exp}\n${key}`);
}

// De verlooptijd is afgerond op blokken van 6 uur: binnen een blok krijgt een foto steeds dezelfde link, zodat de
// browser zijn bewaarde kopie herkent. Een link werkt daardoor minstens 6 en hoogstens 12 uur.
export const PHOTO_BLOCK_SECONDS = 6 * 3600;

export async function signPhotoUrl(env, key, now = Date.now()) {
  if (!isValidPhotoKey(key)) return null;
  const exp = (Math.floor(now / 1000 / PHOTO_BLOCK_SECONDS) + 2) * PHOTO_BLOCK_SECONDS;
  const k = await hmacKey(env.SESSION_SECRET);
  const sig = await crypto.subtle.sign('HMAC', k, photoMessage(key, exp));
  return `/api/photos/${encodeURIComponent(key)}?exp=${exp}&sig=${b64url(new Uint8Array(sig))}`;
}

export async function verifyPhotoSig(env, key, exp, sig) {
  if (!isValidPhotoKey(key)) return false;
  if (typeof exp !== 'string' || !/^\d{1,12}$/.test(exp) || typeof sig !== 'string' || !/^[A-Za-z0-9_-]{40,50}$/.test(sig)) return false;
  if (Number(exp) < Math.floor(Date.now() / 1000)) return false;
  const k = await hmacKey(env.SESSION_SECRET);
  try {
    return await crypto.subtle.verify('HMAC', k, b64urlDecode(sig), photoMessage(key, exp));
  } catch {
    return false;
  }
}

// Alleen https-adressen mogen als link worden opgeslagen/getoond.
export function safeHttpsUrl(u) {
  try {
    const url = new URL(String(u));
    return url.protocol === 'https:' && url.href.length <= 500 ? url.href : null;
  } catch {
    return null;
  }
}

export async function logActivity(env, userId, action, entity, entityId, details) {
  await env.DB.prepare('INSERT INTO activity (id, user_id, action, entity, entity_id, details) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(uuid(), userId || null, action, entity || null, entityId || null, details ? JSON.stringify(details).slice(0, 2000) : null)
    .run();
}

// ---- versleutelde instellingen (AES-256-GCM, sleutel afgeleid van SESSION_SECRET) ----

async function aesKey(secret) {
  if (!secret || secret.length < 32) throw new HttpError(500, 'SESSION_SECRET ontbreekt of is te kort (minimaal 32 tekens).');
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${secret}:wijnkelder-settings`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(env, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(env.SESSION_SECRET);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  return `${b64url(iv)}.${b64url(new Uint8Array(ct))}`;
}

export async function decryptSecret(env, blob) {
  const [ivS, ctS] = String(blob).split('.');
  const key = await aesKey(env.SESSION_SECRET);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(ivS) }, key, b64urlDecode(ctS));
  return new TextDecoder().decode(pt);
}

export async function getSetting(env, key) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}

export async function setSetting(env, key, value, userId) {
  await env.DB.prepare(
    'INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at'
  ).bind(key, JSON.stringify(value), userId || null, nowIso()).run();
}

// AI-zekerheid per wijn (kolom ai_confidence, migratie 0013). Zonder de kolom wordt de zekerheid stil overgeslagen.
// Een ontbrekende kolom wordt niet onthouden, zodat de app de kolom direct na de migratie gebruikt.
let aiConfidenceReady = false;
export async function hasAiConfidence(env) {
  if (aiConfidenceReady) return true;
  const cols = (await env.DB.prepare('PRAGMA table_info(wines)').all()).results || [];
  aiConfidenceReady = cols.some((c) => c.name === 'ai_confidence');
  return aiConfidenceReady;
}

