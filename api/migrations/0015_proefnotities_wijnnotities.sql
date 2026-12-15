-- Proefnotities uit Wijnnotities (migratie 0015): notities die in Wijnnotities bij een kelderwijn worden gemaakt,
-- komen via de koppeling ook in de wijnkelder (historie bij de gedronken fles, inzichten, smaakprofiel, Sommelier).
--   source              NULL = in de wijnkelder gemaakt; 'wijnnotities' = bijgehouden vanuit Wijnnotities
--   external_id         id van de notitie in Wijnnotities (per lid uniek)
--   external_updated_at laatste wijziging in Wijnnotities (ms), om ongewijzigde notities over te slaan
--   details             JSON met de gestructureerde waarnemingen (aroma's, zuur, tannine, body, oordeel, samen met)
-- Eenmalig handmatig uitvoeren op een bestaande installatie, na een back-up:
--   npx wrangler d1 execute wijnkelder --remote --file=./migrations/0015_proefnotities_wijnnotities.sql
-- Zonder deze migratie werkt de app gewoon, alleen komen er dan geen notities uit Wijnnotities binnen.
-- Let op: ALTER TABLE ADD COLUMN kan niet twee keer; een tweede keer geeft "duplicate column name" en verandert niets.
-- Nieuwe installaties krijgen deze kolommen via schema.sql.
ALTER TABLE tasting_notes ADD COLUMN source TEXT;
ALTER TABLE tasting_notes ADD COLUMN external_id TEXT;
ALTER TABLE tasting_notes ADD COLUMN external_updated_at INTEGER;
ALTER TABLE tasting_notes ADD COLUMN details TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tastings_external ON tasting_notes(user_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tastings_bottle ON tasting_notes(bottle_id);
