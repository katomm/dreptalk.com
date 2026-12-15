-- CIP-0185 addendum documents hosted by DRepTalk, served immutably at
-- /addendum/<hash>.jsonld so an on-chain label 1694 anchor can point at them.
-- Only original proposal authors (or the deposit return key) may store one.
-- Documents no anchor ever referenced are deleted after a grace period.
CREATE TABLE IF NOT EXISTS addendum_docs (
  hash TEXT PRIMARY KEY,
  ga_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_addendum_docs_created ON addendum_docs (created_at);
