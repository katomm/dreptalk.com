-- What a treasury contract did with its money, one row per contract stake
-- address. snapshot holds the last state that passed the check against the
-- chain (JSON with a version field), verified_at its time in unix ms. A failed
-- run only touches attempted_at and last_error. Filled by the treasury-flows
-- phase of gov-sync, read by the recipient pages.
CREATE TABLE treasury_contract_flows (
  stake_address TEXT PRIMARY KEY,
  instance TEXT NOT NULL,
  verified_at INTEGER,
  attempted_at INTEGER NOT NULL,
  last_error TEXT,
  snapshot TEXT
);
