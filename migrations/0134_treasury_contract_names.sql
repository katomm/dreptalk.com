-- Names that SundaeSwap treasury contracts publish for themselves on chain
-- (TOM metadata, label 1694), one row per treasury recipient stake address.
-- 'named': the contract published a name. 'none': checked completely, no name.
-- 'deferred': the check hit the request budget or a permanent error, never
-- displayed, retried after a day. Filled by the treasury-contract-names phase.
CREATE TABLE treasury_contract_names (
  stake_address TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('named', 'none', 'deferred')),
  instance TEXT,
  label TEXT,
  publish_tx TEXT,
  checked_at INTEGER NOT NULL
);
