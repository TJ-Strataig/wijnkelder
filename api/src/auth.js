// Passkey-login (WebAuthn) en sessiebeheer.
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import {
  HttpError, json, readJson, uuid, randomToken, sha256Hex, b64url, b64urlDecode,
  nowIso, plusIso, str, oneOf, rateLimit, clientIp, logActivity,
} from './util.js';
import { gdb, householdOf, tenantEnv, syncMember } from './tenant.js';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const SESSION_SLIDING_MS = 30 * 24 * 3600 * 1000;
const SESSION_ABSOLUTE_MS = 90 * 24 * 3600 * 1000;

function rp(env) {
  if (!env.RP_ID || !env.ORIGIN) throw new HttpError(500, 'Server is niet volledig geconfigureerd (RP_ID/ORIGIN).');
  const origins = env.ORIGIN.split(',').map((s) => s.trim());
  // Tijdens een verhuizing werkt de app op twee adressen. Een passkey hoort bij de hostnaam waarop hij is gemaakt.
  const origin = origins.includes(env.SITE_ORIGIN) ? env.SITE_ORIGIN : origins[0];
  return { rpID: origin === origins[0] ? env.RP_ID : new URL(origin).hostname, rpName: env.RP_NAME || 'Wijnkelder', origin: [origin] };
}

async function storeChallenge(env, kind, challenge, { userId = null, inviteId = null, payload = null } = {}) {
  const id = uuid();
  await gdb(env).prepare('DELETE FROM challenges WHERE expires_at < ?').bind(nowIso()).run();
  await gdb(env).prepare('INSERT INTO challenges (id, kind, challenge, user_id, invite_id, payload, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, kind, challenge, userId, inviteId, payload ? JSON.stringify(payload) : null, plusIso(CHALLENGE_TTL_MS))
    .run();
  return id;
}

async function consumeChallenge(env, id, kind) {
  if (!id || typeof id !== 'string') throw new HttpError(400, 'Ontbrekende challenge.');
  const row = await gdb(env).prepare('SELECT * FROM challenges WHERE id = ? AND kind = ?').bind(id, kind).first();
  await gdb(env).prepare('DELETE FROM challenges WHERE id = ?').bind(id).run();
  if (!row || row.expires_at < nowIso()) throw new HttpError(400, 'De aanmeldpoging is verlopen. Probeer opnieuw.');
  return { ...row, payload: row.payload ? JSON.parse(row.payload) : null };
}

async function createSession(env, req, userId) {
  const token = randomToken(32);
  const hash = await sha256Hex(token);
  await gdb(env).prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, absolute_expires_at, user_agent) VALUES (?, ?, ?, ?, ?)'
  ).bind(hash, userId, plusIso(SESSION_SLIDING_MS), plusIso(SESSION_ABSOLUTE_MS), (req.headers.get('User-Agent') || '').slice(0, 200)).run();
  return token;
}

// Wordt door de router gebruikt om de ingelogde gebruiker te bepalen.
export async function authenticate(env, req) {
  const header = req.headers.get('Authorization') || '';
  const m = header.match(/^Bearer\s+([A-Za-z0-9_-]{20,200})$/);
  if (!m) return null;
  const hash = await sha256Hex(m[1]);
  const row = await gdb(env).prepare(
    `SELECT s.token_hash, s.expires_at, s.absolute_expires_at, s.last_seen_at, u.id, u.name, u.role, u.disabled, u.household_id,
            COALESCE(h.disabled, 0) AS household_disabled
     FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN households h ON h.id = u.household_id WHERE s.token_hash = ?`
  ).bind(hash).first();
  if (!row) return null;
  const now = nowIso();
  if (row.disabled || row.household_disabled || row.expires_at < now || row.absolute_expires_at < now) {
    await gdb(env).prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
    return null;
  }
  // Glijdende verlenging, maximaal 1x per uur schrijven.
  if (Date.now() - Date.parse(row.last_seen_at) > 3600 * 1000) {
    const newExp = new Date(Math.min(Date.now() + SESSION_SLIDING_MS, Date.parse(row.absolute_expires_at))).toISOString();
    await gdb(env).prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?').bind(now, newExp, hash).run();
  }
  return { id: row.id, name: row.name, role: row.role, household_id: row.household_id || null, tokenHash: hash };
}

function credentialRowToDescriptor(c) {
  return { id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined };
}

