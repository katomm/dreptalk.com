import { z } from 'zod';
import { chunked } from '../db/sql';
import { KOIOS_BATCH_CONCURRENCY, mapLimit } from './concurrency';
import { parseKoiosJson } from './json';

export interface KoiosClientOptions {
  baseUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Retry transient failures (5xx / 429 / network / timeout) this many times. Default 0. */
  retries?: number;
  /** Base delay between retries in ms; doubles per attempt (exponential backoff). Default 300. */
  retryDelayMs?: number;
  /** Cap for a single retry delay (covers both the backoff curve and Retry-After). Default 8000. */
  maxRetryDelayMs?: number;
}

/** Error for any non-2xx Koios response; carries the HTTP status for callers. */
export class KoiosHttpError extends Error {
  constructor(
    public readonly status: number,
    /** Parsed Retry-After response header in ms, when the server sent one. */
    public readonly retryAfterMs: number | null = null,
  ) {
    super(`koios request failed: ${status}`);
    this.name = 'KoiosHttpError';
  }
}

/** Parses a Retry-After header (delta-seconds or HTTP-date) into milliseconds. */
function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  const date = Date.parse(header);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - Date.now());
}

// Koios caps the /drep_info POST body. Send sub-batches under that cap; the
// client halves and retries on a 413, so even a lower cap still completes.
const DREP_INFO_MAX = 50;
// 50 hashes keep the vote_list query URL near 3 KB. The page is Koios' row cap.
const VOTE_ANCHOR_BATCH = 50;
const VOTE_ANCHOR_PAGE = 1000;

// A lovelace amount. Koios sends it as a decimal string today and as a JSON
// number from v1.5. parseKoiosJson already turned any number above 2^53 into
// its exact decimal string, so a number here is always safe. Either form
// comes out as the decimal string every caller works with.
const lovelace = z.union([
  z.string().regex(/^\d+$/),
  z.number().int().nonnegative().transform(String),
]);

const tipSchema = z
  .array(
    z.object({
      epoch_no: z.number(),
      block_no: z.number(),
      abs_slot: z.number(),
    }),
  )
  .nonempty();

export type Tip = z.infer<typeof tipSchema>[number];

// DrepInfo schema: matches the real Koios /drep_info response shape.
// Status is the string field drep_status ("registered", "retired", "expired", ...).
// There is no boolean registered field in the real API.
const drepInfoSchema = z
  .object({
    drep_id: z.string(),
    hex: z.string(),
    has_script: z.boolean(),
    drep_status: z.string(),
    deposit: lovelace.nullable(),
    active: z.boolean(),
    expires_epoch_no: z.number().nullable(),
  })
  .passthrough();

export type DrepInfo = z.infer<typeof drepInfoSchema>;

// ScriptInfo schema: native scripts carry type "timelock" with the JSON tree in
// `value`; Plutus scripts use type "plutusV1|2|3". Permissive on purpose: the
// caller validates `value` with parseNativeScriptJson and rejects non-native.
const scriptInfoSchema = z
  .object({
    script_hash: z.string(),
    type: z.string(),
    value: z.unknown().nullable(),
  })
  .passthrough();

export type ScriptInfo = z.infer<typeof scriptInfoSchema>;

// AccountInfo schema: tolerate extra fields, nullable delegation/balance fields.
const accountInfoSchema = z.object({
  stake_address: z.string(),
  status: z.string(),
  delegated_pool: z.string().nullable(),
  delegated_drep: z.string().nullable(),
  total_balance: lovelace.nullable(),
}).passthrough();

export type AccountInfo = z.infer<typeof accountInfoSchema>;

// Proposal schema: require the three key fields, tolerate extras.
const proposalSchema = z.object({
  proposal_id: z.string(),
  return_address: z.string(),
  proposal_type: z.string(),
}).passthrough();

export type Proposal = z.infer<typeof proposalSchema>;

// DrepListRow schema: minimal fields returned by GET /drep_list.
// The registered field indicates whether the DRep has an active registration.
const drepListRowSchema = z
  .object({
    drep_id: z.string(),
    hex: z.string(),
    has_script: z.boolean(),
    registered: z.boolean(),
  })
  .passthrough();

export type DrepListRow = z.infer<typeof drepListRowSchema>;

// DrepInfoRow schema: full shape returned by POST /drep_info (batch).
// Includes anchor fields (meta_url, meta_hash) for CIP-119 metadata resolution
// and voting power amount. All nullable fields follow the live Koios response.
// hex is nullable: the two predefined pseudo-DReps (see dreps/special.ts) have
// no credential, and Koios answers them with hex: null, verified against live
// Koios mainnet.
// live_delegator_count is Koios's per-DRep delegator headcount ("delegators whose
// last voting power delegation was to this DRep"); optional so a network that has
// not yet exposed it parses cleanly, in which case the count is treated as unknown.
const drepInfoRowSchema = z
  .object({
    drep_id: z.string(),
    hex: z.string().nullable(),
    has_script: z.boolean(),
    drep_status: z.string(),
    deposit: lovelace.nullable(),
    active: z.boolean(),
    expires_epoch_no: z.number().nullable(),
    amount: lovelace.nullable(),
    meta_url: z.string().nullable(),
    meta_hash: z.string().nullable(),
    // Shout out to the Koios team for adding live_delegator_count to /drep_info:
    // it lets us drop a per-DRep count request and read the headcount straight off
    // the row we already fetch.
    live_delegator_count: z.number().nullable().optional(),
  })
  .passthrough();

export type DrepInfoRow = z.infer<typeof drepInfoRowSchema>;

// Full /proposal_list row. Only the fields gov-sync needs are required; the rest
// is tolerated. meta_url/meta_hash drive the off-chain anchor fetch and its
// mandatory hash verification.
const proposalListRowSchema = z
  .object({
    proposal_id: z.string(),
    proposal_tx_hash: z.string(),
    proposal_index: z.number(),
    proposal_type: z.string(),
    deposit: lovelace.nullable().optional(),
    return_address: z.string().nullable().optional(),
    proposed_epoch: z.number().nullable().optional(),
    // Exact submission time of the proposal's block (unix seconds). Stored (x1000)
    // as governance_actions.submitted_at so the "new" list orders by real recency.
    block_time: z.number().nullable().optional(),
    expiration: z.number().nullable().optional(),
    meta_url: z.string().nullable().optional(),
    meta_hash: z.string().nullable().optional(),
    enacted_epoch: z.number().nullable().optional(),
    ratified_epoch: z.number().nullable().optional(),
    dropped_epoch: z.number().nullable().optional(),
    expired_epoch: z.number().nullable().optional(),
    // Decoded on-chain action body (tag + contents). Persisted per action and
    // decoded at render time for the "On-chain changes" overview block.
    proposal_description: z.unknown().optional(),
  })
  .passthrough();

export type ProposalListRow = z.infer<typeof proposalListRowSchema>;

// Exported for unit tests only.
export const _proposalListRowSchemaForTest = proposalListRowSchema;

