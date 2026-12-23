// Eigen huishoudens: elk huishouden dat via een uitnodiging is aangemaakt, heeft een volledig eigen database.
//
// - Het oorspronkelijke huishouden (users.household_id IS NULL) gebruikt zoals altijd de D1-database `DB`.
// - Elk ander huishouden heeft een eigen SQLite-database in een Durable Object (`HOUSEHOLDS`, klasse HouseholdDB).
//   Er is dus geen gedeelde tabel waarin wijnen, flessen of notities van verschillende huishoudens naast elkaar
//   staan: een vergeten WHERE-voorwaarde kan geen gegevens van een ander huishouden tonen.
// - Inloggen, sessies, passkeys, uitnodigingen, koppelingen en pushabonnementen blijven centraal in D1 (`gdb(env)`).
//
// De router geeft elke handler een `env` waarin `env.DB` de database van het eigen huishouden is
// (zie tenantEnv). Code die centrale tabellen gebruikt, gebruikt `gdb(env)`.
import { TENANT_SCHEMA } from './tenantSchema.js';

// Verhoog bij een schemawijziging en voeg de ALTER-opdrachten toe aan TENANT_MIGRATIONS (per versie).
export const TENANT_SCHEMA_VERSION = 2;
export const TENANT_MIGRATIONS = {
  // Bron en zekerheid van het drinkvenster (zelfde kolommen als D1-migratie 0017).
  2: ['window_source', 'window_confidence', 'window_at', 'window_confirmed_at', 'window_confirmed_by'].map((c) => `ALTER TABLE wines ADD COLUMN ${c} TEXT`),
};

const HOUSEHOLD_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Centrale database (gebruikers, sessies, koppelingen …), ook als env.DB naar een huishouden wijst.
export function gdb(env) {
  return env.GLOBAL_DB || env.DB;
}

// Huishouden van de huidige aanroep: null = oorspronkelijk huishouden.
export function householdOf(env) {
  return env.HOUSEHOLD_ID || null;
}

// Env voor een gebruiker: env.DB wijst naar de database van diens huishouden. userId = op wiens naam AI-kosten komen
// (aiCost.js); zonder userId is het automatisch werk van de app. owner = de hoofdbeheerder, die elk AI-model mag gebruiken (ai.js).
export function tenantEnv(env, householdId, userId = null, owner = false) {
  if (env.GLOBAL_DB) throw new Error('tenantEnv: env is al aan een huishouden gebonden.');
  if (!householdId) return { ...env, GLOBAL_DB: env.DB, HOUSEHOLD_ID: null, AI_USER_ID: userId, AI_OWNER: owner };
  if (!HOUSEHOLD_ID_RE.test(householdId)) throw new Error('Ongeldig huishouden.');
  if (!env.HOUSEHOLDS) throw new Error('Eigen huishoudens zijn niet ingesteld (binding HOUSEHOLDS ontbreekt).');
  return { ...env, DB: householdDb(env.HOUSEHOLDS, householdId), GLOBAL_DB: env.DB, HOUSEHOLD_ID: householdId, AI_USER_ID: userId, AI_OWNER: false };
}

// ---- D1-compatibele toegang tot de database van een huishouden ---------------------------------------------
// Ondersteunt wat de app van D1 gebruikt: prepare().bind().first()/all()/run()/raw() en batch() (als transactie).

function normalize(values) {
  return values.map((v) => {
    if (v === undefined) throw new TypeError("D1 does not support 'undefined' as a bound value");
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v !== null && typeof v === 'object') throw new TypeError('Alleen tekst, getallen en null zijn toegestaan als waarde.');
    return v;
  });
}

