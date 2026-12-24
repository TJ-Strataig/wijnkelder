// Koppeling met de app Wijnnotities.
//
// Werkwijze (vergelijkbaar met "inloggen met …", OAuth 2.0 authorization code + PKCE):
// 1. Wijnnotities stuurt het lid naar de wijnkelder-webapp (#/koppelen). Daar logt het lid in met de eigen passkey
//    en bevestigt de koppeling; de webapp vraagt via POST /api/links/authorize een eenmalige code op.
// 2. De Wijnnotities-server wisselt die code (2 minuten geldig, eenmalig, met PKCE-verifier en vast terugkeeradres)
//    via POST /api/links/token in voor een toegangssleutel.
// 3. Met die sleutel kan Wijnnotities uitsluitend de routes onder /api/link/ gebruiken: de kelderlijst lezen
//    (zonder prijzen en locaties), etiketfoto's ophalen, de eigen oude proefnotities exporteren en flessen naar de
//    historie verplaatsen, en de eigen proefnotities bij kelderwijnen doorgeven (zie tastingSync.js). De sleutel werkt niet als gewone sessie, is intrekbaar en stopt zodra het lid is
//    uitgeschakeld of verwijderd. Alleen de SHA-256-hash wordt bewaard.
import {
  HttpError, json, readJson, uuid, randomToken, sha256Hex, b64url, nowIso, plusIso, str, oneOf, isoDate,
  rateLimit, clientIp, logActivity, BOTTLE_REMOVE_REASONS,
} from './util.js';
import { attachTastingsToBottles } from './tastingSync.js';
import { gdb } from './tenant.js';
import { makeInvite, isOwner, requirePasskey } from './auth.js';

const CLIENTS = { wijnnotities: { name: 'Wijnnotities', redirectEnv: 'WIJNNOTITIES_REDIRECT' } };
// Namen in het overzicht; 'claude' is geen OAuth-client (geen authorize/token-stroom), alleen een zelf aangemaakte sleutel.
const APP_NAMES = { wijnnotities: 'Wijnnotities', claude: 'Claude (connector, alleen lezen)', 'claude-rw': 'Claude (connector, lezen en wijzigen)' };
const CODE_TTL_MS = 2 * 60 * 1000;
const TOKEN_TTL_MS = 365 * 24 * 3600 * 1000;
const TOKEN_PREFIX = 'wkl_';
const TOKEN_RE = /^Bearer\s+(wkl_[A-Za-z0-9_-]{43})$/;
const B64URL = (min, max) => new RegExp(`^[A-Za-z0-9_-]{${min},${max}}$`);
const MAX_CONSUME = 50;

function client(env, id) {
  const c = Object.hasOwn(CLIENTS, id) ? CLIENTS[id] : null;
  if (!c) throw new HttpError(400, 'Onbekende app.');
  const redirect = String(env[c.redirectEnv] || '').trim();
  if (!redirect.startsWith('https://')) throw new HttpError(503, `De koppeling met ${c.name} is niet ingesteld.`);
  return { ...c, id, redirect };
}

async function sha256B64url(text) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

// ---- stap 1: ingelogd lid geeft toestemming (vanuit de wijnkelder-webapp) ----------------------------------