// Voting summary for one proposal. Counts are votes_cast; the *_pct fields are
// power-weighted for DRep/pool and count-weighted for committee (as Koios
// computes them). Tolerant of nulls and extra fields.
const votingSummarySchema = z
  .object({
    proposal_type: z.string().optional(),
    epoch_no: z.number().nullable().optional(),
    drep_yes_votes_cast: z.number().nullable().optional(),
    drep_no_votes_cast: z.number().nullable().optional(),
    drep_abstain_votes_cast: z.number().nullable().optional(),
    drep_yes_pct: z.number().nullable().optional(),
    drep_no_pct: z.number().nullable().optional(),
    drep_active_yes_vote_power: lovelace.nullable().optional(),
    drep_active_no_vote_power: lovelace.nullable().optional(),
    drep_active_abstain_vote_power: lovelace.nullable().optional(),
    // The ratification No side: cast No plus the non-voting default No plus the
    // always-no-confidence bucket, all in one figure (see eligibleStake in
    // koios/corrections.ts for why it must never be summed with the ANC field).
    drep_no_vote_power: lovelace.nullable().optional(),
    drep_always_abstain_vote_power: lovelace.nullable().optional(),
    drep_always_no_confidence_vote_power: lovelace.nullable().optional(),
    pool_yes_votes_cast: z.number().nullable().optional(),
    pool_no_votes_cast: z.number().nullable().optional(),
    pool_abstain_votes_cast: z.number().nullable().optional(),
    pool_yes_pct: z.number().nullable().optional(),
    pool_no_pct: z.number().nullable().optional(),
    // Raw stake-power buckets (lovelace strings) for the eligible stake and the
    // full-stake breakdown. On a hard fork pool_no_vote_power already holds the
    // always-abstain pools (see eligibleStake in koios/corrections.ts).
    pool_active_yes_vote_power: lovelace.nullable().optional(),
    pool_active_no_vote_power: lovelace.nullable().optional(),
    pool_active_abstain_vote_power: lovelace.nullable().optional(),
    pool_no_vote_power: lovelace.nullable().optional(),
    pool_passive_always_abstain_vote_power: lovelace.nullable().optional(),
    pool_passive_always_no_confidence_vote_power: lovelace.nullable().optional(),
    committee_yes_votes_cast: z.number().nullable().optional(),
    committee_no_votes_cast: z.number().nullable().optional(),
    committee_abstain_votes_cast: z.number().nullable().optional(),
    committee_yes_pct: z.number().nullable().optional(),
    committee_no_pct: z.number().nullable().optional(),
  })
  .passthrough();

export type VotingSummary = z.infer<typeof votingSummarySchema>;

// One on-chain vote on a proposal. voter_id is the CIP-129 drep id / pool id /
// cc cred; vote is Yes / No / Abstain.
const proposalVoteRowSchema = z
  .object({
    voter_role: z.string(),
    voter_id: z.string(),
    voter_hex: z.string().nullable().optional(),
    vote: z.string(),
    block_time: z.number().nullable().optional(),
    meta_url: z.string().nullable().optional(),
    meta_hash: z.string().nullable().optional(),
  })
  .passthrough();

export type ProposalVoteRow = z.infer<typeof proposalVoteRowSchema>;

// One row of /vote_list filtered to a single voter and proposal: the full vote
// history for that pair (re-votes included), used to recover anchor hashes.
const voteListRowSchema = z
  .object({
    block_time: z.number().nullable().optional(),
    meta_url: z.string().nullable().optional(),
    meta_hash: z.string().nullable().optional(),
  })
  .passthrough();

export type VoteListRow = z.infer<typeof voteListRowSchema>;

// One row of /vote_list filtered to a single proposal (all voters, all roles):
// every vote transaction ever cast on the action, used by the vote-history
// sweep to reconstruct re-vote chains.
const actionVoteListRowSchema = z
  .object({
    voter_id: z.string(),
    voter_role: z.string(),
    vote: z.string(),
    block_time: z.number().nullable().optional(),
    meta_url: z.string().nullable().optional(),
    meta_hash: z.string().nullable().optional(),
  })
  .passthrough();

export type ActionVoteListRow = z.infer<typeof actionVoteListRowSchema>;

