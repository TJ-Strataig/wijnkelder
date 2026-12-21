// Testharnas: draait de Worker lokaal met een in-memory SQLite (node:sqlite) als D1 en een Map als R2.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function makeDb() {
  const db = new DatabaseSync(':memory:');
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
    delete: async (k) => { store.delete(k); },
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
