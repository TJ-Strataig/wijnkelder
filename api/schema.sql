-- Wijnkelder databaseschema (Cloudflare D1 / SQLite)
PRAGMA foreign_keys = ON;

-- Eigen huishoudens (migratie 0016): elk met een volledig eigen database (Durable Object, zie src/tenant.js).
-- Het oorspronkelijke huishouden heeft geen rij: household_id NULL = deze D1-database.
CREATE TABLE IF NOT EXISTS households (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  disabled    INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Openbare deellinks per wijn (migratie 0018, zie src/share.js). Centraal, ook voor eigen wijnkelders.
CREATE TABLE IF NOT EXISTS wine_shares (
  token          TEXT PRIMARY KEY,           -- willekeurig (128 bits), staat in de link /s/<token>
  household_id   TEXT,                       -- NULL = oorspronkelijk huishouden
  wine_id        TEXT NOT NULL UNIQUE,
  include_notes  INTEGER NOT NULL DEFAULT 1, -- proefnotities tonen op de deelpagina
  created_by     TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  disabled    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  household_id TEXT,                        -- NULL = oorspronkelijk huishouden; anders households.id (migratie 0016)
  external_ref TEXT                         -- account in Wijnnotities waarvoor de uitnodiging was (migratie 0016)
);

CREATE INDEX IF NOT EXISTS idx_users_household ON users(household_id);

CREATE TABLE IF NOT EXISTS credentials (
  id            TEXT PRIMARY KEY,           -- base64url credential id
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key    TEXT NOT NULL,              -- base64url COSE public key
  counter       INTEGER NOT NULL DEFAULT 0,
  transports    TEXT,                       -- JSON array
  device_type   TEXT,
  backed_up     INTEGER NOT NULL DEFAULT 0,
  label         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_credentials_user ON credentials(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash           TEXT PRIMARY KEY,    -- sha256 van het sessietoken
  user_id              TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at         TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at           TEXT NOT NULL,       -- glijdend (30 dagen)
  absolute_expires_at  TEXT NOT NULL,       -- hard maximum (90 dagen)
  user_agent           TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS invites (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('admin', 'member')),
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  household_id  TEXT,                       -- NULL = oorspronkelijk huishouden (migratie 0016)
  new_household TEXT,                       -- naam van een nieuw eigen huishouden voor de genodigde (migratie 0016)
  external_ref  TEXT                        -- account in Wijnnotities waarvoor de uitnodiging is (migratie 0016)
);

CREATE TABLE IF NOT EXISTS challenges (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,                -- register | login | add-passkey
  challenge   TEXT NOT NULL,
  user_id     TEXT,
  invite_id   TEXT,
  payload     TEXT,                         -- JSON (bijv. naam/rol bij bootstrap)
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key           TEXT PRIMARY KEY,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wines (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  producer           TEXT,
  country            TEXT,
  region             TEXT,
  appellation        TEXT,
  type               TEXT NOT NULL,          -- rood | wit | rose | mousserend | port | dessert | versterkt | oranje | overig
  vintage            INTEGER,                -- NULL = non-vintage
  grapes             TEXT,                   -- JSON array
  alcohol            REAL,
  volume_ml          INTEGER DEFAULT 750,
  sweetness          TEXT,                   -- droog | halfdroog | zoet | ...
  body               TEXT,                   -- licht | medium | vol
  tannin             TEXT,                   -- laag | medium | hoog
  acidity            TEXT,                   -- laag | medium | hoog
  aging_wine         INTEGER NOT NULL DEFAULT 0,   -- bewaarwijn (1/0)
  drink_from         INTEGER,                -- jaar
  drink_until        INTEGER,                -- jaar
  peak_from          INTEGER,
  peak_until         INTEGER,
  development        TEXT,                   -- hoe de wijn zich ontwikkelt
  serving_temp       TEXT,
  decant_minutes     INTEGER,
  food_pairings      TEXT,                   -- JSON array met gerechten/categorieën
  description        TEXT,
  tasting_profile    TEXT,                   -- JSON: aroma's, smaak, etc.
  label_image_key    TEXT,                   -- R2 sleutel
  back_image_key     TEXT,                   -- R2 sleutel achteretiket (migratie 0011)
  estimated_price    REAL,
  estimated_price_min REAL,
  estimated_price_max REAL,
  estimated_price_source TEXT,               -- JSON: bronnen + datum
  estimated_price_at TEXT,
  favorite           INTEGER NOT NULL DEFAULT 0,
  needs_check        INTEGER NOT NULL DEFAULT 0, -- 1 = snel toegevoegd, nog te controleren (migratie 0012)
  ai_confidence      REAL,                       -- 0-1: hoe zeker de AI is van de identiteit (migratie 0013)
  window_source      TEXT,                   -- bron van het drinkvenster: ai | manual | producer; NULL = onbekend (migratie 0017)
  window_confidence  TEXT,                   -- laag | middel | hoog: oordeel van de AI over het drinkvenster
  window_at          TEXT,                   -- sinds wanneer dit drinkvenster geldt
  window_confirmed_at TEXT,                  -- bevestigd met "Klopt" of zelf ingevuld
  window_confirmed_by TEXT,                  -- users.id
  notes              TEXT,
  barcode            TEXT,                   -- EAN/UPC
  latitude           REAL,                   -- herkomst (kaart)
  longitude          REAL,
  geo_label          TEXT,                   -- wat er is gegeocodeerd
  geo_precision      TEXT,                   -- producer | appellation | region | country
  created_by         TEXT REFERENCES users(id),
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_wines_type ON wines(type);
CREATE INDEX IF NOT EXISTS idx_wines_country ON wines(country);

CREATE TABLE IF NOT EXISTS bottles (
  id              TEXT PRIMARY KEY,
  wine_id         TEXT NOT NULL REFERENCES wines(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'in_cellar',  -- in_cellar | consumed | gifted_away | sold | damaged | other
  size_ml         INTEGER DEFAULT 750,
  price           REAL,
  currency        TEXT DEFAULT 'EUR',
  gifted          INTEGER NOT NULL DEFAULT 0,
  gifted_from     TEXT,
  purchase_date   TEXT,
  purchase_place  TEXT,
  location        TEXT,                    -- bijv. "Kelder rek A, plank 2"
  slot_id         TEXT REFERENCES slots(id) ON DELETE SET NULL,
  added_by        TEXT REFERENCES users(id),
  added_at        TEXT NOT NULL DEFAULT (datetime('now')),
  removed_by      TEXT REFERENCES users(id),
  removed_at      TEXT,
  removed_reason  TEXT,
  removed_note    TEXT,
  gift_occasion   TEXT,
  gift_thanked    INTEGER NOT NULL DEFAULT 0,
  last_seen_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_bottles_wine ON bottles(wine_id);
CREATE INDEX IF NOT EXISTS idx_bottles_status ON bottles(status);
CREATE INDEX IF NOT EXISTS idx_bottles_wine_status ON bottles(wine_id, status); -- migratie 0014: tellen per wijn én status

CREATE TABLE IF NOT EXISTS cellar_locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (name COLLATE NOCASE)
);
CREATE TABLE IF NOT EXISTS racks (
  id TEXT PRIMARY KEY,
  location_id TEXT NOT NULL REFERENCES cellar_locations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (location_id, name COLLATE NOCASE)
);
CREATE TABLE IF NOT EXISTS slots (
  id TEXT PRIMARY KEY,
  rack_id TEXT NOT NULL REFERENCES racks(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (rack_id, name COLLATE NOCASE)
);
CREATE INDEX IF NOT EXISTS idx_racks_location ON racks(location_id);
CREATE INDEX IF NOT EXISTS idx_slots_rack ON slots(rack_id);

CREATE TABLE IF NOT EXISTS tasting_notes (
  id               TEXT PRIMARY KEY,
  wine_id          TEXT NOT NULL REFERENCES wines(id) ON DELETE CASCADE,
  bottle_id        TEXT REFERENCES bottles(id) ON DELETE SET NULL,
  user_id          TEXT NOT NULL REFERENCES users(id),
  tasted_at        TEXT NOT NULL,
  rating           INTEGER CHECK (rating BETWEEN 1 AND 100),
  appearance       TEXT,
  nose             TEXT,
  palate           TEXT,
  finish           TEXT,
  notes            TEXT,
  occasion         TEXT,
  paired_with      TEXT,
  would_buy_again  INTEGER,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  source              TEXT,              -- NULL = wijnkelder, 'wijnnotities' = bijgehouden vanuit Wijnnotities (migratie 0015)
  external_id         TEXT,              -- id van de notitie in Wijnnotities
  external_updated_at INTEGER,           -- laatste wijziging in Wijnnotities (ms)
  details             TEXT               -- JSON: aroma's, structuur, oordeel, samen met
);
CREATE INDEX IF NOT EXISTS idx_tastings_wine ON tasting_notes(wine_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tastings_external ON tasting_notes(user_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tastings_bottle ON tasting_notes(bottle_id);

CREATE TABLE IF NOT EXISTS wishlist (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  producer    TEXT,
  vintage     INTEGER,
  type        TEXT,
  note        TEXT,
  max_price   REAL,
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS selections (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS selection_wines (
  selection_id TEXT NOT NULL REFERENCES selections(id) ON DELETE CASCADE,
  wine_id      TEXT NOT NULL REFERENCES wines(id) ON DELETE CASCADE,
  added_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
  added_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (selection_id, wine_id)
);
CREATE INDEX IF NOT EXISTS idx_selections_updated ON selections(updated_at);
CREATE INDEX IF NOT EXISTS idx_selection_wines_wine ON selection_wines(wine_id);

CREATE TABLE IF NOT EXISTS evenings (
  id                 TEXT PRIMARY KEY,
  title              TEXT,
  starts_at          TEXT NOT NULL,
  ends_at            TEXT,
  kind               TEXT NOT NULL DEFAULT 'home' CHECK (kind IN ('home', 'restaurant')),
  status             TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'completed', 'cancelled')),
  selection_id       TEXT REFERENCES selections(id) ON DELETE SET NULL,
  restaurant_name    TEXT,
  restaurant_address TEXT,
  restaurant_url     TEXT,
  dish               TEXT,
  mood               TEXT,
  guests             TEXT,
  notes              TEXT,
  created_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_evenings_starts ON evenings(starts_at);
CREATE INDEX IF NOT EXISTS idx_evenings_status ON evenings(status);
CREATE INDEX IF NOT EXISTS idx_evenings_selection ON evenings(selection_id);

-- Blindproeverijen: identiteiten en wijnkoppelingen blijven verborgen tot reveal.
CREATE TABLE IF NOT EXISTS blind_tastings (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  evening_id   TEXT REFERENCES evenings(id) ON DELETE SET NULL,
  selection_id TEXT REFERENCES selections(id) ON DELETE SET NULL,
  created_by   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'revealed', 'cancelled')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  opened_at    TEXT,
  revealed_at  TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_blind_tastings_created ON blind_tastings(created_by, created_at);
CREATE TABLE IF NOT EXISTS blind_tasting_wines (
  id           TEXT PRIMARY KEY,
  tasting_id   TEXT NOT NULL REFERENCES blind_tastings(id) ON DELETE CASCADE,
  wine_id      TEXT NOT NULL REFERENCES wines(id) ON DELETE CASCADE,
  code         TEXT NOT NULL,
  flight_order INTEGER NOT NULL,
  UNIQUE (tasting_id, wine_id),
  UNIQUE (tasting_id, code)
);
CREATE INDEX IF NOT EXISTS idx_blind_tasting_wines_tasting ON blind_tasting_wines(tasting_id, flight_order);
CREATE TABLE IF NOT EXISTS blind_tasting_entries (
  id         TEXT PRIMARY KEY,
  tasting_id TEXT NOT NULL REFERENCES blind_tastings(id) ON DELETE CASCADE,
  code       TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating     INTEGER CHECK (rating BETWEEN 1 AND 100),
  aromas     TEXT,
  palate     TEXT,
  finish     TEXT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (tasting_id, code, user_id),
  FOREIGN KEY (tasting_id, code) REFERENCES blind_tasting_wines(tasting_id, code) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_blind_tasting_entries_tasting ON blind_tasting_entries(tasting_id, code);

CREATE TABLE IF NOT EXISTS activity (
  id         TEXT PRIMARY KEY,
  user_id    TEXT REFERENCES users(id),
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  details    TEXT,
  at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_activity_at ON activity(at);

-- Instellingen van het huishouden (bijv. AI-provider). Gevoelige waarden staan versleuteld (AES-GCM) in de JSON.
CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_by  TEXT REFERENCES users(id),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Producentinformatie (herkomstkaart). Bestaande installaties: zie migrations/0002_herkomst.sql

CREATE TABLE IF NOT EXISTS producers (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  name_key      TEXT NOT NULL UNIQUE,   -- genormaliseerd voor koppeling
  country       TEXT,
  region        TEXT,
  description   TEXT,                   -- AI-profiel (Nederlands)
  founded       TEXT,
  owner         TEXT,
  winemaker     TEXT,
  hectares      REAL,
  philosophy    TEXT,                   -- biologisch, biodynamisch, traditioneel, ...
  signature_wines TEXT,                 -- JSON array
  website       TEXT,
  latitude      REAL,
  longitude     REAL,
  address       TEXT,
  sources       TEXT,                   -- JSON: bronnen
  confidence    REAL,
  notes         TEXT,                   -- eigen notities van het huishouden
  updated_by    TEXT REFERENCES users(id),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Beoordelingswachtrij voor bulk-invoer. Bestaande installaties: zie migrations/0003_wachtrij.sql
CREATE TABLE IF NOT EXISTS intake_queue (
  id              TEXT PRIMARY KEY,
  status          TEXT NOT NULL DEFAULT 'pending',
  label_image_key TEXT,
  back_image_key  TEXT,
  wine            TEXT,
  bottle          TEXT,
  confidence      REAL,
  error           TEXT,
  batch_label     TEXT,
  created_by      TEXT REFERENCES users(id),
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  approved_wine_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_intake_status ON intake_queue(status);

-- Slimme functies (migratie 0004). Bestaande installaties: zie migrations/0004_slim.sql
CREATE INDEX IF NOT EXISTS idx_wines_barcode ON wines(barcode);
-- Pushmeldingen (Web Push) per apparaat
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  label        TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  last_sent_at TEXT,
  failures     INTEGER NOT NULL DEFAULT 0
);

-- Meldingsvoorkeuren per gebruiker
CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  weekly_day     INTEGER,            -- 0=zo … 6=za; NULL = uit
  weekly_hour    INTEGER DEFAULT 17,
  drink_window   INTEGER NOT NULL DEFAULT 1,   -- melding bij wijnen die hun venster binnenlopen/verlaten
  low_stock      INTEGER NOT NULL DEFAULT 1,   -- melding bij tekorten t.o.v. voorraaddoelen
  last_weekly_at TEXT,
  last_window_at TEXT
);

-- Meldingen in de app (ook zonder push zichtbaar)
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,           -- weekly | drink_window | low_stock | last_bottle | gift
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,                    -- app-route, bijv. #/wijn/<id>
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at    TEXT
);

-- Voorraaddoelen ("altijd minimaal 6 doordeweekse witte wijnen onder € 12")
CREATE TABLE IF NOT EXISTS stock_targets (
  id          TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  type        TEXT,                   -- wijntype of NULL = alle
  max_price   REAL,                   -- per fles; NULL = geen grens
  min_price   REAL,
  country     TEXT,
  region      TEXT,
  grape       TEXT,
  min_bottles INTEGER NOT NULL DEFAULT 6,
  budget      REAL,                   -- optioneel maandbudget voor deze categorie
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Inventarisatierondes
CREATE TABLE IF NOT EXISTS inventory_sessions (
  id           TEXT PRIMARY KEY,
  started_by   TEXT REFERENCES users(id),
  started_at   TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at  TEXT,
  expected     INTEGER,
  seen         INTEGER,
  missing      TEXT                  -- JSON: fles-id's die niet gezien zijn
);

-- Chat met de Sommelier (migratie 0005). Bestaande installaties: zie migrations/0005_sommelier_chat.sql
CREATE TABLE IF NOT EXISTS chat_messages (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,
  content     TEXT NOT NULL,
  image_key   TEXT,
  back_image_key TEXT,
  actions     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_chat_user ON chat_messages(user_id, created_at);

-- Koppeling met Wijnnotities (migratie 0010). Bestaande installaties: zie migrations/0010_wijnnotities_koppeling.sql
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
