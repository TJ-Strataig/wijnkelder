// Openbare demo: een verzonnen kelder die iedereen met de link en de pincode kan bekijken, zolang de beheerder hem openzet.
//
// - De hoofdbeheerder opent de demo voor een aantal dagen met een pincode van 4 cijfers. Na 3 foute pogingen op rij is de
//   demo geblokkeerd, ook voor wie al binnen was. Opnieuw openen kan alleen met een andere pincode.
// - De demo heeft een eigen database (Durable Object, net als een eigen wijnkelder) die bij elke opening opnieuw wordt
//   gevuld met demoData.js. Ook de stand (tabel demo_access) staat daar; er is dus geen D1-migratie nodig.
// - Alleen-lezen op drie lagen: (1) alleen de routes in READS en ANSWERS bestaan voor een bezoeker, een nieuwe route is
//   dus vanzelf dicht; (2) de database weigert alles behalve lezen; (3) de omgeving bevat geen echte kelder, geen
//   foto-opslag en geen AI-sleutel. AI-antwoorden zijn vaste voorbeelden (demoAnswers.js) en kosten niets.
import { HttpError, json, readJson, uuid, nowIso, plusIso, num, b64url, hmacKey, rateLimit, clientIp, logActivity } from './util.js';
import { householdDb } from './tenant.js';
import { isOwner } from './auth.js';
import { addNotification } from './insights.js';
import { loadState } from './news.js';
import { TENANT_SCHEMA } from './tenantSchema.js';
import { DEMO_USER, demoRows } from './demoData.js';
import * as answers from './demoAnswers.js';

export const DEMO_HOUSEHOLD = '00000000-0000-4000-8000-00000000de30';
export const MAX_ATTEMPTS = 3;
export const MAX_DAYS = 90;
const TOKEN_PREFIX = 'demo.';
const PIN_RE = /^\d{4}$/;
export const READ_ONLY = 'Dit is een demo: je kunt alles bekijken, maar niets wijzigen.';

const ACCESS_TABLE = `CREATE TABLE IF NOT EXISTS demo_access (
  id INTEGER PRIMARY KEY CHECK (id = 1), opening TEXT NOT NULL, pin_hash TEXT NOT NULL, days INTEGER NOT NULL,
  opened_at TEXT NOT NULL, expires_at TEXT NOT NULL, closed_at TEXT, blocked_at TEXT,
  failed INTEGER NOT NULL DEFAULT 0, logins INTEGER NOT NULL DEFAULT 0, last_login_at TEXT )`;

function demoDb(env) {
  if (!env.HOUSEHOLDS) throw new HttpError(503, 'De demo is niet ingesteld op de server (binding HOUSEHOLDS ontbreekt).');
  return householdDb(env.HOUSEHOLDS, DEMO_HOUSEHOLD);
}

async function access(env) {
  try { return await demoDb(env).prepare('SELECT * FROM demo_access WHERE id = 1').first(); } catch (e) {
    if (/no such table/i.test(String(e?.message))) return null; // nog nooit geopend
    throw e;
  }
}

function stateOf(row, now = nowIso()) {
  if (!row) return 'never';
  if (row.blocked_at) return 'blocked';
  if (row.closed_at) return 'closed';
  return row.expires_at > now ? 'open' : 'expired';
}

async function sign(env, message) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new HttpError(500, 'SESSION_SECRET ontbreekt of is te kort (minimaal 32 tekens).');
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env.SESSION_SECRET), new TextEncoder().encode(message))));
}
// Met het servergeheim: een gewone hash van 4 cijfers is in een oogwenk terug te rekenen.
const hashPin = (env, pin) => sign(env, `demo-pin\n${pin}`);
// Eén token per opening: sluiten, blokkeren, verlopen of opnieuw openen maakt alle uitgegeven tokens meteen ongeldig.
const tokenFor = async (env, opening) => `${TOKEN_PREFIX}${await sign(env, `demo-session\n${opening}`)}`;

// ---- beheer (alleen hoofdbeheerder) ------------------------------------------------------------------------------

function requireOwner(user) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder beheert de demo.');
}

const adminView = (row) => ({
  state: stateOf(row), max_attempts: MAX_ATTEMPTS, max_days: MAX_DAYS,
  ...(row ? { days: row.days, opened_at: row.opened_at, expires_at: row.expires_at, failed: row.failed, logins: row.logins, last_login_at: row.last_login_at } : {}),
});

export async function getDemo(req, env, { user }) {
  requireOwner(user);
  return json({ demo: adminView(await access(env)) });
}

const TABLES = TENANT_SCHEMA.map((s) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(s)?.[1]).filter(Boolean);

