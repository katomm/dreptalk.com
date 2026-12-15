// The composer's vote reply mode, run in workerd against the real miniflare D1
// with migrations applied: only the action's team gets it, and only for a vote
// the Votes tab would offer "Reply to this vote" on.
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { createTopic } from '../db/forum.js';
import { buildInsertGovernanceAction, getGovernanceActionByTopicId, type GovernanceAction } from '../db/governance.js';
import { createVoteReply } from '../db/voteReplies.js';
import { loadComposerVoteReply } from './voteReplyAccess.js';

const db = () => env.DB;
const NOW = 1_750_000_000_000;
const PROPOSER_STAKE = 'stake_test1composerproposer';

let seq = 0;

async function seedThread(): Promise<{ topic: { id: string; slug: string; locked: boolean }; ga: GovernanceAction; drepId: string }> {
  const s = seq++;
  const { topic } = await createTopic(db(), {
    categorySlug: 'governance-actions', authorId: 'gov-sync', title: `Composer vote ${s}`, bodyMd: 'x', bodyHtml: '<p>x</p>',
    source: 'governance', now: NOW, rand: `cv${s}`,
  });
  const actionId = `${'cd'.repeat(31)}${String(s).padStart(2, '0')}#0`;
  await buildInsertGovernanceAction(db(), {
    id: actionId, proposalId: null, type: 'InfoAction', title: 'Composer action', abstract: null, rationaleHtml: null,
    authors: null, references: null, anchorUrl: null, anchorHash: null, anchorStatus: 'no-anchor',
    returnAddress: PROPOSER_STAKE, deposit: null, submittedEpoch: 1, submittedAt: null, expiryEpoch: null,
    enactedEpoch: null, onchainPayload: null, metaVersion: 1, topicId: topic.id, now: NOW,
  }).run();
  const drepId = `drep1composer${s}`;
  await db()
    .prepare(
      `INSERT INTO dreps (drep_id, status, active, last_synced_at, created_at, slug, name)
       VALUES (?1, 'registered', 1, 0, 0, ?2, 'Composer Voter')`,
    )
    .bind(drepId, `composer-voter-${s}`)
    .run();
  await db()
    .prepare(
      `INSERT INTO drep_votes (ga_id, voter_role, voter_id, voter_hex, vote, synced_at, meta_hash, local_status, block_time)
       VALUES (?1, 'DRep', ?2, NULL, 'No', 1, 'cafe', NULL, 1)`,
    )
    .bind(actionId, drepId)
    .run();
  await db()
    .prepare(
      `INSERT INTO action_rationale (ga_id, voter_id, body_html, source, anchor_url, status, created_at, fetched_at)
       VALUES (?1, ?2, '<p>Too vague.</p>', 'onchain', 'https://example.org/r.json', 'ok', 1, 1)`,
    )
    .bind(actionId, drepId)
    .run();
  const ga = await getGovernanceActionByTopicId(db(), topic.id);
  if (!ga) throw new Error('seeded action not found');
  return { topic: { id: topic.id, slug: topic.slug, locked: false }, ga, drepId };
}

async function seedProposer(id: string) {
  await db()
    .prepare(
      `INSERT INTO users (id, stake_addr, is_drep, is_proposer, is_spo, is_cc, role, status, created_at, last_verified_at)
       VALUES (?1, ?2, 0, 1, 0, 0, 'member', 'active', 100, 100)`,
    )
    .bind(id, PROPOSER_STAKE)
    .run();
  return { id, roles: ['proposer'] };
}

describe('loadComposerVoteReply', () => {
  it('opens vote mode for the proposer on a replyable vote', async () => {
    const { topic, ga, drepId } = await seedThread();
    const proposer = await seedProposer('cv-proposer-1');
    const mode = await loadComposerVoteReply(db(), proposer, ga, topic, { role: 'drep', key: drepId });
    expect(mode).toEqual({
      role: 'drep', key: drepId, name: 'Composer Voter', used: 0, bodyHtml: '<p>Too vague.</p>',
      readHref: expect.stringContaining(`/vote/${topic.slug}/`),
    });
  });

  it('gives everyone else the ordinary composer', async () => {
    const { topic, ga, drepId } = await seedThread();
    const writer = { id: 'cv-writer', roles: ['drep'] };
    expect(await loadComposerVoteReply(db(), writer, ga, topic, { role: 'drep', key: drepId })).toBeNull();
  });

  it('falls back once the vote has a reply, on a locked topic and for an unknown vote', async () => {
    const { topic, ga, drepId } = await seedThread();
    const proposer = await seedProposer('cv-proposer-2');
    expect(await loadComposerVoteReply(db(), proposer, ga, { ...topic, locked: true }, { role: 'drep', key: drepId })).toBeNull();
    expect(await loadComposerVoteReply(db(), proposer, ga, topic, { role: 'drep', key: 'drep1nobody' })).toBeNull();
    await createVoteReply(db(), {
      topicId: topic.id, authorId: proposer.id, bodyMd: 'Thanks', bodyHtml: '<p>Thanks</p>', now: NOW + 1,
      proposerGrantId: null, ref: { role: 'drep', key: drepId, vote: 'No', hash: 'cafe' },
    });
    expect(await loadComposerVoteReply(db(), proposer, ga, topic, { role: 'drep', key: drepId })).toBeNull();
  });
});
