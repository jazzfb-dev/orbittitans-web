-- Council desk: priority research requests and partner deals.
CREATE TABLE IF NOT EXISTS council_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | progress | done | declined
  answer TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS council_requests_user ON council_requests (user_id, status);
CREATE INDEX IF NOT EXISTS council_requests_status ON council_requests (status);

CREATE TABLE IF NOT EXISTS partner_deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  url TEXT,
  code TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS partner_deals_active ON partner_deals (active);
