// Testharnas: draait de Worker lokaal met een in-memory SQLite (node:sqlite) als D1 en een Map als R2.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// Cloudflare (D1 en Durable Objects) weigert een LIKE-patroon van meer dan 50 bytes; gewone SQLite staat 50.000 toe.
// Zonder deze nabootsing slaagt een test op een opdracht die in productie mislukt.
function limitLike(db) {
  db.function('like', { deterministic: true }, (pattern, value) => {
    if (pattern === null || value === null) return null;
    if (Buffer.byteLength(String(pattern)) > 50) throw new Error('D1_ERROR: LIKE or GLOB pattern too complex: SQLITE_ERROR');
    const source = String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
    return new RegExp(`^${source}$`, 'is').test(String(value)) ? 1 : 0;
  });
}

export function makeDb() {
  const db = new DatabaseSync(':memory:');
  limitLike(db);
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const wrap = (sql) => {
    let bound = [];
    const api = {
      bind: (...a) => {
        if (a.includes(undefined)) throw new TypeError("D1 does not support 'undefined' as a bound value");
        bound = a.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
        return api;
      },
      first: async () => db.prepare(sql).get(...bound) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...bound) }),
      run: () => { const r = db.prepare(sql).run(...bound); return { meta: { changes: r.changes } }; },
    };
    return api;
  };
  return { prepare: wrap, batch: async (stmts) => {
    db.exec('BEGIN');
    try {
      const results = stmts.map((s) => s.run());
      db.exec('COMMIT');
      return results;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }, raw: db };
}

export function makeR2() {
  const store = new Map();
  return {
    put: async (k, body, opts) => { store.set(k, { body, ...opts }); },
    get: async (k) => (store.has(k) ? { body: store.get(k).body, httpMetadata: store.get(k).httpMetadata, customMetadata: store.get(k).customMetadata } : null),
    delete: async (k) => { for (const key of [k].flat()) store.delete(key); },
    store,
  };
}

export function makeEnv(overrides = {}) {
  return {
    DB: makeDb(), FOTOS: makeR2(),
    ORIGIN: 'https://tj-strataig.github.io', RP_ID: 'tj-strataig.github.io', RP_NAME: 'Test',
    SESSION_SECRET: 'x'.repeat(48), BOOTSTRAP_SECRET: 'boot-1234',
    ...overrides,
  };
}

export async function seedUser(env, { name = 'Tije', role = 'admin', id = crypto.randomUUID() } = {}) {
  await env.DB.prepare('INSERT INTO users (id, name, role) VALUES (?, ?, ?)').bind(id, name, role).run();
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const exp = new Date(Date.now() + 86400e3).toISOString();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, absolute_expires_at) VALUES (?, ?, ?, ?)').bind(hash, id, exp, exp).run();
  return { id, name, role, token };
}

export function req(path, { method = 'GET', body, token, origin = 'https://tj-strataig.github.io', headers = {} } = {}) {
  const h = new Headers(headers);
  if (origin !== null) h.set('Origin', origin);
  if (token) h.set('Authorization', `Bearer ${token}`);
  let payload;
  if (body !== undefined) {
    if (body instanceof ArrayBuffer || typeof body === 'string') payload = body;
    else { payload = JSON.stringify(body); h.set('Content-Type', 'application/json'); }
  }
  return new Request(`https://wijnkelder-api.example.workers.dev${path}`, { method, headers: h, body: payload });
}

export async function call(worker, env, ...args) {
  const res = await worker.fetch(req(...args), env, {});
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, json, text };
}

