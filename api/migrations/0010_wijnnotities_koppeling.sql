-- Koppeling met de app Wijnnotities (migratie 0010).
-- Eenmalig handmatig uitvoeren op een bestaande installatie, na een back-up:
--   npx wrangler d1 execute wijnkelder --remote --file=./migrations/0010_wijnnotities_koppeling.sql
-- Nieuwe installaties krijgen deze tabellen via schema.sql.

-- Eenmalige koppelcodes (2 minuten geldig, met PKCE-controle); alleen de hash wordt bewaard.
CREATE TABLE IF NOT EXISTS app_link_codes (
  code_hash       TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client          TEXT NOT NULL,
  redirect_uri    TEXT NOT NULL,
  code_challenge  TEXT NOT NULL,
  expires_at      TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Toegangssleutels voor gekoppelde apps: beperkt tot de koppel-API, intrekbaar, alleen de hash wordt bewaard.
CREATE TABLE IF NOT EXISTS app_links (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client        TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at  TEXT,
  expires_at    TEXT NOT NULL,
  revoked_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_app_links_user ON app_links(user_id);
