// Versleutelde back-up van D1 en de R2-foto's, plus een herstelproef in tijdelijke resources. Alleen via .github/workflows/backup.yml.
//
// De repository is openbaar en de logs van Actions dus ook: hier komen nooit gegevens, aantallen, objectnamen of uitvoer van
// Wrangler in het log (`d1 export` toont bijvoorbeeld een downloadlink die een uur werkt). Productie wordt alleen gelezen.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const SOURCE = { database: 'wijnkelder', bucket: 'wijnkelder-fotos', backups: 'wijnkelder-backups' };
const MAX_OBJECT = 300 * 1024 * 1024; // grens van de Cloudflare-API per object
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function backupContext(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== 'TJ-Strataig/wijnkelder' ||
      env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
    throw new Error('De back-up draait alleen handmatig vanaf main in GitHub Actions.');
  }
  if (!/^[1-9]\d{0,19}$/.test(env.GITHUB_RUN_ID || '') || !/^[1-9]\d{0,5}$/.test(env.GITHUB_RUN_ATTEMPT || '')) throw new Error('Ongeldige GitHub-runidentiteit.');
  if (!/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID || '') || !env.CLOUDFLARE_API_TOKEN) throw new Error('Cloudflare-instellingen ontbreken of zijn ongeldig.');
  if ((env.BACKUP_PASSWORD || '').length < 16) throw new Error('Stel BACKUP_PASSWORD in als Actions-secret, met minstens 16 tekens.');
  return { account: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, password: env.BACKUP_PASSWORD, trial: `wijnkelder-herstelproef-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}` };
}

export function assertTrialName(name) {
  if (!/^wijnkelder-herstelproef-[1-9]\d{0,19}-[1-9]\d{0,5}$/.test(name)) throw new Error('Alleen resources van deze herstelproef mogen worden gewijzigd of verwijderd.');
}

export function cloudflare({ account, token }, fetchImpl = fetch) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}`;
  async function send(step, method, path, { json, body, headers } = {}) {
    const response = await fetchImpl(`${base}${path}`, {
      method, signal: AbortSignal.timeout(120_000),
      headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: json ? JSON.stringify(json) : body,
    });
    if (!response.ok) throw Object.assign(new Error(`${step} mislukt (HTTP ${response.status}).`), { status: response.status });
    return response;
  }
  const call = async (...args) => {
    const data = await (await send(...args)).json();
    if (data.success !== true) throw new Error(`${args[0]} mislukt.`);
    return data;
  };
  const object = (bucket, key) => `/r2/buckets/${bucket}/objects/${key.split('/').map(encodeURIComponent).join('/')}`;
  return {
    async listObjects(bucket) {
      const objects = [];
      let cursor = '';
      do {
        const page = await call('Foto\'s opsommen', 'GET', `/r2/buckets/${bucket}/objects?per_page=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        objects.push(...page.result);
        const next = page.result_info?.is_truncated ? page.result_info.cursor : '';
        if (page.result_info?.is_truncated && (!next || next === cursor)) throw new Error('Foto\'s opsommen gaf geen volledige lijst.');
        cursor = next;
      } while (cursor);
      return objects;
    },
    getObject: async (bucket, key) => Buffer.from(await (await send('Object ophalen', 'GET', object(bucket, key))).arrayBuffer()),
    putObject: (bucket, key, body, type = 'application/octet-stream') => send('Object opslaan', 'PUT', object(bucket, key), { body, headers: { 'Content-Type': type } }),
    deleteObject: (bucket, key) => { assertTrialName(bucket); return send('Proefobject verwijderen', 'DELETE', object(bucket, key)); },
    createBucket: (name) => call('Opslag aanmaken', 'POST', '/r2/buckets', { json: { name } }),
    async ensureBucket(name) {
      try { await call('Back-upopslag lezen', 'GET', `/r2/buckets/${name}`); }
      catch (e) { if (e.status !== 404) throw e; await this.createBucket(name); }
    },
    deleteBucket: (name) => { assertTrialName(name); return call('Proefopslag verwijderen', 'DELETE', `/r2/buckets/${name}`); },
    createDatabase: async (name) => { assertTrialName(name); return (await call('Proefdatabase aanmaken', 'POST', '/d1/database', { json: { name } })).result.uuid; },
    query: async (id, sql) => (await call('Proefdatabase lezen', 'POST', `/d1/database/${id}/query`, { json: { sql } })).result[0].results,
    deleteDatabase: (id) => call('Proefdatabase verwijderen', 'DELETE', `/d1/database/${id}`),
  };
}

