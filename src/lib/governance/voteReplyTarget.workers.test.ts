// Vote reply targets, run in workerd against the real miniflare D1 with
// migrations applied.
import { beforeEach, describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { getAllGovernanceActions, type GovernanceAction } from '../db/governance.js';
import { getUserByCcColdHex } from '../db/users.js';
import { ccColdBech32 } from './committeeUpdate.js';
import { findVoterUser, getVoteReplyTarget, getVoteReplyTargets, isReplyable } from './voteReplyTarget.js';
import { voteStatementPath } from './voteStatement.js';

const db = () => env.DB;

const GA = 'aa11#0';
const SLUG = 'vote-reply-target-action';
// The action expired at epoch 700, so the committee boundary that judges it is 700.
const BOUNDARY = 700;

// 28-byte cold credentials, the shape ccColdBech32 accepts.
const COLD_ROTATED = '11'.repeat(28);
const COLD_ENDED = '22'.repeat(28);
const HOT_OLD = 'a1'.repeat(28);
const HOT_NEW = 'a2'.repeat(28);
const HOT_ENDED = 'a3'.repeat(28);

async function seedAction(): Promise<GovernanceAction> {
  await db()
    .prepare(
      `INSERT INTO governance_actions (id, type, anchor_status, status, title, expiry_epoch, created_at, last_synced_at)
       VALUES (?, 'InfoAction', 'no-anchor', 'expired', 'Vote reply target', ?, 1, 1)`,
    )
    .bind(GA, BOUNDARY)
    .run();
  const ga = (await getAllGovernanceActions(db())).find((a) => a.id === GA);
  if (!ga) throw new Error('seeded action not found');
  return ga;
}

async function seedVote(v: {
  role: 'DRep' | 'SPO' | 'ConstitutionalCommittee';
  voterId: string;
  voterHex?: string | null;
  vote: string;
  metaHash?: string | null;
  localStatus?: string | null;
  blockTime?: number | null;
}) {
  await db()
    .prepare(
      `INSERT INTO drep_votes (ga_id, voter_role, voter_id, voter_hex, vote, synced_at, meta_hash, local_status, block_time)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .bind(GA, v.role, v.voterId, v.voterHex ?? null, v.vote, v.metaHash ?? null, v.localStatus ?? null, v.blockTime ?? 1)
    .run();
}

async function seedRationale(voterId: string, bodyHtml: string) {
  await db()
    .prepare(
      `INSERT INTO action_rationale (ga_id, voter_id, body_html, source, anchor_url, status, created_at, fetched_at)
       VALUES (?, ?, ?, 'onchain', 'https://example.org/r.json', 'ok', 1, 1)`,
    )
    .bind(GA, voterId, bodyHtml)
    .run();
}

async function seedCommittee() {
  await db().prepare('DELETE FROM committee_member').run();
  await db().prepare('DELETE FROM committee_hot_key').run();
  await db()
    .prepare(
      `INSERT INTO committee_member (cold_key_hex, version_from, version_to, term_expiration, authorized_from, resigned_at)
       VALUES (?, 600, NULL, 800, 600, NULL), (?, 600, NULL, 650, 600, NULL)`,
    )
    .bind(COLD_ROTATED, COLD_ENDED)
    .run();
  await db()
    .prepare('INSERT INTO committee_hot_key (hot_key_hex, cold_key_hex) VALUES (?, ?), (?, ?), (?, ?)')
    .bind(HOT_OLD, COLD_ROTATED, HOT_NEW, COLD_ROTATED, HOT_ENDED, COLD_ENDED)
    .run();
  await db()
    .prepare(
      `INSERT INTO cc_member_name (hot_key_hex, name, source_ga_id, source_block_time, updated_at)
       VALUES (?, 'Rotated Seat', NULL, 10, 10)`,
    )
    .bind(HOT_NEW)
    .run();
}

describe('getVoteReplyTargets', () => {
  let ga: GovernanceAction;
  beforeEach(async () => {
    await seedCommittee();
    ga = await seedAction();
  });

  it('finds a DRep vote with its rationale and anchor hash', async () => {
    await db()
      .prepare(
        `INSERT INTO dreps (drep_id, status, active, last_synced_at, created_at, slug, name)
         VALUES ('drep1named', 'registered', 1, 0, 0, 'named-drep', 'Named DRep')`,
      )
      .run();
    await seedVote({ role: 'DRep', voterId: 'drep1named', vote: 'Yes', metaHash: 'feed' });
    await seedRationale('drep1named', '<p>Because.</p>');

    const t = await getVoteReplyTarget(db(), ga, SLUG, { role: 'drep', key: 'drep1named' });
    expect(t).toEqual({
      role: 'drep',
      key: 'drep1named',
      voterId: 'drep1named',
      displayName: 'Named DRep',
      vote: 'Yes',
      metaHash: 'feed',
      bodyHtml: '<p>Because.</p>',
      confirmed: true,
      counted: true,
      readHref: voteStatementPath('drep', 'named-drep', SLUG),
    });
    expect(isReplyable(t!)).toBe(true);
  });

  it('names a DRep without an account the way the Votes tab does', async () => {
    const id = 'drep1noaccountnoprofilexxxxxxxxxxxxxxxxxxxx';
    await seedVote({ role: 'DRep', voterId: id, vote: 'No' });
    await seedRationale(id, '<p>No.</p>');
    const t = await getVoteReplyTarget(db(), ga, SLUG, { role: 'drep', key: id });
    // voterDescriptor's fallback for an unknown DRep: the truncated id.
    expect(t?.displayName).toBe(`${id.slice(0, 16)}...`);
    expect(t?.readHref).toBe(voteStatementPath('drep', id, SLUG));
  });

  it('returns a pending vote as unconfirmed and not replyable', async () => {
    await seedVote({ role: 'DRep', voterId: 'drep1pending', vote: 'yes', localStatus: 'pending', blockTime: null });
    await seedRationale('drep1pending', '<p>Soon.</p>');
    const t = await getVoteReplyTarget(db(), ga, SLUG, { role: 'drep', key: 'drep1pending' });
    expect(t?.confirmed).toBe(false);
    expect(isReplyable(t!)).toBe(false);
  });

  it('returns a vote without a rationale body with bodyHtml null', async () => {
    await seedVote({ role: 'DRep', voterId: 'drep1silent', vote: 'Abstain' });
    const t = await getVoteReplyTarget(db(), ga, SLUG, { role: 'drep', key: 'drep1silent' });
    expect(t).not.toBeNull();
    expect(t?.bodyHtml).toBeNull();
    expect(isReplyable(t!)).toBe(false);
  });

  it('treats an empty rationale body as no rationale, like the Votes tab', async () => {
    await seedVote({ role: 'DRep', voterId: 'drep1empty', vote: 'Yes' });
    await seedRationale('drep1empty', '');
    const t = await getVoteReplyTarget(db(), ga, SLUG, { role: 'drep', key: 'drep1empty' });
    expect(t?.bodyHtml).toBeNull();
    expect(isReplyable(t!)).toBe(false);
  });

  it('omits a vote that does not exist, a failed vote and a role mismatch', async () => {
    await seedVote({ role: 'DRep', voterId: 'drep1failed', vote: 'Yes', localStatus: 'failed' });
    await seedVote({ role: 'SPO', voterId: 'pool1spo', vote: 'Yes' });
    const map = await getVoteReplyTargets(db(), ga, SLUG, [
      { role: 'drep', key: 'drep1missing' },
      { role: 'drep', key: 'drep1failed' },
      { role: 'drep', key: 'pool1spo' },
    ]);
    expect(map.size).toBe(0);
  });

  it('finds an SPO vote under its pool id with the pool name', async () => {
    await db().prepare("INSERT INTO pools (pool_id, ticker, name, slug) VALUES ('pool1spo', 'SPO', 'Some Pool', 'spo')").run();
    await seedVote({ role: 'SPO', voterId: 'pool1spo', vote: 'No', metaHash: 'beef' });
    await seedRationale('pool1spo', '<p>Pool view.</p>');
    const map = await getVoteReplyTargets(db(), ga, SLUG, [{ role: 'spo', key: 'pool1spo' }]);
    const t = map.get('spo:pool1spo');
    expect(t?.displayName).toBe('Some Pool');
    expect(t?.readHref).toBe(voteStatementPath('spo', 'spo', SLUG));
    expect(t?.counted).toBe(true);
    expect(isReplyable(t!)).toBe(true);
  });

  it('resolves a rotated CC hot key to the winning ballot under the cold key', async () => {
    await seedVote({ role: 'ConstitutionalCommittee', voterId: 'cc_hot1old', voterHex: HOT_OLD, vote: 'No', blockTime: 100 });
    await seedVote({ role: 'ConstitutionalCommittee', voterId: 'cc_hot1new', voterHex: HOT_NEW, vote: 'Yes', blockTime: 200, metaHash: 'cafe' });
    await seedRationale('cc_hot1old', '<p>Old.</p>');
    await seedRationale('cc_hot1new', '<p>New.</p>');

    const map = await getVoteReplyTargets(db(), ga, SLUG, [{ role: 'cc', key: COLD_ROTATED }]);
    const t = map.get(`cc:${COLD_ROTATED}`);
    expect(t).toEqual({
      role: 'cc',
      key: COLD_ROTATED,
      voterId: 'cc_hot1new',
      displayName: 'Rotated Seat',
      vote: 'Yes',
      metaHash: 'cafe',
      bodyHtml: '<p>New.</p>',
      confirmed: true,
      counted: true,
      readHref: `/t/${SLUG}/?tab=positions&role=cc#voter-cc_hot1new`,
    });
    expect(isReplyable(t!)).toBe(true);
    // A hot key is never a CC vote key.
    const byHot = await getVoteReplyTargets(db(), ga, SLUG, [{ role: 'cc', key: HOT_NEW }]);
    expect(byHot.size).toBe(0);
  });

  it('returns a CC ballot from the Not counted list with counted false', async () => {
    await seedVote({ role: 'ConstitutionalCommittee', voterId: 'cc_hot1ended', voterHex: HOT_ENDED, vote: 'No', blockTime: 150 });
    await seedRationale('cc_hot1ended', '<p>Ended.</p>');
    const t = await getVoteReplyTarget(db(), ga, SLUG, { role: 'cc', key: COLD_ENDED });
    expect(t?.counted).toBe(false);
    expect(t?.bodyHtml).toBe('<p>Ended.</p>');
    expect(t?.displayName).toBe(`${HOT_ENDED.slice(0, 8)}…${HOT_ENDED.slice(-4)}`);
    expect(isReplyable(t!)).toBe(false);
  });
});