// ---- registratie (alleen via uitnodiging of eenmalige bootstrap) -----------

export async function registerOptions(req, env) {
  await rateLimit(env, `reg:${clientIp(req)}`, 10, 600);
  const body = await readJson(req, 10_000);
  const { rpID, rpName } = rp(env);

  let name, role, inviteId = null;
  if (body.invite) {
    const hash = await sha256Hex(String(body.invite));
    const inv = await gdb(env).prepare(
      'SELECT i.*, COALESCE(h.disabled, 0) AS household_disabled FROM invites i LEFT JOIN households h ON h.id = i.household_id WHERE i.token_hash = ?'
    ).bind(hash).first();
    if (!inv || inv.used_at || inv.household_disabled || inv.expires_at < nowIso()) throw new HttpError(400, 'Deze uitnodiging is ongeldig of verlopen.');
    if (inv.new_household && !env.HOUSEHOLDS) throw new HttpError(503, 'Eigen wijnkelders zijn nog niet ingesteld op de server.');
    name = inv.name;
    role = inv.role;
    inviteId = inv.id;
  } else if (body.bootstrap) {
    const count = (await gdb(env).prepare('SELECT COUNT(*) AS n FROM users').first()).n;
    if (count > 0) throw new HttpError(403, 'Er bestaat al een beheerder. Vraag een uitnodiging aan.');
    if (!env.BOOTSTRAP_SECRET || String(body.bootstrap) !== env.BOOTSTRAP_SECRET) {
      throw new HttpError(403, 'Onjuist opstartwachtwoord.');
    }
    name = str(body.name, { max: 60, required: true, name: 'Naam' });
    role = 'admin';
  } else {
    throw new HttpError(400, 'Registreren kan alleen met een uitnodiging.');
  }

  const userId = uuid();
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: new TextEncoder().encode(userId),
    userName: name,
    userDisplayName: name,
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    timeout: 120_000,
  });
  const challengeId = await storeChallenge(env, 'register', options.challenge, { userId, inviteId, payload: { name, role } });
  return json({ challengeId, options });
}

export async function registerVerify(req, env) {
  await rateLimit(env, `reg:${clientIp(req)}`, 10, 600);
  const body = await readJson(req, 50_000);
  const ch = await consumeChallenge(env, body.challengeId, 'register');
  const { rpID, origin } = rp(env);

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge: ch.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch (e) {
    throw new HttpError(400, 'Passkey kon niet worden geverifieerd.');
  }
  if (!verification.verified) throw new HttpError(400, 'Passkey kon niet worden geverifieerd.');

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  const { name, role } = ch.payload;

  if (ch.invite_id) {
    // Uitnodiging atomisch afboeken: voorkomt dubbel gebruik.
    const upd = await gdb(env).prepare(
      `UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?
       AND NOT EXISTS (SELECT 1 FROM households h WHERE h.id = invites.household_id AND h.disabled = 1)`)
      .bind(nowIso(), ch.invite_id, nowIso()).run();
    if (!upd.meta.changes) throw new HttpError(400, 'Deze uitnodiging is al gebruikt of verlopen.');
  } else {
    const count = (await gdb(env).prepare('SELECT COUNT(*) AS n FROM users').first()).n;
    if (count > 0) throw new HttpError(403, 'Er bestaat al een beheerder.');
  }

  const label = str(body.label, { max: 60 }) || 'Passkey';
  // Uitnodiging voor een eigen wijnkelder: nieuw huishouden met een eigen, lege database; de genodigde beheert het.
  const inv = ch.invite_id ? await gdb(env).prepare('SELECT household_id, new_household, external_ref, created_by FROM invites WHERE id = ?').bind(ch.invite_id).first() : null;
  const householdId = inv?.new_household ? uuid() : (inv?.household_id || null);
  const statements = [];
  if (inv?.new_household) {
    statements.push(gdb(env).prepare('INSERT INTO households (id, name, created_by) VALUES (?, ?, ?)').bind(householdId, inv.new_household, inv.created_by));
  }
  statements.push(
    gdb(env).prepare('INSERT INTO users (id, name, role, household_id, external_ref) VALUES (?, ?, ?, ?, ?)')
      .bind(ch.user_id, name, role, householdId, inv?.external_ref || null),
    gdb(env).prepare(
      'INSERT INTO credentials (id, user_id, public_key, counter, transports, device_type, backed_up, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(credential.id, ch.user_id, b64url(credential.publicKey), credential.counter, JSON.stringify(credential.transports || []),
      credentialDeviceType, credentialBackedUp ? 1 : 0, label),
  );
  await gdb(env).batch(statements);
  await syncMember(env, householdId, { id: ch.user_id, name, role, disabled: 0 });
  await logActivity(tenantEnv(env, householdId), ch.user_id, 'user.registered', 'user', ch.user_id, { name, role });
  const token = await createSession(env, req, ch.user_id);
  return json({ token, user: { id: ch.user_id, name, role, household: householdId ? inv?.new_household || null : null } }, 201);
}

