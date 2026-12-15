import type { CardanoNetwork } from '../config/network.js';

export const CIP185_METADATA_LABEL = 1694;
export const CIP185_METADATA_LABEL_BIGINT = 1694n;
export const CIP185_ANCHOR_TYPE = 'GovernanceActionUpdateAnchor';
export const CIP185_DOC_TYPE = 'GovernanceActionUpdate';

export const CIP185_UPDATE_TYPES = [
  'Update',
  'Clarification',
  'Correction',
  'Narrowing',
  'Commitment',
  'Withdrawal',
] as const;

/**
 * Update types eligible for authoritative refinement treatment once endorsed
 * and author-complete (CIP-0185 "Authority of updates"). General `Update` is
 * strictly informational.
 */
export const CIP185_AUTHORITATIVE_TYPES: ReadonlySet<string> = new Set([
  'Clarification',
  'Correction',
  'Narrowing',
  'Commitment',
  'Withdrawal',
]);

/** Cardano ledger maximum UTF-8 byte length per transaction metadata string. */
export const MAX_ANCHOR_URI_CHUNK_BYTES = 64;

/** Block confirmation depth before scanning label 1694 addendum anchors. */
export const ADDENDUM_DEPTH = 10;

/** Block-height rewind when a rollback is detected at the stored sync tip. */
export const ADDENDUM_ROLLBACK_REWIND = 50;

/**
 * Earliest slot scanned on a fresh store. Mainnet starts just before CIP-0185
 * creation (2026-04-01 UTC) to avoid scanning earlier unrelated 1694 traffic;
 * preprod scans from block 0.
 */
export const ADDENDUMS_SCAN_AFTER_SLOT: Record<CardanoNetwork, number | null> = {
  mainnet: 183_435_309,
  preprod: null,
};

export const ADDENDUM_FETCH_MAX_ATTEMPTS = 10;
export const ADDENDUM_ORIG_MAX_ATTEMPTS = 10;
export const ADDENDUM_DISCOVERY_PAGES_PER_RUN = 2;
export const ADDENDUM_METADATA_BATCH_MAX = 200;
export const ADDENDUM_FETCHES_PER_RUN = 10;
export const ADDENDUM_ORIG_META_PER_RUN = 5;
export const ADDENDUMS_QUERY_SHARE = 180;

// Anyone can anchor label 1694 for any action for the price of a fee, so the
// fetch queue and the read path must not let a flood of unverifiable anchors
// crowd out real addendums.
// Failed fetches wait before their next try: base * 2^attempts seconds, capped.
export const ADDENDUM_RETRY_BASE_SEC = 300;
export const ADDENDUM_RETRY_MAX_SEC = 86_400;
// Past this many unverified addendums an action's further candidates are
// fetched only when the run has capacity left, and reads return at most this
// many unverified entries per action.
export const ADDENDUM_UNVERIFIED_PER_ACTION_MAX = 50;
// Reads show at most this many anchor transactions per addendum document.
export const ADDENDUM_ANCHORS_PER_ADDENDUM_MAX = 10;
// Statuses that count as verified. Everything else is in the unverified bucket.
export const ADDENDUM_VERIFIED_STATUSES = ['author-complete', 'author-partial', 'deposit-account'] as const;

// Publish & read bounds matching DRepTalk conventions.
export const ADDENDUM_CONTEXT_MAX = 40_000;
export const ADDENDUM_CONTEXT_READ_MAX = 100_000;
export const ADDENDUM_AUTHOR_NAME_MAX = 120;
export const ADDENDUM_AUTHOR_NAME_READ_MAX = 80;
export const ADDENDUM_BINDING_STATEMENTS_MAX = 20;
export const ADDENDUM_BINDING_STATEMENTS_READ_MAX = 50;
export const ADDENDUM_BINDING_FIELD_MAX = 200;
export const ADDENDUM_BINDING_TEXT_MAX = 5_000;
export const ADDENDUM_BINDING_RATIONALE_MAX = 2_000;
export const ADDENDUM_REFERENCES_MAX = 10;
export const ADDENDUM_REFERENCES_READ_MAX = 20;
export const ADDENDUM_COMMENT_MAX = 5_000;
export const ADDENDUM_EXTERNAL_UPDATES_READ_MAX = 10;
export const ADDENDUM_MAX_WITNESSES = 50;
