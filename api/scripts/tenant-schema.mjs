// Genereert src/tenantSchema.js uit schema.sql: het databaseschema voor een eigen huishouden (Durable Object).
// Tabellen voor inloggen, sessies, uitnodigingen, koppelingen en pushabonnementen blijven centraal in D1 en
// komen bewust NIET in de database van een huishouden. Draai na elke wijziging aan schema.sql:
//   node scripts/tenant-schema.mjs
// De test test/households.test.mjs controleert dat het bestand bij schema.sql past.
import { readFileSync, writeFileSync } from 'node:fs';

export const GLOBAL_TABLES = [
  'credentials', 'sessions', 'invites', 'challenges', 'rate_limits', 'app_link_codes', 'app_links',
  'push_subscriptions', 'notification_prefs', 'households', 'wine_shares',
];

export function tenantStatements(schemaSql) {
  const noComments = schemaSql.split('\n').map((l) => l.replace(/--.*$/, '')).join('\n');
  return noComments.split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .filter((s) => !/^PRAGMA /i.test(s))
    .filter((s) => {
      const m = s.match(/^CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS \w+(?: ON (\w+))?/i);
      const table = m?.[1] || s.match(/^CREATE TABLE IF NOT EXISTS (\w+)/i)?.[1];
      if (!table) throw new Error(`Onbekende opdracht in schema.sql: ${s.slice(0, 80)}`);
      return !GLOBAL_TABLES.includes(table);
    });
}

export function render(schemaSql) {
  return `// GEGENEREERD door scripts/tenant-schema.mjs uit schema.sql — niet met de hand wijzigen.\n`
    + `export const TENANT_SCHEMA = ${JSON.stringify(tenantStatements(schemaSql), null, 2)};\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
  writeFileSync(new URL('../src/tenantSchema.js', import.meta.url), render(schema));
  console.log('src/tenantSchema.js bijgewerkt');
}
