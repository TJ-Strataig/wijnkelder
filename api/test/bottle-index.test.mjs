import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

// D1 heeft zonder ANALYZE geen statistieken; dan koos SQLite voor "flessen in de kelder van deze wijn" de index op alleen
// status en las het per wijn alle kelderflessen. Migratie 0014 (en schema.sql) geven een index op (wine_id, status).
const wineListSql = readFileSync(new URL('../src/wines.js', import.meta.url), 'utf8').match(/const WINE_LIST_SQL = `([\s\S]*?)`;/)[1];

function bottleSearches(db) {
  return db.prepare(`EXPLAIN QUERY PLAN ${wineListSql} ORDER BY w.updated_at DESC`).all().map((r) => r.detail).filter((d) => /^SEARCH b /.test(d));
}

test('wijnlijst: elke deelvraag op flessen zoekt via de wijn, nooit via alleen de status', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  const searches = bottleSearches(db);
  assert.ok(searches.length >= 7, searches.join('\n'));
  for (const s of searches) assert.match(s, /idx_bottles_wine_status \(wine_id=\?/, s);
});

test('migratie 0014 herstelt het queryplan van een bestaande database (zonder de nieuwe index in het schema)', () => {
  const db = new DatabaseSync(':memory:');
  const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').replace(/^CREATE INDEX IF NOT EXISTS idx_bottles_wine_status .*$/m, '');
  db.exec(schema);
  assert.ok(bottleSearches(db).some((s) => s.includes('idx_bottles_status (status=?)')), 'uitgangssituatie zoals in productie');
  db.exec(readFileSync(new URL('../migrations/0014_index_flessen.sql', import.meta.url), 'utf8'));
  db.exec(readFileSync(new URL('../migrations/0014_index_flessen.sql', import.meta.url), 'utf8')); // tweemaal uitvoeren is veilig
  for (const s of bottleSearches(db)) assert.match(s, /idx_bottles_wine_status \(wine_id=\?/, s);
});
