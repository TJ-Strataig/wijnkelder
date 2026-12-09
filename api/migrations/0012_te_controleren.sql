-- Label "te controleren" voor snel toegevoegde wijnen (migratie 0012).
-- Bij snelle bulk-invoer komt een door de AI herkende wijn meteen in de kelder, met dit label; op de wijnpagina haal je
-- het weg met "Gecontroleerd". Zonder deze kolom werkt de rest van de app gewoon, alleen snelle invoer nog niet.
-- Eenmalig handmatig uitvoeren op een bestaande installatie, na een back-up:
--   npx wrangler d1 execute wijnkelder --remote --file=./migrations/0012_te_controleren.sql
-- Let op: ALTER TABLE ADD COLUMN kan niet twee keer; een tweede keer geeft "duplicate column name" en verandert niets.
-- Nieuwe installaties krijgen deze kolom via schema.sql.
ALTER TABLE wines ADD COLUMN needs_check INTEGER NOT NULL DEFAULT 0;
