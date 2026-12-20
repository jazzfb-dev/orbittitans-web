-- Project Watch infrastructure (Phase 3). Additive only.
--
-- LEGAL GATE: status='published' alone does NOT publish anything. Real
-- reports are served only when the Worker var WATCH_LIVE is exactly "1"
-- (set only after legal review). Until then the desk is coming-soon with
-- one fictional example, and suggestions are research leads, not listings.
CREATE TABLE IF NOT EXISTS watch_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  chain TEXT,
  type TEXT,               -- e.g. token | nft | protocol (desk use)
  summary TEXT,
  rating TEXT CHECK (rating IN ('green', 'amber', 'red')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  conflicts TEXT,          -- declared conflicts line shown on the report
  checked_at INTEGER,      -- unix seconds of last full recheck
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS watch_projects_status_checked
  ON watch_projects (status, checked_at);

CREATE TABLE IF NOT EXISTS watch_checks (
  project_id INTEGER NOT NULL REFERENCES watch_projects (id) ON DELETE CASCADE,
  check_id INTEGER NOT NULL,  -- 1..12, see CHECKS in src/web/watch-core.js
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('pass', 'fail', 'unknown')),
  evidence_url TEXT,          -- http/https only; enforced again at render
  note TEXT,
  PRIMARY KEY (project_id, check_id)
);

CREATE TABLE IF NOT EXISTS watch_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  chain TEXT,
  address TEXT,            -- public contract address only, never a key
  link TEXT,               -- http/https only; validated before insert
  why TEXT,
  source TEXT,             -- web | telegram
  reporter TEXT,           -- telegram user id for bot suggestions; NULL for web
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'  -- new | reviewed | declined (desk use)
);
CREATE INDEX IF NOT EXISTS watch_suggestions_status_created
  ON watch_suggestions (status, created_at);

CREATE TABLE IF NOT EXISTS watch_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES watch_projects (id) ON DELETE CASCADE,
  old_rating TEXT CHECK (old_rating IN ('green', 'amber', 'red')),
  new_rating TEXT CHECK (new_rating IN ('green', 'amber', 'red')),
  reason TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS watch_history_project_created
  ON watch_history (project_id, created_at);