// Nep-Durable-Objects voor eigen huishoudens: per naam een eigen in-memory SQLite, met dezelfde code als in productie.
export async function makeHouseholds() {
  const { HouseholdDB } = await import('../src/tenant.js');
  const dbs = new Map();
  const objects = new Map();
  let calls = 0;
  const sqlStorage = (db) => ({
    exec(sql, ...params) {
      const rows = db.prepare(sql).all(...params); // zoals in een Durable Object: direct uitgevoerd
      return {
        toArray: () => rows,
        raw: () => rows.map((r) => Object.values(r))[Symbol.iterator](),
        one: () => { if (rows.length !== 1) throw new Error('Expected exactly one result'); return rows[0]; },
        rowsRead: 0, rowsWritten: 0,
      };
    },
  });
  const ns = {
    idFromName: (name) => name,
    get(id) {
      if (!objects.has(id)) {
        const db = new DatabaseSync(':memory:');
        limitLike(db);
        db.exec('PRAGMA foreign_keys = ON');
        dbs.set(id, db);
        const storage = {
          sql: sqlStorage(db),
          transactionSync(fn) {
            db.exec('BEGIN');
            try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
          },
        };
        objects.set(id, new HouseholdDB({ storage, blockConcurrencyWhile: (fn) => fn() }));
      }
      const obj = objects.get(id);
      return { fetch: (url, init) => { calls++; return obj.fetch(new Request(url, init)); } };
    },
    dbs, get calls() { return calls; },
  };
  return ns;
}

// Een echte (software-)passkey: publieke sleutel in de database, geldige WebAuthn-antwoorden uit `answer`.
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
export async function seedPasskey(env, user) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  // COSE-sleutel: {1: 2, 3: -7, -1: 1, -2: x, -3: y}
  const cose = Buffer.concat([Buffer.from([0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 32]), Buffer.from(x, 'base64url'), Buffer.from([0x22, 0x58, 32]), Buffer.from(y, 'base64url')]);
  const id = b64u(randomBytes(16));
  env.DB.raw.prepare('INSERT INTO credentials (id, user_id, public_key, counter, transports, label) VALUES (?, ?, ?, 0, ?, ?)').run(id, user.id, b64u(cose), '[]', 'Test');
  return {
    id,
    answer({ challengeId, options }, { origin = env.ORIGIN, rpId = env.RP_ID } = {}) {
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin, crossOrigin: false }));
      const authenticatorData = Buffer.concat([createHash('sha256').update(rpId).digest(), Buffer.from([0x05, 0, 0, 0, 0])]);
      const signature = sign('sha256', Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]), privateKey);
      return { challengeId, response: { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(signature) } } };
    },
  };
}

// Een nieuwe passkey maken (attestation "none") op de opties van een registratie; geeft het antwoord voor de server.
export function createPasskey({ challengeId, options }, origin) {
  const { x, y } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' });
  const cose = Buffer.concat([Buffer.from([0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 32]), Buffer.from(x, 'base64url'), Buffer.from([0x22, 0x58, 32]), Buffer.from(y, 'base64url')]);
  const id = randomBytes(16);
  const authData = Buffer.concat([createHash('sha256').update(options.rp.id).digest(), Buffer.from([0x45, 0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, 16]), id, cose]);
  // CBOR: { fmt: "none", attStmt: {}, authData: bytes }
  const attestationObject = Buffer.concat([Buffer.from([0xa3, 0x63]), Buffer.from('fmt'), Buffer.from([0x64]), Buffer.from('none'), Buffer.from([0x67]), Buffer.from('attStmt'), Buffer.from([0xa0, 0x68]), Buffer.from('authData'), Buffer.from([0x58, authData.length]), authData]);
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin, crossOrigin: false }));
  return { challengeId, response: { id: b64u(id), rawId: b64u(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal'] } } };
}

// Verse passkey-bevestiging (`confirm`) voor stappen die blijvende toegang geven.
export async function confirmFor(worker, env, user) {
  user.passkey ||= await seedPasskey(env, user);
  const r = await call(worker, env, '/api/auth/confirm/options', { method: 'POST', token: user.token, body: {} });
  if (r.status !== 200) throw new Error(`confirm/options: ${r.status} ${r.text}`);
  return user.passkey.answer(r.json);
}
