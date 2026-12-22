-- Openbare deellinks (migratie 0018): één wijn bekijken zonder account, op /s/<token> van de API (src/share.js).
-- Eén rij per gedeelde wijn; geen rij = niet gedeeld. Uitzetten verwijdert de rij, opnieuw aanzetten geeft een nieuw token.
-- De tabel is centraal, ook voor eigen wijnkelders: een bezoeker is niet ingelogd, dus de link moet zelf zeggen bij welk
-- huishouden de wijn hoort (household_id NULL = het oorspronkelijke huishouden).
-- Handmatig uitvoeren op een bestaande installatie:
--   npx wrangler d1 execute wijnkelder --remote --file=./migrations/0018_deellinks.sql
-- Voegt alleen een tabel toe; veilig om tweemaal uit te voeren. Zonder de tabel werkt alles behalve delen.
CREATE TABLE IF NOT EXISTS wine_shares (
  token          TEXT PRIMARY KEY,
  household_id   TEXT,
  wine_id        TEXT NOT NULL UNIQUE,
  include_notes  INTEGER NOT NULL DEFAULT 1,
  created_by     TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
