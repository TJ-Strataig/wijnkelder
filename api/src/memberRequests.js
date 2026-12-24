// Leden aanvragen voor een eigen wijnkelder. Uitnodigen blijft voorbehouden aan de hoofdbeheerder:
// 1. De beheerder van een eigen wijnkelder vraagt onder Beheer een lid aan (alleen een naam; altijd de rol "lid").
// 2. De hoofdbeheerder keurt goed of wijst af.
// 3. Na goedkeuring maakt de aanvrager zelf de uitnodigingslink (48 uur geldig, eenmalig) en stuurt die door.
//    Registreren loopt daarna via dezelfde route als elke uitnodiging (auth.js) en zet het lid in dat huishouden.
//
// Een aanvraag is een rij in `invites` met het huishouden in household_id. Zolang er geen link is, staat er in token_hash
// een markering in plaats van een SHA-256-hash; geen enkel token kan daarop uitkomen. Er is dus geen migratie nodig, en
// verlopen aanvragen verdwijnen met de bestaande opschoning.
import { HttpError, json, readJson, uuid, randomToken, sha256Hex, nowIso, plusIso, str, rateLimit, logActivity } from './util.js';
import { gdb, tenantEnv } from './tenant.js';
import { isOwner, requirePasskey } from './auth.js';
import { broadcast } from './sommelier.js';

const PENDING = 'aanvraag:';
const APPROVED = 'akkoord:';
const REQUEST_TTL_MS = 90 * 24 * 3600 * 1000;
const LINK_HOURS = 48;
const MAX_OPEN = 10; // per wijnkelder
const ADMIN_PAGE = '#/instellingen?tab=admin';

const statusOf = (hash) => (hash.startsWith(PENDING) ? 'pending' : hash.startsWith(APPROVED) ? 'approved' : 'invited');

// Melding (🔔 en push) in een ander huishouden dan dat van de aanroeper; een storing daarin houdt de actie niet tegen.
async function notify(env, ctx, householdId, payload, onlyUsersWith) {
  const target = tenantEnv({ ...env, DB: gdb(env), GLOBAL_DB: undefined }, householdId);
  const sending = broadcast(target, { ...payload, link: ADMIN_PAGE }, { kind: 'member_request', onlyUsersWith }).catch((e) => console.error('melding aanvraag', e));
  if (ctx?.waitUntil) ctx.waitUntil(sending); else await sending;
}

const adminsOf = async (env, householdId) => new Set((await gdb(env).prepare(
  "SELECT id FROM users WHERE role = 'admin' AND disabled = 0 AND household_id IS ?"
).bind(householdId).all()).results.map((u) => u.id));

function requireOwnCellar(user) {
  if (!user.household_id) throw new HttpError(403, 'Aanvragen kan alleen vanuit een eigen wijnkelder.');
}

// De hoofdbeheerder ziet de aanvragen van alle eigen wijnkelders, een andere beheerder alleen die van de eigen wijnkelder.
export async function listMemberRequests(req, env, { user }) {
  const owner = isOwner(user);
  const rows = (await gdb(env).prepare(
    `SELECT i.id, i.name, i.token_hash, i.created_at, i.expires_at, h.name AS household, u.name AS requested_by
     FROM invites i JOIN households h ON h.id = i.household_id LEFT JOIN users u ON u.id = i.created_by
     WHERE i.used_at IS NULL AND i.expires_at > ? AND (? = 1 OR i.household_id = ?) ORDER BY i.created_at`
  ).bind(nowIso(), owner ? 1 : 0, user.household_id || null).all()).results;
  return json({ can_decide: owner, requests: rows.map(({ token_hash: hash, ...r }) => ({ ...r, status: statusOf(hash) })) });
}