// ---- inloggen (discoverable credentials, geen gebruikersnaam nodig) ---------

export async function loginOptions(req, env) {
  await rateLimit(env, `login:${clientIp(req)}`, 30, 600);
  const { rpID } = rp(env);
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: [], timeout: 120_000 });
  const challengeId = await storeChallenge(env, 'login', options.challenge);
  return json({ challengeId, options });
}

export async function loginVerify(req, env) {
  await rateLimit(env, `login:${clientIp(req)}`, 30, 600);
  const body = await readJson(req, 50_000);
  const ch = await consumeChallenge(env, body.challengeId, 'login');
  const cred = await verifyPasskey(env, body.response, ch.challenge);
  const user = await gdb(env).prepare(
    'SELECT u.id, u.name, u.role, u.household_id, COALESCE(h.disabled, 0) AS household_disabled FROM users u LEFT JOIN households h ON h.id = u.household_id WHERE u.id = ?'
  ).bind(cred.user_id).first();
  if (user.household_disabled) throw new HttpError(403, 'Deze wijnkelder is uitgeschakeld.');
  const token = await createSession(env, req, user.id);
  await logActivity(tenantEnv(env, user.household_id), user.id, 'user.login', 'user', user.id);
  return json({ token, user: { id: user.id, name: user.name, role: user.role } });
}

// ---- verhuizing naar een ander adres ---------------------------------------------------------------------------
// Een passkey werkt alleen op het adres waar hij is gemaakt. Wie op het oude adres een passkey gebruikt, krijgt een
// eenmalige code en maakt daarmee op het nieuwe adres een nieuwe passkey voor hetzelfde account. De code is geen sessie:
// zonder nieuwe passkey geeft hij nergens toegang toe. Oude passkeys blijven op het oude adres werken (terugvaloptie).

const MOVE_TTL_MS = 10 * 60 * 1000;
const MOVE_PREFS_MAX = 20_000;
const MOVE_USER_SQL = `SELECT u.id, u.name, u.role, u.disabled, u.household_id, COALESCE(h.disabled, 0) AS household_disabled
  FROM users u LEFT JOIN households h ON h.id = u.household_id WHERE u.id = ?`;

async function movingUser(env, userId) {
  const user = await gdb(env).prepare(MOVE_USER_SQL).bind(userId).first();
  if (!user || user.disabled || user.household_disabled) throw new HttpError(403, 'Dit account is uitgeschakeld.');
  return user;
}

