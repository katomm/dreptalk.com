import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import {
  syncGovernanceActions,
  createDeferredGovTopics,
  DEFERRED_TOPIC_MAX_ATTEMPTS,
  backfillActionMetadata,
  backfillGovTopicSubmittedAt,
  backfillGovTopicTitles,
  backfillGovOpenersWithoutAbstract,
  refreshTrendingScores,
} from './sync.js';
import { META_EXTRACT_VERSION, META_REEXTRACT_MAX_ATTEMPTS } from './metadata.js';
import { buildInsertGovernanceAction, getGovernanceActionByTopicId } from '../db/governance.js';
import { unlinkDraftAction } from '../db/draftLinks.js';
import { activityInsert } from '../db/activity.js';
import { putVoteRationale } from '../db/voteRationale.js';
import { createTopic, getOpeningPostBody } from '../db/forum.js';
import type { ProposalListRow } from '../koios/client.js';
import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import { withDbClock } from '../db/__tests__/dbClock.js';

const anchorDoc = {
  body: { title: 'Fund Community Tooling', abstract: 'A treasury withdrawal for tooling.', rationale: 'Rationale.' },
};
const anchorJson = JSON.stringify(anchorDoc);
const anchorHash = bytesToHex(blake2b256(new TextEncoder().encode(anchorJson)));
const fetchOk: typeof fetch = async () =>
  new Response(anchorJson, { headers: { 'content-type': 'application/json' } });

const proposals: ProposalListRow[] = [
  {
    proposal_id: 'gov_action1abc',
    proposal_tx_hash: 'aa'.repeat(32),
    proposal_index: 0,
    proposal_type: 'TreasuryWithdrawals',
    deposit: '100000000000',
    return_address: 'stake_test1xyz',
    proposed_epoch: 200,
    expiration: 230,
    meta_url: 'https://example.com/m.json',
    meta_hash: anchorHash,
  },
  {
    proposal_id: 'gov_action1def',
    proposal_tx_hash: 'bb'.repeat(32),
    proposal_index: 1,
    proposal_type: 'InfoAction',
    deposit: null,
    return_address: null,
    proposed_epoch: 201,
    expiration: null,
    meta_url: null,
    meta_hash: null,
  },
];

function fakeKoios(rows: ProposalListRow[]) {
  return { proposalList: async () => rows };
}

