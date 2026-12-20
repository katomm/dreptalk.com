-- Yearly DRep recap: one JSON payload per DRep and year, run metadata, and
-- delegations started from a recap page (for the later confirmation check).
CREATE TABLE IF NOT EXISTS drep_recap (
  year INTEGER NOT NULL,
  drep_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (year, drep_id)
);

CREATE TABLE IF NOT EXISTS drep_recap_meta (
  year INTEGER PRIMARY KEY,
  computed_at INTEGER NOT NULL,
  finalized_at INTEGER
);

CREATE TABLE IF NOT EXISTS recap_delegations (
  tx_hash TEXT PRIMARY KEY,
  drep_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  network TEXT NOT NULL,
  submitted_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  -- Last confirmation attempt, so rows Koios does not know yet rotate to the back.
  last_checked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_recap_delegations_pending
  ON recap_delegations (confirmed_at, last_checked_at, submitted_at);