// One row of /pool_info. meta_json is the validated base off-chain metadata
// (ticker/name/homepage/description); Koios omits the CIP-6 `extended` field, so
// the logo URL is resolved separately from the raw meta_url document.
const poolInfoRowSchema = z
  .object({
    pool_id_bech32: z.string(),
    pool_id_hex: z.string().nullable().optional(),
    // Active (delegated) stake in lovelace at the current epoch; the SPO voting
    // weight. String because it exceeds JS safe-integer range. Nullable pre-first-epoch.
    active_stake: lovelace.nullable().optional(),
    meta_url: z.string().nullable().optional(),
    meta_hash: z.string().nullable().optional(),
    meta_json: z
      .object({
        ticker: z.string().nullable().optional(),
        name: z.string().nullable().optional(),
        homepage: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

export type PoolInfoRow = z.infer<typeof poolInfoRowSchema>;

// Koios /pool_info POST body cap; pool_info rows are large, keep the sub-batch modest.
const POOL_INFO_MAX = 50;

// Koios caps the /account_info POST body. Mirrors DREP_INFO_MAX / POOL_INFO_MAX;
// the client halves and retries on a 413, so even a lower cap still completes.
const ACCOUNT_INFO_MAX = 100;

// One row of /drep_updates: a DRep registration/deregistration/update event.
// action is 'registered' | 'updated' | 'deregistered'; block_time is unix seconds.
// Without a _drep_id filter the endpoint returns every DRep's updates, newest first.
const drepUpdateRowSchema = z
  .object({
    drep_id: z.string(),
    action: z.string(),
    block_time: z.number().nullable().optional(),
  })
  .passthrough();

export type DrepUpdateRow = z.infer<typeof drepUpdateRowSchema>;

// One row of /drep_voting_power_history: a DRep's voting power snapshot for a
// single epoch. amount is the snapshotted lovelace (nullable in the Koios
// response). Unfiltered (no _drep_id) the endpoint returns every DRep for the
// requested epoch, which is how the trend sync captures a whole epoch at once.
const drepVotingPowerHistoryRowSchema = z
  .object({
    drep_id: z.string(),
    epoch_no: z.number(),
    amount: lovelace.nullable(),
  })
  .passthrough();

export type DrepVotingPowerHistoryRow = z.infer<typeof drepVotingPowerHistoryRowSchema>;

// One row of /pool_calidus_keys. Koios already applies the CIP-151 highest-nonce
// and revocation rules, exposing only the currently valid key per pool with
// `registered: true`. calidus_pub_key is the raw 32-byte Ed25519 public key (hex)
// used to authenticate. Extra fields (nonce, bytes, tx_hash, ...) are tolerated.
const poolCalidusKeyRowSchema = z
  .object({
    pool_id_bech32: z.string(),
    calidus_pub_key: z.string(),
    calidus_id_bech32: z.string(),
    registered: z.boolean(),
    pool_status: z.string(),
  })
  .passthrough();

export type PoolCalidusKeyRow = z.infer<typeof poolCalidusKeyRowSchema>;

// One member of the constitutional committee from /committee_info. cc_hot_hex is
// the raw 28-byte credential hash (= blake2b224 of the hot key for key-based
// members). cc_hot_has_script distinguishes key vs native-script credentials.
const committeeMemberSchema = z
  .object({
    status: z.string(),
    cc_hot_id: z.string().nullable(),
    cc_cold_id: z.string().nullable(),
    cc_hot_hex: z.string().nullable(),
    cc_cold_hex: z.string().nullable(),
    expiration_epoch: z.number().nullable(),
    cc_hot_has_script: z.boolean().nullable(),
    cc_cold_has_script: z.boolean().nullable(),
  })
  .passthrough();

export type CommitteeMember = z.infer<typeof committeeMemberSchema>;

// /committee_info returns a single-row array describing the current committee,
// whose `members` array holds the cold/hot credentials. Tolerant of extras.
// quorum_numerator and quorum_denominator carry the CIP-1694 quorum threshold.
const committeeInfoRowSchema = z
  .object({
    members: z.array(committeeMemberSchema),
    quorum_numerator: z.number().nullable().optional(),
    quorum_denominator: z.number().nullable().optional(),
  })
  .passthrough();

// /epoch_params row: latest epoch protocol params with CIP-1694 voting
// thresholds (dvt_*/pvt_*) and committee_min_size. All fields optional/nullable
// because Koios only started populating them from the Chang hard fork onward.
const epochParamsRowSchema = z.object({
  epoch_no: z.number().nullable().optional(),
  protocol_major: z.number().nullable().optional(),
  protocol_minor: z.number().nullable().optional(),
  committee_max_term_length: z.number().nullable().optional(),
  dvt_motion_no_confidence: z.number().nullable().optional(),
  dvt_committee_normal: z.number().nullable().optional(),
  dvt_committee_no_confidence: z.number().nullable().optional(),
  dvt_update_to_constitution: z.number().nullable().optional(),
  dvt_hard_fork_initiation: z.number().nullable().optional(),
  dvt_p_p_network_group: z.number().nullable().optional(),
  dvt_p_p_economic_group: z.number().nullable().optional(),
  dvt_p_p_technical_group: z.number().nullable().optional(),
  dvt_p_p_gov_group: z.number().nullable().optional(),
  dvt_treasury_withdrawal: z.number().nullable().optional(),
  pvt_motion_no_confidence: z.number().nullable().optional(),
  pvt_committee_normal: z.number().nullable().optional(),
  pvt_committee_no_confidence: z.number().nullable().optional(),
  pvt_hard_fork_initiation: z.number().nullable().optional(),
  pvtpp_security_group: z.number().nullable().optional(),
  committee_min_size: z.number().nullable().optional(),
  optimal_pool_count: z.number().nullable().optional(),
  influence: z.number().nullable().optional(),
  monetary_expand_rate: z.number().nullable().optional(),
  treasury_growth_rate: z.number().nullable().optional(),
  min_pool_cost: z.union([z.string(), z.number()]).nullable().optional(),
  coins_per_utxo_size: z.union([z.string(), z.number()]).nullable().optional(),
  max_epoch: z.number().nullable().optional(),
}).passthrough();

export type EpochParamsRow = z.infer<typeof epochParamsRowSchema>;

// /totals row: per-epoch treasury, reserves, and circulating supply balances
// (lovelace, as strings since they exceed safe integer range). Circulation is
// nullable and optional since older Koios responses may omit it.
const totalsRowSchema = z.object({
  epoch_no: z.number(),
  treasury: lovelace,
  reserves: lovelace,
  circulation: lovelace.nullable().optional(),
  supply: lovelace.nullable().optional(),
}).passthrough();

// /pool_list row, reduced with select= to what the parameter change impact
// model needs. Lovelace amounts arrive as strings.
const poolListRowSchema = z.object({
  active_stake: lovelace.nullable(),
  pledge: lovelace.nullable(),
  fixed_cost: lovelace.nullable(),
}).passthrough();
export type PoolListRow = z.infer<typeof poolListRowSchema>;

// /drep_delegators row: a stake account currently vote-delegated to a DRep.
// epoch_no is the epoch of the NEWEST delegation cert (validated live), so it
// is only a pre-filter: the provenance stint logic decides real arrivals.
const drepDelegatorRowSchema = z.object({
  stake_address: z.string(),
  amount: lovelace,
  epoch_no: z.number(),
}).passthrough();
export type DrepDelegatorRow = z.infer<typeof drepDelegatorRowSchema>;

// /account_update_history: flat per-event rows (successor of the deprecated
// nested /account_updates). Consumers filter to delegation_drep.
const accountUpdateHistoryRowSchema = z.object({
  stake_address: z.string(),
  action_type: z.string(),
  tx_hash: z.string(),
  epoch_no: z.number(),
  absolute_slot: z.number(),
}).passthrough();
export type AccountUpdateHistoryRow = z.infer<typeof accountUpdateHistoryRowSchema>;

// /tx_info with _certs: only the certificate list is consumed, the per-cert
// info payload differs by type and is narrowed at the use site.
const txCertSchema = z.object({
  type: z.string(),
  info: z.unknown(),
}).passthrough();
export type TxCert = z.infer<typeof txCertSchema>;
const txInfoCertsRowSchema = z.object({
  tx_hash: z.string(),
  certificates: z.array(txCertSchema).nullable(),
  // Unix seconds of the block, part of every tx_info answer.
  tx_timestamp: z.number().nullable().optional(),
}).passthrough();
export type TxInfoCertsRow = z.infer<typeof txInfoCertsRowSchema>;

// /account_update_history returns one flat row per event, so PostgREST's
// 1000-row page cap is reachable well below the POST body limit (measured:
// 40 active accounts produced ~600 rows). Chunk small and halve on a capped
// response, TX_INFO_MAX bounds the certs lookups.
const ACCOUNT_UPDATE_HISTORY_MAX = 15;
const TX_INFO_MAX = 25;
export const KOIOS_PAGE_CAP = 1000;

// Group event reads. Shapes verified against live Koios responses.
const metalabelTxRowSchema = z.object({
  tx_hash: z.string(),
  block_hash: z.string(),
  block_height: z.number(),
  absolute_slot: z.number().optional(),
  tx_timestamp: z.number().nullable().optional(),
});
export type MetalabelTxRow = z.infer<typeof metalabelTxRowSchema>;

const txCborRowSchema = z.object({ tx_hash: z.string(), cbor: z.string() });
export type TxCborRow = z.infer<typeof txCborRowSchema>;

const txMetadataRowSchema = z.object({
  tx_hash: z.string(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
});
export type TxMetadataRow = z.infer<typeof txMetadataRowSchema>;

const txPositionRowSchema = z.object({
  tx_hash: z.string(),
  block_hash: z.string(),
  block_height: z.number(),
  tx_block_index: z.number(),
  absolute_slot: z.number().optional(),
  // Unix seconds of the block. Optional so an answer without it still gives the position.
  tx_timestamp: z.number().nullable().optional(),
});
export type TxPositionRow = z.infer<typeof txPositionRowSchema>;

const drepRegistrationRowSchema = z.object({
  drep_id: z.string(),
  action: z.enum(['registered', 'deregistered']),
  block_time: z.number(),
  update_tx_hash: z.string(),
  cert_index: z.number(),
});
export type DrepRegistrationRow = z.infer<typeof drepRegistrationRowSchema>;

const blockAtRowSchema = z.object({ hash: z.string(), block_time: z.number() });

const utxoInfoRowSchema = z.object({
  tx_hash: z.string(),
  tx_index: z.number(),
  address: z.string(),
  is_spent: z.boolean(),
});
const txStatusRowSchema = z.object({
  tx_hash: z.string(),
  num_confirmations: z.number().nullish(),
});
const firstBlockRowSchema = z.object({ block_height: z.number(), abs_slot: z.number() });

// Refs and hashes per POST for the signing-state readers.
const SIGNING_READ_CHUNK = 50;

// Filter first, then the fixed action, select and order, so paging is stable.
const DREP_REGISTRATION_QUERY =
  'action=in.(registered,deregistered)&select=drep_id,action,block_time,update_tx_hash,cert_index&order=block_time.asc,update_tx_hash.asc,cert_index.asc';

export function createKoiosClient(opts: KoiosClientOptions) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;

  const retries = opts.retries ?? 0;
  const retryDelayMs = opts.retryDelayMs ?? 300;
  const maxRetryDelayMs = opts.maxRetryDelayMs ?? 8_000;

  // A failure is worth retrying only when it is transient: a 5xx/429 from Koios,
  // or a network/timeout error (which surfaces as a non-KoiosHttpError). Client
  // errors (4xx) would fail identically on retry, so they are not retried.
  function isTransient(err: unknown): boolean {
    if (err instanceof KoiosHttpError) return err.status >= 500 || err.status === 429;
    return true;
  }

  async function attempt(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: string },
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        accept: 'application/json',
        ...(init.headers ?? {}),
      };
      if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
      const res = await fetchImpl(`${opts.baseUrl}${path}`, {
        method: init.method,
        headers,
        body: init.body,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new KoiosHttpError(res.status, parseRetryAfter(res.headers.get('retry-after')));
      }
      // Koios occasionally emits raw C0 control characters inside string values
      // (e.g. a vote's meta_url with a stray newline), which strict JSON parsing
      // rejects, failing the whole response. Strip them before parsing: they are
      // never valid unescaped inside a JSON string, and between tokens they are
      // only insignificant whitespace, so removing them cannot change the data.
      const text = await res.text();
      return parseKoiosJson(text.replace(/\p{Cc}/gu, ''));
    } finally {
      clearTimeout(timer);
    }
  }

  // Delay before retry attempt i: exponential backoff (base * 2^i) plus a small
  // random jitter so parallel calls do not retry in lockstep. A server-sent
  // Retry-After wins when it asks for a longer wait. Both are capped so a rogue
  // header cannot stall a cron run.
  function retryDelay(attemptIndex: number, err: unknown): number {
    const base = retryDelayMs * 2 ** attemptIndex;
    let delay = base + Math.random() * base * 0.25;
    if (err instanceof KoiosHttpError && err.retryAfterMs != null) {
      delay = Math.max(delay, err.retryAfterMs);
    }
    return Math.min(delay, maxRetryDelayMs);
  }

  // Retries a transient failure (5xx/429 or a network error) with exponential
  // backoff; client errors and the retry ceiling propagate. Shared by every
  // request transport so the retry policy lives in one place.
  async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await fn();
      } catch (err) {
        if (i >= retries || !isTransient(err)) throw err;
        const delay = retryDelay(i, err);
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  // Retries transient failures with exponential backoff. Koios's proposal_voting_summary
  // is a heavy aggregation that returns 504/timeout under a burst of requests, so the
  // gov-sync cron opts into a couple of retries; the interactive auth flow leaves
  // retries at 0 (fail fast).
  async function request(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: string },
  ): Promise<unknown> {
    return withRetry(() => attempt(path, init));
  }

  async function postSingleRow<T>(
    path: string,
    bodyKey: string,
    id: string,
    schema: z.ZodType<T>,
  ): Promise<T | null> {
    const data = await request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ [bodyKey]: [id] }),
    });
    return z.array(schema).parse(data)[0] ?? null;
  }

  // Fetches /drep_info for a sub-batch, halving and retrying on a 413 (Koios
  // body cap) down to a single id, which is the same call the auth flow uses.
  async function drepInfoChunk(drepIds: string[]): Promise<DrepInfoRow[]> {
    try {
      const data = await request('/drep_info', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _drep_ids: drepIds }),
      });
      return z.array(drepInfoRowSchema).parse(data);
    } catch (err) {
      if (drepIds.length > 1 && err instanceof KoiosHttpError && err.status === 413) {
        const mid = Math.ceil(drepIds.length / 2);
        const head = await drepInfoChunk(drepIds.slice(0, mid));
        const tail = await drepInfoChunk(drepIds.slice(mid));
        return [...head, ...tail];
      }
      throw err;
    }
  }

  // Fetches /pool_info for a sub-batch, halving and retrying on a 413 (Koios
  // body cap) down to a single id, matching the drepInfoChunk pattern.
  async function poolInfoChunk(poolIds: string[]): Promise<PoolInfoRow[]> {
    try {
      const data = await request('/pool_info', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _pool_bech32_ids: poolIds }),
      });
      return z.array(poolInfoRowSchema).parse(data);
    } catch (err) {
      if (poolIds.length > 1 && err instanceof KoiosHttpError && err.status === 413) {
        const mid = Math.ceil(poolIds.length / 2);
        const head = await poolInfoChunk(poolIds.slice(0, mid));
        const tail = await poolInfoChunk(poolIds.slice(mid));
        return [...head, ...tail];
      }
      throw err;
    }
  }

  // Fetches /account_info for a sub-batch, halving and retrying on a 413 (Koios
  // body cap) down to a single address, matching the drepInfoChunk pattern. A
  // requested address absent from the response has no account row (not registered).
  async function accountInfoChunk(stakeAddresses: string[]): Promise<AccountInfo[]> {
    try {
      const data = await request('/account_info', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _stake_addresses: stakeAddresses }),
      });
      return z.array(accountInfoSchema).parse(data);
    } catch (err) {
      if (err instanceof KoiosHttpError && err.status === 413 && stakeAddresses.length > 1) {
        const mid = Math.floor(stakeAddresses.length / 2);
        const head = await accountInfoChunk(stakeAddresses.slice(0, mid));
        const tail = await accountInfoChunk(stakeAddresses.slice(mid));
        return [...head, ...tail];
      }
      throw err;
    }
  }

  // Pages one address's history by offset until a short page. Only needed for
  // the rare account whose own event count reaches the page cap.
  async function accountUpdateHistorySingle(stakeAddress: string): Promise<AccountUpdateHistoryRow[]> {
    const out: AccountUpdateHistoryRow[] = [];
    for (let offset = 0; ; offset += KOIOS_PAGE_CAP) {
      const data = await request(`/account_update_history?limit=${KOIOS_PAGE_CAP}&offset=${offset}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _stake_addresses: [stakeAddress] }),
      });
      const rows = z.array(accountUpdateHistoryRowSchema).parse(data);
      out.push(...rows);
      if (rows.length < KOIOS_PAGE_CAP) return out;
    }
  }

  // A response of exactly the page cap means rows were silently dropped
  // (PostgREST caps, it does not error), so a capped response halves the chunk
  // like a 413 does. A single capped address falls back to offset paging.
  async function accountUpdateHistoryChunk(stakeAddresses: string[]): Promise<AccountUpdateHistoryRow[]> {
    try {
      const data = await request('/account_update_history', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _stake_addresses: stakeAddresses }),
      });
      const rows = z.array(accountUpdateHistoryRowSchema).parse(data);
      if (rows.length >= KOIOS_PAGE_CAP) {
        if (stakeAddresses.length === 1) return accountUpdateHistorySingle(stakeAddresses[0]);
        const mid = Math.floor(stakeAddresses.length / 2);
        const head = await accountUpdateHistoryChunk(stakeAddresses.slice(0, mid));
        const tail = await accountUpdateHistoryChunk(stakeAddresses.slice(mid));
        return [...head, ...tail];
      }
      return rows;
    } catch (err) {
      if (err instanceof KoiosHttpError && err.status === 413 && stakeAddresses.length > 1) {
        const mid = Math.floor(stakeAddresses.length / 2);
        const head = await accountUpdateHistoryChunk(stakeAddresses.slice(0, mid));
        const tail = await accountUpdateHistoryChunk(stakeAddresses.slice(mid));
        return [...head, ...tail];
      }
      throw err;
    }
  }

  async function txInfoCertsChunk(txHashes: string[]): Promise<TxInfoCertsRow[]> {
    try {
      const data = await request('/tx_info', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // Only certificates are needed, every other section is switched off to
        // keep the response small (tx_info is heavy by default).
        body: JSON.stringify({
          _tx_hashes: txHashes,
          _certs: true,
          _inputs: false,
          _metadata: false,
          _assets: false,
          _withdrawals: false,
          _scripts: false,
        }),
      });
      return z.array(txInfoCertsRowSchema).parse(data);
    } catch (err) {
      if (err instanceof KoiosHttpError && err.status === 413 && txHashes.length > 1) {
        const mid = Math.floor(txHashes.length / 2);
        const head = await txInfoCertsChunk(txHashes.slice(0, mid));
        const tail = await txInfoCertsChunk(txHashes.slice(mid));
        return [...head, ...tail];
      }
      throw err;
    }
  }

  // POSTs a hash list to a Koios endpoint, halving the list on a 413 like the
  // other chunked reads.
  async function postHashes<T>(
    path: string,
    extra: Record<string, unknown>,
    schema: z.ZodType<T>,
    txHashes: string[],
  ): Promise<T[]> {
    try {
      const data = await request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _tx_hashes: txHashes, ...extra }),
      });
      return z.array(schema).parse(data);
    } catch (err) {
      if (err instanceof KoiosHttpError && err.status === 413 && txHashes.length > 1) {
        const mid = Math.floor(txHashes.length / 2);
        const head = await postHashes(path, extra, schema, txHashes.slice(0, mid));
        const tail = await postHashes(path, extra, schema, txHashes.slice(mid));
        return [...head, ...tail];
      }
      throw err;
    }
  }

  async function postHashChunks<T>(
    path: string,
    extra: Record<string, unknown>,
    schema: z.ZodType<T>,
    txHashes: string[],
  ): Promise<T[]> {
    const chunks: string[][] = [];
    for (let i = 0; i < txHashes.length; i += TX_INFO_MAX) chunks.push(txHashes.slice(i, i + TX_INFO_MAX));
    const results = await mapLimit(chunks, KOIOS_BATCH_CONCURRENCY, (c) => postHashes(path, extra, schema, c));
    return results.flat();
  }

  async function drepInfoBatch(drepIds: string[]): Promise<DrepInfoRow[]> {
    if (drepIds.length === 0) return [];
    const out: DrepInfoRow[] = [];
    for (let i = 0; i < drepIds.length; i += DREP_INFO_MAX) {
      out.push(...(await drepInfoChunk(drepIds.slice(i, i + DREP_INFO_MAX))));
    }
    return out;
  }

  function drepRegistrations(filter: string, limit: number, offset: number): Promise<DrepRegistrationRow[]> {
    return request(`/drep_updates?${filter}&${DREP_REGISTRATION_QUERY}&limit=${limit}&offset=${offset}`, {
      method: 'GET',
    }).then((data) => z.array(drepRegistrationRowSchema).parse(data));
  }

  // One fetch+parse for /committee_info, shared by the member and summary views
  // below so the two cannot drift on schema or error handling.
  async function committeeRow() {
    const data = await request('/committee_info', { method: 'GET' });
    return z.array(committeeInfoRowSchema).parse(data)[0];
  }

  return {
    async tip(): Promise<Tip> {
      const data = await request('/tip', { method: 'GET' });
      return tipSchema.parse(data)[0];
    },

    // Single-drep lookup (auth flow): returns the basic DrepInfo or null.
    async drepInfo(drepId: string): Promise<DrepInfo | null> {
      return postSingleRow('/drep_info', '_drep_ids', drepId, drepInfoSchema);
    },

    // Single-script lookup: returns the script's type and native JSON, or null.
    async scriptInfo(scriptHash: string): Promise<ScriptInfo | null> {
      return postSingleRow('/script_info', '_script_hashes', scriptHash, scriptInfoSchema);
    },

    // Batch lookup (sync flow): returns the full DrepInfoRow (incl. anchor +
    // voting power) for every id, fetched in sub-batches that respect Koios's
    // /drep_info POST body cap (see DREP_INFO_MAX and drepInfoChunk's 413
    // fallback). Empty input short-circuits the round-trip.
    drepInfoBatch,

    // Batch lookup for pool metadata: ticker, name, homepage, meta_url/hash.
    // Sub-batched by POOL_INFO_MAX with 413-halving fallback. Empty input
    // short-circuits the round-trip.
    async poolInfoBatch(poolIds: string[]): Promise<PoolInfoRow[]> {
      if (poolIds.length === 0) return [];
      const out: PoolInfoRow[] = [];
      for (let i = 0; i < poolIds.length; i += POOL_INFO_MAX) {
        out.push(...(await poolInfoChunk(poolIds.slice(i, i + POOL_INFO_MAX))));
      }
      return out;
    },

    async accountInfo(stakeAddress: string): Promise<AccountInfo | null> {
      return postSingleRow('/account_info', '_stake_addresses', stakeAddress, accountInfoSchema);
    },

    // Batch lookup for the daily delegation refresh: returns account status
    // (incl. delegated_drep) for every address, fetched in sub-batches that
    // respect Koios's /account_info POST body cap (see ACCOUNT_INFO_MAX and
    // accountInfoChunk's 413 fallback). A successfully returned array is
    // authoritative: an address absent from it has no account row (never
    // registered), it is not a silent partial failure. A chunk that errors
    // (after exhausting the 413 halving) throws, failing the whole batch
    // rather than returning a partial result. Empty input short-circuits the
    // round-trip.
    async accountInfoBatch(stakeAddresses: string[]): Promise<AccountInfo[]> {
      if (stakeAddresses.length === 0) return [];
      const out: AccountInfo[] = [];
      for (let i = 0; i < stakeAddresses.length; i += ACCOUNT_INFO_MAX) {
        out.push(...(await accountInfoChunk(stakeAddresses.slice(i, i + ACCOUNT_INFO_MAX))));
      }
      return out;
    },

    async proposalsByReturnAddress(stakeAddress: string): Promise<Proposal[]> {
      const path = `/proposal_list?return_address=eq.${encodeURIComponent(stakeAddress)}`;
      const data = await request(path, { method: 'GET' });
      return z.array(proposalSchema).parse(data);
    },

    // Lists governance actions for gov-sync discovery. `limit` caps the page
    // (Koios paginates at 1000); governance actions are low-volume so one page
    // is enough for the realistic dataset.
    async proposalList(limit = 1000): Promise<ProposalListRow[]> {
      const path = `/proposal_list?limit=${limit}&order=proposed_epoch.desc`;
      const data = await request(path, { method: 'GET' });
      return z.array(proposalListRowSchema).parse(data);
    },

    // Which of the given blake2b-256 hashes (lowercase hex) some proposal on
    // this network anchors: as its own metadata (meta_hash) or as the document
    // of a new constitution (inside proposal_description, the same place the
    // local mirror's instr() check looks). The pin collector asks the OTHER
    // network this before it deletes, because Pinata answers identical bytes
    // with the existing file, so one file can back anchors on both networks.
    // New constitutions are few, so all of them are read and searched as text.
    async anchoredHashes(hashes: readonly string[]): Promise<Set<string>> {
      const found = new Set<string>();
      const wanted = hashes.filter((h) => /^[0-9a-f]{64}$/.test(h));
      if (wanted.length === 0) return found;
      const [metaRows, constitutionRows] = await Promise.all([
        request(`/proposal_list?select=meta_hash&meta_hash=in.(${wanted.join(',')})`, { method: 'GET' }),
        request('/proposal_list?select=proposal_description&proposal_type=eq.NewConstitution', { method: 'GET' }),
      ]);
      for (const row of z.array(z.object({ meta_hash: z.string().nullable() })).parse(metaRows)) {
        if (row.meta_hash) found.add(row.meta_hash.toLowerCase());
      }
      const constitutions = z
        .array(z.object({ proposal_description: z.unknown() }))
        .parse(constitutionRows)
        .map((row) => JSON.stringify(row.proposal_description).toLowerCase());
      for (const hash of wanted) {
        if (constitutions.some((text) => text.includes(hash))) found.add(hash);
      }
      return found;
    },

    // Which of the given document hashes any vote ever cast on chain anchors,
    // superseded votes and every voter role included. The rationale cleanup asks
    // this before it deletes. A full page may be cut off, so then every hash of
    // that batch counts as anchored.
    async voteAnchoredHashes(hashes: readonly string[]): Promise<Set<string>> {
      const found = new Set<string>();
      const wanted = hashes.filter((h) => /^[0-9a-f]{64}$/.test(h));
      for (const batch of chunked(wanted, VOTE_ANCHOR_BATCH)) {
        const data = await request(
          `/vote_list?select=meta_hash&meta_hash=in.(${batch.join(',')})&limit=${VOTE_ANCHOR_PAGE}`,
          { method: 'GET' },
        );
        const rows = z.array(z.object({ meta_hash: z.string() })).parse(data);
        const cutOff = rows.length >= VOTE_ANCHOR_PAGE;
        for (const hash of cutOff ? batch : rows.map((r) => r.meta_hash.toLowerCase())) found.add(hash);
      }
      return found;
    },

    // The current root of a purpose chain (CIP-1694): the most recently
    // ratified proposal among the given Koios proposal_type names. At most
    // one row (limit 1, newest ratified_epoch first). Used by the /ga/new
    // context handler to resolve the previous-action id for a chained type.
    async lastRatifiedProposal(types: readonly string[]): Promise<ProposalListRow[]> {
      const path =
        `/proposal_list?proposal_type=in.(${types.join(',')})` +
        `&ratified_epoch=not.is.null&order=ratified_epoch.desc&limit=1`;
      const data = await request(path, { method: 'GET' });
      return z.array(proposalListRowSchema).parse(data);
    },

    // Proposals of the given chain still open: none of ratified, enacted,
    // expired or dropped has happened. Newest proposed first. Used alongside
    // lastRatifiedProposal to build the full purpose-chain context.
    async openProposals(types: readonly string[], limit = 50): Promise<ProposalListRow[]> {
      const path =
        `/proposal_list?proposal_type=in.(${types.join(',')})` +
        `&ratified_epoch=is.null&enacted_epoch=is.null&expired_epoch=is.null&dropped_epoch=is.null` +
        `&order=proposed_epoch.desc&limit=${limit}`;
      const data = await request(path, { method: 'GET' });
      return z.array(proposalListRowSchema).parse(data);
    },

    // Enumerates all DReps. Koios paginates at 1000 rows; callers may
    // page through by incrementing offset in steps of limit.
    async drepList(limit = 1000, offset = 0): Promise<DrepListRow[]> {
      const path = `/drep_list?limit=${limit}&offset=${offset}`;
      const data = await request(path, { method: 'GET' });
      return z.array(drepListRowSchema).parse(data);
    },

    // Power-weighted tally summary for one governance action (bech32 proposal id).
    async proposalVotingSummary(proposalId: string): Promise<VotingSummary | null> {
      const path = `/proposal_voting_summary?_proposal_id=${encodeURIComponent(proposalId)}`;
      const data = await request(path, { method: 'GET' });
      return z.array(votingSummarySchema).parse(data)[0] ?? null;
    },

    // Individual on-chain votes on one governance action (paginated). Caveat:
    // Koios silently omits votes cast by DReps that have since deregistered, so
    // the list can miss (or later lose) voters; /vote_list keeps the full record.
    async proposalVotes(proposalId: string, limit = 1000, offset = 0): Promise<ProposalVoteRow[]> {
      const path = `/proposal_votes?_proposal_id=${encodeURIComponent(proposalId)}&limit=${limit}&offset=${offset}`;
      const data = await request(path, { method: 'GET' });
      return z.array(proposalVoteRowSchema).parse(data);
    },

    // Every vote transaction on one action (all voters and roles), oldest
    // first so re-vote chains reconstruct by walking forward. Like the
    // per-voter variant below, /vote_list keeps superseded votes and votes by
    // since-deregistered voters. Paginated (Koios caps at 1000 rows).
    async actionVoteList(proposalId: string, limit = 1000, offset = 0): Promise<ActionVoteListRow[]> {
      const path =
        `/vote_list?proposal_id=eq.${encodeURIComponent(proposalId)}` +
        `&select=voter_id,voter_role,vote,block_time,meta_url,meta_hash` +
        `&order=block_time.asc&limit=${limit}&offset=${offset}`;
      const data = await request(path, { method: 'GET' });
      return z.array(actionVoteListRowSchema).parse(data);
    },

    // One voter's full vote history on one governance action, newest first.
    // Unlike /proposal_votes, /vote_list keeps votes cast by since-deregistered
    // DReps, so it can recover anchor hashes /proposal_votes no longer returns.
    async voterProposalVoteList(voterId: string, proposalId: string): Promise<VoteListRow[]> {
      const path =
        `/vote_list?voter_id=eq.${encodeURIComponent(voterId)}` +
        `&proposal_id=eq.${encodeURIComponent(proposalId)}` +
        `&select=block_time,meta_url,meta_hash&order=block_time.desc`;
      const data = await request(path, { method: 'GET' });
      return z.array(voteListRowSchema).parse(data);
    },

    // DRep registration/update history (paginated). Unfiltered: returns every
    // DRep's updates, newest first, used to backfill the earliest registration epoch.
    async drepUpdates(limit = 1000, offset = 0): Promise<DrepUpdateRow[]> {
      const path = `/drep_updates?limit=${limit}&offset=${offset}`;
      const data = await request(path, { method: 'GET' });
      return z.array(drepUpdateRowSchema).parse(data);
    },

    // Every DRep's voting power snapshot for one epoch (paginated). Without a
    // _drep_id filter the endpoint returns the whole epoch, so the trend sync
    // pages through it to capture all DReps; callers increment offset by limit.
    async drepVotingPowerHistory(
      epochNo: number,
      limit = 1000,
      offset = 0,
    ): Promise<DrepVotingPowerHistoryRow[]> {
      const path = `/drep_voting_power_history?_epoch_no=${epochNo}&limit=${limit}&offset=${offset}`;
      const data = await request(path, { method: 'GET' });
      return z.array(drepVotingPowerHistoryRowSchema).parse(data);
    },

    // Calidus-key lookup (SPO auth flow): resolves a raw Ed25519 calidus public
    // key (hex) to its pool. Koios returns only the currently valid registration
    // (highest nonce, not revoked) with `registered: true`. Returns null when the
    // key is not a registered calidus key on this network.
    async poolCalidusKey(calidusPubKeyHex: string): Promise<PoolCalidusKeyRow | null> {
      const path =
        `/pool_calidus_keys?calidus_pub_key=eq.${encodeURIComponent(calidusPubKeyHex)}` +
        `&select=pool_id_bech32,calidus_pub_key,calidus_id_bech32,registered,pool_status`;
      const data = await request(path, { method: 'GET' });
      return z.array(poolCalidusKeyRowSchema).parse(data)[0] ?? null;
    },

    // Constitutional committee membership (CC auth flow): returns the current
    // committee members with their cold/hot credentials. Empty array when there
    // is no committee row.
    async committeeInfo(): Promise<CommitteeMember[]> {
      return (await committeeRow())?.members ?? [];
    },

    // Quorum threshold (numerator/denominator as a fraction) plus the member
    // list, from one /committee_info call. Members is null (not []) when there
    // is no committee row, so callers can tell "no data" from "empty committee".
    async committeeSummary(): Promise<{ quorum: number | null; members: CommitteeMember[] | null }> {
      const row = await committeeRow();
      if (!row) return { quorum: null, members: null };
      const quorum =
        row.quorum_numerator && row.quorum_denominator
          ? row.quorum_numerator / row.quorum_denominator
          : null;
      return { quorum, members: row.members };
    },

    // Members and quorum from one /committee_info fetch, sharing committeeRow()
    // like committeeInfo()/committeeSummary() above. Unlike committeeSummary's
    // simplified ratio, this keeps numerator and denominator separate so a
    // numerator of 0 (a theoretical committee_min_size of 0) is not lost to
    // `0 && x` falsiness. Exists as its own call, distinct from fetching
    // committeeInfo() and this quorum separately, so a caller that needs both,
    // like the /ga/new context handler, does not pay for the request twice
    // within the same request.
    async committeeContext(): Promise<{
      members: CommitteeMember[];
      quorum: { numerator: number; denominator: number } | null;
    }> {
      const row = await committeeRow();
      if (!row) return { members: [], quorum: null };
      const quorum =
        row.quorum_numerator == null || row.quorum_denominator == null
          ? null
          : { numerator: row.quorum_numerator, denominator: row.quorum_denominator };
      return { members: row.members, quorum };
    },

    // Latest epoch's protocol params; carries the CIP-1694 voting thresholds
    // (dvt_*/pvt_*) and committee_min_size. One row (limit 1, newest first).
    async epochParams(epochNo?: number): Promise<EpochParamsRow | null> {
      const path = epochNo != null ? `/epoch_params?_epoch_no=${epochNo}&limit=1` : '/epoch_params?limit=1';
      const data = await request(path, { method: 'GET' });
      return z.array(epochParamsRowSchema).parse(data)[0] ?? null;
    },

    // Epochs after `afterEpoch`, ascending, as raw rows so every epoch_params
    // field survives (the parameter change log diffs all of them).
    async epochParamsAfter(afterEpoch: number, limit: number): Promise<Record<string, unknown>[]> {
      const data = await request(`/epoch_params?epoch_no=gt.${afterEpoch}&order=epoch_no.asc&limit=${limit}`, { method: 'GET' });
      return z.array(epochParamsRowSchema).parse(data) as Record<string, unknown>[];
    },

    // Treasury, reserves and supply (lovelace) of every epoch after the given
    // one, oldest first. Supply is null when Koios has none for an epoch.
    async totalsAfter(afterEpoch: number, limit: number): Promise<{ epochNo: number; reservesLovelace: string; treasuryLovelace: string; supplyLovelace: string | null }[]> {
      const data = await request(
        `/totals?epoch_no=gt.${afterEpoch}&order=epoch_no.asc&limit=${limit}&select=epoch_no,reserves,treasury,supply`,
        { method: 'GET' },
      );
      return z.array(totalsRowSchema).parse(data).map((row) => ({
        epochNo: row.epoch_no,
        reservesLovelace: row.reserves,
        treasuryLovelace: row.treasury,
        supplyLovelace: row.supply ?? null,
      }));
    },

    // Treasury, reserves, and circulating supply balances (lovelace), the
    // latest epoch by default, or one specific epoch for the stats backfill.
    async totals(epochNo?: number): Promise<{ epochNo: number; treasuryLovelace: string; reservesLovelace: string; circulationLovelace: string | null; supplyLovelace: string | null } | null> {
      const path = epochNo != null ? `/totals?_epoch_no=${epochNo}` : '/totals?order=epoch_no.desc&limit=1';
      const data = await request(path, { method: 'GET' });
      const row = z.array(totalsRowSchema).parse(data)[0] ?? null;
      if (!row) return null;
      return {
        epochNo: row.epoch_no,
        treasuryLovelace: row.treasury,
        reservesLovelace: row.reserves,
        circulationLovelace: row.circulation ?? null,
        supplyLovelace: row.supply ?? null,
      };
    },

    // Treasury contract names (TOM metadata, label 1694). One page of a stake
    // address's transaction hashes, oldest first.
    async accountTxHashes(stakeAddress: string, offset = 0): Promise<string[]> {
      const data = await request(
        `/account_txs?_stake_address=${encodeURIComponent(stakeAddress)}&select=tx_hash,block_time&order=block_time.asc,tx_hash.asc&limit=${KOIOS_PAGE_CAP}&offset=${offset}`,
        { method: 'GET' },
      );
      return z.array(z.object({ tx_hash: z.string() }).passthrough()).parse(data).map((r) => r.tx_hash);
    },

    // Transaction metadata, keyed by label. Callers pass at most 25 hashes.
    async txMetadata(txHashes: string[]): Promise<{ tx_hash: string; metadata: Record<string, unknown> | null }[]> {
      const data = await request('/tx_metadata', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _tx_hashes: txHashes }),
      });
      return z
        .array(z.object({ tx_hash: z.string(), metadata: z.record(z.string(), z.unknown()).nullable() }).passthrough())
        .parse(data)
        .map((r) => ({ tx_hash: r.tx_hash, metadata: r.metadata }));
    },

    // Unspent UTxOs that hold one asset, with their datum reference.
    async assetUtxos(policyId: string, assetNameHex: string): Promise<{ datum_hash: string | null; inline_datum: unknown | null }[]> {
      const data = await request('/asset_utxos', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _asset_list: [[policyId, assetNameHex]] }),
      });
      return z
        .array(z.object({ datum_hash: z.string().nullable().optional(), inline_datum: z.unknown().optional() }).passthrough())
        .parse(data)
        .map((r) => ({ datum_hash: r.datum_hash ?? null, inline_datum: r.inline_datum ?? null }));
    },

    // The parsed value of a datum by hash, null when Koios has none.
    async datumValue(datumHash: string): Promise<unknown | null> {
      const row = await postSingleRow('/datum_info', '_datum_hashes', datumHash, z.object({ value: z.unknown().optional() }).passthrough());
      return row?.value ?? null;
    },

    // Lovelace in the UTxOs and uncollected rewards per stake address. An
    // address Koios does not know is absent from the result.
    async accountBalances(stakeAddresses: string[]): Promise<{ stakeAddress: string; utxo: string; rewards: string }[]> {
      const data = await request('/account_info?select=stake_address,utxo,rewards_available', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _stake_addresses: stakeAddresses }),
      });
      return z
        .array(z.object({ stake_address: z.string(), utxo: lovelace, rewards_available: lovelace }))
        .parse(data)
        .map((r) => ({ stakeAddress: r.stake_address, utxo: r.utxo, rewards: r.rewards_available }));
    },

    // Token quantities of the given policies only: anyone can send tokens to
    // an address, so an unfiltered list has no useful upper bound.
    async accountAssetsOf(stakeAddresses: string[], policyIds: string[]): Promise<{ stakeAddress: string; assetId: string; quantity: string }[]> {
      const data = await request(
        `/account_assets?policy_id=in.(${policyIds.join(',')})&select=stake_address,policy_id,asset_name,quantity`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ _stake_addresses: stakeAddresses }) },
      );
      return z
        .array(z.object({ stake_address: z.string(), policy_id: z.string(), asset_name: z.string().nullable(), quantity: lovelace }))
        .parse(data)
        .map((r) => ({ stakeAddress: r.stake_address, assetId: `${r.policy_id}.${r.asset_name ?? ''}`, quantity: r.quantity }));
    },

    // Lovelace each transaction donates to the treasury.
    async txDonations(txHashes: string[]): Promise<{ txHash: string; donation: string }[]> {
      const rows = await postHashChunks(
        '/tx_info?select=tx_hash,treasury_donation',
        { _inputs: false, _metadata: false, _assets: false, _withdrawals: false, _certs: false, _scripts: false, _bytecode: false },
        z.object({ tx_hash: z.string(), treasury_donation: lovelace.nullable() }),
        txHashes,
      );
      return rows.map((r) => ({ txHash: r.tx_hash, donation: r.treasury_donation ?? '0' }));
    },

    // Which stake accounts each transaction withdraws rewards from. Everything
    // else tx_info could return is switched off to keep the response small.
    async txWithdrawals(txHashes: string[]): Promise<{ tx_hash: string; stakeAddresses: string[] }[]> {
      const data = await request('/tx_info', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          _tx_hashes: txHashes,
          _inputs: false,
          _metadata: false,
          _assets: false,
          _withdrawals: true,
          _certs: false,
          _scripts: false,
          _bytecode: false,
        }),
      });
      return z
        .array(
          z
            .object({
              tx_hash: z.string(),
              withdrawals: z.array(z.object({ stake_addr: z.string() }).passthrough()).nullable().optional(),
            })
            .passthrough(),
        )
        .parse(data)
        .map((r) => ({ tx_hash: r.tx_hash, stakeAddresses: (r.withdrawals ?? []).map((w) => w.stake_addr) }));
    },

    // The minting transaction of a (one-shot) asset and its metadata.
    async registryMint(policyId: string, assetNameHex: string): Promise<{ mintTx: string | null; mintMetadata: Record<string, unknown> | null }> {
      const data = await request('/asset_info', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _asset_list: [[policyId, assetNameHex]] }),
      });
      const row = z
        .array(
          z
            .object({
              minting_tx_hash: z.string().nullable().optional(),
              minting_tx_metadata: z.record(z.string(), z.unknown()).nullable().optional(),
            })
            .passthrough(),
        )
        .parse(data)[0];
      return { mintTx: row?.minting_tx_hash ?? null, mintMetadata: row?.minting_tx_metadata ?? null };
    },

    // One page (Koios caps at 1,000 rows) of registered pools, reduced to
    // stake, pledge and fixed cost. The order column must be in select=, or
    // Koios answers 400. Callers page with offset until a page is
    // shorter than KOIOS_PAGE_CAP.
    async poolList(offset = 0): Promise<PoolListRow[]> {
      const path = `/pool_list?pool_status=eq.registered&select=pool_id_bech32,active_stake,pledge,fixed_cost&order=pool_id_bech32.asc&offset=${offset}&limit=${KOIOS_PAGE_CAP}`;
      const data = await request(path, { method: 'GET' });
      return z.array(poolListRowSchema).parse(data);
    },

    // Oldest epoch with DRep voting power data on this network, from
    // /drep_epoch_summary. One row, used as the epoch-stats backfill floor so
    // no start epoch is ever hardcoded per network.
    async firstDrepPowerEpoch(): Promise<number | null> {
      const data = await request('/drep_epoch_summary?order=epoch_no.asc&limit=1', { method: 'GET' });
      const rows = z.array(z.object({ epoch_no: z.number() }).passthrough()).parse(data);
      return rows[0]?.epoch_no ?? null;
    },

    // Pages the current delegator set of a DRep, callers increment offset by
    // limit until a page comes back shorter than limit.
    async drepDelegators(drepId: string, limit = 1000, offset = 0): Promise<DrepDelegatorRow[]> {
      const path = `/drep_delegators?_drep_id=${encodeURIComponent(drepId)}&limit=${limit}&offset=${offset}`;
      const data = await request(path, { method: 'GET' });
      return z.array(drepDelegatorRowSchema).parse(data);
    },

    // Flat certificate history for the provenance analysis. Sub-batched by
    // ACCOUNT_UPDATE_HISTORY_MAX with 413-halving AND page-cap-halving (see
    // accountUpdateHistoryChunk). Empty input short-circuits.
    async accountUpdateHistoryBatch(stakeAddresses: string[]): Promise<AccountUpdateHistoryRow[]> {
      const chunks: string[][] = [];
      for (let i = 0; i < stakeAddresses.length; i += ACCOUNT_UPDATE_HISTORY_MAX) {
        chunks.push(stakeAddresses.slice(i, i + ACCOUNT_UPDATE_HISTORY_MAX));
      }
      // Chunks run with bounded concurrency, each keeping its own page-cap
      // and 413 halving. Results stay in input chunk order.
      const results = await mapLimit(chunks, KOIOS_BATCH_CONCURRENCY, accountUpdateHistoryChunk);
      return results.flat();
    },

    // Batch cert lookup: certificates only, every heavy tx_info section off.
    // Sub-batched by TX_INFO_MAX with 413-halving, chunks fetched with
    // bounded concurrency. Empty input short-circuits.
    async txInfoCertsBatch(txHashes: string[]): Promise<TxInfoCertsRow[]> {
      const chunks: string[][] = [];
      for (let i = 0; i < txHashes.length; i += TX_INFO_MAX) {
        chunks.push(txHashes.slice(i, i + TX_INFO_MAX));
      }
      const results = await mapLimit(chunks, KOIOS_BATCH_CONCURRENCY, txInfoCertsChunk);
      return results.flat();
    },

    // Transactions carrying a metadata label above a block height, oldest
    // first by Koios order. Callers page by increasing offset.
    async txByMetalabel(label: number, afterBlockHeight: number, limit = 1000, offset = 0): Promise<MetalabelTxRow[]> {
      const path = `/tx_by_metalabel?_label=${label}&_after_block_height=${afterBlockHeight}&limit=${limit}&offset=${offset}`;
      const data = await request(path, { method: 'GET' });
      return z.array(metalabelTxRowSchema).parse(data);
    },

    // Raw tx CBOR per hash, TX_INFO_MAX per POST with 413 halving. Empty input short-circuits.
    async txCborBatch(txHashes: string[]): Promise<TxCborRow[]> {
      return postHashChunks('/tx_cbor', {}, txCborRowSchema, txHashes);
    },

    // JSON tx metadata per hash via /tx_metadata, chunked with 413 halving. Empty input short-circuits.
    async txMetadataBatch(txHashes: string[]): Promise<TxMetadataRow[]> {
      return postHashChunks('/tx_metadata', {}, txMetadataRowSchema, txHashes);
    },

    // Block hash, height, index within the block and block time per tx: tx_info with every
    // heavy section switched off. Empty input short-circuits.
    async txPositionBatch(txHashes: string[]): Promise<TxPositionRow[]> {
      return postHashChunks(
        '/tx_info',
        {
          _inputs: false,
          _metadata: false,
          _assets: false,
          _withdrawals: false,
          _certs: false,
          _scripts: false,
          _bytecode: false,
        },
        txPositionRowSchema,
        txHashes,
      );
    },

    // Registration and deregistration events (updates are left out) from a
    // block time on, in a stable total order.
    async drepRegistrationsSince(blockTimeUnix: number, limit = 1000, offset = 0): Promise<DrepRegistrationRow[]> {
      return drepRegistrations(`block_time=gte.${blockTimeUnix}`, limit, offset);
    },

    async drepRegistrationsFor(drepId: string, limit = 1000, offset = 0): Promise<DrepRegistrationRow[]> {
      return drepRegistrations(`drep_id=eq.${encodeURIComponent(drepId)}`, limit, offset);
    },

    // Up to 50 ids per call.
    async drepRegistrationsForMany(drepIds: string[], limit = 1000, offset = 0): Promise<DrepRegistrationRow[]> {
      if (drepIds.length === 0) return [];
      return drepRegistrations(`drep_id=in.(${drepIds.map(encodeURIComponent).join(',')})`, limit, offset);
    },

    // The block at a height, or null when the chain has none there yet.
    async blockAt(height: number): Promise<{ hash: string; block_time: number } | null> {
      const data = await request(`/blocks?block_height=eq.${height}&select=hash,block_time`, { method: 'GET' });
      return z.array(blockAtRowSchema).parse(data)[0] ?? null;
    },

    // Spend state per UTxO ref. Refs Koios does not return are omitted.
    // 50 refs per POST.
    async utxoInfo(
      refs: Array<{ txHash: string; index: number }>,
    ): Promise<Array<{ txHash: string; index: number; address: string; isSpent: boolean }>> {
      const chunks: Array<typeof refs> = [];
      for (let i = 0; i < refs.length; i += SIGNING_READ_CHUNK) chunks.push(refs.slice(i, i + SIGNING_READ_CHUNK));
      const results = await mapLimit(chunks, KOIOS_BATCH_CONCURRENCY, async (chunk) => {
        const data = await request('/utxo_info', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ _utxo_refs: chunk.map((r) => `${r.txHash}#${r.index}`), _extended: false }),
        });
        return z.array(utxoInfoRowSchema).parse(data);
      });
      return results.flat().map((r) => ({
        txHash: r.tx_hash,
        index: r.tx_index,
        address: r.address,
        isSpent: r.is_spent,
      }));
    },

    // Confirmations per tx hash, null when Koios does not know the tx.
    // Every requested hash is present in the map. 50 hashes per POST.
    async txStatus(txHashes: string[]): Promise<Map<string, number | null>> {
      const out = new Map<string, number | null>(txHashes.map((h) => [h, null]));
      const chunks: string[][] = [];
      for (let i = 0; i < txHashes.length; i += SIGNING_READ_CHUNK) chunks.push(txHashes.slice(i, i + SIGNING_READ_CHUNK));
      const results = await mapLimit(chunks, KOIOS_BATCH_CONCURRENCY, async (chunk) => {
        const data = await request('/tx_status', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ _tx_hashes: chunk }),
        });
        return z.array(txStatusRowSchema).parse(data);
      });
      for (const row of results.flat()) out.set(row.tx_hash, row.num_confirmations ?? null);
      return out;
    },

    // The first block with a slot above the given one, or null when the chain
    // has none yet.
    async firstBlockAfterSlot(slot: number): Promise<{ height: number; slot: number } | null> {
      const data = await request(
        `/blocks?abs_slot=gt.${slot}&order=abs_slot.asc&limit=1&select=block_height,abs_slot`,
        { method: 'GET' },
      );
      const row = z.array(firstBlockRowSchema).parse(data)[0];
      return row ? { height: row.block_height, slot: row.abs_slot } : null;
    },

    // drep_info lists every id ever registered, a retired DRep comes back with
    // registered false or null. So presence here means "known", not "active".
    async knownDrepIds(drepIds: string[]): Promise<Set<string>> {
      const rows = await drepInfoBatch(drepIds);
      return new Set(rows.map((r) => r.drep_id));
    },
  };
}