describe('syncGovernanceActions', () => {
  it('creates a thread + governance_actions row per new action, then is idempotent', async () => {
    let n = 0;
    const rand = () => `r${n++}`;

    const r1 = await syncGovernanceActions({
      koios: fakeKoios(proposals),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_000_000,
      rand,
      fetchImpl: fetchOk,
    });
    expect(r1).toMatchObject({ total: 2, created: 2, skipped: 0, failed: 0 });

    const topics = (
      await env.DB.prepare(
        "SELECT title, source, author_id FROM topics WHERE category_slug = 'governance-actions'",
      ).all<{ title: string; source: string; author_id: string }>()
    ).results;
    expect(topics.length).toBe(2);
    const anchored = topics.find((t) => t.title === 'Fund Community Tooling');
    expect(anchored).toBeTruthy();
    expect(anchored!.source).toBe('governance');
    expect(anchored!.author_id).toBe('gov-sync');
    // Action with no anchor gets a generated title from its type + tx hash.
    expect(topics.some((t) => t.title.startsWith('Info Action ('))).toBe(true);

    // Each new governance topic emits exactly one gov_created activity event.
    const govEvents = (
      await env.DB.prepare("SELECT topic_id, type, actor_id FROM activity WHERE type = 'gov_created'").all<{
        topic_id: string;
        type: string;
        actor_id: string | null;
      }>()
    ).results;
    expect(govEvents.length).toBe(2);
    expect(govEvents.every((e) => e.actor_id === null)).toBe(true);
    // No topic_created events for governance topics.
    const topicCreated = (
      await env.DB.prepare("SELECT COUNT(*) AS n FROM activity WHERE type = 'topic_created'").first<{ n: number }>()
    )!;
    expect(topicCreated.n).toBe(0);

    const gas = (
      await env.DB.prepare('SELECT id, type, anchor_status, topic_id FROM governance_actions').all<{
        id: string;
        type: string;
        anchor_status: string;
        topic_id: string;
      }>()
    ).results;
    expect(gas.length).toBe(2);
    const withAnchor = gas.find((g) => g.id === `${'aa'.repeat(32)}#0`);
    expect(withAnchor!.anchor_status).toBe('ok');
    expect(withAnchor!.topic_id).toBeTruthy();

    // Re-run: nothing new.
    const r2 = await syncGovernanceActions({
      koios: fakeKoios(proposals),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_100_000,
      rand,
      fetchImpl: fetchOk,
    });
    expect(r2).toMatchObject({ total: 2, created: 0, skipped: 2, failed: 0 });
  });

  it('stores META_EXTRACT_VERSION on newly discovered actions', async () => {
    let n = 100;
    const rand = () => `rv${n++}`;
    await syncGovernanceActions({
      koios: fakeKoios([proposals[0]]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_200_000,
      rand,
      fetchImpl: fetchOk,
    });
    const row = await env.DB
      .prepare('SELECT meta_version FROM governance_actions WHERE id = ?')
      .bind(`${'aa'.repeat(32)}#0`)
      .first<{ meta_version: number }>();
    // Row may already exist from the previous test; either way meta_version must
    // be META_EXTRACT_VERSION (1) because discovery always writes the current version.
    expect(row?.meta_version).toBe(META_EXTRACT_VERSION);
  });

  it('leaves a failed-anchor action retriable instead of stamping the current version', async () => {
    // An action with an anchor whose fetch fails at discovery must NOT be stamped at
    // the current extractor version: otherwise the metadata backfill (meta_version <
    // current) would skip it forever and the topic would keep its fallback title.
    const failProposal: ProposalListRow = {
      proposal_id: 'gov_action1fail',
      proposal_tx_hash: 'ef'.repeat(32),
      proposal_index: 0,
      proposal_type: 'TreasuryWithdrawals',
      deposit: '100000000000',
      return_address: 'stake_test1fail',
      proposed_epoch: 250,
      expiration: 260,
      meta_url: 'https://example.com/fail-meta.json',
      meta_hash: anchorHash,
    };
    const fetchFail: typeof fetch = async () => {
      throw new Error('gateway down');
    };
    let n = 500;
    await syncGovernanceActions({
      koios: fakeKoios([failProposal]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_500_000,
      rand: () => `rf${n++}`,
      fetchImpl: fetchFail,
    });
    const row = await env.DB
      .prepare('SELECT meta_version, anchor_status FROM governance_actions WHERE id = ?')
      .bind(`${'ef'.repeat(32)}#0`)
      .first<{ meta_version: number; anchor_status: string }>();
    expect(row?.anchor_status).toBe('fetch-failed');
    expect(row!.meta_version).toBeLessThan(META_EXTRACT_VERSION);
  });

  it('stores proposal_description as onchain_payload on discovery', async () => {
    const txHash = 'cc'.repeat(32);
    const row: ProposalListRow = {
      proposal_id: 'gov_action1pay',
      proposal_tx_hash: txHash,
      proposal_index: 0,
      proposal_type: 'ParameterChange',
      meta_url: null,
      meta_hash: null,
      proposed_epoch: 1,
      expiration: 2,
      proposal_description: { tag: 'ParameterChange', contents: [null, { govActionDeposit: 1000000000 }, 'fa'] },
    };
    await syncGovernanceActions({
      koios: fakeKoios([row]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_001_000_000,
      rand: () => 'rnd-pay',
      fetchImpl: fetchOk,
    });
    const stored = await env.DB
      .prepare('SELECT onchain_payload FROM governance_actions WHERE id = ?')
      .bind(`${txHash}#0`)
      .first<{ onchain_payload: string }>();
    expect(JSON.parse(stored!.onchain_payload).contents[1].govActionDeposit).toBe(1000000000);
  });

  it('backfills onchain_payload for a pre-existing row', async () => {
    const txHash = 'dd'.repeat(32);
    const id = `${txHash}#0`;
    await env.DB.batch([
      buildInsertGovernanceAction(env.DB, {
        id,
        proposalId: 'gov_action1bf',
        type: 'HardForkInitiation',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: null,
        anchorHash: null,
        anchorStatus: 'no-anchor',
        returnAddress: null,
        deposit: null,
        submittedEpoch: 1,
        expiryEpoch: 2,
        metaVersion: META_EXTRACT_VERSION,
        topicId: 'topic-bf-ocp',
        now: 1,
      }),
    ]);
    await syncGovernanceActions({
      koios: fakeKoios([
        {
          proposal_id: 'gov_action1bf',
          proposal_tx_hash: txHash,
          proposal_index: 0,
          proposal_type: 'HardForkInitiation',
          meta_url: null,
          meta_hash: null,
          proposed_epoch: 1,
          expiration: 2,
          proposal_description: { tag: 'HardForkInitiation', contents: [null, { major: 11, minor: 0 }] },
        },
      ]),
      db: env.DB,
      network: 'preprod',
      now: 1,
      rand: () => 'rnd-bf',
      fetchImpl: fetchOk,
    });
    const stored = await env.DB
      .prepare('SELECT onchain_payload FROM governance_actions WHERE id = ?')
      .bind(id)
      .first<{ onchain_payload: string }>();
    expect(JSON.parse(stored!.onchain_payload).contents[1].major).toBe(11);
  });

  it('stores submitted_at (block_time x1000) on discovery', async () => {
    const txHash = 'ee'.repeat(32);
    await syncGovernanceActions({
      koios: fakeKoios([
        {
          proposal_id: 'gov_action1bt',
          proposal_tx_hash: txHash,
          proposal_index: 0,
          proposal_type: 'InfoAction',
          meta_url: null,
          meta_hash: null,
          proposed_epoch: 500,
          expiration: 510,
          block_time: 1_700_000_500,
        },
      ]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_002_000_000,
      rand: () => 'rnd-bt',
      fetchImpl: fetchOk,
    });
    const stored = await env.DB
      .prepare('SELECT submitted_at FROM governance_actions WHERE id = ?')
      .bind(`${txHash}#0`)
      .first<{ submitted_at: number }>();
    expect(stored!.submitted_at).toBe(1_700_000_500_000);
  });

  it('backfills submitted_at for a pre-existing row from block_time', async () => {
    const txHash = 'ff'.repeat(32);
    const id = `${txHash}#0`;
    // Insert a row without submitted_at (NULL), as discovery did before this column.
    await env.DB.batch([
      buildInsertGovernanceAction(env.DB, {
        id,
        proposalId: 'gov_action1btbf',
        type: 'InfoAction',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: null,
        anchorHash: null,
        anchorStatus: 'no-anchor',
        returnAddress: null,
        deposit: null,
        submittedEpoch: 500,
        expiryEpoch: 510,
        metaVersion: META_EXTRACT_VERSION,
        topicId: 'topic-bt-bf',
        now: 1,
      }),
    ]);
    await syncGovernanceActions({
      koios: fakeKoios([
        {
          proposal_id: 'gov_action1btbf',
          proposal_tx_hash: txHash,
          proposal_index: 0,
          proposal_type: 'InfoAction',
          meta_url: null,
          meta_hash: null,
          proposed_epoch: 500,
          expiration: 510,
          block_time: 1_700_000_900,
        },
      ]),
      db: env.DB,
      network: 'preprod',
      now: 1,
      rand: () => 'rnd-btbf',
      fetchImpl: fetchOk,
    });
    const stored = await env.DB
      .prepare('SELECT submitted_at FROM governance_actions WHERE id = ?')
      .bind(id)
      .first<{ submitted_at: number | null }>();
    expect(stored!.submitted_at).toBe(1_700_000_900_000);
  });

  it('stores author names discovered in the anchor document', async () => {
    const authoredDoc = JSON.stringify({
      body: { title: 'Community proposal', abstract: 'A', rationale: 'R' },
      authors: [{ name: 'Mike Hornan' }, { name: 'HOSKY' }],
    });
    const authoredHash = bytesToHex(blake2b256(new TextEncoder().encode(authoredDoc)));
    const proposal: ProposalListRow = {
      proposal_id: 'gov_action1authored',
      proposal_tx_hash: 'cc'.repeat(32),
      proposal_index: 0,
      proposal_type: 'InfoAction',
      deposit: null,
      return_address: 'stake_test1authored',
      proposed_epoch: 202,
      expiration: 232,
      meta_url: 'https://example.com/authored.json',
      meta_hash: authoredHash,
    };

    let n = 0;
    await syncGovernanceActions({
      koios: fakeKoios([proposal]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_000_000,
      rand: () => `authored${n++}`,
      fetchImpl: async () => new Response(authoredDoc, { headers: { 'content-type': 'application/json' } }),
    });

    const row = await env.DB.prepare('SELECT topic_id FROM governance_actions WHERE proposal_id = ?')
      .bind('gov_action1authored')
      .first<{ topic_id: string }>();
    const got = await getGovernanceActionByTopicId(env.DB, row!.topic_id);
    expect(got!.authors).toEqual(['Mike Hornan', 'HOSKY']);
  });
});

// CIP-108 anchor doc with Markdown rationale for the backfill tests.
const backfillDoc = {
  body: {
    title: 'Backfill Action',
    abstract: 'Abstract line one.\nAbstract line two.',
    rationale: '## Rationale\n\nThis is a paragraph.\n\nAnother paragraph.',
  },
};
const backfillJson = JSON.stringify(backfillDoc);
const backfillHash = bytesToHex(blake2b256(new TextEncoder().encode(backfillJson)));

const NOW_BF = 1_755_000_000_000;
let bfSeq = 0;

// Insert a stale governance action (meta_version 0) with a valid anchor.
async function insertStaleAction(anchorUrl: string, anchorHash: string) {
  bfSeq++;
  const id = `bftx${bfSeq}#0`;
  const topicId = `bf-topic-${bfSeq}`;
  await env.DB.batch([
    buildInsertGovernanceAction(env.DB, {
      id,
      proposalId: `bf_gov_action_${bfSeq}`,
      type: 'TreasuryWithdrawals',
      title: 'Old title',
      abstract: 'Old abstract',
      rationaleHtml: '<p>Old rationale</p>',
      anchorUrl,
      anchorHash,
      anchorStatus: 'ok',
      returnAddress: 'stake_test_bf',
      deposit: '200000000000',
      submittedEpoch: 300,
      expiryEpoch: 310,
      metaVersion: 0,
      topicId,
      now: NOW_BF,
    }),
  ]);
  return { id, topicId };
}

describe('backfillActionMetadata', () => {
  it('re-extracts via fetchImpl, writes updated metadata, and bumps meta_version', async () => {
    const { id, topicId } = await insertStaleAction('https://example.com/backfill.json', backfillHash);

    const fetchImpl: typeof fetch = async () =>
      new Response(backfillJson, { headers: { 'content-type': 'application/json' } });

    const result = await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 1, fetchImpl, limit: 10 });
    expect(result.updated).toBeGreaterThanOrEqual(1);
    expect(result.failed).toBe(0);

    const got = await getGovernanceActionByTopicId(env.DB, topicId);
    expect(got).not.toBeNull();
    // meta_version bumped to the current extractor version.
    expect(got!.metaVersion).toBe(META_EXTRACT_VERSION);
    // Rationale is now rendered Markdown: must contain paragraph and heading tags.
    expect(got!.rationaleHtml).toContain('<p>');
    expect(got!.rationaleHtml).toContain('<h2>');
    // Abstract and title re-extracted correctly.
    expect(got!.title).toBe('Backfill Action');
    // The anchor status is a separate column and must be untouched.
    expect(got!.anchorStatus).toBe('ok');
    // Status (pending) must not have changed.
    expect(got!.status).toBe('pending');
    // Row id must not have changed.
    expect(got!.id).toBe(id);
  });

  it('re-fetches and recovers a failed-anchor row stamped at the current version', async () => {
    // Latent data shape: the anchor failed at discovery, so title is null, anchor_status
    // is 'fetch-failed', and meta_version was (wrongly) stamped current. The backfill must
    // still pick it up (anchor_status != 'ok') and settle it to 'ok' on a successful fetch.
    const topicId = 'recover1-topic';
    await env.DB.batch([
      buildInsertGovernanceAction(env.DB, {
        id: 'recover1#0',
        proposalId: 'gov_recover1',
        type: 'TreasuryWithdrawals',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: 'https://example.com/recover1.json',
        anchorHash: backfillHash,
        anchorStatus: 'fetch-failed',
        returnAddress: 'stake_test_r1',
        deposit: '200000000000',
        submittedEpoch: 300,
        expiryEpoch: 310,
        metaVersion: META_EXTRACT_VERSION,
        topicId,
        now: NOW_BF,
      }),
    ]);
    const fetchImpl: typeof fetch = async () =>
      new Response(backfillJson, { headers: { 'content-type': 'application/json' } });
    await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 30, fetchImpl, limit: 200 });
    const got = await getGovernanceActionByTopicId(env.DB, topicId);
    expect(got!.title).toBe('Backfill Action');
    expect(got!.anchorStatus).toBe('ok');
  });

  it('backfillGovTopicTitles syncs a stale fallback topic title and re-renders the opening post', async () => {
    // A governance topic whose action carries a real title but whose topic title is still
    // the discovery-time fallback (and the opening post still says no abstract): the case
    // for both newly re-fetched anchors and older action-only recoveries.
    const { topic } = await createTopic(env.DB, {
      categorySlug: 'governance-actions',
      authorId: 'gov-sync',
      title: 'Treasury Withdrawals (cccc0000#0)',
      bodyMd: '**On-chain governance action** (Treasury Withdrawals).\n\nNo abstract was provided in the action metadata.',
      bodyHtml: '<p>No abstract was provided in the action metadata.</p>',
      source: 'governance',
      now: NOW_BF,
      postedAt: NOW_BF,
      rand: 'sweep',
    });
    await env.DB.batch([
      buildInsertGovernanceAction(env.DB, {
        id: 'cccc0000aaaa#0',
        proposalId: 'gov_sweep',
        type: 'TreasuryWithdrawals',
        title: 'Withdraw 540,750 ada for Oura by TxPipe',
        abstract: 'This Treasury Withdrawal funds Oura by TxPipe.',
        rationaleHtml: '<p>r</p>',
        anchorUrl: 'https://example.com/sweep.json',
        anchorHash: 'h',
        anchorStatus: 'ok',
        returnAddress: 'stake_test_sweep',
        deposit: '540750000000',
        submittedEpoch: 638,
        expiryEpoch: 645,
        metaVersion: META_EXTRACT_VERSION,
        topicId: topic.id,
        now: NOW_BF,
      }),
    ]);

    const r = await backfillGovTopicTitles({ db: env.DB, network: 'preprod', limit: 200 });
    expect(r.updated).toBeGreaterThanOrEqual(1);

    // The topic title is corrected away from the fallback (drives the page H1 + list).
    const t = await env.DB.prepare('SELECT title FROM topics WHERE id = ?').bind(topic.id).first<{ title: string }>();
    expect(t!.title).toBe('Withdraw 540,750 ada for Oura by TxPipe');

    // The opening post is re-rendered with the now-available abstract.
    const body = await getOpeningPostBody(env.DB, topic.id);
    expect(body).toContain('This Treasury Withdrawal funds Oura by TxPipe.');
  });

  it('backfillGovOpenersWithoutAbstract explains a hash mismatch in the opening post, then settles', async () => {
    // A thread opened with the old blanket line although the action's anchor failed its hash check.
    const { topic } = await createTopic(env.DB, {
      categorySlug: 'governance-actions',
      authorId: 'gov-sync',
      title: 'Info Action (dddd0000#0)',
      bodyMd: '**On-chain governance action** (Info Action).\n\nNo abstract was provided in the action metadata.',
      bodyHtml: '<p>No abstract was provided in the action metadata.</p>',
      source: 'governance',
      now: NOW_BF,
      postedAt: NOW_BF,
      rand: 'mismatch-opener',
    });
    await env.DB.batch([
      buildInsertGovernanceAction(env.DB, {
        id: 'dddd0000aaaa#0',
        proposalId: 'gov_mismatch_opener',
        type: 'InfoAction',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: 'ipfs://QmWjcHsrq9kKHZZ7aPPFjqN6wLuxH9d8bcqssmrE7H4cvb',
        anchorHash: 'ff'.repeat(32),
        anchorStatus: 'hash-mismatch',
        returnAddress: null,
        deposit: '100000000000',
        submittedEpoch: 507,
        expiryEpoch: 514,
        metaVersion: 0,
        topicId: topic.id,
        now: NOW_BF,
      }),
    ]);

    const first = await backfillGovOpenersWithoutAbstract({ db: env.DB, network: 'preprod', limit: 200 });
    expect(first.updated).toBeGreaterThanOrEqual(1);

    const body = await getOpeningPostBody(env.DB, topic.id);
    expect(body).not.toContain('No abstract was provided');
    expect(body).toContain('does not match the hash committed on chain');
    expect(body).toContain('/ipfs/QmWjcHsrq9kKHZZ7aPPFjqN6wLuxH9d8bcqssmrE7H4cvb');

    // Only-changed: a second run finds every opener current and writes nothing.
    const second = await backfillGovOpenersWithoutAbstract({ db: env.DB, network: 'preprod', limit: 200 });
    expect(second.updated).toBe(0);
  });

  it('does not bump meta_version when the fetch fails, and counts as failed', async () => {
    const { topicId } = await insertStaleAction('https://example.com/fail.json', backfillHash);

    const fetchFail: typeof fetch = async () => { throw new Error('network error'); };

    const result = await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 2, fetchImpl: fetchFail, limit: 10 });
    expect(result.failed).toBeGreaterThanOrEqual(1);

    const got = await getGovernanceActionByTopicId(env.DB, topicId);
    // meta_version must remain 0: fetch failed, do not mark as current.
    expect(got!.metaVersion).toBe(0);
  });

  it('does not bump meta_version when the anchor hash mismatches', async () => {
    const wrongHash = 'ff'.repeat(32);
    const { topicId } = await insertStaleAction('https://example.com/mismatch.json', wrongHash);

    const fetchImpl: typeof fetch = async () =>
      new Response(backfillJson, { headers: { 'content-type': 'application/json' } });

    const result = await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 3, fetchImpl, limit: 10 });
    expect(result.failed).toBeGreaterThanOrEqual(1);

    const got = await getGovernanceActionByTopicId(env.DB, topicId);
    expect(got!.metaVersion).toBe(0);
  });

  it('bumps meta_version even when the doc has no rationale (empty but valid)', async () => {
    const emptyDoc = { body: { title: 'No Rationale', abstract: '', rationale: '' } };
    const emptyJson = JSON.stringify(emptyDoc);
    const emptyHash = bytesToHex(blake2b256(new TextEncoder().encode(emptyJson)));
    const { topicId } = await insertStaleAction('https://example.com/empty.json', emptyHash);

    const fetchImpl: typeof fetch = async () =>
      new Response(emptyJson, { headers: { 'content-type': 'application/json' } });

    const result = await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 4, fetchImpl, limit: 10 });
    expect(result.failed).toBe(0);

    const got = await getGovernanceActionByTopicId(env.DB, topicId);
    // Successful fetch: version must be bumped even though rationale is null.
    expect(got!.metaVersion).toBe(META_EXTRACT_VERSION);
    expect(got!.rationaleHtml).toBeNull();
  });

  it('leaves an action that has no thread yet to the deferred-topic phase', async () => {
    // A deferred action carries stale metadata and a failed anchor status, so it
    // matches this backfill's candidate predicate too. Both phases fetching the
    // same anchor would double-spend the shared meta_attempts budget.
    const { id } = await insertStaleAction('https://example.com/nothread.json', backfillHash);
    await env.DB.prepare('UPDATE governance_actions SET topic_id = NULL WHERE id = ?').bind(id).run();

    const result = await backfillActionMetadata({
      db: env.DB,
      network: 'preprod',
      now: NOW_BF + 4,
      fetchImpl: async () => new Response(backfillJson, { headers: { 'content-type': 'application/json' } }),
      limit: 10,
    });
    expect(result.scanned).toBe(0);
  });

  it('respects the limit parameter', async () => {
    await insertStaleAction('https://example.com/lim1.json', backfillHash);
    await insertStaleAction('https://example.com/lim2.json', backfillHash);
    const fetchImpl: typeof fetch = async () =>
      new Response(backfillJson, { headers: { 'content-type': 'application/json' } });

    const result = await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 5, fetchImpl, limit: 1 });
    expect(result.scanned).toBe(1);
  });

  it('increments meta_attempts on a failed fetch and resets it on a later success', async () => {
    const { id, topicId } = await insertStaleAction('https://example.com/attempts.json', backfillHash);

    const fetchFail: typeof fetch = async () => { throw new Error('network error'); };
    await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 8, fetchImpl: fetchFail, limit: 10 });
    await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 9, fetchImpl: fetchFail, limit: 10 });

    const afterFail = await env.DB.prepare('SELECT meta_attempts FROM governance_actions WHERE id = ?')
      .bind(id).first<{ meta_attempts: number }>();
    expect(afterFail!.meta_attempts).toBe(2);

    // A successful extract bumps the version and clears the attempt counter.
    const fetchImpl: typeof fetch = async () =>
      new Response(backfillJson, { headers: { 'content-type': 'application/json' } });
    await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 10, fetchImpl, limit: 10 });

    const got = await getGovernanceActionByTopicId(env.DB, topicId);
    expect(got!.metaVersion).toBe(META_EXTRACT_VERSION);
    const afterOk = await env.DB.prepare('SELECT meta_attempts FROM governance_actions WHERE id = ?')
      .bind(id).first<{ meta_attempts: number }>();
    expect(afterOk!.meta_attempts).toBe(0);
  });

  it('gives up on a permanently dead anchor once meta_attempts hits the cap', async () => {
    const { id } = await insertStaleAction('https://example.com/permadead.json', backfillHash);
    // Simulate a row that has already exhausted its retry budget.
    await env.DB.prepare('UPDATE governance_actions SET meta_attempts = ? WHERE id = ?')
      .bind(META_REEXTRACT_MAX_ATTEMPTS, id).run();

    const fetchFail: typeof fetch = async () => { throw new Error('still dead'); };
    const result = await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 11, fetchImpl: fetchFail, limit: 10 });

    // The exhausted row is no longer a candidate: nothing scanned, nothing failed.
    const stillThere = await env.DB.prepare('SELECT id FROM governance_actions WHERE id = ?')
      .bind(id).first();
    expect(stillThere).not.toBeNull();
    expect(result.scanned).toBe(0);
  });

  it('scans 0 on the second run when all stale rows have been updated', async () => {
    const { topicId } = await insertStaleAction('https://example.com/second-run.json', backfillHash);
    const fetchImpl: typeof fetch = async () =>
      new Response(backfillJson, { headers: { 'content-type': 'application/json' } });

    await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 6, fetchImpl, limit: 10 });
    const got = await getGovernanceActionByTopicId(env.DB, topicId);
    expect(got!.metaVersion).toBe(META_EXTRACT_VERSION);

    const second = await backfillActionMetadata({ db: env.DB, network: 'preprod', now: NOW_BF + 7, fetchImpl, limit: 10 });
    // The action inserted above is now current; it must not appear in scanned.
    expect(second.scanned).toBe(0);
  });
});

