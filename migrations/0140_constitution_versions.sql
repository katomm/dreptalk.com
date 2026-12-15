-- Enacted Cardano constitutions, one row per NewConstitution governance action
-- that mainnet enacted. The body is the anchor document's text and is only ever
-- written after its raw bytes matched the on-chain blake2b-256 anchor hash.
-- Both networks read mainnet: preprod has no enacted NewConstitution action.
CREATE TABLE constitution_versions (
  action_id TEXT PRIMARY KEY,
  enacted_epoch INTEGER NOT NULL,
  anchor_url TEXT NOT NULL,
  anchor_hash TEXT NOT NULL,
  script_hash TEXT,
  body TEXT,
  fetched_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_status TEXT,
  next_attempt_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_constitution_versions_epoch ON constitution_versions (enacted_epoch DESC);
