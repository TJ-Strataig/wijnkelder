-- Bron en zekerheid van het drinkvenster (migratie 0017).
-- window_source: ai | manual | producer; leeg = onbekend. window_confidence: laag | middel | hoog (oordeel van de AI).
-- window_at: sinds wanneer dit venster geldt. window_confirmed_at/by: wie het venster bevestigde (knop "Klopt").
-- Bestaande vensters blijven "onbekend"; de herkomst wordt niet achteraf geraden.
-- Zonder deze kolommen werkt de app gewoon, alleen zonder bron en zonder de knop "Klopt".
-- Eenmalig handmatig uitvoeren op een bestaande installatie, na een back-up:
--   npx wrangler d1 execute wijnkelder --remote --file=./migrations/0017_bron_drinkvenster.sql
-- Let op: ALTER TABLE ADD COLUMN kan niet twee keer; een tweede keer geeft "duplicate column name" en verandert niets.
-- Nieuwe installaties krijgen deze kolommen via schema.sql; eigen wijnkelders (Durable Objects) migreren vanzelf.
ALTER TABLE wines ADD COLUMN window_source TEXT;
ALTER TABLE wines ADD COLUMN window_confidence TEXT;
ALTER TABLE wines ADD COLUMN window_at TEXT;
ALTER TABLE wines ADD COLUMN window_confirmed_at TEXT;
ALTER TABLE wines ADD COLUMN window_confirmed_by TEXT;
