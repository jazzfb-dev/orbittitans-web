-- Referral reward: extra days of access, added on top of the paid period.
ALTER TABLE users ADD COLUMN bonus_days INTEGER NOT NULL DEFAULT 0;