export function householdDb(namespace, householdId) {
  let stub = null;
  const send = async (payload) => {
    stub ||= namespace.get(namespace.idFromName(householdId));
    const res = await stub.fetch('https://household.internal/sql', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Databasefout');
    return data.out;
  };
  const statement = (sql, params = []) => ({
    sql, params,
    bind: (...values) => statement(sql, normalize(values)),
    async first(column) {
      const [r] = await send({ stmts: [{ sql, params, mode: 'all' }] });
      const row = r.results[0] ?? null;
      if (column === undefined) return row;
      return row ? (row[column] ?? null) : null;
    },
    async all() { return (await send({ stmts: [{ sql, params, mode: 'all' }] }))[0]; },
    async run() { return (await send({ stmts: [{ sql, params, mode: 'all' }] }))[0]; },
    async raw() { return (await send({ stmts: [{ sql, params, mode: 'raw' }] }))[0].results; },
  });
  return {
    prepare: (sql) => statement(sql),
    async batch(list) {
      if (!list.length) return [];
      return send({ batch: true, stmts: list.map((s) => ({ sql: s.sql, params: s.params, mode: 'all' })) });
    },
  };
}

// ---- de Durable Object zelf ----------------------------------------------------------------------------------

const WRITE_RE = /^\s*(insert|update|delete|replace)\b/i;

// Voert opdrachten uit op een SqlStorage (ctx.storage.sql). Los van de klasse, zodat de tests het kunnen gebruiken.
export function executeStatements(sql, transactionSync, { stmts, batch = false }) {
  const runOne = ({ sql: text, params = [], mode = 'all' }) => {
    if (typeof text !== 'string' || !Array.isArray(params)) throw new Error('Ongeldige opdracht.');
    const cursor = sql.exec(text, ...normalize(params));
    const results = mode === 'raw' ? [...cursor.raw()] : cursor.toArray();
    const write = WRITE_RE.test(text);
    const changes = write ? Number(sql.exec('SELECT changes() AS c').one().c) : 0;
    const lastRowId = write ? Number(sql.exec('SELECT last_insert_rowid() AS r').one().r) : 0;
    return {
      success: true, results,
      meta: { changes, last_row_id: lastRowId, rows_read: cursor.rowsRead ?? 0, rows_written: cursor.rowsWritten ?? 0, duration: 0 },
    };
  };
  if (batch) return transactionSync(() => stmts.map(runOne));
  if (stmts.length !== 1) throw new Error('Precies één opdracht verwacht.');
  return [runOne(stmts[0])];
}

export function ensureTenantSchema(sql, transactionSync) {
  sql.exec('CREATE TABLE IF NOT EXISTS _schema (version INTEGER NOT NULL)');
  const row = sql.exec('SELECT version FROM _schema').toArray()[0];
  const current = row ? Number(row.version) : 0;
  if (current >= TENANT_SCHEMA_VERSION) return current;
  transactionSync(() => {
    if (current === 0) {
      for (const s of TENANT_SCHEMA) sql.exec(s);
    } else {
      for (let v = current + 1; v <= TENANT_SCHEMA_VERSION; v++) for (const s of TENANT_MIGRATIONS[v] || []) sql.exec(s);
    }
    sql.exec('DELETE FROM _schema');
    sql.exec('INSERT INTO _schema (version) VALUES (?)', TENANT_SCHEMA_VERSION);
  });
  return TENANT_SCHEMA_VERSION;
}

export class HouseholdDB {
  constructor(state) {
    this.state = state;
    this.sql = state.storage.sql;
    this.tx = (fn) => state.storage.transactionSync(fn);
    state.blockConcurrencyWhile(async () => {
      try { this.sql.exec('PRAGMA foreign_keys = ON'); } catch { /* standaard al aan */ }
      ensureTenantSchema(this.sql, this.tx);
    });
  }

  async fetch(request) {
    if (request.method !== 'POST') return new Response('Niet toegestaan', { status: 405 });
    try {
      const payload = await request.json();
      if (!Array.isArray(payload?.stmts) || !payload.stmts.length || payload.stmts.length > 200) throw new Error('Ongeldige opdracht.');
      return Response.json({ ok: true, out: executeStatements(this.sql, this.tx, payload) });
    } catch (e) {
      return Response.json({ ok: false, error: String(e?.message || e).slice(0, 500) });
    }
  }
}

// Een gebruiker ook in de database van het huishouden zetten (voor namen bij flessen/notities en verwijzingen).
// Daar is household_id altijd NULL (= "dit huishouden"), net als bij de leden van het oorspronkelijke huishouden in D1;
// zo werkt `WHERE household_id IS NULL` in beide databases als "de eigen leden".
export async function syncMember(env, householdId, user) {
  if (!householdId) return;
  const db = tenantEnv({ ...env, DB: gdb(env), GLOBAL_DB: undefined }, householdId).DB;
  await db.prepare(
    `INSERT INTO users (id, name, role, disabled, household_id) VALUES (?, ?, ?, ?, NULL)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, role = excluded.role, disabled = excluded.disabled`
  ).bind(user.id, user.name, user.role, user.disabled ? 1 : 0).run();
}