const quote = (name) => `"${name.replaceAll('"', '""')}"`;
export function userTables(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name").all().map((t) => t.name);
}

// Laadt de export in een lege lokale database en controleert integriteit, relaties en of elke foto waarnaar verwezen wordt er is.
export function checkExport(sql, keys) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(sql);
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('De export doorstaat de integriteitscontrole niet.');
  if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('De export bevat verbroken relaties.');
  const tables = userTables(db);
  if (!['wines', 'bottles', 'users'].every((t) => tables.includes(t)) || !db.prepare('SELECT COUNT(*) AS n FROM wines').get().n) throw new Error('De export bevat geen wijnkelder.');
  let missing = 0;
  for (const table of tables) {
    for (const { name } of db.prepare(`PRAGMA table_info(${quote(table)})`).all().filter((c) => c.name.endsWith('image_key'))) {
      missing += db.prepare(`SELECT DISTINCT ${quote(name)} AS k FROM ${quote(table)} WHERE ${quote(name)} IS NOT NULL`).all().filter((r) => !keys.has(r.k)).length;
    }
  }
  return { db, tables, missing };
}

const PAGE = 200;
// Vergelijkt elke rij van elke tabel van de herstelde D1-database met de export.
export async function compareDatabase(db, tables, query) {
  for (const table of tables) {
    for (let offset = 0; ; offset += PAGE) {
      const sql = `SELECT * FROM ${quote(table)} ORDER BY rowid LIMIT ${PAGE} OFFSET ${offset}`;
      const expected = db.prepare(sql).all().map((r) => ({ ...r })), actual = await query(sql);
      if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('De herstelde database wijkt af van de export.');
      if (expected.length < PAGE) break;
    }
  }
}

function run(step, command, args, options = {}) {
  try { return execFileSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...options }); }
  catch (e) { throw new Error(`${step} mislukt (code ${e.status ?? e.code}).`); } // nooit de uitvoer tonen, zie boven
}

async function inParallel(items, worker, size = 6) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await worker(queue.shift()); }));
}

