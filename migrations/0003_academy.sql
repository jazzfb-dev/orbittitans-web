-- Titan Academy: one row per lesson a member has passed.
CREATE TABLE IF NOT EXISTS academy_progress (
  user_id INTEGER NOT NULL,          -- Telegram user id
  lesson_id TEXT NOT NULL,           -- short id, e.g. f1, d3, s6
  completed_at INTEGER NOT NULL,     -- unix seconds
  PRIMARY KEY (user_id, lesson_id)
);