// Op het oude adres, met een antwoord op /api/auth/login/options. `prefs`: voorkeuren van dit apparaat (thema en dergelijke).
export async function startMove(req, env) {
  await rateLimit(env, `login:${clientIp(req)}`, 30, 600);
  const body = await readJson(req, 50_000 + MOVE_PREFS_MAX);
  const prefs = {};
  for (const [k, v] of Object.entries(body.prefs && typeof body.prefs === 'object' ? body.prefs : {})) {
    if (/^wijnkelder\.[a-z.-]{1,40}$/.test(k) && typeof v === 'string') prefs[k] = v;
  }
  const payload = JSON.stringify(prefs);
  const ch = await consumeChallenge(env, body.challengeId, 'login');
  const cred = await verifyPasskey(env, body.response, ch.challenge);
  await movingUser(env, cred.user_id);
  const code = randomToken(32);
  await gdb(env).prepare('INSERT INTO challenges (id, kind, challenge, user_id, payload, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(code), 'move', '', cred.user_id, payload.length <= MOVE_PREFS_MAX ? payload : '{}', plusIso(MOVE_TTL_MS)).run();
  return json({ code });
}

const MOVE_EXPIRED = 'Deze overstap is verlopen of al gebruikt. Begin opnieuw op het oude adres.';

// Op het nieuwe adres. De code blijft geldig tot de passkey is gemaakt, zodat afbreken en opnieuw proberen kan.
export async function moveOptions(req, env) {
  await rateLimit(env, `reg:${clientIp(req)}`, 10, 600);
  const body = await readJson(req, 10_000);
  const row = await gdb(env).prepare("SELECT user_id FROM challenges WHERE id = ? AND kind = 'move' AND expires_at > ?")
    .bind(await sha256Hex(String(body.code || '')), nowIso()).first();
  if (!row) throw new HttpError(400, MOVE_EXPIRED);
  const user = await movingUser(env, row.user_id);
  const { options, challengeId } = await registrationForUser(env, user, 'move-passkey');
  return json({ challengeId, options, name: user.name });
}

export async function finishMove(req, env) {
  await rateLimit(env, `reg:${clientIp(req)}`, 10, 600);
  const body = await readJson(req, 50_000);
  const ch = await consumeChallenge(env, body.challengeId, 'move-passkey');
  const verified = await verifyNewPasskey(env, body.response, ch.challenge);
  const user = await movingUser(env, ch.user_id);
  const move = await gdb(env).prepare("DELETE FROM challenges WHERE id = ? AND kind = 'move' AND user_id = ? AND expires_at > ? RETURNING payload")
    .bind(await sha256Hex(String(body.code || '')), user.id, nowIso()).first();
  if (!move) throw new HttpError(400, MOVE_EXPIRED);
  await savePasskey(env, user.id, verified, body.label);
  await logActivity(tenantEnv(env, user.household_id), user.id, 'passkey.added', 'credential', verified.credential.id);
  const token = await createSession(env, req, user.id);
  return json({ token, user: { id: user.id, name: user.name, role: user.role }, prefs: JSON.parse(move.payload || '{}') }, 201);
}

// Controleert het antwoord van een passkey op een challenge en geeft de bijbehorende rij uit credentials.
async function verifyPasskey(env, response, expectedChallenge) {
  const { rpID, origin } = rp(env);
  const credId = response?.id;
  if (typeof credId !== 'string') throw new HttpError(400, 'Ongeldig antwoord.');

  const cred = await gdb(env).prepare(
    'SELECT c.*, u.disabled FROM credentials c JOIN users u ON u.id = c.user_id WHERE c.id = ?'
  ).bind(credId).first();
  if (!cred || cred.disabled) throw new HttpError(401, 'Deze passkey is niet bekend.');

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: cred.id,
        publicKey: b64urlDecode(cred.public_key),
        counter: cred.counter,
        transports: cred.transports ? JSON.parse(cred.transports) : undefined,
      },
    });
  } catch {
    throw new HttpError(401, 'Inloggen mislukt.');
  }
  if (!verification.verified) throw new HttpError(401, 'Inloggen mislukt.');

  await gdb(env).prepare('UPDATE credentials SET counter = ?, last_used_at = ? WHERE id = ?')
    .bind(verification.authenticationInfo.newCounter, nowIso(), cred.id).run();
  return cred;
}

// ---- verse bevestiging met de eigen passkey -----------------------------------------------------------------
// Een sessie alleen is niet genoeg voor stappen die blijvende toegang geven (nieuwe passkey, koppeling, uitnodiging):
// anders kan wie een sessie steelt, zichzelf toegang geven die na uitloggen blijft werken.

export async function confirmOptions(req, env, { user }) {
  await rateLimit(env, `confirm:${user.id}`, 30, 600);
  const { rpID } = rp(env);
  const own = (await gdb(env).prepare('SELECT id, transports FROM credentials WHERE user_id = ?').bind(user.id).all()).results;
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required', allowCredentials: own.map(credentialRowToDescriptor), timeout: 120_000 });
  const challengeId = await storeChallenge(env, 'confirm', options.challenge, { userId: user.id });
  return json({ challengeId, options });
}

// `confirm` = { challengeId, response } uit het verzoek; eenmalig en alleen van een passkey van dit lid zelf.
export async function requirePasskey(env, user, confirm) {
  if (!confirm || typeof confirm !== 'object') throw new HttpError(403, 'Bevestig dit met je passkey. Lukt dat niet, vernieuw dan eerst de app.');
  const ch = await consumeChallenge(env, confirm.challengeId, 'confirm');
  if (ch.user_id !== user.id) throw new HttpError(403, 'Deze bevestiging hoort niet bij dit account.');
  let cred;
  try { cred = await verifyPasskey(env, confirm.response, ch.challenge); } catch (e) {
    throw e.status === 401 ? new HttpError(403, 'Bevestigen met je passkey is mislukt.') : e; // geen 401: de sessie zelf is nog geldig
  }
  if (cred.user_id !== user.id) throw new HttpError(403, 'Bevestig met een passkey van je eigen account.');
}

