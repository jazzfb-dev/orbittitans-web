-- Web3 Toolkit (Pro): personal watchlists and one-shot price alerts.
CREATE TABLE IF NOT EXISTS watchlist (
  user_id INTEGER NOT NULL,          -- Telegram user id
  symbol TEXT NOT NULL,              -- lower-case ticker from the built-in map, e.g. btc
  created_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, symbol)
);

CREATE TABLE IF NOT EXISTS price_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL,           -- above | below
  price REAL NOT NULL,               -- USD
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  triggered_at INTEGER               -- unix seconds when it fired, NULL until then
);
CREATE INDEX IF NOT EXISTS price_alerts_active ON price_alerts(active, user_id);
