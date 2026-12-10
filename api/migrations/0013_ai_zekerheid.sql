-- AI-zekerheid per wijn (migratie 0013): hoe zeker de AI is dat het de juiste wijn is (0-1).
-- Wordt gevuld bij toevoegen via AI-herkenning en bijgewerkt na elke AI-check; leeg voor wijnen zonder AI-oordeel.
-- Zonder deze kolom werkt de app gewoon, alleen wordt er dan geen zekerheid bewaard of getoond.
-- Eenmalig handmatig uitvoeren op een bestaande installatie, na een back-up:
--   npx wrangler d1 execute wijnkelder --remote --file=./migrations/0013_ai_zekerheid.sql
-- Let op: ALTER TABLE ADD COLUMN kan niet twee keer; een tweede keer geeft "duplicate column name" en verandert niets.
-- Nieuwe installaties krijgen deze kolom via schema.sql.
ALTER TABLE wines ADD COLUMN ai_confidence REAL;