// ---- extra passkey toevoegen voor een ingelogde gebruiker -------------------

export async function addPasskeyOptions(req, env, { user }) {
  await requirePasskey(env, user, (await readJson(req, 20_000)).confirm);
  return json(await registrationForUser(env, user, 'add-passkey'));
}

async function registrationForUser(env, user, kind) {
  const { rpID, rpName } = rp(env);
  const existing = (await gdb(env).prepare('SELECT id, transports FROM credentials WHERE user_id = ?').bind(user.id).all()).results;
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: new TextEncoder().encode(user.id),
    userName: user.name,
    userDisplayName: user.name,
    attestationType: 'none',
    excludeCredentials: existing.map(credentialRowToDescriptor),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return { challengeId: await storeChallenge(env, kind, options.challenge, { userId: user.id }), options };
}

async function verifyNewPasskey(env, response, expectedChallenge) {
  const { rpID, origin } = rp(env);
  let verification;
  try {
    verification = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
  } catch {
    throw new HttpError(400, 'Passkey kon niet worden geverifieerd.');
  }
  if (!verification.verified) throw new HttpError(400, 'Passkey kon niet worden geverifieerd.');
  return verification.registrationInfo;
}

async function savePasskey(env, userId, { credential, credentialDeviceType, credentialBackedUp }, label) {
  await gdb(env).prepare(
    'INSERT INTO credentials (id, user_id, public_key, counter, transports, device_type, backed_up, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).bind(credential.id, userId, b64url(credential.publicKey), credential.counter, JSON.stringify(credential.transports || []),
    credentialDeviceType, credentialBackedUp ? 1 : 0, str(label, { max: 60 }) || 'Passkey').run();
}

export async function addPasskeyVerify(req, env, { user }) {
  const body = await readJson(req, 50_000);
  const ch = await consumeChallenge(env, body.challengeId, 'add-passkey');
  if (ch.user_id !== user.id) throw new HttpError(403, 'Challenge hoort niet bij deze gebruiker.');
  const verified = await verifyNewPasskey(env, body.response, ch.challenge);
  await savePasskey(env, user.id, verified, body.label);
  await logActivity(env, user.id, 'passkey.added', 'credential', verified.credential.id);
  return json({ ok: true }, 201);
}

export async function listMyPasskeys(req, env, { user }) {
  const rows = (await gdb(env).prepare(
    'SELECT id, label, device_type, backed_up, created_at, last_used_at FROM credentials WHERE user_id = ? ORDER BY created_at'
  ).bind(user.id).all()).results;
  return json({ passkeys: rows });
}

export async function deleteMyPasskey(req, env, { user, params }) {
  const count = (await gdb(env).prepare('SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?').bind(user.id).first()).n;
  if (count <= 1) throw new HttpError(400, 'Je kunt je laatste passkey niet verwijderen.');
  const res = await gdb(env).prepare('DELETE FROM credentials WHERE id = ? AND user_id = ?').bind(params.id, user.id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Passkey niet gevonden.');
  await logActivity(env, user.id, 'passkey.removed', 'credential', params.id);
  return json({ ok: true });
}

export async function me(req, env, { user }) {
  let household = null;
  if (user.household_id) household = (await gdb(env).prepare('SELECT name FROM households WHERE id = ?').bind(user.household_id).first())?.name || null;
  return json({ user: { id: user.id, name: user.name, role: user.role, owner: isOwner(user), household } });
}

export async function logout(req, env, { user }) {
  await gdb(env).prepare('DELETE FROM sessions WHERE token_hash = ?').bind(user.tokenHash).run();
  return json({ ok: true });
}

// Met `links: true` vervallen ook de koppelingen (Claude, Wijnnotities) en nog niet ingewisselde koppelcodes.
export async function logoutEverywhere(req, env, { user }) {
  const links = (await readJson(req, 1000)).links === true;
  const statements = [gdb(env).prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id)];
  if (links) {
    statements.push(
      gdb(env).prepare('UPDATE app_links SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(nowIso(), user.id),
      gdb(env).prepare("DELETE FROM app_link_codes WHERE user_id = ? AND client = 'wijnnotities'").bind(user.id),
    );
  }
  await gdb(env).batch(statements);
  if (links) await logActivity(env, user.id, 'link.revoked', 'app_link', null, { app: 'alle koppelingen' });
  return json({ ok: true });
}

export async function bootstrapStatus(req, env) {
  const count = (await gdb(env).prepare('SELECT COUNT(*) AS n FROM users').first()).n;
  return json({ needsBootstrap: count === 0 });
}

// ---- beheer van huishoudleden (alleen admin, alleen binnen het eigen huishouden) ----------------------------
// Uitnodigen (en eigen wijnkelders aanmaken) kan alleen de beheerder van het oorspronkelijke huishouden: geen vrije
// registratie. Een beheerder van een eigen wijnkelder beheert de leden en instellingen van alleen die wijnkelder, en kan
// een nieuw lid aanvragen (memberRequests.js).

export function isOwner(user) {
  return user?.role === 'admin' && !user.household_id;
}

function requireOwner(user) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder kan mensen uitnodigen.');
}

