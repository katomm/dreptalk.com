-- One row per epoch: the ada pots the archive's reward charts read.
-- Amounts are lovelace as decimal strings, they exceed the safe integer range.
CREATE TABLE IF NOT EXISTS epoch_totals (
  epoch INTEGER PRIMARY KEY,
  reserves TEXT NOT NULL,
  treasury TEXT NOT NULL,
  supply TEXT NOT NULL,
  computed_at INTEGER NOT NULL -- unix seconds
);
