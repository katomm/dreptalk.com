// Workers-runtime tests for handleTrack -- the testable core behind
// POST /api/delegation/track (starts opt-in delegation tracking for the
// authenticated account). Runs in real workerd via
// @cloudflare/vitest-plugin against the real D1 binding, with an
// injected fake Koios client (same pattern as refresh.workers.test.ts).
import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { handleTrack } from './track.js';
import { getFollow } from '../db/delegatorFollows.js';
import { stakeAddressFromRewardAddressHex, drepIdFromKeyHash } from '../cardano/identity.js';

const VALID_DREP_A = 'drep1ygqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq7vlc9n';
const OTHER_DREP_B = drepIdFromKeyHash(new Uint8Array(28).fill(0x42));
const acct = (stake: string, drep: string | null) => ({
  stake_address: stake,
  status: 'registered',
  delegated_pool: null,
  delegated_drep: drep,
  total_balance: '1',
});

async function insertUser(id: string, stakeAddr: string | null) {
  await env.DB.prepare(
    `INSERT INTO users (id, stake_addr, is_drep, role, status, created_at, last_verified_at)
     VALUES (?, ?, 0, 'member', 'active', 0, 0)`,
  )
    .bind(id, stakeAddr)
    .run();
}

describe('handleTrack: account has a linked stake wallet', () => {
  it('creates a delegator_follows row and resolves it via the injected koios', async () => {
    const userId = 'writer-track-1';
    const stakeAddr = 'stake_test1rtrack1';
    await insertUser(userId, stakeAddr);
    const koios = { accountInfo: async () => acct(stakeAddr, VALID_DREP_A), accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };

    const result = await handleTrack({ db: env.DB, koios, userId, now: 1_700_000_000 });

    expect(result.status).toBe(200);
    expect((result.json as { ok: boolean }).ok).toBe(true);
    expect((result.json as { status: string }).status).toBe('resolved');
    expect((result.json as { drepId: string | null }).drepId).toBe(VALID_DREP_A);

    const row = await getFollow(env.DB, userId);
    expect(row).not.toBeNull();
    expect(row?.stake_addr).toBe(stakeAddr);
    expect(row?.resolution_status).toBe('resolved');
  });

  it('stays pending when the injected koios throws (fail-soft, still 200)', async () => {
    const userId = 'writer-track-2';
    const stakeAddr = 'stake_test1rtrack2';
    await insertUser(userId, stakeAddr);
    const koios = { accountInfo: async () => { throw new Error('down'); }, accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };

    const result = await handleTrack({ db: env.DB, koios, userId, now: 1_700_000_000 });

    expect(result.status).toBe(200);
    expect((result.json as { ok: boolean }).ok).toBe(true);
    expect((result.json as { status: string }).status).toBe('pending');

    const row = await getFollow(env.DB, userId);
    expect(row?.resolution_status).toBe('pending');
    expect(row?.refresh_error_at).toBe(1_700_000_000);
  });

  it('is idempotent: calling track twice for the same account does not error', async () => {
    const userId = 'writer-track-3';
    const stakeAddr = 'stake_test1rtrack3';
    await insertUser(userId, stakeAddr);
    const koios = { accountInfo: async () => acct(stakeAddr, null), accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };

    const first = await handleTrack({ db: env.DB, koios, userId, now: 1_700_000_000 });
    const second = await handleTrack({ db: env.DB, koios, userId, now: 1_700_000_100 });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const row = await getFollow(env.DB, userId);
    expect(row?.delegation_type).toBe('none');
  });
});

describe('handleTrack: account has no stake wallet linked', () => {
  it('returns 400 without creating a delegator_follows row', async () => {
    const userId = 'writer-track-no-stake';
    await insertUser(userId, null);
    const koios = { accountInfo: async () => null, accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };

    const result = await handleTrack({ db: env.DB, koios, userId, now: 1_700_000_000 });

    expect(result.status).toBe(400);
    expect((result.json as { ok: boolean; error: string }).ok).toBe(false);
    expect((result.json as { error: string }).error).toBe('no stake wallet linked');

    const row = await getFollow(env.DB, userId);
    expect(row).toBeNull();
  });
});

describe('handleTrack: unknown user id', () => {
  it('returns 400 (treated the same as no stake wallet linked)', async () => {
    const koios = { accountInfo: async () => null, accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };
    const result = await handleTrack({ db: env.DB, koios, userId: 'ghost-user', now: 1_700_000_000 });
    expect(result.status).toBe(400);
  });
});

