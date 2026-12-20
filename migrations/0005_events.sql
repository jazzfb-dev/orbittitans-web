-- Premium live events: AMAs (scout), strategy sessions (pro), founder roundtables (council).
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                       -- ama | strategy | roundtable
  title TEXT NOT NULL,
  starts_at INTEGER NOT NULL,               -- unix seconds (UTC); entered by admins in UK time
  link TEXT,                                -- optional join link, shown to eligible members from 1 hour before
  tier TEXT NOT NULL,                       -- minimum tier: scout | pro | council
  status TEXT NOT NULL DEFAULT 'scheduled', -- scheduled | cancelled
  created_at INTEGER NOT NULL,
  remind_24_sent INTEGER NOT NULL DEFAULT 0,
  remind_start_sent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS events_starts ON events(status, starts_at);

CREATE TABLE IF NOT EXISTS event_rsvps (
  event_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS event_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS event_questions_event ON event_questions(event_id, id);
