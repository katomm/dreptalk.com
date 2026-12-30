import { describe, it, expect } from 'vitest';
import { resolveNetwork } from '../config/network.js';
import type { StoredContractName } from '../db/treasuryContractNames.js';
import type { TreasuryActionRow } from './recipients.js';
import { buildRecipientsPage, proposersLine, recipientsCsv } from './recipientsPage.js';
import { runwayResultText } from './runwayText.js';
import type { EpochBalance } from './runway.js';

const cfg = resolveNetwork('mainnet');
const pay = (...e: [string, number][]) =>
  JSON.stringify({ tag: 'TreasuryWithdrawals', contents: [e.map(([h, l]) => [{ credential: { scriptHash: h } }, l]), null] });
let n = 0;
const row = (status: string, payload: string, over: Partial<TreasuryActionRow> = {}): TreasuryActionRow => ({
  id: `p${n++}#0`,
  title: 'T',
  status,
  returnAddress: null,
  submittedEpoch: 600,
  submittedAt: null,
  enactedEpoch: status === 'enacted' ? 650 : null,
  slug: null,
  payload,
  ...over,
});

function balances(from: number, to: number): EpochBalance[] {
  const out: EpochBalance[] = [];
  let R = 6_000_000_000_000_000n;
  let T = 1_500_000_000_000_000n;
  for (let e = from; e <= to; e++) {
    out.push({ epoch: e, treasury: T, reserves: R });
    T += (R * 5n) / 10_000n;
    R -= R / 1000n;
  }
  return out;
}

const A = 'a'.repeat(56);
const B = 'b'.repeat(56);
const now = Date.UTC(2026, 10, 28) / 1000;

describe('buildRecipientsPage', () => {
  it('keeps every total on the same grouped rows', () => {
    const d = buildRecipientsPage({
      rows: [row('enacted', pay([A, 7_000_000], [B, 3_000_000])), row('expired', pay([A, 5]))],
      balances: balances(500, 670),
      currentEpoch: 671,
      cfg,
      nowSec: now,
      labels: [],
    });
    expect(d.totalPaid).toBe(10_000_000n);
    expect(d.paidAddressCount).toBe(2);
    expect(d.requestedOnlyCount).toBe(0);
    expect(d.paidLast12).toBe(10_000_000n);
    expect(d.segments.map((s) => s.lovelace)).toEqual([7_000_000n, 3_000_000n]);
    expect(d.runway?.presets[0].lovelacePerYear).toBe(d.paidLast12);
    expect(d.runway?.inputs.lastClosedEpoch).toBe(670);
  });

  it('ends the treasury tile and history at the last closed epoch', () => {
    const bal = [...balances(500, 670), { epoch: 671, treasury: 1n, reserves: 1n }];
    const d = buildRecipientsPage({ rows: [], balances: bal, currentEpoch: 671, cfg, nowSec: now, labels: [] });
    expect(d.treasuryEpoch).toBe(670);
    expect(d.runway?.history.at(-1)?.epoch).toBe(670);
    expect(d.treasury).toBe(d.runway?.inputs.treasury);
  });

  it('counts paid and only-requested addresses apart', () => {
    const rows = [row('enacted', pay([A, 5])), row('active', pay([B, 3]))];
    const d = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg, nowSec: now, labels: [] });
    expect([d.paidAddressCount, d.requestedOnlyCount]).toEqual([1, 1]);
  });

  it('shows the newest synced balance on the tile and keeps the runway at the closed epoch', () => {
    const d = buildRecipientsPage({
      rows: [], balances: balances(500, 670), currentEpoch: 671, latestTreasury: { epoch: 671, treasury: 9n }, cfg, nowSec: now, labels: [],
    });
    expect([d.treasury, d.treasuryEpoch]).toEqual([9n, 671]);
    expect(d.runway?.inputs.lastClosedEpoch).toBe(670);
  });

  it('renders a zero state without bar, chart or runway', () => {
    const d = buildRecipientsPage({ rows: [], balances: [], currentEpoch: null, cfg, nowSec: now });
    expect(d.totalPaid).toBe(0n);
    expect(d.segments).toEqual([]);
    expect(d.quarters).toEqual([]);
    expect(d.runway).toBeNull();
    expect(d.treasury).toBeNull();
  });

  it('leaves the runway out with short history', () => {
    const d = buildRecipientsPage({ rows: [], balances: balances(600, 670), currentEpoch: 671, cfg, nowSec: now });
    expect(d.runway).toBeNull();
  });

  it('counts payouts without an enactment epoch', () => {
    const d = buildRecipientsPage({ rows: [row('enacted', pay([A, 1]), { enactedEpoch: null })], balances: [], currentEpoch: null, cfg, nowSec: now });
    expect(d.undatedPayouts).toBe(1);
    expect(d.totalPaid).toBe(1n);
  });
});