async function householdMember(env, actor, id) {
  const target = await gdb(env).prepare('SELECT * FROM users WHERE id = ? AND household_id IS ?').bind(id, actor.household_id || null).first();
  if (!target) throw new HttpError(404, 'Gebruiker niet gevonden.');
  return target;
}

export async function listUsers(req, env, { user }) {
  const users = (await gdb(env).prepare(
    `SELECT u.id, u.name, u.role, u.disabled, u.created_at,
            (SELECT COUNT(*) FROM credentials c WHERE c.user_id = u.id) AS passkeys,
            (SELECT MAX(last_used_at) FROM credentials c WHERE c.user_id = u.id) AS last_login
     FROM users u WHERE u.household_id IS ? ORDER BY u.created_at`
  ).bind(user.household_id || null).all()).results;
  const invites = isOwner(user) ? (await gdb(env).prepare(
    `SELECT id, name, role, new_household, created_at, expires_at, used_at FROM invites
     WHERE used_at IS NULL AND household_id IS NULL AND expires_at > ? ORDER BY created_at DESC`
  ).bind(nowIso()).all()).results : [];
  const households = isOwner(user) ? await listHouseholdRows(env) : undefined;
  return json({ users, invites, can_invite: isOwner(user), ...(households ? { households } : {}) });
}

async function listHouseholdRows(env) {
  const rows = (await gdb(env).prepare(
    `SELECT h.id, h.name, h.disabled, h.created_at, u.id AS user_id, u.name AS user_name, u.role AS user_role, u.disabled AS user_disabled,
            u.external_ref, (SELECT MAX(last_used_at) FROM credentials c WHERE c.user_id = u.id) AS last_login
     FROM households h LEFT JOIN users u ON u.household_id = h.id ORDER BY h.created_at, u.created_at`
  ).all()).results;
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.id)) map.set(r.id, { id: r.id, name: r.name, disabled: !!r.disabled, created_at: r.created_at, members: [] });
    if (r.user_id) map.get(r.id).members.push({ id: r.user_id, name: r.user_name, role: r.user_role, disabled: !!r.user_disabled, last_login: r.last_login, linked_account: !!r.external_ref });
  }
  return [...map.values()];
}

// Maakt een uitnodiging. Met `own_cellar` krijgt de genodigde een volledig eigen, lege wijnkelder (eigen huishouden,
// zelf beheerder); zonder wordt het een lid van het oorspronkelijke huishouden. `externalRef` = Wijnnotities-account.
export async function makeInvite(env, actor, { name, role, ownCellar, externalRef = null }) {
  requireOwner(actor);
  if (ownCellar && !env.HOUSEHOLDS) throw new HttpError(503, 'Eigen wijnkelders zijn nog niet ingesteld op de server.');
  const token = randomToken(32);
  const id = uuid();
  const finalRole = ownCellar ? 'admin' : role;
  const newHousehold = ownCellar ? `Wijnkelder van ${name}` : null;
  await gdb(env).prepare(
    'INSERT INTO invites (id, token_hash, name, role, created_by, expires_at, household_id, new_household, external_ref) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)'
  ).bind(id, await sha256Hex(token), name, finalRole, actor.id, plusIso(48 * 3600 * 1000), newHousehold, externalRef).run();
  await logActivity(env, actor.id, 'invite.created', 'invite', id, { name, role: finalRole, own_cellar: !!ownCellar });
  // Het token wordt maar één keer getoond; in de database staat alleen de hash.
  return { id, token, name, role: finalRole, own_cellar: !!ownCellar, expiresInHours: 48 };
}

