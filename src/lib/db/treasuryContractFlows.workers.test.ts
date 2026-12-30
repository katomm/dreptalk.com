import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { ADDRESS, C1, C2, DEFI, snap } from '../treasury/fixtures/flows.js';
import { getContractFlow, lastFlowAttempt, listFlowAddresses, markFlowAttempts, saveFlowError, saveFlowSnapshot } from './treasuryContractFlows.js';

const row = (id: string) => ({ stakeAddress: ADDRESS[id], instance: id });
const errorOf = (id: string) => env.DB.prepare('SELECT last_error FROM treasury_contract_flows WHERE stake_address = ?').bind(ADDRESS[id]).first<string | null>('last_error');

describe('treasury contract flows storage', () => {
  it('keeps the snapshot and its date through later attempts and errors', async () => {
    expect(await lastFlowAttempt(env.DB)).toBeNull();
    await markFlowAttempts(env.DB, [row(C2)], 1000);
    expect(await getContractFlow(env.DB, ADDRESS[C2])).toBeNull();
    await saveFlowSnapshot(env.DB, ADDRESS[C2], snap(C2), 1000);
    await markFlowAttempts(env.DB, [row(C2), row(C1)], 2000);
    await saveFlowError(env.DB, [ADDRESS[C2], ADDRESS[C1]], 'x'.repeat(500));
    expect(await lastFlowAttempt(env.DB)).toBe(2000);
    expect(await getContractFlow(env.DB, ADDRESS[C2])).toEqual({ snapshot: snap(C2), verifiedAt: 1000 });
    expect(await errorOf(C1)).toHaveLength(300);
    await markFlowAttempts(env.DB, [row(C1)], 3000);
    expect(await errorOf(C1)).toBeNull();
  });

  it('lists only addresses with a readable snapshot', async () => {
    await markFlowAttempts(env.DB, [row(C1), row(C2), row(DEFI), { stakeAddress: 'other', instance: 'x' }], 1000);
    await saveFlowSnapshot(env.DB, ADDRESS[DEFI], snap(DEFI), 1000);
    const set = (id: string, json: string) => env.DB.prepare('UPDATE treasury_contract_flows SET snapshot = ?, verified_at = 1 WHERE stake_address = ?').bind(json, ADDRESS[id]).run();
    await set(C1, '{broken');
    await set(C2, '{"version":2}');
    expect(await listFlowAddresses(env.DB)).toEqual(new Set([ADDRESS[DEFI]]));
    expect(await getContractFlow(env.DB, ADDRESS[C1])).toBeNull();
    expect(await getContractFlow(env.DB, ADDRESS[C2])).toBeNull();
  });
});