export async function backup(context, { api = cloudflare(context), exec = run, now = new Date(), log = console.log } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'wijnkelder-backup-'));
  const content = join(dir, 'inhoud'), restored = join(dir, 'terug');
  mkdirSync(content);
  try {
    exec('D1-export', 'npx', ['--no-install', 'wrangler', 'd1', 'export', SOURCE.database, '--remote', '--skip-confirmation', '--output', join(content, 'd1.sql')]);
    const sql = readFileSync(join(content, 'd1.sql'), 'utf8');
    log('✓ Database geëxporteerd');

    const objects = await api.listObjects(SOURCE.bucket);
    const manifest = { gemaakt: now.toISOString(), database_sha256: sha256(sql), fotos: [] };
    const folder = join(content, 'fotos');
    mkdirSync(folder);
    await inParallel(objects.map((o, i) => [o, `${String(i + 1).padStart(5, '0')}.bin`]), async ([o, file]) => {
      const bytes = await api.getObject(SOURCE.bucket, o.key);
      if (bytes.length !== o.size) throw new Error('Een foto is onvolledig opgehaald.');
      writeFileSync(join(folder, file), bytes);
      manifest.fotos.push({ sleutel: o.key, bestand: file, sha256: sha256(bytes), http_metadata: o.http_metadata, custom_metadata: o.custom_metadata });
    });
    writeFileSync(join(content, 'manifest.json'), JSON.stringify(manifest, null, 2));
    const { db, tables, missing } = checkExport(sql, new Set(objects.map((o) => o.key)));
    log('✓ Foto\'s opgehaald; export is intact en de relaties kloppen');

    const name = `wijnkelder-${now.toISOString().slice(0, 16).replace(/[T:]/g, '-')}.7z`;
    const archive = join(dir, name);
    // -mhe=on versleutelt ook de bestandsnamen (AES-256).
    exec('Versleutelen', '7z', ['a', '-t7z', '-mhe=on', `-p${context.password}`, archive, '.'], { cwd: content });
    const packed = readFileSync(archive);
    if (packed.length > MAX_OBJECT) throw new Error('De back-up is groter dan 300 MB en past niet in één object.');
    await api.ensureBucket(SOURCE.backups);
    await api.putObject(SOURCE.backups, name, packed);
    log(`✓ Versleutelde back-up opgeslagen in ${SOURCE.backups}: ${name}`);

    // Herstelproef: uitgaand van het opgeslagen bestand, niet van de lokale kopie.
    const downloaded = join(dir, 'gedownload.7z');
    writeFileSync(downloaded, await api.getObject(SOURCE.backups, name));
    exec('Uitpakken', '7z', ['x', '-y', `-p${context.password}`, `-o${restored}`, downloaded]);
    const saved = JSON.parse(readFileSync(join(restored, 'manifest.json'), 'utf8'));
    if (sha256(readFileSync(join(restored, 'd1.sql'))) !== saved.database_sha256 || saved.fotos.length !== objects.length) throw new Error('De opgeslagen back-up wijkt af van het origineel.');
    await restoreTrial(context, { api, exec, db, tables, restored, saved });
    log('✓ Herstelproef geslaagd: alle rijen en foto\'s zijn gelijk; tijdelijke resources verwijderd');
    if (missing) throw new Error('De back-up is gemaakt, maar de database verwijst naar foto\'s die niet in de opslag staan.');
    return name;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function restoreTrial({ trial }, { api, exec, db, tables, restored, saved }) {
  assertTrialName(trial);
  let database = null, bucket = false;
  const uploaded = [];
  try {
    database = await api.createDatabase(trial);
    exec('Database terugzetten', 'npx', ['--no-install', 'wrangler', 'd1', 'execute', trial, '--remote', '--yes', '--file', join(restored, 'd1.sql')]);
    await compareDatabase(db, tables, (sql) => api.query(database, sql));
    await api.createBucket(trial);
    bucket = true;
    await inParallel(saved.fotos, async (f) => {
      const bytes = readFileSync(join(restored, 'fotos', f.bestand));
      uploaded.push(f.sleutel);
      await api.putObject(trial, f.sleutel, bytes, f.http_metadata?.contentType);
      if (sha256(await api.getObject(trial, f.sleutel)) !== f.sha256) throw new Error('Een teruggezette foto wijkt af.');
    });
  } finally {
    // Alles proberen op te ruimen, ook als één stap faalt.
    const failures = [];
    const attempt = async (fn) => { try { await fn(); } catch (e) { if (e.status !== 404) failures.push(e.message); } };
    if (database) await attempt(() => api.deleteDatabase(database));
    if (bucket) {
      await inParallel(uploaded, (key) => attempt(() => api.deleteObject(trial, key)));
      await attempt(() => api.deleteBucket(trial));
    }
    if (failures.length) console.log(`::warning::Opruimen onvolledig. Verwijder ${trial} zelf in Cloudflare (D1 en R2).`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await backup(backupContext(process.env)); }
  catch (e) { console.log(`::error::${e.message}`); process.exitCode = 1; }
}
