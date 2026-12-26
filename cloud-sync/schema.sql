-- All Set Open-Source Self-Hosted Sync D1 Schema
CREATE TABLE IF NOT EXISTS sync_accounts (
  user_id TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT 'default',
  token_hash TEXT UNIQUE NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 3,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_snapshots_user_time
  ON sync_snapshots (user_id, created_at DESC);
