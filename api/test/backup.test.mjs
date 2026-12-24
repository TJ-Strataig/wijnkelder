import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { assertTrialName, backup, backupContext, checkExport, cloudflare, reason, restoreScript, SOURCE } from '../scripts/backup.mjs';

const ENV = {
  GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'TJ-Strataig/wijnkelder', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'geheim-token', BACKUP_PASSWORD: 'een-lang-wachtwoord',
};
const SQL = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE wines (id TEXT PRIMARY KEY, name TEXT, label_image_key TEXT);
INSERT INTO users VALUES ('u', 'Privénaam');
INSERT INTO wines VALUES ('w', 'Geheime wijn', 'labels/é 1.jpg');
CREATE TABLE bottles (id TEXT PRIMARY KEY, wine_id TEXT REFERENCES wines(id), price REAL, slot_id TEXT REFERENCES slots(id));
INSERT INTO bottles VALUES ('b', 'w', 12.5, 's');
CREATE TABLE slots (id TEXT PRIMARY KEY, name TEXT);
INSERT INTO slots VALUES ('s', 'Vak; "1"
rij ''2''');
CREATE INDEX idx_bottles_wine ON bottles(wine_id);`;

// Nep-Cloudflare met echte SQLite; 7z en wrangler zijn vervangen door kopieeracties.
function world({ corrupt } = {}) {
  const buckets = new Map([[SOURCE.bucket, new Map([['labels/é 1.jpg', Buffer.from('foto')], ['labels/2.jpg', Buffer.from('foto twee')]])]]);
  const databases = new Map(), archives = new Map(), logs = [], writes = [];
  const reply = (result, info) => Response.json({ success: true, result, result_info: info });
  const fetchImpl = async (url, { method, body, headers }) => {
    assert.equal(headers.Authorization, 'Bearer geheim-token');
    const u = new URL(url), path = u.pathname.split(`/accounts/${ENV.CLOUDFLARE_ACCOUNT_ID}`)[1];
    const target = path.match(/^\/r2\/buckets\/([^/]+)/)?.[1];
    if (method !== 'GET') writes.push([method, target || path]);
    const key = path.match(/\/objects\/(.+)$/)?.[1];
    if (path === '/r2/buckets') { buckets.set(JSON.parse(body).name, new Map()); return reply({}); }
    if (target && !buckets.has(target)) return new Response('{}', { status: 404 });
    if (key) {
      const store = buckets.get(target), name = decodeURIComponent(key);
      if (method === 'PUT') { store.set(name, Buffer.from(body)); return reply({}); }
      if (method === 'DELETE') { store.delete(name); return reply({}); }
      return new Response(store.get(name));
    }
    if (path.endsWith('/objects')) { // twee pagina's
      const all = [...buckets.get(target)].map(([k, v]) => ({ key: k, size: v.length, http_metadata: { contentType: 'image/jpeg' } }));
      const second = u.searchParams.get('cursor') === 'volgende';
      return reply(second ? all.slice(1) : all.slice(0, 1), second ? { is_truncated: false } : { is_truncated: true, cursor: 'volgende' });
    }
    if (target) { if (method === 'DELETE') { assert.equal(buckets.get(target).size, 0); buckets.delete(target); } return reply({}); }
    if (path === '/d1/database') { databases.set(JSON.parse(body).name, new DatabaseSync(':memory:')); return reply({ uuid: JSON.parse(body).name }); }
    const [, id, action] = path.match(/^\/d1\/database\/([^/]+)(\/query)?$/);
    if (action) return reply([{ results: databases.get(id).prepare(JSON.parse(body).sql).all() }]);
    databases.delete(id); return reply({});
  };
  const exec = (_step, command, args, options) => {
    if (args.includes('export')) writeFileSync(args.at(-1), SQL);
    else if (args.includes('execute')) { const db = databases.get(args[4]); db.exec(readFileSync(args.at(-1), 'utf8')); if (corrupt) db.exec("UPDATE bottles SET price = 13"); }
    else if (args[0] === 'a') { assert.ok(args.includes('-mhe=on')); const copy = `${args[5 - 1]}.map`; cpSync(options.cwd, copy, { recursive: true }); writeFileSync(args[4], 'versleuteld'); archives.set('versleuteld', copy); }
    else { const out = args.find((a) => a.startsWith('-o')).slice(2); mkdirSync(out); cpSync(archives.get(readFileSync(args.at(-1), 'utf8')), out, { recursive: true }); }
  };
  const context = backupContext(ENV);
  return { buckets, databases, logs, writes, start: () => backup(context, { api: cloudflare(context, fetchImpl), exec, log: (l) => logs.push(l), now: new Date('2026-12-22T19:05:00Z') }) };
}

test('back-up: opgeslagen, volledig teruggezet en opgeruimd; productie alleen gelezen en niets privés in het log', async () => {
  const w = world();
  assert.equal(await w.start(), 'wijnkelder-2026-12-22-19-05.7z');
  assert.deepEqual([...w.buckets.keys()], [SOURCE.bucket, SOURCE.backups]);
  assert.deepEqual([...w.buckets.get(SOURCE.backups).keys()], ['wijnkelder-2026-12-22-19-05.7z']);
  assert.equal(w.databases.size, 0);
  assert.ok(!w.writes.some(([, target]) => target === SOURCE.bucket));
  assert.doesNotMatch(w.logs.join('\n'), /Geheime|Privé|labels|token|wachtwoord|https?:/);
});

test('back-up: een afwijkende rij laat de herstelproef falen, en de proef ruimt dan ook op', async () => {
  const w = world({ corrupt: true });
  await assert.rejects(w.start(), /herstelde database wijkt af/);
  assert.equal(w.databases.size, 0);
  assert.equal(w.buckets.get(SOURCE.backups).size, 1, 'de back-up zelf blijft bewaard');
});

test('back-up: alleen handmatig vanaf main, met wachtwoord; verwijderen alleen binnen de proef', () => {
  assert.ok(backupContext({ ...ENV, GITHUB_EVENT_NAME: 'schedule' }));
  for (const change of [{ GITHUB_REF: 'refs/heads/x' }, { GITHUB_EVENT_NAME: 'push' }, { BACKUP_PASSWORD: 'kort' }, { GITHUB_REPOSITORY: 'x/y' }]) assert.throws(() => backupContext({ ...ENV, ...change }));
  for (const name of [SOURCE.bucket, SOURCE.backups, SOURCE.database]) {
    assert.throws(() => assertTrialName(name));
    assert.throws(() => cloudflare(backupContext(ENV)).deleteBucket(name));
    assert.throws(() => cloudflare(backupContext(ENV)).deleteObject(name, 'x'));
  }
});

test('back-up: herstelscript werkt waar de ruwe export van D1 faalt, met dezelfde inhoud en indexen', () => {
  assert.throws(() => new DatabaseSync(':memory:').exec(SQL), /no such table: main.slots/);
  const { db, tables } = checkExport(SQL, new Set(['labels/é 1.jpg']));
  const target = new DatabaseSync(':memory:');
  target.exec(restoreScript(db, tables));
  for (const t of tables) assert.deepEqual(target.prepare(`SELECT * FROM ${t}`).all(), db.prepare(`SELECT * FROM ${t}`).all());
  assert.equal(target.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'idx_bottles_wine'").get().n, 1);
});

test('back-up: foutoorzaak zonder de melding zelf', () => {
  assert.equal(reason('no such table: main.slots https://geheim'), 'tabel ontbreekt');
  assert.equal(reason('iets met Privénaam'), 'onbekende oorzaak');
});
