-- MLFF ANPR schema (SQLite)

CREATE TABLE IF NOT EXISTS vehicles (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  plate        TEXT UNIQUE NOT NULL,
  cls          TEXT DEFAULT 'Car / Jeep',
  owner        TEXT,
  first_seen   TEXT DEFAULT (datetime('now')),
  last_seen    TEXT
);

CREATE TABLE IF NOT EXISTS fastag_accounts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  tag_id       TEXT UNIQUE NOT NULL,
  plate        TEXT NOT NULL,
  bank         TEXT,
  balance      INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'Active',  -- Active | Blacklisted | LowBalance
  updated_at   TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fastag_plate ON fastag_accounts(plate);

CREATE TABLE IF NOT EXISTS toll_transactions (
  id           TEXT PRIMARY KEY,         -- e.g. TXN10200001
  ts           TEXT DEFAULT (datetime('now')),
  date         TEXT,                     -- YYYY-MM-DD (matches existing UI)
  time         TEXT,                     -- HH:MM:SS
  lane         TEXT,
  reg          TEXT,                     -- plate
  cls          TEXT,
  tag          TEXT,
  speed        INTEGER,
  amount       INTEGER,
  mode         TEXT,                     -- FASTag | Cash | Exempted | Violation
  status       TEXT,                     -- Paid | Failed | Pending | Exempted | Violation
  plate_image  TEXT,                     -- relative path under /storage/plates/
  confidence   REAL
);
CREATE INDEX IF NOT EXISTS idx_txn_reg ON toll_transactions(reg);
CREATE INDEX IF NOT EXISTS idx_txn_date ON toll_transactions(date);

CREATE TABLE IF NOT EXISTS camera_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  camera_id    INTEGER,
  event        TEXT,    -- connect | disconnect | reconnect | error | detect
  detail       TEXT,
  ts           TEXT DEFAULT (datetime('now'))
);
