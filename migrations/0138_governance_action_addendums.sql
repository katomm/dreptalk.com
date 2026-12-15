-- CIP-0185 Governance Action Addendums.
-- Self-contained tables for label 1694 GovernanceActionUpdateAnchor indexing,
-- lazy verification of original proposal author key sets (O) + CIP-0169 checks,
-- deduplicated logical addendums, and evaluation state.

CREATE TABLE IF NOT EXISTS ga_addendum_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_block_height INTEGER NOT NULL DEFAULT -1,
  last_block_hash TEXT,
  last_synced_at INTEGER
);
INSERT OR IGNORE INTO ga_addendum_sync_state (id, last_block_height) VALUES (1, -1);

-- Lazily cached verified author key set O from the original governance action's
-- CIP-108 metadata document, persisted even if the original anchor URL later
-- goes offline. Also records CIP-0169 body.onChain mismatch state.
CREATE TABLE IF NOT EXISTS ga_action_author_sets (
  ga_id TEXT PRIMARY KEY,
  anchor_url TEXT,
  anchor_hash TEXT,
  status TEXT NOT NULL,
  author_keys_json TEXT NOT NULL DEFAULT '[]',
  onchain_mismatch INTEGER NOT NULL DEFAULT 0,
  onchain_mismatch_reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  verified_at INTEGER,
  updated_at INTEGER NOT NULL
);

-- Every on-chain label 1694 GovernanceActionUpdateAnchor transaction discovered.
-- Preserves all URIs per (ga_id, data_hash) for fallback fetches and protects
-- hosted CIP-0185 pins from Pinata garbage collection.
CREATE TABLE IF NOT EXISTS ga_addendum_anchors (
  tx_hash TEXT PRIMARY KEY,
  ga_id TEXT NOT NULL,
  data_hash TEXT NOT NULL,
  uri TEXT NOT NULL,
  block_height INTEGER NOT NULL,
  block_hash TEXT NOT NULL,
  abs_slot INTEGER NOT NULL,
  tx_index INTEGER NOT NULL,
  block_time INTEGER NOT NULL,
  discovered_at INTEGER NOT NULL,
  last_fetch_status TEXT,
  last_fetched_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ga_addendum_anchors_ga_hash ON ga_addendum_anchors (ga_id, data_hash, abs_slot, tx_index);
CREATE INDEX IF NOT EXISTS idx_ga_addendum_anchors_height ON ga_addendum_anchors (block_height);
CREATE INDEX IF NOT EXISTS idx_ga_addendum_anchors_data_hash ON ga_addendum_anchors (data_hash);

-- Deduplicated logical addendum per (ga_id, data_hash), positioned by its
-- earliest on-chain anchor in canonical (abs_slot, tx_index) order.
CREATE TABLE IF NOT EXISTS ga_addendums (
  ga_id TEXT NOT NULL,
  data_hash TEXT NOT NULL,
  first_tx_hash TEXT NOT NULL,
  first_uri TEXT NOT NULL,
  first_block_height INTEGER NOT NULL,
  first_abs_slot INTEGER NOT NULL,
  first_tx_index INTEGER NOT NULL,
  first_block_time INTEGER NOT NULL,
  anchor_count INTEGER NOT NULL DEFAULT 1,
  fetch_status TEXT NOT NULL DEFAULT 'pending',
  fetch_attempts INTEGER NOT NULL DEFAULT 0,
  body_hash TEXT,
  valid_signers_json TEXT NOT NULL DEFAULT '[]',
  invalid_witness_count INTEGER NOT NULL DEFAULT 0,
  total_witness_count INTEGER NOT NULL DEFAULT 0,
  doc_type TEXT,
  signed_gov_action_id TEXT,
  action_match INTEGER NOT NULL DEFAULT 0,
  update_type TEXT,
  sequence_number INTEGER,
  supersedes INTEGER,
  update_context_html TEXT,
  binding_statements_json TEXT,
  references_json TEXT,
  comment TEXT,
  external_updates_json TEXT,
  extract_warnings_json TEXT NOT NULL DEFAULT '[]',
  verification_status TEXT NOT NULL DEFAULT 'pending',
  signed_original_count INTEGER NOT NULL DEFAULT 0,
  original_author_count INTEGER,
  matched_authors_json TEXT NOT NULL DEFAULT '[]',
  warnings_json TEXT NOT NULL DEFAULT '[]',
  evaluated_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (ga_id, data_hash)
);
CREATE INDEX IF NOT EXISTS idx_ga_addendums_ga_order ON ga_addendums (ga_id, sequence_number, first_abs_slot, first_tx_index);
CREATE INDEX IF NOT EXISTS idx_ga_addendums_fetch ON ga_addendums (fetch_status, fetch_attempts);
CREATE INDEX IF NOT EXISTS idx_ga_addendums_data_hash ON ga_addendums (data_hash);