export async function authorize(req, env, { user }) {
  const body = await readJson(req, 20_000);
  const c = client(env, body.client);
  if (body.redirect_uri !== c.redirect) throw new HttpError(400, 'Ongeldig terugkeeradres.');
  if (typeof body.state !== 'string' || !B64URL(16, 200).test(body.state)) throw new HttpError(400, 'Ongeldige koppelaanvraag (state).');
  if (body.code_challenge_method !== 'S256' || typeof body.code_challenge !== 'string' || !B64URL(43, 43).test(body.code_challenge)) {
    throw new HttpError(400, 'Ongeldige koppelaanvraag (PKCE).');
  }
  await rateLimit(env, `link-authorize:${user.id}`, 20, 3600);
  await requirePasskey(env, user, body.confirm);
  const code = randomToken(32);
  await gdb(env).prepare('DELETE FROM app_link_codes WHERE expires_at < ?').bind(nowIso()).run();
  await gdb(env).prepare(
    'INSERT INTO app_link_codes (code_hash, user_id, client, redirect_uri, code_challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(await sha256Hex(code), user.id, c.id, c.redirect, body.code_challenge, plusIso(CODE_TTL_MS)).run();
  const params = new URLSearchParams({ code, state: body.state });
  return json({ redirect_url: `${c.redirect}${c.redirect.includes('?') ? '&' : '?'}${params}` });
}

// ---- stap 2: de server van de app wisselt de code in (server-naar-server, zonder sessie) -------------------

export async function token(req, env) {
  await rateLimit(env, `link-token:${clientIp(req)}`, 30, 600);
  const body = await readJson(req, 5000);
  const c = client(env, body.client);
  const invalid = () => new HttpError(400, 'Ongeldige of verlopen koppelcode.');
  if (typeof body.code !== 'string' || !B64URL(43, 43).test(body.code)) throw invalid();
  if (typeof body.code_verifier !== 'string' || !B64URL(43, 128).test(body.code_verifier)) throw invalid();
  // Eenmalig: de code wordt in dezelfde stap opgehaald én verwijderd.
  const row = await gdb(env).prepare('DELETE FROM app_link_codes WHERE code_hash = ? RETURNING *').bind(await sha256Hex(body.code)).first();
  if (!row || row.expires_at < nowIso() || row.client !== c.id || row.redirect_uri !== body.redirect_uri || row.redirect_uri !== c.redirect) throw invalid();
  if ((await sha256B64url(body.code_verifier)) !== row.code_challenge) throw invalid();
  const u = await gdb(env).prepare(
    'SELECT u.id, u.name, u.disabled, u.external_ref, COALESCE(h.disabled, 0) AS household_disabled FROM users u LEFT JOIN households h ON h.id = u.household_id WHERE u.id = ?'
  ).bind(row.user_id).first();
  if (!u || u.disabled || u.household_disabled) throw invalid();
  const accessToken = TOKEN_PREFIX + randomToken(32);
  const id = uuid();
  const expiresAt = plusIso(TOKEN_TTL_MS);
  await gdb(env).prepare('INSERT INTO app_links (id, user_id, client, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, u.id, c.id, await sha256Hex(accessToken), expiresAt).run();
  await logActivity(env, u.id, 'link.created', 'app_link', id, { app: c.name });
  // external_ref: het Wijnnotities-account waarvoor deze wijnkelder is uitgenodigd (null bij het oorspronkelijke huishouden).
  return json({ access_token: accessToken, token_type: 'Bearer', expires_at: expiresAt, user: { id: u.id, name: u.name, external_ref: u.external_ref || null } });
}

// ---- proefnotitieomgeving aanvragen (alleen eigen wijnkelders) ----------------------------------------------
// Wie een eigen wijnkelder heeft maar nog geen account in Wijnproefnotities, vraagt dat hier aan:
// 1. Het ingelogde lid krijgt een eenmalige aanvraagcode in een link naar de registratiepagina van Wijnproefnotities.
// 2. Bij het registreren wisselt de Wijnproefnotities-server de code in; die weet dan bij welke wijnkelder het nieuwe
//    account hoort (alleen id en naam). De code geeft geen toegang tot de wijnkelder.
// 3. De hoofdbeheerder keurt goed in Wijnproefnotities; pas dan wordt het account hier vastgelegd (external_ref, zie
//    linkDecideNotesRequest). Koppelen doet het lid daarna zelf, met de eigen passkey, zoals altijd.
// De aanvraag staat in app_link_codes; `client` geeft de stap aan. De hoofdbeheerder kan alleen een account
// vastleggen bij een wijnkelder waarvan het lid dat zelf heeft aangevraagd.
const REQUEST_OPEN = 'wijnnotities-aanvraag'; // link gemaakt, nog niet geregistreerd
const REQUEST_SENT = 'wijnnotities-aangemeld'; // geregistreerd, wacht op goedkeuring
const REQUEST_OPEN_TTL_MS = 60 * 60 * 1000;
const REQUEST_SENT_TTL_MS = 90 * 24 * 3600 * 1000;

const hasActiveLink = (env, userId) => gdb(env).prepare(
  "SELECT 1 FROM app_links WHERE user_id = ? AND client = 'wijnnotities' AND revoked_at IS NULL AND expires_at > ? LIMIT 1"
).bind(userId, nowIso()).first();

export async function notesRequestStatus(req, env, { user }) {
  if (!user.household_id) return json({ status: 'unavailable' }); // Angela en Tije hebben al een vast account
  if (await hasActiveLink(env, user.id)) return json({ status: 'linked' });
  const sent = await gdb(env).prepare('SELECT 1 FROM app_link_codes WHERE user_id = ? AND client = ? AND expires_at > ? LIMIT 1')
    .bind(user.id, REQUEST_SENT, nowIso()).first();
  if (sent) return json({ status: 'pending' });
  const u = await gdb(env).prepare('SELECT external_ref FROM users WHERE id = ?').bind(user.id).first();
  return json({ status: u?.external_ref ? 'approved' : 'none' });
}

export async function createNotesRequest(req, env, { user }) {
  if (!user.household_id) throw new HttpError(403, 'Aanvragen kan alleen vanuit een eigen wijnkelder.');
  const c = client(env, 'wijnnotities');
  if (await hasActiveLink(env, user.id)) throw new HttpError(409, 'Je wijnkelder is al gekoppeld met Wijnproefnotities.');
  await rateLimit(env, `notes-request:${user.id}`, 10, 86400);
  const code = randomToken(32);
  await gdb(env).batch([
    gdb(env).prepare('DELETE FROM app_link_codes WHERE user_id = ? AND client = ?').bind(user.id, REQUEST_OPEN),
    gdb(env).prepare(
      "INSERT INTO app_link_codes (code_hash, user_id, client, redirect_uri, code_challenge, expires_at) VALUES (?, ?, ?, ?, '', ?)"
    ).bind(await sha256Hex(code), user.id, REQUEST_OPEN, c.redirect, plusIso(REQUEST_OPEN_TTL_MS)),
  ]);
  await logActivity(env, user.id, 'notes.requested', 'user', user.id);
  // De code staat achter de #: hij komt niet in serverlogboeken of een Referer-header terecht.
  return json({ url: `${new URL(c.redirect).origin}/#/registreren/${code}` }, 201);
}

// Server-naar-server, zonder sessie: Wijnproefnotities wisselt de code in bij het registreren. Eenmalig.
export async function claimNotesRequest(req, env) {
  await rateLimit(env, `notes-claim:${clientIp(req)}`, 30, 600);
  const body = await readJson(req, 1000);
  const invalid = () => new HttpError(400, 'Deze aanvraag is verlopen of al gebruikt.');
  if (typeof body.code !== 'string' || !B64URL(43, 43).test(body.code)) throw invalid();
  const hash = await sha256Hex(body.code);
  const row = await gdb(env).prepare(
    'UPDATE app_link_codes SET client = ?, expires_at = ? WHERE code_hash = ? AND client = ? AND expires_at > ? RETURNING user_id'
  ).bind(REQUEST_SENT, plusIso(REQUEST_SENT_TTL_MS), hash, REQUEST_OPEN, nowIso()).first();
  if (!row) throw invalid();
  const u = await requestUser(env, row.user_id);
  if (!u) throw invalid();
  await gdb(env).prepare('DELETE FROM app_link_codes WHERE user_id = ? AND client = ? AND code_hash <> ?').bind(u.id, REQUEST_SENT, hash).run();
  return json({ user: { id: u.id, name: u.name } });
}

// Actief lid van een ingeschakelde eigen wijnkelder, of null.
const requestUser = (env, id) => gdb(env).prepare(
  'SELECT u.id, u.name, u.external_ref FROM users u JOIN households h ON h.id = u.household_id WHERE u.id = ? AND u.disabled = 0 AND h.disabled = 0'
).bind(id).first();

// ---- beheer door het lid zelf ------------------------------------------------------------------------------

export async function listLinks(req, env, { user }) {
  const rows = (await gdb(env).prepare(
    `SELECT id, client, created_at, last_used_at, expires_at FROM app_links
     WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC`
  ).bind(user.id, nowIso()).all()).results;
  return json({ links: rows.map((r) => ({ ...r, app: APP_NAMES[r.client] || r.client })) });
}

export async function revokeLink(req, env, { user, params }) {
  const res = await gdb(env).prepare('UPDATE app_links SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')
    .bind(nowIso(), params.id, user.id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Koppeling niet gevonden.');
  await logActivity(env, user.id, 'link.revoked', 'app_link', params.id);
  return json({ ok: true });
}

// ---- authenticatie met een koppelsleutel (alleen voor /api/link/*) -----------------------------------------

export async function authenticateLink(env, req) {
  const m = (req.headers.get('Authorization') || '').match(TOKEN_RE);
  if (!m) return null;
  const hash = await sha256Hex(m[1]);
  const row = await gdb(env).prepare(
    `SELECT l.id AS link_id, l.client, l.expires_at, l.revoked_at, l.last_used_at, u.id, u.name, u.role, u.disabled,
            u.household_id, COALESCE(h.disabled, 0) AS household_disabled
     FROM app_links l JOIN users u ON u.id = l.user_id LEFT JOIN households h ON h.id = u.household_id WHERE l.token_hash = ?`
  ).bind(hash).first();
  if (!row || !Object.hasOwn(CLIENTS, row.client) || row.revoked_at || row.disabled || row.household_disabled || row.expires_at < nowIso()) return null;
  await touchLink(env, row);
  return { id: row.id, name: row.name, role: row.role, household_id: row.household_id || null, linkId: row.link_id, client: row.client };
}

async function touchLink(env, row) {
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 3600 * 1000) {
    await gdb(env).prepare('UPDATE app_links SET last_used_at = ? WHERE id = ?').bind(nowIso(), row.link_id).run();
  }
}

// ---- Claude-connector (MCP): zelf aangemaakte sleutel, alleen lezen, alleen geldig op /mcp ---------------------
// Een ingelogd lid (passkey) maakt de sleutel aan in Instellingen; hij wordt één keer getoond en daarna alleen als
// SHA-256-hash bewaard. Andere prefix dan de Wijnnotities-sleutel, dus hij werkt niet op /api/link/* of als sessie,
// en omgekeerd werkt een sessie- of Wijnnotities-sleutel niet op /mcp.
// 'claude' = alleen lezen; 'claude-rw' = lezen en (beperkt) wijzigen. De keuze ligt vast bij het aanmaken.
const CLAUDE_CLIENT = 'claude';
const CLAUDE_RW_CLIENT = 'claude-rw';
const CLAUDE_CLIENTS = [CLAUDE_CLIENT, CLAUDE_RW_CLIENT];
const CLAUDE_PREFIX = 'wkc_';
// De sleutel mag in de header X-API-Key staan (zo vul je hem in Claude in: "No sign-in" + eigen header) of in
// Authorization, met of zonder "Bearer". Spaties eromheen worden genegeerd.
const CLAUDE_KEY_RE = /^(?:bearer\s+)?(wkc_[A-Za-z0-9_-]{43})$/i;
export const CLAUDE_KEY_HEADER = 'X-API-Key';
const CLAUDE_TTL_MS = 180 * 24 * 3600 * 1000;
const MAX_CLAUDE_LINKS = 3;

export async function createClaudeLink(req, env, { user }) {
  await rateLimit(env, `claude-link:${user.id}`, 10, 3600);
  const body = await readJson(req, 20_000);
  const write = body.write === true;
  const active = (await gdb(env).prepare('SELECT COUNT(*) AS n FROM app_links WHERE user_id = ? AND client IN (?, ?) AND revoked_at IS NULL AND expires_at > ?')
    .bind(user.id, ...CLAUDE_CLIENTS, nowIso()).first()).n;
  if (active >= MAX_CLAUDE_LINKS) throw new HttpError(409, `Je hebt al ${MAX_CLAUDE_LINKS} Claude-koppelingen. Trek er eerst een in.`);
  await requirePasskey(env, user, body.confirm);
  const token = CLAUDE_PREFIX + randomToken(32);
  const id = uuid();
  const expiresAt = plusIso(CLAUDE_TTL_MS);
  await gdb(env).prepare('INSERT INTO app_links (id, user_id, client, token_hash, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, user.id, write ? CLAUDE_RW_CLIENT : CLAUDE_CLIENT, await sha256Hex(token), expiresAt).run();
  await logActivity(env, user.id, 'link.created', 'app_link', id, { app: write ? 'Claude (lezen en wijzigen)' : 'Claude (alleen lezen)' });
  return json({ id, token, write, expires_at: expiresAt, mcp_url: `${new URL(req.url).origin}/mcp` }, 201);
}

// Rechten van een bestaande Claude-sleutel wijzigen (alleen lezen ↔ lezen en wijzigen); de sleutel zelf blijft gelijk.
// Alleen het lid zelf, ingelogd met een passkey-sessie, en alleen voor een actieve sleutel.
export async function setClaudeWrite(req, env, { user, params }) {
  const body = await readJson(req, 20_000);
  if (typeof body.write !== 'boolean') throw new HttpError(400, 'write moet true of false zijn.');
  if (body.write) await requirePasskey(env, user, body.confirm); // meer rechten geven vraagt een bevestiging, minder niet
  const client = body.write ? CLAUDE_RW_CLIENT : CLAUDE_CLIENT;
  const res = await gdb(env).prepare('UPDATE app_links SET client = ? WHERE id = ? AND user_id = ? AND client IN (?, ?) AND revoked_at IS NULL AND expires_at > ?')
    .bind(client, params.id, user.id, ...CLAUDE_CLIENTS, nowIso()).run();
  if (!res.meta.changes) throw new HttpError(404, 'Claude-koppeling niet gevonden.');
  await logActivity(env, user.id, 'link.updated', 'app_link', params.id, { app: APP_NAMES[client] });
  return json({ ok: true, id: params.id, write: body.write, app: APP_NAMES[client] });
}

// Geeft het lid achter een geldige Claude-sleutel, of null.
export function claudeKeyFrom(req) {
  for (const h of [CLAUDE_KEY_HEADER, 'Authorization']) {
    const m = (req.headers.get(h) || '').trim().match(CLAUDE_KEY_RE);
    if (m) return m[1];
  }
  return null;
}

export async function authenticateClaude(env, req) {
  const key = claudeKeyFrom(req);
  if (!key) return null;
  const row = await gdb(env).prepare(
    `SELECT l.id AS link_id, l.client, l.expires_at, l.revoked_at, l.last_used_at, u.id, u.name, u.role, u.disabled,
            u.household_id, COALESCE(h.disabled, 0) AS household_disabled
     FROM app_links l JOIN users u ON u.id = l.user_id LEFT JOIN households h ON h.id = u.household_id WHERE l.token_hash = ?`
  ).bind(await sha256Hex(key)).first();
  if (!row || !CLAUDE_CLIENTS.includes(row.client) || row.revoked_at || row.disabled || row.household_disabled || row.expires_at < nowIso()) return null;
  await touchLink(env, row);
  return { id: row.id, name: row.name, role: row.role, household_id: row.household_id || null, linkId: row.link_id, write: row.client === CLAUDE_RW_CLIENT };
}

// ---- koppel-API -------------------------------------------------------------------------------------------

// Alleen wat een proefnotitie-app nodig heeft: geen prijzen, locaties, notities of geschatte waarde.
const LINK_WINE_SQL = `SELECT w.id, w.name, w.producer, w.vintage, w.type, w.country, w.region, w.appellation, w.grapes, w.alcohol,
    w.volume_ml, w.drink_from, w.drink_until, w.description, w.label_image_key, w.back_image_key,
    (SELECT COUNT(*) FROM bottles b WHERE b.wine_id = w.id AND b.status = 'in_cellar') AS bottles_in_cellar
  FROM wines w`;

function toLinkWine(w) {
  let grapes = [];
  try { grapes = JSON.parse(w.grapes || '[]'); } catch { grapes = []; }
  const ext = w.label_image_key ? w.label_image_key.split('.').pop() : null;
  const backExt = w.back_image_key ? w.back_image_key.split('.').pop() : null;
  return {
    id: w.id, name: w.name, producer: w.producer, vintage: w.vintage, type: w.type, country: w.country, region: w.region,
    appellation: w.appellation, grapes: Array.isArray(grapes) ? grapes : [], alcohol: w.alcohol, volume_ml: w.volume_ml,
    drink_from: w.drink_from, drink_until: w.drink_until, description: w.description,
    bottles_in_cellar: w.bottles_in_cellar, photo: ext ? { type: ext } : null, back_photo: backExt ? { type: backExt } : null,
  };
}

async function linkWineById(env, id) {
  const w = await env.DB.prepare(`${LINK_WINE_SQL} WHERE w.id = ?`).bind(String(id)).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  return w;
}

export async function linkMe(req, env, { user }) {
  return json({ user: { id: user.id, name: user.name } });
}

export async function linkWines(req, env) {
  const rows = (await env.DB.prepare(
    `${LINK_WINE_SQL} WHERE EXISTS (SELECT 1 FROM bottles b WHERE b.wine_id = w.id AND b.status = 'in_cellar')
     ORDER BY COALESCE(w.producer, ''), w.name, w.vintage`
  ).all()).results;
  return json({ wines: rows.map(toLinkWine) });
}

export async function linkWineDetail(req, env, { params }) {
  return json({ wine: toLinkWine(await linkWineById(env, params.id)) });
}

// GET …/photo (voorkant) en …/back-photo (achterkant)
export async function linkPhoto(req, env, { params }) {
  const w = await linkWineById(env, params.id);
  const key = new URL(req.url).pathname.endsWith('/back-photo') ? w.back_image_key : w.label_image_key;
  if (!key) throw new HttpError(404, 'Deze wijn heeft geen foto.');
  const obj = await env.FOTOS.get(key);
  if (!obj) throw new HttpError(404, 'Foto niet gevonden.');
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

export async function linkBottles(req, env, { params }) {
  await linkWineById(env, params.id);
  const rows = (await env.DB.prepare(
    `SELECT b.id, b.size_ml, b.purchase_date, b.gifted, b.location, s.name AS slot_name, r.name AS rack_name, l.name AS location_name
     FROM bottles b LEFT JOIN slots s ON s.id = b.slot_id LEFT JOIN racks r ON r.id = s.rack_id LEFT JOIN cellar_locations l ON l.id = r.location_id
     WHERE b.wine_id = ? AND b.status = 'in_cellar' ORDER BY COALESCE(b.purchase_date, b.added_at), b.added_at`
  ).bind(params.id).all()).results;
  return json({
    bottles: rows.map((b) => ({
      id: b.id, size_ml: b.size_ml, purchase_date: b.purchase_date, gifted: !!b.gifted,
      location: [b.location_name, b.rack_name, b.slot_name].filter(Boolean).join(' · ') || b.location || null,
    })),
  });
}

// Eén of meer flessen van deze wijn naar de historie: alles of niets.
export async function linkConsume(req, env, { user, params }) {
  const w = await linkWineById(env, params.id);
  const body = await readJson(req, 10_000);
  const ids = Array.isArray(body.bottle_ids) ? [...new Set(body.bottle_ids.map(String))] : [];
  if (!ids.length || ids.length > MAX_CONSUME || ids.some((id) => !/^[0-9a-f-]{36}$/.test(id))) {
    throw new HttpError(400, `Kies 1 tot ${MAX_CONSUME} flessen.`);
  }
  const reason = oneOf(body.reason, BOTTLE_REMOVE_REASONS, { name: 'Reden' }) || 'consumed';
  const date = isoDate(body.date, { name: 'Datum' }) || nowIso().slice(0, 10);
  const note = str(body.note, { max: 1000 });
  const marks = ids.map(() => '?').join(', ');
  // De telling in de WHERE is een niet-gecorreleerde subquery: SQLite berekent die één keer, vóór de eerste wijziging.
  // Staat ook maar één gekozen fles niet (meer) in de kelder, dan wordt er niets gewijzigd.
  const res = await env.DB.prepare(
    `UPDATE bottles SET status = ?, removed_by = ?, removed_at = ?, removed_reason = ?, removed_note = ?
     WHERE wine_id = ? AND status = 'in_cellar' AND id IN (${marks})
       AND (SELECT COUNT(*) FROM bottles WHERE wine_id = ? AND status = 'in_cellar' AND id IN (${marks})) = ?`
  ).bind(reason, user.id, date, reason, note, w.id, ...ids, w.id, ...ids, ids.length).run();
  if (res.meta.changes !== ids.length) throw new HttpError(409, 'Een of meer flessen staan niet (meer) in de kelder. Vernieuw de lijst.');
  await env.DB.prepare('UPDATE wines SET updated_at = ? WHERE id = ?').bind(nowIso(), w.id).run();
  await logActivity(env, user.id, 'bottle.removed', 'wine', w.id, { name: w.name, reason, quantity: ids.length, via: 'Wijnnotities' });
  // Een notitie die Wijnnotities net heeft doorgegeven, komt zo meteen bij de afgeboekte fles in de historie.
  if (reason === 'consumed') await attachTastingsToBottles(env, w.id).catch((e) => console.error('notitie koppelen aan fles', e));
  const left = (await env.DB.prepare("SELECT COUNT(*) AS n FROM bottles WHERE wine_id = ? AND status = 'in_cellar'").bind(w.id).first()).n;
  return json({ moved: ids.length, bottles_in_cellar: left });
}

// Eigen proefnotities uit de wijnkelder, om eenmalig over te zetten naar Wijnnotities. Notities die al uit Wijnnotities
// komen (source = 'wijnnotities') horen daar niet bij: die zouden anders dubbel terugkomen.
export async function linkTastings(req, env, { user }) {
  const tastings = (await env.DB.prepare(
    'SELECT * FROM tasting_notes WHERE user_id = ? ORDER BY tasted_at, created_at'
  ).bind(user.id).all()).results.filter((t) => !t.source).map((t) => ({
    id: t.id, wine_id: t.wine_id, bottle_id: t.bottle_id, tasted_at: t.tasted_at, rating: t.rating, appearance: t.appearance, nose: t.nose,
    palate: t.palate, finish: t.finish, notes: t.notes, occasion: t.occasion, paired_with: t.paired_with, would_buy_again: t.would_buy_again, created_at: t.created_at,
  }));
  const wineIds = [...new Set(tastings.map((t) => t.wine_id))];
  const wines = [];
  for (let i = 0; i < wineIds.length; i += 50) {
    const chunk = wineIds.slice(i, i + 50);
    wines.push(...(await env.DB.prepare(`${LINK_WINE_SQL} WHERE w.id IN (${chunk.map(() => '?').join(', ')})`).bind(...chunk).all()).results);
  }
  return json({
    tastings: tastings.map((t) => ({ ...t, would_buy_again: t.would_buy_again === null ? null : !!t.would_buy_again })),
    wines: wines.map(toLinkWine),
  });
}

// De app trekt zijn eigen sleutel in (bij ontkoppelen in Wijnnotities).
export async function linkRevokeSelf(req, env, { user }) {
  await gdb(env).prepare('UPDATE app_links SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(nowIso(), user.linkId).run();
  await logActivity(env, user.id, 'link.revoked', 'app_link', user.linkId, { by: 'app' });
  return json({ ok: true });
}

// ---- uitnodigen vanuit Wijnnotities (alleen met de koppelsleutel van de hoofdbeheerder) ---------------------
// Wijnnotities vraagt een uitnodiging voor een eigen wijnkelder aan voor één van zijn gebruikers. `ref` is het
// Wijnnotities-account; alleen dat account kan de nieuwe wijnkelder later koppelen (zie token → external_ref).

const REF_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function linkCreateInvite(req, env, { user }) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder kan uitnodigen.');
  await rateLimit(env, `link-invite:${user.id}`, 20, 86400);
  const body = await readJson(req, 2000);
  const name = str(body.name, { max: 60, required: true, name: 'Naam' });
  if (typeof body.ref !== 'string' || !REF_RE.test(body.ref)) throw new HttpError(400, 'Ongeldig account.');
  // Een account krijgt maar één eigen wijnkelder: bestaat er al een (of een open uitnodiging), dan geen nieuwe.
  const existing = await gdb(env).prepare('SELECT id FROM users WHERE external_ref = ? AND disabled = 0').bind(body.ref).first();
  if (existing) throw new HttpError(409, 'Deze gebruiker heeft al een eigen wijnkelder.');
  await gdb(env).prepare('DELETE FROM invites WHERE external_ref = ? AND used_at IS NULL').bind(body.ref).run();
  const inv = await makeInvite(env, user, { name, role: 'admin', ownCellar: true, externalRef: body.ref });
  return json({ id: inv.id, token: inv.token, expires_in_hours: inv.expiresInHours }, 201);
}

// Besluit van de hoofdbeheerder (in Wijnproefnotities) over een aanvraag vanuit een eigen wijnkelder. Goedkeuren legt
// het account vast; het geeft niemand toegang tot de wijnkelder, koppelen doet het lid zelf.
export async function linkDecideNotesRequest(req, env, { user }) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder kan aanvragen beoordelen.');
  const body = await readJson(req, 2000);
  if (typeof body.approve !== 'boolean') throw new HttpError(400, 'approve moet true of false zijn.');
  if (typeof body.user_id !== 'string' || !REF_RE.test(body.user_id)) throw new HttpError(400, 'Ongeldig wijnkelderaccount.');
  const clear = () => gdb(env).prepare('DELETE FROM app_link_codes WHERE user_id = ? AND client IN (?, ?)').bind(body.user_id, REQUEST_OPEN, REQUEST_SENT);
  if (!body.approve) {
    await clear().run();
    return json({ ok: true });
  }
  if (typeof body.ref !== 'string' || !REF_RE.test(body.ref)) throw new HttpError(400, 'Ongeldig account.');
  const target = await requestUser(env, body.user_id);
  if (!target) throw new HttpError(404, 'Deze wijnkelder bestaat niet meer of is uitgeschakeld.');
  if (target.external_ref === body.ref) return json({ ok: true }); // eerdere poging lukte hier al
  const sent = await gdb(env).prepare('SELECT 1 FROM app_link_codes WHERE user_id = ? AND client = ? AND expires_at > ? LIMIT 1')
    .bind(target.id, REQUEST_SENT, nowIso()).first();
  if (!sent) throw new HttpError(409, 'Er is geen geldige aanvraag van deze wijnkelder.');
  if (await hasActiveLink(env, target.id)) throw new HttpError(409, 'Deze wijnkelder is al gekoppeld aan een ander account.');
  const other = await gdb(env).prepare('SELECT 1 FROM users WHERE external_ref = ? AND disabled = 0 AND id <> ?').bind(body.ref, target.id).first();
  if (other) throw new HttpError(409, 'Dit account heeft al een andere wijnkelder.');
  await gdb(env).batch([gdb(env).prepare('UPDATE users SET external_ref = ? WHERE id = ?').bind(body.ref, target.id), clear()]);
  await logActivity(env, user.id, 'notes.approved', 'user', target.id, { name: target.name });
  return json({ ok: true });
}

// Status per Wijnnotities-account: heeft het een eigen wijnkelder of een open uitnodiging?
export async function linkInviteStatus(req, env, { user }) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder kan dit zien.');
  const users = (await gdb(env).prepare(
    `SELECT u.external_ref AS ref, u.disabled, COALESCE(h.disabled, 0) AS household_disabled FROM users u
     LEFT JOIN households h ON h.id = u.household_id WHERE u.external_ref IS NOT NULL`
  ).all()).results;
  const invites = (await gdb(env).prepare('SELECT external_ref AS ref, expires_at FROM invites WHERE external_ref IS NOT NULL AND used_at IS NULL AND expires_at > ?')
    .bind(nowIso()).all()).results;
  const out = {};
  for (const i of invites) out[i.ref] = { status: 'invited', expires_at: i.expires_at };
  for (const u of users) out[u.ref] = { status: u.disabled || u.household_disabled ? 'disabled' : 'active' };
  return json({ accounts: out });
}

export function removedTastingEndpoint() {
  throw new HttpError(410, 'Proefnotities maak je voortaan in Wijnnotities.');
}
