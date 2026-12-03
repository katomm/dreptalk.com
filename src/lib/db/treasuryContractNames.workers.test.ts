import { describe, it, expect } from 'vitest';
import { env } from 'cloudflare:test';
import { deferContractName, listContractNames, nextContractNameAddress, saveContractName } from './treasuryContractNames.js';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const named = { status: 'named', instance: 'i'.repeat(56), label: 'Hlabs Treasury', publishTx: 't'.repeat(64) } as const;
const none = { status: 'none', instance: null, reason: 'no-candidate' } as const;

describe('treasury contract names', () => {
  it('picks an address without a row first', async () => {
    await saveContractName(env.DB, 'a', none, NOW - 40 * DAY);
    expect(await nextContractNameAddress(env.DB, ['a', 'b'], NOW)).toBe('b');
  });

  it('picks a deferred row after one day, before due none rows', async () => {
    await saveContractName(env.DB, 'a', none, NOW - 40 * DAY);
    await deferContractName(env.DB, 'b', NOW - 2 * DAY);
    expect(await nextContractNameAddress(env.DB, ['a', 'b'], NOW)).toBe('b');
    await deferContractName(env.DB, 'b', NOW - DAY / 2);
    expect(await nextContractNameAddress(env.DB, ['a', 'b'], NOW)).toBe('a');
  });

  it('rechecks a none row only after 30 days', async () => {
    await saveContractName(env.DB, 'a', none, NOW - 29 * DAY);
    expect(await nextContractNameAddress(env.DB, ['a'], NOW)).toBeNull();
    expect(await nextContractNameAddress(env.DB, ['a'], NOW + 2 * DAY)).toBe('a');
  });

  it('picks the oldest of two due none rows', async () => {
    await saveContractName(env.DB, 'a', none, NOW - 31 * DAY);
    await saveContractName(env.DB, 'b', none, NOW - 50 * DAY);
    expect(await nextContractNameAddress(env.DB, ['a', 'b'], NOW)).toBe('b');
  });

  it('never picks a named row and never overwrites it', async () => {
    await saveContractName(env.DB, 'a', named, NOW - 400 * DAY);
    expect(await nextContractNameAddress(env.DB, ['a'], NOW)).toBeNull();
    await saveContractName(env.DB, 'a', none, NOW);
    await deferContractName(env.DB, 'a', NOW);
    expect((await listContractNames(env.DB)).get('a')).toMatchObject({ status: 'named', label: 'Hlabs Treasury' });
  });

  it('advances checked_at on an unchanged none and lists names', async () => {
    await saveContractName(env.DB, 'a', none, NOW - 40 * DAY);
    await saveContractName(env.DB, 'a', none, NOW);
    await saveContractName(env.DB, 'b', named, NOW);
    const all = await listContractNames(env.DB);
    expect(all.get('a')).toMatchObject({ status: 'none', checkedAt: NOW, label: null });
    expect(all.get('b')).toEqual({ stakeAddress: 'b', status: 'named', instance: named.instance, label: named.label, publishTx: named.publishTx, checkedAt: NOW });
  });
});
