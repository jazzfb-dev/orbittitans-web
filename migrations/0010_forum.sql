-- The Orbit forum (first cut). Additive only.
-- Spaces are a fixed list in code (src/web/orbit.js SPACES); `space` stores
-- the slug. Status: live = public, flagged = pre-screen held (author +
-- admins only), hidden = auto-hidden by reports (author + admins only),
-- removed = moderator removed (admins only). Plain text only, no markup.
CREATE TABLE IF NOT EXISTS forum_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  space TEXT NOT NULL,
  author_id INTEGER NOT NULL,       -- Telegram user id
  author_name TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'flagged', 'hidden', 'removed')),
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  best_reply_id INTEGER REFERENCES forum_posts (id),
  created_at INTEGER NOT NULL       -- unix seconds
);
CREATE INDEX IF NOT EXISTS forum_threads_space_status
  ON forum_threads (space, status, pinned, created_at);
CREATE INDEX IF NOT EXISTS forum_threads_author_created
  ON forum_threads (author_id, created_at);
CREATE INDEX IF NOT EXISTS forum_threads_status_created
  ON forum_threads (status, created_at);

CREATE TABLE IF NOT EXISTS forum_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES forum_threads (id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL,       -- Telegram user id
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'flagged', 'hidden', 'removed')),
  created_at INTEGER NOT NULL       -- unix seconds
);
CREATE INDEX IF NOT EXISTS forum_posts_thread_status
  ON forum_posts (thread_id, status, created_at);
CREATE INDEX IF NOT EXISTS forum_posts_author_created
  ON forum_posts (author_id, created_at);

-- One reaction per user per post (toggle / switch enforced in code).
CREATE TABLE IF NOT EXISTS forum_reactions (
  post_kind TEXT NOT NULL CHECK (post_kind IN ('thread', 'reply')),
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,         -- Telegram user id
  reaction TEXT NOT NULL CHECK (reaction IN ('crown', 'fire', 'idea', 'check', 'pray')),
  PRIMARY KEY (post_kind, post_id, user_id)
);
CREATE INDEX IF NOT EXISTS forum_reactions_post
  ON forum_reactions (post_kind, post_id, reaction);

-- One report per user per post; 3 distinct reports auto-hide (in code).
CREATE TABLE IF NOT EXISTS forum_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_kind TEXT NOT NULL CHECK (post_kind IN ('thread', 'reply')),
  post_id INTEGER NOT NULL,
  reporter_id INTEGER NOT NULL,     -- Telegram user id
  reason TEXT,
  created_at INTEGER NOT NULL,      -- unix seconds
  UNIQUE (post_kind, post_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS forum_reports_post
  ON forum_reports (post_kind, post_id);