describe('page copy', () => {
  it('writes the runway result with the spending rate', () => {
    expect(runwayResultText(532_000_000_000_000n, { endEpoch: 1, endYear: 2031, horizonYear: 2056, points: [] })).toBe(
      'At 532M ₳ a year the treasury is empty around 2031.',
    );
    expect(runwayResultText(50_000_000_000_000n, { endEpoch: null, endYear: null, horizonYear: 2056, points: [] })).toBe(
      'At 50M ₳ a year the treasury lasts beyond 2056.',
    );
  });

  it('lists proposers by count with a rest count', () => {
    const d = buildRecipientsPage({
      rows: [
        row('enacted', pay([A, 1]), { returnAddress: 'stake1uyvjdz9rxsfsmv44rtk75k2rqyqskrga96dgdfrqjvjjpwsefcjnp' }),
        row('enacted', pay([A, 1]), { returnAddress: 'stake1uyvjdz9rxsfsmv44rtk75k2rqyqskrga96dgdfrqjvjjpwsefcjnp' }),
        row('enacted', pay([A, 1]), { returnAddress: 'stake1u9other1' }),
      ],
      balances: [],
      currentEpoch: null,
      cfg,
      nowSec: now,
    });
    expect(proposersLine(d.summaries[0], 1)).toBe('Submitted by Intersect (2) and 1 more');
  });

  it('merges registry addresses of one proposer', () => {
    const d = buildRecipientsPage({
      rows: [
        row('enacted', pay([A, 1]), { returnAddress: 'stake1uyvjdz9rxsfsmv44rtk75k2rqyqskrga96dgdfrqjvjjpwsefcjnp' }),
        row('enacted', pay([A, 1]), { returnAddress: 'stake1uyguuqwdpexmhgjd07vax5t2ay3f7qvea49ex907g6fmvjclq6l03' }),
      ],
      balances: [],
      currentEpoch: null,
      cfg,
      nowSec: now,
    });
    expect(proposersLine(d.summaries[0])).toBe('Submitted by Intersect (2)');
  });

  it('writes one CSV row per address with lovelace amounts', () => {
    const d = buildRecipientsPage({ rows: [row('enacted', pay([A, 7_000_000]))], balances: [], currentEpoch: null, cfg, nowSec: now, labels: [] });
    const lines = recipientsCsv(d).trim().split('\n');
    expect(lines[0]).toBe('stake_address,credential_type,label,paid_lovelace,requested_not_paid_lovelace,withdrawals,first_payout,last_payout,contract_name,still_open_lovelace');
    expect(lines[1]).toMatch(/^stake17\w+,scriptHash,,7000000,0,1,\d{4}-\d{2}-\d{2},\d{4}-\d{2}-\d{2},,0$/);
  });
});

describe('findRecipient', () => {
  it('finds an address by its stake address and rejects others', async () => {
    const { findRecipient } = await import('./recipientsPage.js');
    const rows = [row('enacted', pay([A, 5]))];
    const d = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg, nowSec: now, labels: [] });
    const addr = d.summaries[0].address as string;
    expect(findRecipient(rows, cfg, addr, [])?.summary.paid).toBe(5n);
    expect(findRecipient(rows, cfg, 'stake1nonsense', [])).toBeNull();
    expect(findRecipient(rows, resolveNetwork('preprod'), addr, [])).toBeNull();
    const other = buildRecipientsPage({ rows: [row('enacted', pay([B, 1]))], balances: [], currentEpoch: null, cfg, nowSec: now }).summaries[0].address as string;
    expect(findRecipient(rows, cfg, other, [])).toBeNull();
  });
});