export async function createMemberRequest(req, env, { user, ctx }) {
  requireOwnCellar(user);
  const body = await readJson(req, 2000);
  const name = str(body.name, { max: 60, required: true, name: 'Naam' });
  if (!name) throw new HttpError(400, 'Naam is verplicht.'); // alleen spaties
  const open = (await gdb(env).prepare('SELECT name FROM invites WHERE household_id = ? AND used_at IS NULL AND expires_at > ?')
    .bind(user.household_id, nowIso()).all()).results;
  if (open.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, `Er staat al een aanvraag open voor ${name}.`);
  if (open.length >= MAX_OPEN) throw new HttpError(409, `Er staan al ${MAX_OPEN} aanvragen open. Trek er eerst een in.`);
  await rateLimit(env, `member-request:${user.household_id}`, 20, 86400);
  const id = uuid();
  await gdb(env).prepare(
    "INSERT INTO invites (id, token_hash, name, role, created_by, expires_at, household_id) VALUES (?, ?, ?, 'member', ?, ?, ?)"
  ).bind(id, PENDING + id, name, user.id, plusIso(REQUEST_TTL_MS), user.household_id).run();
  await logActivity(env, user.id, 'member.requested', 'invite', id, { name });
  const household = (await gdb(env).prepare('SELECT name FROM households WHERE id = ?').bind(user.household_id).first())?.name;
  await notify(env, ctx, null, { title: 'Nieuw lid aangevraagd', body: `${user.name} wil ${name} toevoegen aan ${household}.` }, await adminsOf(env, null));
  return json({ id, name, status: 'pending' }, 201);
}

export async function decideMemberRequest(req, env, { user, params, ctx }) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder kan aanvragen beoordelen.');
  const body = await readJson(req, 1000);
  if (typeof body.approve !== 'boolean') throw new HttpError(400, 'approve moet true of false zijn.');
  // Eén voorwaardelijke opdracht: een aanvraag die intussen is ingetrokken of al beoordeeld, verandert niet meer.
  const where = 'WHERE id = ? AND household_id IS NOT NULL AND used_at IS NULL AND expires_at > ? AND token_hash = ? RETURNING name, household_id';
  const key = [params.id, nowIso(), PENDING + params.id];
  const row = body.approve
    ? await gdb(env).prepare(`UPDATE invites SET token_hash = ?, expires_at = ? ${where}`).bind(APPROVED + params.id, plusIso(REQUEST_TTL_MS), ...key).first()
    : await gdb(env).prepare(`DELETE FROM invites ${where}`).bind(...key).first();
  if (!row) throw new HttpError(409, 'Deze aanvraag is al beoordeeld, ingetrokken of verlopen.');
  await logActivity(env, user.id, body.approve ? 'member.approved' : 'member.rejected', 'invite', params.id, { name: row.name });
  await notify(env, ctx, row.household_id, body.approve
    ? { title: 'Nieuw lid goedgekeurd', body: `${row.name} mag erbij. Maak onder Beheer de uitnodigingslink en stuur die door.` }
    : { title: 'Nieuw lid afgewezen', body: `De aanvraag voor ${row.name} is niet goedgekeurd.` }, await adminsOf(env, row.household_id));
  return json({ ok: true });
}

// Na goedkeuring: de link maken, of een nieuwe als de vorige kwijt is (de oude werkt dan niet meer).
export async function createMemberLink(req, env, { user, params }) {
  requireOwnCellar(user);
  await requirePasskey(env, user, (await readJson(req, 20_000)).confirm); // de link geeft blijvende toegang
  const token = randomToken(32);
  const row = await gdb(env).prepare(
    `UPDATE invites SET token_hash = ?, expires_at = ?
     WHERE id = ? AND household_id = ? AND used_at IS NULL AND expires_at > ? AND token_hash <> ? RETURNING name`
  ).bind(await sha256Hex(token), plusIso(LINK_HOURS * 3600 * 1000), params.id, user.household_id, nowIso(), PENDING + params.id).first();
  if (!row) throw new HttpError(409, 'Deze aanvraag is nog niet goedgekeurd, al gebruikt of verlopen.');
  await logActivity(env, user.id, 'invite.created', 'invite', params.id, { name: row.name, role: 'member' });
  return json({ id: params.id, name: row.name, token, expiresInHours: LINK_HOURS }, 201);
}

// Intrekken kan in elke stap, door de eigen wijnkelder of de hoofdbeheerder; een verstuurde link werkt dan niet meer.
export async function withdrawMemberRequest(req, env, { user, params }) {
  const row = await gdb(env).prepare(
    'DELETE FROM invites WHERE id = ? AND household_id IS NOT NULL AND used_at IS NULL AND (? = 1 OR household_id = ?) RETURNING name'
  ).bind(params.id, isOwner(user) ? 1 : 0, user.household_id || null).first();
  if (!row) throw new HttpError(404, 'Aanvraag niet gevonden.');
  await logActivity(env, user.id, 'member.withdrawn', 'invite', params.id, { name: row.name });
  return json({ ok: true });
}
