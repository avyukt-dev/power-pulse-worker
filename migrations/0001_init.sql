CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  last_seen INTEGER,
  last_ip TEXT,
  firmware_version TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS commands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  pulse_ms INTEGER NOT NULL DEFAULT 500,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER,
  completed_at INTEGER,
  expires_at INTEGER NOT NULL,
  claimed_by_firmware TEXT,
  error TEXT,
  FOREIGN KEY(device_id) REFERENCES devices(device_id)
);

CREATE INDEX IF NOT EXISTS idx_commands_device_status
ON commands(device_id, status, expires_at, created_at);