describe('recipientsTeaser', () => {
  it('sums the paid ada and names the largest address', async () => {
    const { recipientsTeaser } = await import('./recipientsPage.js');
    const rows = [row('enacted', pay([A, 708_000_000], [B, 292_000_000])), row('expired', pay([B, 5]))];
    const t = recipientsTeaser(rows, cfg, [{ credType: 'scriptHash', hash: A, label: 'Big contract', sourceActionId: 'x#0', sourceQuote: A }]);
    expect(t).toMatchObject({ totalPaid: 1_000_000_000n, addressCount: 2, topName: 'Big contract', topNamed: true, topPct: 70.8 });
    expect(t?.segments.map((s) => s.lovelace)).toEqual([708_000_000n, 292_000_000n]);
    expect(t?.labels.size).toBe(2);
    expect(recipientsTeaser(rows, cfg, [])?.topNamed).toBe(false);
  });

  it('leaves addresses without a payout out of the count', async () => {
    const { recipientsTeaser } = await import('./recipientsPage.js');
    expect(recipientsTeaser([row('enacted', pay([A, 5])), row('expired', pay([B, 5]))], cfg, [])?.addressCount).toBe(1);
  });

  it('returns null when nothing is paid', async () => {
    const { recipientsTeaser } = await import('./recipientsPage.js');
    expect(recipientsTeaser([row('expired', pay([A, 5]))], cfg, [])).toBeNull();
  });
});

describe('incomplete data', () => {
  it('flags enacted payouts the runway inflow cannot account for', () => {
    const d = buildRecipientsPage({
      rows: [row('enacted', pay([A, 1]), { enactedEpoch: null })],
      balances: balances(500, 670),
      currentEpoch: 671,
      cfg,
      nowSec: now,
      enactedWithoutPayload: 2,
    });
    expect(d.runway?.incompletePayouts).toBe(3);
    const clean = buildRecipientsPage({ rows: [], balances: balances(500, 670), currentEpoch: 671, cfg, nowSec: now });
    expect(clean.runway?.incompletePayouts).toBe(0);
  });

  it('ends the treasury tile before the newest stored epoch without protocol params', () => {
    const bal = [...balances(500, 670), { epoch: 671, treasury: 1n, reserves: 1n }];
    const d = buildRecipientsPage({ rows: [], balances: bal, currentEpoch: null, cfg, nowSec: now });
    expect(d.treasuryEpoch).toBe(670);
    expect(d.runway).toBeNull();
  });
});

