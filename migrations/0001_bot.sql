-- OrbitTitans bot storage (D1). Apply with:
--   npx wrangler d1 migrations apply orbittitans-bot --remote
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,            -- Telegram user id
  username TEXT,
  first_name TEXT,
  referred_by INTEGER,               -- Telegram user id of the inviter
  tier TEXT,                         -- scout | pro | council | NULL
  sub_until INTEGER,                 -- unix seconds, end of the paid period
  in_group_since INTEGER,            -- unix seconds, first seen joining the Vault
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS users_referred_by ON users(referred_by);
CREATE INDEX IF NOT EXISTS users_sub_until ON users(sub_until);

CREATE TABLE IF NOT EXISTS payments (
  charge_id TEXT PRIMARY KEY,        -- telegram_payment_charge_id, makes payments idempotent
  user_id INTEGER NOT NULL,
  tier TEXT NOT NULL,
  amount INTEGER NOT NULL,           -- Stars
  recurring INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_user ON payments(user_id);

CREATE TABLE IF NOT EXISTS drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  entities TEXT,                     -- JSON MessageEntity[] from the admin's message
  art TEXT NOT NULL DEFAULT 'announce',
  status TEXT NOT NULL DEFAULT 'draft', -- draft | queued | posted | discarded
  created_at INTEGER NOT NULL,
  posted_at INTEGER
);

CREATE TABLE IF NOT EXISTS posts (
  slot TEXT PRIMARY KEY,             -- e.g. 2026-12-21:channel, guarantees one post per slot
  kind TEXT,
  title TEXT,
  chat TEXT,
  message_id INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
