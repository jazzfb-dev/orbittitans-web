-- The Orbit v2: the community forum at /orbit. Additive only, owned by
-- src/web/forum*.js. Users come from the bot's users table (Telegram id),
-- tiers from users.tier, admins from ADMIN_IDS / kv "admins".
-- No coin tipping, no wallets, no payments in here by design.
-- Tables use the orbit_ prefix so they never clash with the forum_* tables
-- from 0010 (an earlier first cut, replaced before it held any posts).

-- First time someone used the forum. Drives the 24h new-member limits.
CREATE TABLE IF NOT EXISTS orbit_profiles (
  user_id INTEGER PRIMARY KEY,
  display_name TEXT NOT NULL,
  username TEXT,
  joined_at INTEGER NOT NULL,
  muted_until INTEGER NOT NULL DEFAULT 0,  -- unix seconds; set by a moderator
  helpful INTEGER NOT NULL DEFAULT 0       -- helpful/insight reactions received + 3 per best answer
);

-- Website sessions from Telegram login (OIDC). Only a SHA-256 of the cookie is stored.
CREATE TABLE IF NOT EXISTS orbit_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS orbit_sessions_expiry ON orbit_sessions (expires_at);

CREATE TABLE IF NOT EXISTS orbit_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  space TEXT NOT NULL,                     -- key from src/web/forum-core.js SPACES
  user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '',           -- comma separated, lowercase
  created_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,                -- last reply, for ordering
  replies INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,       -- mirrors the opening post
  best_post_id INTEGER
);
CREATE INDEX IF NOT EXISTS orbit_threads_space ON orbit_threads (space, hidden, pinned, last_at);
CREATE INDEX IF NOT EXISTS orbit_threads_user ON orbit_threads (user_id);

-- Every post, including the opening post of a thread (is_op = 1).
CREATE TABLE IF NOT EXISTS orbit_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  body TEXT NOT NULL,                      -- Markdown source, rendered safely on read
  image_id INTEGER,
  is_op INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,       -- 1 = held (3 reports), 2 = removed by a moderator
  reports INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS orbit_posts_thread ON orbit_posts (thread_id, id);
CREATE INDEX IF NOT EXISTS orbit_posts_user ON orbit_posts (user_id, created_at);

-- One small re-encoded image per post (client resizes to WebP/JPEG, server caps the size).
CREATE TABLE IF NOT EXISTS orbit_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

-- Five positive reactions only, no downvotes.
CREATE TABLE IF NOT EXISTS orbit_reactions (
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,                      -- crown | fire | insight | helpful | thanks
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id, kind)
);

CREATE TABLE IF NOT EXISTS orbit_reports (
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

-- Full text search over titles and post bodies.
CREATE VIRTUAL TABLE IF NOT EXISTS orbit_search USING fts5(title, body, post_id UNINDEXED, tokenize = 'porter unicode61');
