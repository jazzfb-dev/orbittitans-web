-- Research desk: admin notes (kind 'note') and queued weekly members briefings (kind 'brief').
CREATE TABLE IF NOT EXISTS research_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                -- note | brief
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tier TEXT NOT NULL,                -- minimum tier that can read it: scout | pro | council
  created_at INTEGER NOT NULL,
  posted_message_id INTEGER,         -- message id in the members group, NULL if not posted
  posted_at INTEGER                  -- unix seconds; for briefs, NULL means still queued
);
CREATE INDEX IF NOT EXISTS research_notes_kind ON research_notes(kind, id);