describe('voter user lookup', () => {
  it('getUserByCcColdHex finds a user stored with the cc_cold1 key form', async () => {
    const cold = '33'.repeat(28);
    const bech = ccColdBech32(cold, false)!;
    expect(bech.startsWith('cc_cold1')).toBe(true);
    await db()
      .prepare("INSERT INTO users (id, cc_cred, is_cc, created_at, last_verified_at) VALUES ('user-cc', ?, 1, 0, 0)")
      .bind(bech)
      .run();
    expect((await getUserByCcColdHex(db(), cold))?.id).toBe('user-cc');
    expect((await findVoterUser(db(), 'cc', cold))?.id).toBe('user-cc');
    expect(await getUserByCcColdHex(db(), '44'.repeat(28))).toBeNull();
  });

  it('getUserByCcColdHex also matches the script credential form', async () => {
    const cold = '55'.repeat(28);
    await db()
      .prepare("INSERT INTO users (id, cc_cred, is_cc, created_at, last_verified_at) VALUES ('user-cc-script', ?, 1, 0, 0)")
      .bind(ccColdBech32(cold, true))
      .run();
    expect((await getUserByCcColdHex(db(), cold))?.id).toBe('user-cc-script');
  });

  it('findVoterUser dispatches DRep and SPO keys', async () => {
    await db()
      .prepare(
        "INSERT INTO users (id, drep_id, created_at, last_verified_at) VALUES ('user-drep', 'drep1user', 0, 0), ('user-spo', NULL, 0, 0)",
      )
      .run();
    await db().prepare("UPDATE users SET pool_id = 'pool1user' WHERE id = 'user-spo'").run();
    expect((await findVoterUser(db(), 'drep', 'drep1user'))?.id).toBe('user-drep');
    expect((await findVoterUser(db(), 'spo', 'pool1user'))?.id).toBe('user-spo');
    expect(await findVoterUser(db(), 'drep', 'drep1nobody')).toBeNull();
  });
});