// POST { days, pin } — zet de demo open (of opnieuw open), met een verse kelder.
export async function openDemo(req, env, { user }) {
  requireOwner(user);
  const body = await readJson(req, 1000);
  const days = num(body.days, { min: 1, max: MAX_DAYS, name: 'Aantal dagen' });
  if (!Number.isInteger(days)) throw new HttpError(400, `Kies hoeveel hele dagen de demo openstaat (1 tot en met ${MAX_DAYS}).`);
  if (typeof body.pin !== 'string' || !PIN_RE.test(body.pin)) throw new HttpError(400, 'De pincode moet uit precies 4 cijfers bestaan.');
  const previous = await access(env);
  const pinHash = await hashPin(env, body.pin);
  if (previous?.pin_hash === pinHash) throw new HttpError(400, 'Kies een andere pincode dan de vorige keer.');

  const db = demoDb(env);
  const inserts = demoRows().filter(([, rows]) => rows.length).map(([table, rows]) => {
    // Eén parameter met alle rijen: een opdracht mag hooguit 100 losse parameters hebben. Wat in een rij ontbreekt, wordt NULL.
    const columns = [...new Set(rows.flatMap(Object.keys))];
    return db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) SELECT ${columns.map((c) => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?)`).bind(JSON.stringify(rows));
  });
  await db.batch([
    db.prepare(ACCESS_TABLE),
    ...[...TABLES].reverse().map((table) => db.prepare(`DELETE FROM ${table}`)),
    ...inserts,
    db.prepare('DELETE FROM demo_access'),
    db.prepare('INSERT INTO demo_access (id, opening, pin_hash, days, opened_at, expires_at) VALUES (1, ?, ?, ?, ?, ?)').bind(uuid(), pinHash, days, nowIso(), plusIso(days * 86400e3)),
  ]);
  await logActivity(env, user.id, 'demo.opened', 'demo', null, { days });
  return json({ demo: adminView(await access(env)) }, 201);
}

export async function closeDemo(req, env, { user }) {
  requireOwner(user);
  if (stateOf(await access(env)) === 'open') {
    await demoDb(env).prepare('UPDATE demo_access SET closed_at = ? WHERE id = 1').bind(nowIso()).run();
    await logActivity(env, user.id, 'demo.closed', 'demo', null, null);
  }
  return json({ demo: adminView(await access(env)) });
}

// ---- openbaar ----------------------------------------------------------------------------------------------------

export async function demoStatus(req, env) {
  return json({ open: stateOf(env.HOUSEHOLDS ? await access(env) : null) === 'open' });
}

const CLOSED = 'De demo is gesloten. Vraag degene van wie je de link kreeg om hem opnieuw open te zetten.';

export async function demoLogin(req, env) {
  await rateLimit(env, `demo:${clientIp(req)}`, 60, 600);
  const body = await readJson(req, 1000);
  // Een onvolledige invoer is geen poging.
  if (typeof body.pin !== 'string' || !PIN_RE.test(body.pin)) throw new HttpError(400, 'Vul de pincode van 4 cijfers in.');
  if (stateOf(env.HOUSEHOLDS ? await access(env) : null) !== 'open') throw new HttpError(403, CLOSED, { closed: true });

  // Controleren en tellen in één opdracht: ook met veel verzoeken tegelijk krijgt niemand meer dan drie pogingen.
  const hash = await hashPin(env, body.pin);
  const now = nowIso();
  const row = await demoDb(env).prepare(
    `UPDATE demo_access SET
       failed = CASE WHEN pin_hash = ? THEN 0 ELSE failed + 1 END,
       blocked_at = CASE WHEN pin_hash <> ? AND failed + 1 >= ? THEN ? END,
       logins = logins + (pin_hash = ?),
       last_login_at = CASE WHEN pin_hash = ? THEN ? ELSE last_login_at END
     WHERE id = 1 AND blocked_at IS NULL AND closed_at IS NULL AND expires_at > ? RETURNING *`
  ).bind(hash, hash, MAX_ATTEMPTS, now, hash, hash, now, now).first();
  if (!row) throw new HttpError(403, CLOSED, { closed: true });
  if (row.blocked_at) {
    try { await addNotification(env, 'demo', 'Demo geblokkeerd', `Er is ${MAX_ATTEMPTS} keer een verkeerde pincode ingevoerd. Open de demo opnieuw met een nieuwe pincode.`, '#/instellingen?tab=admin'); } catch (e) { console.error('demo-melding', e); }
    throw new HttpError(403, `De demo is geblokkeerd na ${MAX_ATTEMPTS} verkeerde pincodes. Vraag degene van wie je de link kreeg om hem opnieuw open te zetten.`, { closed: true });
  }
  if (row.pin_hash !== hash) {
    const left = MAX_ATTEMPTS - row.failed;
    throw new HttpError(403, `Verkeerde pincode. Nog ${left} ${left === 1 ? 'poging' : 'pogingen'}; daarna gaat de demo dicht.`);
  }
  return json({ token: await tokenFor(env, row.opening), user: visitor(), expires_at: row.expires_at });
}

const visitor = () => ({ ...DEMO_USER, role: 'member', household: 'Demo-wijnkelder' });

// ---- een bezoeker in de demo -------------------------------------------------------------------------------------

const bearer = (req) => /^Bearer\s+(.+)$/.exec(req.headers.get('Authorization') || '')?.[1] || '';
export const isDemoRequest = (req) => bearer(req).startsWith(TOKEN_PREFIX);

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const refuse = () => new HttpError(403, READ_ONLY, { demo: true });
const READ_RE = /^\s*(SELECT\b|PRAGMA table_info\()/i;
/** Database waar alleen uit gelezen kan worden. */
export function readOnlyDb(db) {
  return {
    prepare(sql) {
      if (!READ_RE.test(sql)) throw refuse();
      return db.prepare(sql);
    },
    async batch() { throw refuse(); },
  };
}

// De enige omgeving die code voor een bezoeker krijgt: bewust opgebouwd uit losse onderdelen, nooit `...env`.
function demoEnv(env) {
  const db = readOnlyDb(demoDb(env));
  return { DB: db, GLOBAL_DB: db, HOUSEHOLD_ID: null, SESSION_SECRET: env.SESSION_SECRET, ORIGIN: env.ORIGIN };
}

// Wijnnieuws is openbaar nieuws en staat centraal: alleen die twee instellingen zijn leesbaar, verder niets.
const NEWS_SQL = 'SELECT value FROM settings WHERE key = ?';
function newsEnv(env) {
  const prepare = (sql) => {
    if (sql !== NEWS_SQL) throw refuse();
    return { bind(key) {
      if (!['news', 'news.nl'].includes(key)) throw refuse();
      return env.DB.prepare(sql).bind(key);
    } };
  };
  return { ...demoEnv(env), GLOBAL_DB: { prepare } };
}

// Schermen die de gewone code tonen, met de gegevens van de demokelder.
const READS = new Set([
  'GET /api/wines', 'GET /api/wines/:id', 'POST /api/wines/check-duplicate', 'GET /api/locations', 'GET /api/locations/legacy', 'GET /api/occupancy',
  'GET /api/tastings', 'GET /api/history', 'GET /api/stats', 'GET /api/wishlist', 'GET /api/export.json', 'GET /api/export.csv',
  'GET /api/import/photo-candidates', 'GET /api/intake',
  'GET /api/insights/taste', 'GET /api/insights/price-quality', 'GET /api/insights/year', 'GET /api/insights/values',
  'GET /api/targets', 'GET /api/inventory', 'GET /api/gifts', 'GET /api/map/consumed', 'GET /api/notifications', 'GET /api/sommelier/chat',
  'GET /api/map', 'GET /api/producers', 'GET /api/producers/by-name', 'GET /api/producers/varianten', 'GET /api/producers/suggest',
]);

// Vaste antwoorden: persoonlijke instellingen (leeg) en voorbeelden van de AI.
const ANSWERS = {
  'GET /api/auth/me': () => json({ user: visitor() }),
  'GET /api/auth/passkeys': () => json({ passkeys: [] }),
  'GET /api/links': () => json({ links: [] }),
  'GET /api/links/notes-request': () => json({ status: 'none' }), // toont het aanvraagblok; aanvragen zelf wordt geweigerd
  'GET /api/wines/:id/share': () => json({ share: null, tasting_count: 0 }),
  'GET /api/notifications/prefs': () => json({ prefs: { weekly_day: 5, weekly_hour: 17, drink_window: 1, low_stock: 1 }, subscriptions: [], vapid_public_key: null, push_available: false }),
  'POST /api/notifications/read': () => json({ ok: true }), // de bel openen is kijken; er wordt niets opgeslagen
  'GET /api/ai/settings': answers.aiSettings,
  'POST /api/sommelier/tonight': answers.tonight,
  'POST /api/sommelier/dinner': answers.dinner,
  'POST /api/sommelier/chat': answers.chat,
  'POST /api/sommelier/restaurant': answers.restaurant,
  'POST /api/sommelier/scan': answers.scan,
  'POST /api/ai/recognize': answers.recognize,
  'POST /api/ai/pair': answers.pair,
  'POST /api/ai/dishes': answers.dishes,
  'POST /api/ai/review': answers.review,
};

export async function handleDemo(req, env, { r, params }) {
  const row = await access(env);
  const valid = row && sameText(bearer(req), await tokenFor(env, row.opening));
  if (!valid || stateOf(row) !== 'open') throw new HttpError(401, CLOSED);
  const key = `${r.method} ${r.path}`;
  const context = { params, user: visitor() };
  if (Object.hasOwn(ANSWERS, key)) return ANSWERS[key](req, demoEnv(env), context);
  if (key === 'GET /api/news') {
    // Nog geen nieuws opgehaald? Dan een lege pagina; een bezoeker start nooit het ophalen bij de bronnen.
    const news = newsEnv(env);
    return (await loadState(news)).items.length ? r.handler(req, news, context) : json({ sources: [], items: [], digest: null });
  }
  if (READS.has(key)) return r.handler(req, demoEnv(env), context);
  throw refuse();
}