describe('contract names', () => {
  const contract = (stakeAddress: string, label = 'Hlabs Treasury') => ({
    stakeAddress,
    status: 'named' as const,
    instance: 'i'.repeat(56),
    label,
    publishTx: 'p'.repeat(64),
    checkedAt: 0,
  });

  it('prefers the proposal label, then the contract name, then the address', async () => {
    const { displayName } = await import('./recipientsPage.js');
    const d = buildRecipientsPage({ rows: [row('enacted', pay([A, 1]))], balances: [], currentEpoch: null, cfg, nowSec: now, labels: [] });
    const s = d.summaries[0];
    const addr = s.address as string;
    expect(displayName(s, null, undefined)).toMatchObject({ source: 'address', text: `${addr.slice(0, 12)}…${addr.slice(-6)}` });
    expect(displayName(s, null, contract(addr))).toMatchObject({ source: 'contract', text: 'Hlabs Treasury', publishTx: 'p'.repeat(64) });
    expect(displayName(s, { kind: 'proposal', label: 'From text', sourceActionId: 'x' }, contract(addr))).toMatchObject({
      source: 'proposal',
      text: 'From text',
      contractName: 'Hlabs Treasury',
    });
    expect(displayName(s, { kind: 'proposer', name: 'Cardano Foundation' }, undefined).source).toBe('address');
    expect(displayName(s, null, { ...contract(addr), status: 'none', label: null }).source).toBe('address');
  });

  it('shows contract names on preprod, where proposal labels are off', () => {
    const pre = resolveNetwork('preprod');
    const rows = [row('enacted', pay([A, 1]))];
    const probe = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg: pre, nowSec: now });
    const addr = probe.summaries[0].address as string;
    const d = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg: pre, nowSec: now, contractNames: new Map([[addr, contract(addr)]]) });
    expect(d.labels.get(d.summaries[0].id)).toBeNull();
    expect(d.contractNames.get(addr)?.label).toBe('Hlabs Treasury');
  });

  it('builds the table row for a contract-named address', async () => {
    const { recipientRowView } = await import('./recipientsPage.js');
    const d = buildRecipientsPage({ rows: [row('enacted', pay([A, 1]))], balances: [], currentEpoch: null, cfg, nowSec: now, labels: [] });
    const s = d.summaries[0];
    const v = recipientRowView(s, null, contract(s.address as string));
    expect(v).toEqual({ name: 'Hlabs Treasury', showAddress: true, proposerNote: null });
    expect(recipientRowView(s, null, undefined)).toMatchObject({ showAddress: false, proposerNote: null });
    const proposer = { kind: 'proposer' as const, name: 'Intersect' };
    expect(recipientRowView(s, proposer, undefined).proposerNote).toBe('Same address as the proposer, Intersect');
    expect(recipientRowView(s, proposer, contract(s.address as string)).proposerNote).toBeNull();
  });

  it('writes contract_name in the CSV', () => {
    const rows = [row('enacted', pay([A, 1]))];
    const addr = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg, nowSec: now, labels: [] }).summaries[0].address as string;
    const d = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg, nowSec: now, labels: [], contractNames: new Map([[addr, contract(addr, '=evil')]]) });
    const lines = recipientsCsv(d).trim().split('\n');
    expect(lines[0]).toBe('stake_address,credential_type,label,paid_lovelace,requested_not_paid_lovelace,withdrawals,first_payout,last_payout,contract_name,still_open_lovelace');
    expect(lines[1]).toMatch(/,'=evil,.*,'=evil,0$/);
  });

  it('says the for a contract-named top recipient in the teaser', async () => {
    const { recipientsTeaser } = await import('./recipientsPage.js');
    const rows = [row('enacted', pay([A, 9]))];
    const addr = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg, nowSec: now, labels: [] }).summaries[0].address as string;
    const t = recipientsTeaser(rows, cfg, [], new Map([[addr, contract(addr)]]));
    expect(t).toMatchObject({ topName: 'Hlabs Treasury', topNamed: true });
  });
});

describe('flow links', () => {
  it('names every recipient with a snapshot, also one that is folded in the bar', async () => {
    const { findRecipient, recipientsTeaser } = await import('./recipientsPage.js');
    const hashes = ['a', 'b', 'c'].map((c) => c.repeat(56));
    const rows = [row('enacted', pay([hashes[0], 900], [hashes[1], 90], [hashes[2], 1]))];
    const addresses = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg, nowSec: now, labels: [] }).summaries.map((s) => s.address as string);
    const small: StoredContractName = { stakeAddress: addresses[2], status: 'named', instance: 'i3', label: 'Small one', publishTx: 't', checkedAt: 0 };
    const contractNames = new Map([[addresses[2], small]]);
    const withFlows = new Set([addresses[2], 'stake17unknown']);
    const link = { name: 'Small one', href: `/treasury/recipients/${addresses[2]}/` };
    const page = buildRecipientsPage({ rows, balances: [], currentEpoch: null, cfg, nowSec: now, labels: [], contractNames, withFlows });
    expect(page.segments.some((s) => s.summary?.address === addresses[2])).toBe(false);
    expect(page.flowLinks).toEqual([link]);
    expect(recipientsTeaser(rows, cfg, [], contractNames, withFlows)?.flowLinks).toEqual([link]);
    expect(findRecipient(rows, cfg, addresses[0], [], contractNames)?.contracts).toEqual(new Map([['i3', { name: 'Small one', address: addresses[2] }]]));
  });
});