describe('submission-date post stamping and backfill', () => {
  const EPOCH_200_MS = 1740441600000; // epochStartUnix(200, preprod) * 1000

  it('stamps a newly synced governance topic with the submission-epoch time', async () => {
    let n = 0;
    const rand = () => `rstamp${n++}`;
    await syncGovernanceActions({
      koios: fakeKoios([proposals[0]]), // proposed_epoch: 200
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_000_000, // deliberately != the epoch-200 time
      rand,
      fetchImpl: fetchOk,
    });
    const row = await env.DB
      .prepare(
        `SELECT t.created_at AS created_at, t.last_post_at AS last_post_at
         FROM topics t JOIN governance_actions ga ON ga.topic_id = t.id
         WHERE ga.id = ?`,
      )
      .bind(`${'aa'.repeat(32)}#0`)
      .first<{ created_at: number; last_post_at: number }>();
    expect(row).toEqual({ created_at: EPOCH_200_MS, last_post_at: EPOCH_200_MS });
  });

  it('stamps a newly synced governance topic and its feed event with the exact block time', async () => {
    const txHash = 'ab'.repeat(32);
    const BLOCK_TIME = 1_742_400_123; // unix seconds, well after the epoch-200 boundary
    const NOW = 1_742_500_000_000;
    let n = 0;
    const { lo, hi } = await withDbClock(env.DB, () =>
      syncGovernanceActions({
        koios: fakeKoios([
          {
            proposal_id: 'gov_action1exact',
            proposal_tx_hash: txHash,
            proposal_index: 0,
            proposal_type: 'InfoAction',
            meta_url: null,
            meta_hash: null,
            proposed_epoch: 200,
            expiration: 230,
            block_time: BLOCK_TIME,
          },
        ]),
        db: env.DB,
        network: 'preprod',
        now: NOW,
        rand: () => `rex${n++}`,
        fetchImpl: fetchOk,
      }),
    );
    const row = await env.DB
      .prepare(
        `SELECT t.id AS topicId, t.created_at AS tc, t.last_post_at AS tl, p.created_at AS pc
         FROM topics t
         JOIN governance_actions ga ON ga.topic_id = t.id
         JOIN posts p ON p.topic_id = t.id
         WHERE ga.id = ?`,
      )
      .bind(`${txHash}#0`)
      .first<{ topicId: string; tc: number; tl: number; pc: number }>();
    expect(row).toMatchObject({ tc: BLOCK_TIME * 1000, tl: BLOCK_TIME * 1000, pc: BLOCK_TIME * 1000 });

    // The feed event carries the same exact date, while notified_at is
    // stamped with the database clock so notification cursors still see
    // the action as new.
    const ev = await env.DB
      .prepare("SELECT created_at, notified_at FROM activity WHERE type = 'gov_created' AND topic_id = ?")
      .bind(row!.topicId)
      .first<{ created_at: number; notified_at: number }>();
    expect(ev!.created_at).toBe(BLOCK_TIME * 1000);
    expect(ev!.notified_at).toBeGreaterThanOrEqual(lo);
    expect(ev!.notified_at).toBeLessThanOrEqual(hi);
  });

  it('corrects a no-reply governance topic to the submission time, then is a no-op', async () => {
    const SYNC_TIME = 1_700_000_000_000;
    const topicId = 'bf-topic-1';
    const actionId = 'bf-action-1';
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO topics (id, category_slug, author_id, source, title, slug, post_count, last_post_at, created_at)
           VALUES (?, 'governance-actions', 'gov-sync', 'governance', 'Backfill Me', 'backfill-me-bf1', 1, ?, ?)`,
        )
        .bind(topicId, SYNC_TIME, SYNC_TIME),
      env.DB
        .prepare(
          `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
           VALUES ('bf-post-1', ?, 'gov-sync', 'b', '<p>b</p>', ?)`,
        )
        .bind(topicId, SYNC_TIME),
      buildInsertGovernanceAction(env.DB, {
        id: actionId,
        proposalId: 'gov_action1bf',
        type: 'InfoAction',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: null,
        anchorHash: null,
        anchorStatus: 'no-anchor',
        returnAddress: null,
        deposit: null,
        submittedEpoch: 200,
        expiryEpoch: null,
        metaVersion: META_EXTRACT_VERSION,
        topicId,
        now: SYNC_TIME,
      }),
    ]);

    const r1 = await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });
    expect(r1.updated).toBeGreaterThanOrEqual(1);

    const fixed = await env.DB
      .prepare(
        `SELECT t.created_at AS tc, t.last_post_at AS tl, p.created_at AS pc
         FROM topics t JOIN posts p ON p.topic_id = t.id WHERE t.id = ?`,
      )
      .bind(topicId)
      .first<{ tc: number; tl: number; pc: number }>();
    expect(fixed).toEqual({ tc: EPOCH_200_MS, tl: EPOCH_200_MS, pc: EPOCH_200_MS });

    const r2 = await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });
    expect(r2.updated).toBe(0);
  });

  it('corrects topic, system post and feed event to the exact submission time when known', async () => {
    // Row stamped at the epoch boundary by the old code; the action row knows the
    // exact block time (~2.8 days into the epoch), the feed event was detected later.
    const SUB_MS = EPOCH_200_MS + 244_191_000;
    const DETECT_MS = EPOCH_200_MS + 300_000_000;
    const topicId = 'bf-topic-exact';
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO topics (id, category_slug, author_id, source, title, slug, post_count, last_post_at, created_at)
           VALUES (?, 'governance-actions', 'gov-sync', 'governance', 'Exact Time', 'exact-time-bf4', 1, ?, ?)`,
        )
        .bind(topicId, EPOCH_200_MS, EPOCH_200_MS),
      env.DB
        .prepare(
          `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
           VALUES ('bf-post-exact', ?, 'gov-sync', 'b', '<p>b</p>', ?)`,
        )
        .bind(topicId, EPOCH_200_MS),
      buildInsertGovernanceAction(env.DB, {
        id: 'bf-action-exact',
        proposalId: 'gov_action1bf4',
        type: 'InfoAction',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: null,
        anchorHash: null,
        anchorStatus: 'no-anchor',
        returnAddress: null,
        deposit: null,
        submittedEpoch: 200,
        submittedAt: SUB_MS,
        expiryEpoch: null,
        metaVersion: META_EXTRACT_VERSION,
        topicId,
        now: EPOCH_200_MS,
      }),
      activityInsert(env.DB, { type: 'gov_created', topicId, createdAt: EPOCH_200_MS, notifiedAt: DETECT_MS }),
    ]);

    const r1 = await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });
    expect(r1.updated).toBeGreaterThanOrEqual(1);

    const fixed = await env.DB
      .prepare(
        `SELECT t.created_at AS tc, t.last_post_at AS tl, p.created_at AS pc
         FROM topics t JOIN posts p ON p.topic_id = t.id WHERE t.id = ?`,
      )
      .bind(topicId)
      .first<{ tc: number; tl: number; pc: number }>();
    expect(fixed).toEqual({ tc: SUB_MS, tl: SUB_MS, pc: SUB_MS });

    // The feed event moves to the exact date; the notification cursor value stays.
    const ev = await env.DB
      .prepare("SELECT created_at, notified_at FROM activity WHERE type = 'gov_created' AND topic_id = ?")
      .bind(topicId)
      .first<{ created_at: number; notified_at: number }>();
    expect(ev).toEqual({ created_at: SUB_MS, notified_at: DETECT_MS });

    const r2 = await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });
    expect(r2.updated).toBe(0);
  });

  // The live preprod shape: a vote-rationale cross-post is dated at its on-chain
  // vote time, after the submission but before the fallback date the opening post
  // was stamped with, so it is neither the oldest nor the newest post.
  const RATIONALE_SUB_MS = EPOCH_200_MS + 244_191_000;
  const RATIONALE_MS = EPOCH_200_MS + 500_000_000;
  const STALE_OPENING_MS = EPOCH_200_MS + 900_000_000;

  async function seedTopicWithRationale(
    topicId: string,
    slug: string,
    proposalId: string,
    dates: { topicAt: number; openingAt: number; rationaleAt: number },
  ) {
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO topics (id, category_slug, author_id, source, title, slug, post_count, last_post_at, created_at)
           VALUES (?, 'governance-actions', 'gov-sync', 'governance', 'With Rationale', ?, 2, ?, ?)`,
        )
        .bind(topicId, slug, dates.rationaleAt, dates.topicAt),
      env.DB
        .prepare(
          `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
           VALUES (?, ?, 'gov-sync', 'abstract', '<p>abstract</p>', ?)`,
        )
        .bind(`${topicId}-opening`, topicId, dates.openingAt),
      env.DB
        .prepare(
          `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at, source, vote)
           VALUES (?, ?, 'drep-user-bf', 'My rationale', '<p>My rationale</p>', ?, 'vote_rationale', 'yes')`,
        )
        .bind(`${topicId}-rationale`, topicId, dates.rationaleAt),
      buildInsertGovernanceAction(env.DB, {
        id: `bf-action-${topicId}`,
        proposalId,
        type: 'InfoAction',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: null,
        anchorHash: null,
        anchorStatus: 'no-anchor',
        returnAddress: null,
        deposit: null,
        submittedEpoch: 200,
        submittedAt: RATIONALE_SUB_MS,
        expiryEpoch: null,
        metaVersion: META_EXTRACT_VERSION,
        topicId,
        now: EPOCH_200_MS,
      }),
    ]);
  }

  const postDates = async (topicId: string) => {
    const rows = await env.DB
      .prepare('SELECT id, created_at FROM posts WHERE topic_id = ?')
      .bind(topicId)
      .all<{ id: string; created_at: number }>();
    return new Map((rows.results ?? []).map((r) => [r.id, r.created_at]));
  };

  it('stamps the opening post, never a vote-rationale cross-post', async () => {
    const topicId = 'bf-topic-rat';
    await seedTopicWithRationale(topicId, 'with-rationale-bf7', 'gov_action1bf7', {
      topicAt: STALE_OPENING_MS,
      openingAt: STALE_OPENING_MS,
      rationaleAt: RATIONALE_MS,
    });

    const r1 = await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });
    expect(r1.updated).toBeGreaterThanOrEqual(1);

    const dates = await postDates(topicId);
    expect(dates.get(`${topicId}-opening`)).toBe(RATIONALE_SUB_MS);
    // The cross-post keeps its on-chain vote time.
    expect(dates.get(`${topicId}-rationale`)).toBe(RATIONALE_MS);

    const topic = await env.DB
      .prepare('SELECT created_at AS tc, last_post_at AS tl FROM topics WHERE id = ?')
      .bind(topicId)
      .first<{ tc: number; tl: number }>();
    expect(topic).toEqual({ tc: RATIONALE_SUB_MS, tl: RATIONALE_MS });
  });

  it('repairs an opening post an earlier run left behind at the topic target', async () => {
    // What the bug leaves in the database: the cross-post got stamped, so the
    // topic reads as already corrected while the opening post kept a stale date.
    // A guard that only compares the topic date would never revisit this.
    const topicId = 'bf-topic-rat-left';
    await seedTopicWithRationale(topicId, 'with-rationale-bf8', 'gov_action1bf8', {
      topicAt: RATIONALE_SUB_MS,
      openingAt: STALE_OPENING_MS,
      rationaleAt: RATIONALE_SUB_MS,
    });

    const r1 = await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });
    expect(r1.updated).toBeGreaterThanOrEqual(1);

    const dates = await postDates(topicId);
    expect(dates.get(`${topicId}-opening`)).toBe(RATIONALE_SUB_MS);

    const r2 = await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });
    expect(r2.updated).toBe(0);
  });

  it('corrects created_at and the system post on a replied topic but preserves last_post_at', async () => {
    // A replied topic must keep its reply-driven last_post_at (list ordering), while
    // the opening post and topic created_at still move to the exact submission time.
    const SUB_MS = EPOCH_200_MS + 100_000_000;
    const REPLY_MS = EPOCH_200_MS + 400_000_000;
    const topicId = 'bf-topic-replied';
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO topics (id, category_slug, author_id, source, title, slug, post_count, last_post_at, created_at)
           VALUES (?, 'governance-actions', 'gov-sync', 'governance', 'Has Replies', 'has-replies-bf2', 2, ?, ?)`,
        )
        .bind(topicId, REPLY_MS, EPOCH_200_MS),
      env.DB
        .prepare(
          `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
           VALUES ('bf-post-replied-sys', ?, 'gov-sync', 's', '<p>s</p>', ?)`,
        )
        .bind(topicId, EPOCH_200_MS),
      env.DB
        .prepare(
          `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
           VALUES ('bf-post-replied-reply', ?, 'drep-user', 'r', '<p>r</p>', ?)`,
        )
        .bind(topicId, REPLY_MS),
      buildInsertGovernanceAction(env.DB, {
        id: 'bf-action-replied',
        proposalId: 'gov_action1bf2',
        type: 'InfoAction',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: null,
        anchorHash: null,
        anchorStatus: 'no-anchor',
        returnAddress: null,
        deposit: null,
        submittedEpoch: 200,
        submittedAt: SUB_MS,
        expiryEpoch: null,
        metaVersion: META_EXTRACT_VERSION,
        topicId,
        now: EPOCH_200_MS,
      }),
    ]);

    await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });

    const topic = await env.DB
      .prepare('SELECT created_at, last_post_at FROM topics WHERE id = ?')
      .bind(topicId)
      .first<{ created_at: number; last_post_at: number }>();
    expect(topic).toEqual({ created_at: SUB_MS, last_post_at: REPLY_MS });

    const sys = await env.DB
      .prepare('SELECT created_at FROM posts WHERE id = ?')
      .bind('bf-post-replied-sys')
      .first<{ created_at: number }>();
    const reply = await env.DB
      .prepare('SELECT created_at FROM posts WHERE id = ?')
      .bind('bf-post-replied-reply')
      .first<{ created_at: number }>();
    expect(sys!.created_at).toBe(SUB_MS);
    expect(reply!.created_at).toBe(REPLY_MS);
  });

  it('stamps only the system post, never a reply that raced the candidate read', async () => {
    // TOCTOU race: the candidate SELECT observed post_count <= 1, but a user reply
    // landed before the per-topic stamp ran. The stamp must touch only the
    // system/first post, leaving the reply's timestamp intact. post_count is left at
    // 1 to mimic the stale read even though two post rows already exist.
    const SYNC_TIME = 1_700_000_000_000;
    const REPLY_TIME = SYNC_TIME + 3_600_000; // one hour after the system post
    const topicId = 'bf-topic-raced';
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO topics (id, category_slug, author_id, source, title, slug, post_count, last_post_at, created_at)
           VALUES (?, 'governance-actions', 'gov-sync', 'governance', 'Raced', 'raced-bf3', 1, ?, ?)`,
        )
        .bind(topicId, REPLY_TIME, SYNC_TIME),
      env.DB
        .prepare(
          `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
           VALUES ('bf-post-sys', ?, 'gov-sync', 's', '<p>s</p>', ?)`,
        )
        .bind(topicId, SYNC_TIME),
      env.DB
        .prepare(
          `INSERT INTO posts (id, topic_id, author_id, body_md, body_html, created_at)
           VALUES ('bf-post-reply', ?, 'drep-user', 'r', '<p>r</p>', ?)`,
        )
        .bind(topicId, REPLY_TIME),
      buildInsertGovernanceAction(env.DB, {
        id: 'bf-action-raced',
        proposalId: 'gov_action1bf3',
        type: 'InfoAction',
        title: null,
        abstract: null,
        rationaleHtml: null,
        anchorUrl: null,
        anchorHash: null,
        anchorStatus: 'no-anchor',
        returnAddress: null,
        deposit: null,
        submittedEpoch: 200,
        expiryEpoch: null,
        metaVersion: META_EXTRACT_VERSION,
        topicId,
        now: SYNC_TIME,
      }),
    ]);

    await backfillGovTopicSubmittedAt({ db: env.DB, network: 'preprod', limit: 200 });

    const sys = await env.DB
      .prepare('SELECT created_at FROM posts WHERE id = ?')
      .bind('bf-post-sys')
      .first<{ created_at: number }>();
    const reply = await env.DB
      .prepare('SELECT created_at FROM posts WHERE id = ?')
      .bind('bf-post-reply')
      .first<{ created_at: number }>();
    // The system/first post is stamped to the submission time...
    expect(sys!.created_at).toBe(EPOCH_200_MS);
    // ...but the racing reply keeps its original timestamp.
    expect(reply!.created_at).toBe(REPLY_TIME);
  });
});

describe('refreshTrendingScores', () => {
  const GOV = 'governance-actions';
  const DAY = 86_400_000;
  const RNOW = 1_753_000_000_000;

  // Seeds a governance topic + its action (no trending_score yet).
  async function seed(topicId: string, actionId: string, o: { postCount?: number; lastPostAt?: number; deleted?: number } = {}): Promise<void> {
    const lastPostAt = o.lastPostAt ?? RNOW;
    await env.DB.batch([
      env.DB
        .prepare(
          `INSERT INTO topics (id, category_slug, author_id, source, title, slug, post_count, last_post_at, created_at, deleted)
           VALUES (?, ?, 'gov-sync', 'governance', ?, ?, ?, ?, ?, ?)`,
        )
        .bind(topicId, GOV, `T ${topicId}`, `slug-${topicId}`, o.postCount ?? 1, lastPostAt, lastPostAt, o.deleted ?? 0),
      buildInsertGovernanceAction(env.DB, {
        id: actionId, proposalId: null, type: 'InfoAction', title: null, abstract: null, rationaleHtml: null,
        anchorUrl: null, anchorHash: null, anchorStatus: 'no-anchor', returnAddress: null, deposit: null,
        submittedEpoch: 200, expiryEpoch: null, metaVersion: META_EXTRACT_VERSION, topicId, now: RNOW,
      }),
    ]);
  }

  const scoreOf = async (topicId: string): Promise<number | null> =>
    (await env.DB.prepare('SELECT trending_score AS s FROM governance_actions WHERE topic_id = ?').bind(topicId).first<{ s: number | null }>())?.s ?? null;

  it('scores every listed action, then is a no-op on the second run', async () => {
    await seed('t1', 'a1', { postCount: 1, lastPostAt: RNOW - 5 * DAY });
    await seed('t2', 'a2', { postCount: 4, lastPostAt: RNOW - 1 * DAY });

    const r1 = await refreshTrendingScores({ db: env.DB });
    expect(r1.scanned).toBe(2);
    expect(r1.updated).toBe(2);
    expect(await scoreOf('t1')).not.toBeNull();
    expect(await scoreOf('t2')).not.toBeNull();

    // The second run recomputes identical scores, so only-changed writes nothing. This
    // also proves the stored score equals trendingOrderKey exactly (else it would rewrite).
    const r2 = await refreshTrendingScores({ db: env.DB });
    expect(r2.scanned).toBe(2);
    expect(r2.updated).toBe(0);
  });

  it('re-scores an action after a reply bumps post_count and last_post_at', async () => {
    await seed('t1', 'a1', { postCount: 1, lastPostAt: RNOW - 10 * DAY });
    await refreshTrendingScores({ db: env.DB });
    const before = await scoreOf('t1');

    // Simulate a reply: one more post, activity moves to (almost) now.
    await env.DB.prepare('UPDATE topics SET post_count = 2, last_post_at = ? WHERE id = ?').bind(RNOW - 1 * DAY, 't1').run();

    const r = await refreshTrendingScores({ db: env.DB });
    expect(r.updated).toBe(1);
    expect(await scoreOf('t1')).toBeGreaterThan(before!);
  });

  it('skips deleted topics and actions with no topic', async () => {
    await seed('t-live', 'a-live');
    await seed('t-del', 'a-del', { deleted: 1 });
    // Action with no topic at all: getAllTopicsByCategory cannot resolve it, so it is skipped.
    await env.DB
      .prepare(
        `INSERT INTO governance_actions (id, type, anchor_status, status, topic_id, created_at, last_synced_at)
         VALUES ('a-orphan', 'InfoAction', 'no-anchor', 'active', NULL, ?, ?)`,
      )
      .bind(RNOW, RNOW)
      .run();

    const r = await refreshTrendingScores({ db: env.DB });
    expect(r.scanned).toBe(3); // every action is scanned
    expect(r.updated).toBe(1); // only the live, non-deleted, topic-backed one is scored
    expect(await scoreOf('t-live')).not.toBeNull();
    expect(await scoreOf('t-del')).toBeNull();
  });
});

// Governance-action anchors are on-chain, submitter-controlled URLs and can
// point at our own zone. A same-zone Worker fetch blackholes at the placeholder
// origin, so self-zone anchors must never go over HTTP: hosted-document paths
// resolve from D1, everything else fails fast.
describe('syncGovernanceActions self-hosted anchors', () => {
  function countingFetch() {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;
    return { fetchImpl, calls: () => calls };
  }
  const proposal = (id: string, tx: string, metaUrl: string, metaHash: string): ProposalListRow => ({
    proposal_id: id,
    proposal_tx_hash: tx,
    proposal_index: 0,
    proposal_type: 'InfoAction',
    deposit: null,
    return_address: null,
    proposed_epoch: 210,
    expiration: null,
    meta_url: metaUrl,
    meta_hash: metaHash,
  });

  it('reads a dreptalk-hosted anchor document from D1 without HTTP', async () => {
    const doc = JSON.stringify({ body: { title: 'Hosted GA Title', abstract: 'Abstract.', rationale: 'R.' } });
    const hash = bytesToHex(blake2b256(new TextEncoder().encode(doc)));
    await putVoteRationale(env.DB, { hash, body: doc, drepId: 'drep1gaself', gaId: 'seed', createdAt: 1000 });
    const fetcher = countingFetch();
    let n = 0;

    await syncGovernanceActions({
      koios: fakeKoios([proposal('gov_action1selfok', 'cc'.repeat(32), `https://dreptalk.com/vote-rationale/${hash}.json`, hash)]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_000_000,
      rand: () => `sh${n++}`,
      fetchImpl: fetcher.fetchImpl,
    });

    expect(fetcher.calls()).toBe(0);
    const ga = await env.DB.prepare(`SELECT anchor_status, title FROM governance_actions WHERE id = ?`).bind(`${'cc'.repeat(32)}#0`).first<{ anchor_status: string; title: string }>();
    expect(ga?.anchor_status).toBe('ok');
    expect(ga?.title).toBe('Hosted GA Title');
  });

  it('fails a self-zone anchor with no hosted document fast, without HTTP', async () => {
    const fetcher = countingFetch();
    let n = 0;

    await syncGovernanceActions({
      koios: fakeKoios([proposal('gov_action1selffail', 'dd'.repeat(32), 'https://dreptalk.com/some-page.json', 'e'.repeat(64))]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_000_000,
      rand: () => `sf${n++}`,
      fetchImpl: fetcher.fetchImpl,
    });

    expect(fetcher.calls()).toBe(0);
    const ga = await env.DB.prepare(`SELECT anchor_status FROM governance_actions WHERE id = ?`).bind(`${'dd'.repeat(32)}#0`).first<{ anchor_status: string }>();
    expect(ga?.anchor_status).toBe('fetch-failed');
  });
});

