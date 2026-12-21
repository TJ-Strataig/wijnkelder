-- Eigen huishoudens: gebruikers op uitnodiging met een volledig eigen wijnkelder (eigen database per huishouden,
-- een Durable Object; zie src/tenant.js). Het bestaande huishouden blijft ongewijzigd in deze D1-database.
-- NIET twee keer uitvoeren (de tweede keer geeft "duplicate column name").
CREATE TABLE IF NOT EXISTS households (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  disabled    INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE users ADD COLUMN household_id TEXT;
ALTER TABLE users ADD COLUMN external_ref TEXT;
ALTER TABLE invites ADD COLUMN household_id TEXT;
ALTER TABLE invites ADD COLUMN new_household TEXT;
ALTER TABLE invites ADD COLUMN external_ref TEXT;
CREATE INDEX IF NOT EXISTS idx_users_household ON users(household_id);
