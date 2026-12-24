CREATE TABLE IF NOT EXISTS pins (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('barricade', 'closed')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reopened')),
  road TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  pub INTEGER NOT NULL DEFAULT 1,
  lng REAL NOT NULL,
  lat REAL NOT NULL,
  expires_at INTEGER,              -- after this the pin shows as "not recently confirmed"; NULL = no timer
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pin_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  who TEXT NOT NULL,
  action TEXT NOT NULL,
  snapshot TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_pin ON events (pin_id, id);
-- river, rain and forecast conditions when a pin was added, confirmed, closed again or reopened (see conditions.js); at matches events.at
CREATE TABLE IF NOT EXISTS conditions (
  pin_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  action TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (pin_id, at)
);
-- one row: the latest township gauge readings (see gauges.js). ok_at = last time both gauges were read
CREATE TABLE IF NOT EXISTS township_gauges (id INTEGER PRIMARY KEY CHECK (id = 1), tried_at INTEGER, ok_at INTEGER, data TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS attempts_ip ON attempts (ip, at);