describe('deferred governance topics', () => {
  const txHash = '1a'.repeat(32);
  const actionId = `${txHash}#0`;
  const deferrable: ProposalListRow = {
    proposal_id: 'gov_action1defer',
    proposal_tx_hash: txHash,
    proposal_index: 0,
    proposal_type: 'InfoAction',
    deposit: '100000000000',
    return_address: 'stake_test1defer',
    proposed_epoch: 300,
    expiration: 310,
    block_time: 1_700_000_900,
    meta_url: 'https://example.com/defer.json',
    meta_hash: anchorHash,
  };
  const fetchFail: typeof fetch = async () => {
    throw new Error('gateway down');
  };

  async function discoverWithFailedAnchor(): Promise<void> {
    let n = 900;
    await syncGovernanceActions({
      koios: fakeKoios([deferrable]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_900_000,
      rand: () => `rd${n++}`,
      fetchImpl: fetchFail,
    });
  }

  it('opens no thread for an action whose anchor was unreadable at discovery', async () => {
    await discoverWithFailedAnchor();

    const row = await env.DB.prepare('SELECT topic_id, title FROM governance_actions WHERE id = ?')
      .bind(actionId)
      .first<{ topic_id: string | null; title: string | null }>();
    expect(row).toBeTruthy();
    expect(row!.topic_id).toBeNull();
    expect(row!.title).toBeNull();

    // Nothing user-visible yet: no thread, and no feed event announcing one.
    const topics = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM topics WHERE title LIKE 'Info Action (1a1a1a1a%'",
    ).first<{ n: number }>();
    expect(topics!.n).toBe(0);
  });

  // A document that arrived but does not match its on-chain hash is a verdict on
  // the document, not a transport miss: no gateway can serve a different answer.
  const fetchWrongDoc: typeof fetch = async () =>
    new Response(JSON.stringify({ body: { title: 'Not the anchored document' } }), {
      headers: { 'content-type': 'application/json' },
    });

  it('opens the thread immediately when the anchor document fails its hash check', async () => {
    let n = 940;
    await syncGovernanceActions({
      koios: fakeKoios([deferrable]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_940_000,
      rand: () => `rm${n++}`,
      fetchImpl: fetchWrongDoc,
    });
    const row = await env.DB.prepare('SELECT topic_id, anchor_status FROM governance_actions WHERE id = ?')
      .bind(actionId)
      .first<{ topic_id: string | null; anchor_status: string }>();
    expect(row!.anchor_status).toBe('hash-mismatch');
    expect(row!.topic_id).toBeTruthy();
  });

  it('opens the thread immediately when the anchor reads but carries no title', async () => {
    // A readable but titleless document will never yield a better title, so
    // deferring it would only delay the thread.
    const titleless = JSON.stringify({ body: { abstract: 'No title here.' } });
    const titlelessHash = bytesToHex(blake2b256(new TextEncoder().encode(titleless)));
    const p: ProposalListRow = {
      ...deferrable,
      proposal_tx_hash: '2b'.repeat(32),
      proposal_id: 'gov_action1notitle',
      meta_hash: titlelessHash,
    };
    let n = 950;
    await syncGovernanceActions({
      koios: fakeKoios([p]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_000_950_000,
      rand: () => `rn${n++}`,
      fetchImpl: async () => new Response(titleless, { headers: { 'content-type': 'application/json' } }),
    });
    const row = await env.DB.prepare('SELECT topic_id FROM governance_actions WHERE id = ?')
      .bind(`${'2b'.repeat(32)}#0`)
      .first<{ topic_id: string | null }>();
    expect(row!.topic_id).toBeTruthy();
  });

  it('opens the thread with the recovered title once the anchor becomes readable', async () => {
    await discoverWithFailedAnchor();

    let n = 960;
    const r = await createDeferredGovTopics({
      db: env.DB,
      network: 'preprod',
      now: 1_700_001_000_000,
      rand: () => `rc${n++}`,
      fetchImpl: fetchOk,
      limit: 10,
    });
    expect(r).toMatchObject({ scanned: 1, created: 1, deferred: 0 });

    const row = await env.DB.prepare('SELECT topic_id, title FROM governance_actions WHERE id = ?')
      .bind(actionId)
      .first<{ topic_id: string; title: string }>();
    expect(row!.title).toBe('Fund Community Tooling');
    const topic = await env.DB.prepare('SELECT slug, title, created_at FROM topics WHERE id = ?')
      .bind(row!.topic_id)
      .first<{ slug: string; title: string; created_at: number }>();
    expect(topic!.title).toBe('Fund Community Tooling');
    expect(topic!.slug.startsWith('fund-community-tooling-')).toBe(true);
    // The thread keeps the on-chain submission time, not the (later) creation time.
    expect(topic!.created_at).toBe(1_700_000_900_000);

    const ev = await env.DB.prepare("SELECT COUNT(*) AS n FROM activity WHERE type = 'gov_created' AND topic_id = ?")
      .bind(row!.topic_id)
      .first<{ n: number }>();
    expect(ev!.n).toBe(1);
  });

  it('stops waiting as soon as a reread returns a verdict on the document', async () => {
    await discoverWithFailedAnchor();

    let n = 965;
    const r = await createDeferredGovTopics({
      db: env.DB,
      network: 'preprod',
      now: 1_700_001_050_000,
      rand: () => `rv${n++}`,
      fetchImpl: fetchWrongDoc,
      limit: 10,
    });
    expect(r).toMatchObject({ scanned: 1, created: 1, deferred: 0 });

    const row = await env.DB.prepare('SELECT topic_id FROM governance_actions WHERE id = ?')
      .bind(actionId)
      .first<{ topic_id: string }>();
    const topic = await env.DB.prepare('SELECT title FROM topics WHERE id = ?')
      .bind(row!.topic_id)
      .first<{ title: string }>();
    expect(topic!.title).toBe('Info Action (1a1a1a1a#0)');
  });

  it('leaves the action pending and counts the attempt while the anchor stays unreadable', async () => {
    await discoverWithFailedAnchor();

    let n = 970;
    const r = await createDeferredGovTopics({
      db: env.DB,
      network: 'preprod',
      now: 1_700_001_100_000,
      rand: () => `rp${n++}`,
      fetchImpl: fetchFail,
      limit: 10,
    });
    expect(r).toMatchObject({ scanned: 1, created: 0, deferred: 1 });

    const row = await env.DB.prepare('SELECT topic_id, meta_attempts FROM governance_actions WHERE id = ?')
      .bind(actionId)
      .first<{ topic_id: string | null; meta_attempts: number }>();
    expect(row!.topic_id).toBeNull();
    expect(row!.meta_attempts).toBe(1);
  });

  it('opens the thread with the fallback title once the attempt budget is spent', async () => {
    await discoverWithFailedAnchor();
    await env.DB.prepare('UPDATE governance_actions SET meta_attempts = ? WHERE id = ?')
      .bind(DEFERRED_TOPIC_MAX_ATTEMPTS, actionId)
      .run();

    let n = 980;
    const r = await createDeferredGovTopics({
      db: env.DB,
      network: 'preprod',
      now: 1_700_001_200_000,
      rand: () => `rg${n++}`,
      fetchImpl: fetchFail,
      limit: 10,
    });
    expect(r).toMatchObject({ scanned: 1, created: 1, deferred: 0 });

    const row = await env.DB.prepare('SELECT topic_id FROM governance_actions WHERE id = ?')
      .bind(actionId)
      .first<{ topic_id: string }>();
    const topic = await env.DB.prepare('SELECT title FROM topics WHERE id = ?')
      .bind(row!.topic_id)
      .first<{ title: string }>();
    expect(topic!.title).toBe('Info Action (1a1a1a1a#0)');
  });

  it('scans nothing once every action has a thread', async () => {
    const r = await createDeferredGovTopics({
      db: env.DB,
      network: 'preprod',
      now: 1_700_001_300_000,
      rand: () => 'rz0',
      fetchImpl: fetchOk,
      limit: 10,
    });
    expect(r).toMatchObject({ scanned: 0, created: 0, deferred: 0 });
  });
});

describe('proposal drafts linking', () => {
  const DRAFT_TITLE = 'Tooling draft';

  async function makeDraft(title = DRAFT_TITLE) {
    const { topic } = await createTopic(env.DB, {
      categorySlug: 'proposal-drafts', authorId: 'draft-author', title, bodyMd: 'x', bodyHtml: '<p>x</p>',
      source: 'user', now: 1_700_000_000_000, rand: `dr${Math.random().toString(36).slice(2, 6)}`,
    });
    return topic;
  }

  function anchorWithRefs(uris: string[]) {
    const json = JSON.stringify({
      body: {
        title: 'Fund Community Tooling',
        abstract: 'A treasury withdrawal for tooling.',
        rationale: 'Rationale.',
        references: uris.map((uri) => ({ '@type': 'Other', label: 'Draft', uri })),
      },
    });
    const hash = bytesToHex(blake2b256(new TextEncoder().encode(json)));
    const fetchImpl: typeof fetch = async () => new Response(json, { headers: { 'content-type': 'application/json' } });
    return { hash, fetchImpl };
  }

  function row(txHash: string, metaHash: string): ProposalListRow {
    return {
      proposal_id: `gov_action1${txHash.slice(0, 6)}`, proposal_tx_hash: txHash, proposal_index: 0,
      proposal_type: 'InfoAction', deposit: '100000000000', return_address: 'stake_test1draft',
      proposed_epoch: 400, expiration: 410, meta_url: 'https://example.com/draft.json', meta_hash: metaHash,
    };
  }

  const state = async (actionId: string, draftId: string) => ({
    link: (await env.DB.prepare('SELECT draft_topic_id FROM governance_actions WHERE id = ?').bind(actionId)
      .first<{ draft_topic_id: string | null }>())!.draft_topic_id,
    locked: (await env.DB.prepare('SELECT locked FROM topics WHERE id = ?').bind(draftId).first<{ locked: number }>())!.locked,
  });

  it('links and locks the draft when discovery opens the thread', async () => {
    const draft = await makeDraft();
    const { hash, fetchImpl } = anchorWithRefs([`https://preprod.dreptalk.com/t/${draft.slug}/`]);
    const tx = 'd1'.repeat(32);
    await syncGovernanceActions({ koios: fakeKoios([row(tx, hash)]), db: env.DB, network: 'preprod', now: 1_700_000_000_000, rand: () => 'dd1', fetchImpl });
    expect(await state(`${tx}#0`, draft.id)).toEqual({ link: draft.id, locked: 1 });
  });

  it('ignores a reference to a thread outside Proposal Drafts and a mainnet URL on preprod', async () => {
    const { topic: general } = await createTopic(env.DB, {
      categorySlug: 'general', authorId: 'someone', title: 'General chat', bodyMd: 'x', bodyHtml: '<p>x</p>',
      source: 'user', now: 1_700_000_000_000, rand: 'gg1',
    });
    const draft = await makeDraft('Mainnet only draft');
    const { hash, fetchImpl } = anchorWithRefs([
      `https://preprod.dreptalk.com/t/${general.slug}/`,
      `https://dreptalk.com/t/${draft.slug}/`,
    ]);
    const tx = 'd2'.repeat(32);
    await syncGovernanceActions({ koios: fakeKoios([row(tx, hash)]), db: env.DB, network: 'preprod', now: 1_700_000_000_000, rand: () => 'dd2', fetchImpl });
    expect(await state(`${tx}#0`, draft.id)).toEqual({ link: null, locked: 0 });
  });

  it('links a deferred action only when its thread opens', async () => {
    const draft = await makeDraft('Deferred draft');
    const { hash, fetchImpl } = anchorWithRefs([`https://preprod.dreptalk.com/t/${draft.slug}/`]);
    const tx = 'd3'.repeat(32);
    const fetchFail: typeof fetch = async () => { throw new Error('gateway down'); };
    await syncGovernanceActions({ koios: fakeKoios([row(tx, hash)]), db: env.DB, network: 'preprod', now: 1_700_000_000_000, rand: () => 'dd3', fetchImpl: fetchFail });
    expect(await state(`${tx}#0`, draft.id)).toEqual({ link: null, locked: 0 });

    await createDeferredGovTopics({ db: env.DB, network: 'preprod', now: 1_700_000_100_000, rand: () => 'dd4', fetchImpl, limit: 10 });
    expect(await state(`${tx}#0`, draft.id)).toEqual({ link: draft.id, locked: 1 });
  });

  it('leaves the draft untouched when the metadata reread works but the thread open fails, and links on the retry', async () => {
    const draft = await makeDraft('Retry draft');
    const { hash, fetchImpl } = anchorWithRefs([`https://preprod.dreptalk.com/t/${draft.slug}/`]);
    const tx = 'd5'.repeat(32);
    const fetchFail: typeof fetch = async () => { throw new Error('gateway down'); };
    await syncGovernanceActions({ koios: fakeKoios([row(tx, hash)]), db: env.DB, network: 'preprod', now: 1_700_000_000_000, rand: () => 'dd5', fetchImpl: fetchFail });

    // A colliding slug suffix makes createTopic throw inside the open batch.
    const { topic: blocker } = await createTopic(env.DB, {
      categorySlug: 'general', authorId: 'x', title: 'Fund Community Tooling', bodyMd: 'x', bodyHtml: '<p>x</p>',
      source: 'user', now: 1_700_000_000_000, rand: 'clash1',
    });
    expect(blocker.slug).toBe('fund-community-tooling-clash1');
    await createDeferredGovTopics({ db: env.DB, network: 'preprod', now: 1_700_000_100_000, rand: () => 'clash1', fetchImpl, limit: 10 });
    expect(await state(`${tx}#0`, draft.id)).toEqual({ link: null, locked: 0 });

    await createDeferredGovTopics({ db: env.DB, network: 'preprod', now: 1_700_000_200_000, rand: () => 'ok1', fetchImpl, limit: 10 });
    expect(await state(`${tx}#0`, draft.id)).toEqual({ link: draft.id, locked: 1 });
  });

  it('links an action that already has a thread on metadata re-extraction, and never moves the link', async () => {
    const first = await makeDraft('First draft');
    const second = await makeDraft('Second draft');
    const tx = 'd6'.repeat(32);
    const plain = anchorWithRefs([]);
    await syncGovernanceActions({ koios: fakeKoios([row(tx, plain.hash)]), db: env.DB, network: 'preprod', now: 1_700_000_000_000, rand: () => 'dd6', fetchImpl: plain.fetchImpl });

    const withFirst = anchorWithRefs([`https://preprod.dreptalk.com/t/${first.slug}/`]);
    await env.DB.prepare('UPDATE governance_actions SET meta_version = 0, anchor_hash = ? WHERE id = ?').bind(withFirst.hash, `${tx}#0`).run();
    await backfillActionMetadata({ db: env.DB, network: 'preprod', now: 1_700_000_100_000, fetchImpl: withFirst.fetchImpl, limit: 10 });
    expect(await state(`${tx}#0`, first.id)).toEqual({ link: first.id, locked: 1 });

    const withSecond = anchorWithRefs([`https://preprod.dreptalk.com/t/${second.slug}/`]);
    await env.DB.prepare('UPDATE governance_actions SET meta_version = 0, anchor_hash = ? WHERE id = ?').bind(withSecond.hash, `${tx}#0`).run();
    await backfillActionMetadata({ db: env.DB, network: 'preprod', now: 1_700_000_200_000, fetchImpl: withSecond.fetchImpl, limit: 10 });
    expect(await state(`${tx}#0`, first.id)).toEqual({ link: first.id, locked: 1 });
    expect(await state(`${tx}#0`, second.id)).toEqual({ link: first.id, locked: 0 });
  });

  it('opens the thread but does not link a rejected deferred action', async () => {
    // A rejection normally needs an existing link, which needs a thread, so no
    // regular path reaches a topic open with the flag set. The flag is set by
    // hand here to pin the guard inside the topic-open batch, which must hold
    // whatever state a manual D1 repair leaves behind.
    const draft = await makeDraft('Rejected before open');
    const { hash, fetchImpl } = anchorWithRefs([`https://preprod.dreptalk.com/t/${draft.slug}/`]);
    const tx = 'd8'.repeat(32);
    const fetchFail: typeof fetch = async () => { throw new Error('gateway down'); };
    await syncGovernanceActions({ koios: fakeKoios([row(tx, hash)]), db: env.DB, network: 'preprod', now: 1_700_000_000_000, rand: () => 'dd8', fetchImpl: fetchFail });
    await env.DB.prepare('UPDATE governance_actions SET draft_link_rejected = 1 WHERE id = ?').bind(`${tx}#0`).run();

    await createDeferredGovTopics({ db: env.DB, network: 'preprod', now: 1_700_000_100_000, rand: () => 'dd9', fetchImpl, limit: 10 });
    const opened = await env.DB.prepare('SELECT topic_id FROM governance_actions WHERE id = ?').bind(`${tx}#0`).first<{ topic_id: string | null }>();
    expect(opened!.topic_id).not.toBeNull();
    expect(await state(`${tx}#0`, draft.id)).toEqual({ link: null, locked: 0 });
  });

  it('does not relink a rejected action on re-extraction', async () => {
    const draft = await makeDraft('Rejected draft');
    const { hash, fetchImpl } = anchorWithRefs([`https://preprod.dreptalk.com/t/${draft.slug}/`]);
    const tx = 'd7'.repeat(32);
    await syncGovernanceActions({ koios: fakeKoios([row(tx, hash)]), db: env.DB, network: 'preprod', now: 1_700_000_000_000, rand: () => 'dd7', fetchImpl });
    await unlinkDraftAction(env.DB, `${tx}#0`, draft.id);

    await env.DB.prepare('UPDATE governance_actions SET meta_version = 0 WHERE id = ?').bind(`${tx}#0`).run();
    await backfillActionMetadata({ db: env.DB, network: 'preprod', now: 1_700_000_100_000, fetchImpl, limit: 10 });
    expect(await state(`${tx}#0`, draft.id)).toEqual({ link: null, locked: 0 });
  });
});

describe('dedicated ipfs gateway', () => {
  const gateway = { url: 'https://dedicated.mypinata.cloud', token: 'tok-gov' };
  const TOKEN_HEADER = 'x-pinata-gateway-token';
  type Call = { url: string; token: string | null };

  // Records each request and answers from `answer`, so the walk order and the
  // header on every request can be asserted.
  function recordingFetch(calls: Call[], answer: (url: string) => Response): typeof fetch {
    return (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), token: new Headers(init?.headers).get(TOKEN_HEADER) });
      return answer(String(url));
    }) as typeof fetch;
  }
  const json = () => new Response(anchorJson, { headers: { 'content-type': 'application/json' } });
  const ipfsProposal = (tx: string, cid: string): ProposalListRow => ({
    proposal_id: `gov_action1${tx.slice(0, 6)}`,
    proposal_tx_hash: tx.repeat(32),
    proposal_index: 0,
    proposal_type: 'InfoAction',
    deposit: '100000000000',
    return_address: 'stake_test1gw',
    proposed_epoch: 300,
    expiration: 310,
    block_time: 1_700_002_000,
    meta_url: `ipfs://${cid}`,
    meta_hash: anchorHash,
  });

  it('discovery reads an ipfs anchor through the dedicated gateway first, with the token', async () => {
    const calls: Call[] = [];
    let n = 0;
    await syncGovernanceActions({
      koios: fakeKoios([ipfsProposal('3c', 'QmGovDiscovery')]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_002_000_000,
      rand: () => `gw${n++}`,
      fetchImpl: recordingFetch(calls, json),
      gateway,
    });
    expect(calls).toEqual([{ url: 'https://dedicated.mypinata.cloud/ipfs/QmGovDiscovery', token: 'tok-gov' }]);
    const row = await env.DB.prepare('SELECT anchor_status, anchor_url FROM governance_actions WHERE id = ?')
      .bind(`${'3c'.repeat(32)}#0`)
      .first<{ anchor_status: string; anchor_url: string }>();
    // The stored row keeps the on-chain URL, never the dedicated one.
    expect(row).toEqual({ anchor_status: 'ok', anchor_url: 'ipfs://QmGovDiscovery' });
  });

  it('discovery stores rate-limited, not a content-type verdict, and defers the thread', async () => {
    // Every public gateway: 429 from the first, an html page from the next.
    const calls: Call[] = [];
    let n = 0;
    await syncGovernanceActions({
      koios: fakeKoios([ipfsProposal('3d', 'QmGovLimited')]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_002_100_000,
      rand: () => `gl${n++}`,
      fetchImpl: recordingFetch(calls, (url) =>
        url.startsWith('https://gateway.pinata.cloud/')
          ? new Response('<html>429</html>', { status: 429, headers: { 'content-type': 'text/html' } })
          : new Response('<html>page</html>', { headers: { 'content-type': 'text/html' } }),
      ),
    });
    expect(calls.every((c) => c.token === null)).toBe(true);
    const row = await env.DB.prepare('SELECT anchor_status, topic_id FROM governance_actions WHERE id = ?')
      .bind(`${'3d'.repeat(32)}#0`)
      .first<{ anchor_status: string; topic_id: string | null }>();
    expect(row!.anchor_status).toBe('rate-limited');
    // A rate limit is a transport miss: the thread waits for a readable title.
    expect(row!.topic_id).toBeNull();
  });

  it('deferred topics and the metadata backfill pass the gateway through', async () => {
    let n = 0;
    await syncGovernanceActions({
      koios: fakeKoios([ipfsProposal('3e', 'QmGovDeferred')]),
      db: env.DB,
      network: 'preprod',
      now: 1_700_002_200_000,
      rand: () => `gd${n++}`,
      fetchImpl: async () => new Response('slow down', { status: 429 }),
    });

    const deferredCalls: Call[] = [];
    const r = await createDeferredGovTopics({
      db: env.DB,
      network: 'preprod',
      now: 1_700_002_300_000,
      rand: () => `gd${n++}`,
      fetchImpl: recordingFetch(deferredCalls, (url) =>
        url.startsWith('https://dedicated.') ? new Response('slow down', { status: 429 }) : json(),
      ),
      gateway,
      limit: 10,
    });
    expect(r).toMatchObject({ created: 1 });
    expect(deferredCalls[0]).toEqual({ url: 'https://dedicated.mypinata.cloud/ipfs/QmGovDeferred', token: 'tok-gov' });
    expect(deferredCalls.slice(1).every((c) => c.token === null)).toBe(true);

    await env.DB.prepare('UPDATE governance_actions SET meta_version = 0 WHERE id = ?')
      .bind(`${'3e'.repeat(32)}#0`)
      .run();
    const backfillCalls: Call[] = [];
    await backfillActionMetadata({
      db: env.DB,
      network: 'preprod',
      now: 1_700_002_400_000,
      fetchImpl: recordingFetch(backfillCalls, json),
      gateway,
      limit: 10,
    });
    expect(backfillCalls).toEqual([{ url: 'https://dedicated.mypinata.cloud/ipfs/QmGovDeferred', token: 'tok-gov' }]);
  });
});
