CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  p0_name TEXT NOT NULL,
  p1_name TEXT NOT NULL,
  p0_key TEXT NOT NULL,
  p1_key TEXT NOT NULL,
  winner INTEGER NOT NULL,
  reason TEXT NOT NULL,
  rounds INTEGER NOT NULL,
  log TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS matches_p0 ON matches (p0_key, ended_at DESC);
CREATE INDEX IF NOT EXISTS matches_p1 ON matches (p1_key, ended_at DESC);
