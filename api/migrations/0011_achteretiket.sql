-- Foto van het achteretiket (migratie 0011).
-- Eenmalig handmatig uitvoeren op een bestaande installatie, na een back-up:
--   npx wrangler d1 execute wijnkelder --remote --file=./migrations/0011_achteretiket.sql
-- Let op: ALTER TABLE ADD COLUMN kan niet twee keer; een tweede keer geeft "duplicate column name" en verandert niets.
-- Nieuwe installaties krijgen deze kolommen via schema.sql.
ALTER TABLE wines ADD COLUMN back_image_key TEXT;
ALTER TABLE intake_queue ADD COLUMN back_image_key TEXT;
ALTER TABLE chat_messages ADD COLUMN back_image_key TEXT;