// The reward address a CIP-30 wallet hands the delegation dialog, as hex.
function rewardHexFor(fill: number): string {
  const payload = new Uint8Array(29);
  payload[0] = 0xe0; // preprod key credential
  payload.set(new Uint8Array(28).fill(fill), 1);
  return [...payload].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('handleTrack: expectation from the delegation dialog', () => {
  it('records an expectation when the reward address belongs to the session account', async () => {
    const userId = 'track-expect-1';
    const rewardHex = rewardHexFor(0x21);
    const stakeAddr = stakeAddressFromRewardAddressHex(rewardHex, 'preprod') as string;
    await insertUser(userId, stakeAddr);
    const koios = { accountInfo: async () => acct(stakeAddr, VALID_DREP_A), accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };

    const result = await handleTrack({
      db: env.DB, koios, userId, now: 1_700_000_000, network: 'preprod',
      expected: { drepId: OTHER_DREP_B, txHash: 'e'.repeat(64), rewardAddressHex: rewardHex },
    });

    expect(result.status).toBe(200);
    expect((result.json as { expectation: string }).expectation).toBe('recorded');
    const row = await getFollow(env.DB, userId);
    expect(row?.expected_drep_id).toBe(OTHER_DREP_B);
    expect(row?.expected_tx).toBe('e'.repeat(64));
  });

  it('records nothing when the wallet is not the account stake wallet', async () => {
    const userId = 'track-expect-2';
    const ownStake = stakeAddressFromRewardAddressHex(rewardHexFor(0x31), 'preprod') as string;
    await insertUser(userId, ownStake);
    const koios = { accountInfo: async () => acct(ownStake, VALID_DREP_A), accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };

    const result = await handleTrack({
      db: env.DB, koios, userId, now: 1_700_000_000, network: 'preprod',
      expected: { drepId: OTHER_DREP_B, txHash: null, rewardAddressHex: rewardHexFor(0x41) },
    });

    expect(result.status).toBe(200);
    expect((result.json as { expectation: string }).expectation).toBe('wallet_mismatch');
    const row = await getFollow(env.DB, userId);
    expect(row?.expected_drep_id).toBeNull();
    // The ordinary tracking of the account's own delegation still ran.
    expect(row?.resolution_status).toBe('resolved');
  });

  it('reports no expectation when the dialog sent none', async () => {
    const userId = 'track-expect-3';
    const stakeAddr = 'stake_test1rtrackexp3';
    await insertUser(userId, stakeAddr);
    const koios = { accountInfo: async () => acct(stakeAddr, VALID_DREP_A), accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };

    const result = await handleTrack({ db: env.DB, koios, userId, now: 1_700_000_000, network: 'preprod' });

    expect((result.json as { expectation: string }).expectation).toBe('none');
  });
});

// A delegation to one of the predefined options, made through the dialog,
// must not come back as a "your delegation changed" notification. The
// expectation travels under the raw Koios id, and the follow row resolves to
// the option's delegation_type with no drep_id.
describe('handleTrack: expectation for a predefined option', () => {
  async function changeNotifications(userId: string): Promise<number> {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM notifications WHERE recipient_id = ? AND type = 'delegation_changed'",
    ).bind(userId).first<{ n: number }>();
    return row?.n ?? 0;
  }

  async function switchTo(userId: string, seed: number, target: string, expected: boolean) {
    const rewardHex = rewardHexFor(seed);
    const stakeAddr = stakeAddressFromRewardAddressHex(rewardHex, 'preprod') as string;
    await insertUser(userId, stakeAddr);
    const base = { accountInfoBatch: async () => [], accountUpdateHistoryBatch: async () => [] };
    // Baseline: the account follows a regular DRep.
    await handleTrack({
      db: env.DB, koios: { ...base, accountInfo: async () => acct(stakeAddr, VALID_DREP_A) },
      userId, now: 1_700_000_000, network: 'preprod',
    });
    // Later the chain reports the option, and the dialog may have announced it.
    const result = await handleTrack({
      db: env.DB, koios: { ...base, accountInfo: async () => acct(stakeAddr, target) },
      userId, now: 1_700_000_600, network: 'preprod',
      ...(expected ? { expected: { drepId: target, txHash: 'f'.repeat(64), rewardAddressHex: rewardHex } } : {}),
    });
    return result;
  }

  for (const [target, type] of [['drep_always_abstain', 'abstain'], ['drep_always_no_confidence', 'no_confidence']] as const) {
    it(`records ${target} and sends no change notification for it`, async () => {
      const userId = `track-opt-${type}`;
      const result = await switchTo(userId, type === 'abstain' ? 0x51 : 0x52, target, true);

      expect((result.json as { expectation: string }).expectation).toBe('recorded');
      const row = await getFollow(env.DB, userId);
      expect(row?.expected_drep_id).toBe(target);
      expect(row?.delegation_type).toBe(type);
      expect(row?.drep_id).toBeNull();
      expect(await changeNotifications(userId)).toBe(0);
    });
  }

  it('still notifies when the same switch happens without an expectation', async () => {
    const userId = 'track-opt-control';
    await switchTo(userId, 0x53, 'drep_always_abstain', false);
    expect(await changeNotifications(userId)).toBe(1);
  });
});