export async function createInvite(req, env, { user }) {
  requireOwner(user);
  const body = await readJson(req, 20_000);
  const name = str(body.name, { max: 60, required: true, name: 'Naam' });
  const role = oneOf(body.role, ['admin', 'member'], { name: 'Rol' }) || 'member';
  await requirePasskey(env, user, body.confirm);
  return json(await makeInvite(env, user, { name, role, ownCellar: body.own_cellar === true }), 201);
}

export async function revokeInvite(req, env, { user, params }) {
  requireOwner(user);
  await gdb(env).prepare('DELETE FROM invites WHERE id = ? AND used_at IS NULL').bind(params.id).run();
  await logActivity(env, user.id, 'invite.revoked', 'invite', params.id);
  return json({ ok: true });
}

export async function updateUser(req, env, { user, params }) {
  const body = await readJson(req, 10_000);
  const target = await householdMember(env, user, params.id);
  const role = oneOf(body.role, ['admin', 'member'], { name: 'Rol' }) || target.role;
  const disabled = body.disabled === undefined ? target.disabled : (body.disabled ? 1 : 0);
  const name = str(body.name, { max: 60 }) || target.name;
  if (target.id === user.id && (role !== 'admin' || disabled)) {
    throw new HttpError(400, 'Je kunt jezelf niet degraderen of uitschakelen.');
  }
  await gdb(env).prepare('UPDATE users SET role = ?, disabled = ?, name = ? WHERE id = ?').bind(role, disabled, name, target.id).run();
  if (disabled) await gdb(env).prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id).run();
  await syncMember(env, target.household_id, { id: target.id, name, role, disabled });
  await logActivity(env, user.id, 'user.updated', 'user', target.id, { role, disabled, name });
  return json({ ok: true });
}

export async function deleteUser(req, env, { user, params }) {
  if (params.id === user.id) throw new HttpError(400, 'Je kunt jezelf niet verwijderen.');
  const target = await householdMember(env, user, params.id);
  // Historie bewaren: verwijzingen naar deze gebruiker blijven staan, account wordt uitgeschakeld en passkeys verwijderd.
  await gdb(env).batch([
    gdb(env).prepare('DELETE FROM credentials WHERE user_id = ?').bind(target.id),
    gdb(env).prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
    gdb(env).prepare('UPDATE app_links SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(nowIso(), target.id),
    gdb(env).prepare('UPDATE users SET disabled = 1 WHERE id = ?').bind(target.id),
  ]);
  await syncMember(env, target.household_id, { ...target, disabled: 1 });
  await logActivity(env, user.id, 'user.removed', 'user', target.id, { name: target.name });
  return json({ ok: true });
}

// ---- eigen wijnkelders (alleen hoofdbeheerder) ----------------------------------------------------------------

export async function listHouseholds(req, env, { user }) {
  requireOwner(user);
  return json({ households: await listHouseholdRows(env) });
}

// Een eigen wijnkelder in- of uitschakelen. Uitschakelen beëindigt direct alle sessies en koppelingen van de leden;
// de gegevens blijven bewaard en zijn na inschakelen weer bereikbaar.
export async function updateHousehold(req, env, { user, params }) {
  requireOwner(user);
  const body = await readJson(req, 1000);
  if (typeof body.disabled !== 'boolean') throw new HttpError(400, 'disabled moet true of false zijn.');
  const h = await gdb(env).prepare('SELECT id, name FROM households WHERE id = ?').bind(params.id).first();
  if (!h) throw new HttpError(404, 'Wijnkelder niet gevonden.');
  const statements = [gdb(env).prepare('UPDATE households SET disabled = ? WHERE id = ?').bind(body.disabled ? 1 : 0, h.id)];
  if (body.disabled) {
    statements.push(gdb(env).prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE household_id = ?)').bind(h.id));
  }
  await gdb(env).batch(statements);
  await logActivity(env, user.id, body.disabled ? 'household.disabled' : 'household.enabled', 'household', h.id, { name: h.name });
  return json({ ok: true });
}
