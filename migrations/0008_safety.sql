-- Safety surfaces: token risk scanner cache, scam alert board, scam reports.
-- Additive only. Reports are reviewed by a human and never auto-published;
-- status moves new -> reviewed -> actioned/dismissed by hand.
CREATE TABLE IF NOT EXISTS scan_cache (
  chain TEXT NOT NULL,               -- ethereum | bnb | base | ton
  address TEXT NOT NULL,             -- normalised (EVM lowercased)
  result_json TEXT NOT NULL,         -- scanner-core result, served for 1h
  created_at INTEGER NOT NULL,       -- unix seconds
  PRIMARY KEY (chain, address)
);

CREATE TABLE IF NOT EXISTS scam_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info', -- high | medium | info
  created_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS scam_alerts_active ON scam_alerts (active, created_at);

CREATE TABLE IF NOT EXISTS scam_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter TEXT,                     -- optional Telegram username, as typed
  details TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' -- new | reviewed | actioned | dismissed
);
CREATE INDEX IF NOT EXISTS scam_reports_status ON scam_reports (status, created_at);
