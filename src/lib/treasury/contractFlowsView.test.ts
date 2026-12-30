import { describe, expect, it } from 'vitest';
import type { FlowSnapshot } from './contractFlows.js';
import { buildFlowsView } from './contractFlowsView.js';
import { C1, C2, DEFI, snap } from './fixtures/flows.js';

const AT = Date.UTC(2026, 11, 30, 10);
const DAY = 86_400_000;
const contracts = new Map([[C2, { name: 'Contract two', address: 'stake17two' }]]);
const ADA = 1_000_000n;
const PAID: Record<string, bigint> = { [C1]: 569_625_624n * ADA, [C2]: 158_509_512n * ADA, [DEFI]: 800_000n * ADA };

function view(id: string, change: (s: FlowSnapshot) => void = () => {}, over: Partial<Parameters<typeof buildFlowsView>[0]> = {}) {
  const snapshot = snap(id);
  change(snapshot);
  return buildFlowsView({ snapshot, verifiedAt: AT, payouts: [{ lovelace: PAID[id], at: AT / 1000 - 86_400 }], now: AT, network: 'mainnet', contracts, ...over });
}
const parts = (v: ReturnType<typeof view>, block = 0) => Object.fromEntries(v.blocks[block].parts.map((p) => [p.key, p.amount.title]));

describe('buildFlowsView', () => {
  it('shows the recorded parts of contract 1', () => {
    const v = view(C1);
    expect(v.checked).toBe('Dec 30, 2026');
    expect(v.blocks).toHaveLength(1);
    expect(v.blocks[0].received).toEqual({ text: '570.1M ₳', title: '570,140,818 ₳' });
    expect(parts(v)).toEqual({ withdrawn: '224,701,081 ₳', open: '9,749,770 ₳', direct: '305,164,448 ₳', returned: '23,178,772 ₳', held: '7,407,757 ₳' });
    expect(v.blocks[0].parts.reduce((n, p) => n + p.pct, 0)).toBeCloseTo(100, 2);
    expect(v.returns).toHaveLength(4);
  });

  it('names the 61,010 ada difference and money not directly from the treasury', () => {
    expect(view(C1).blocks[0].notes).toEqual(['515,194 ₳ of this did not come directly from the treasury.', 'The two sources differ by 61,010 ₳ here.']);
  });

  it('lists 43 of 45 projects and 9 of 10 payments of contract 1', () => {
    const v = view(C1);
    expect(v.projects).toHaveLength(43);
    expect(v.hiddenProjects).toBe('2 entries under 100 ₳ are not listed.');
    expect(v.payments).toHaveLength(9);
    expect(v.hiddenPayments).toBe('1 entry under 100 ₳ is not listed.');
  });

  it('gives contract 2 three blocks and never mixes currencies', () => {
    const v = view(C2);
    expect(v.blocks.map((b) => b.received.title)).toEqual(['204,639,280 ₳', '26,126,855 USDCx', '4,822,214 USDM']);
    expect(v.blocks[1].parts.map((p) => p.key)).toEqual(['withdrawn', 'open']);
    expect(v.blocks[1].notes).toEqual([]);
    expect(v.projects).toHaveLength(24);
    expect(v.hiddenProjects).toBe('1 entry under 100 units is not listed.');
    // The few ada every token output carries are not part of the project's budget.
    expect(v.projects.filter((p) => /(^|, )\d ₳/.test(p.withdrawn) && p.withdrawn.includes('USD'))).toEqual([]);
  });

  it('shows a contract without projects', () => {
    const v = view(DEFI);
    expect(v.projects).toEqual([]);
    expect(v.hiddenProjects).toBeNull();
    expect(v.payments).toHaveLength(5);
    expect(v.blocks[0].notes).toEqual(['10 ₳ of this did not come directly from the treasury.']);
  });

  it('numbers milestones without a label', () => {
    const v = view(C1);
    const p = v.projects.find((x) => x.label.includes('IOR'));
    expect(p?.milestones.map((m) => m.label)).toEqual(['Milestone 1', 'Milestone 2', 'Milestone 3', 'Milestone 4']);
  });

  it('sums up the Catalyst 2025 project', () => {
    const p = view(C1).projects[0];
    expect(p.label).toBe('Catalyst FC - Catalyst 2025 Proposal');
    expect(p.withdrawn).toBe('43.3M ₳ of 64.3M ₳');
    expect(p.progress).toBe('3 of 4 withdrawn, 1 cancelled');
    expect(p.milestones[0]).toMatchObject({ amounts: '41,100,000 ₳', state: 'withdrawn Nov 25, 2025', href: expect.stringContaining('/transaction?id=') });
    expect(p.milestones[3]).toMatchObject({ state: 'cancelled', href: null });
  });

  it('links a payment only to a known contract, newest payment first', () => {
    const linked = view(C1).payments.filter((p) => p.to);
    expect(linked.map((p) => p.to)).toEqual(Array(3).fill({ name: 'Contract two', href: '/treasury/recipients/stake17two/' }));
    expect(linked[0].label).toContain('TOKEN2049');
    expect(view(C1, undefined, { contracts: new Map() }).payments.some((p) => p.to)).toBe(false);
  });

  it('names uncollected rewards and hides a negative remainder', () => {
    const v = view(DEFI, (s) => { s.uncollected = '5000000000'; }, { payouts: [{ lovelace: 895_000n * ADA, at: 1 }, { lovelace: 5_000n * ADA, at: 2 }] });
    expect(v.blocks[0].notes).toEqual(['Paid by the treasury, not collected by the contract yet: 5,000 ₳.']);
  });

  it('compares with the payouts known when the snapshot was taken', () => {
    const late = { lovelace: 30_000_000n * ADA, at: AT / 1000 + 3600 };
    const v = view(C2, undefined, { payouts: [{ lovelace: PAID[C2], at: AT / 1000 - 86_400 }, late] });
    expect(v.blocks[0].notes[0]).toBe('46,129,768 ₳ of this did not come directly from the treasury.');
  });

  it('leaves the comparison out while a payout is not collected yet', () => {
    const payouts = [{ lovelace: 30_000_000n * ADA, at: 2 }, { lovelace: PAID[C2], at: 1 }];
    const v = view(C2, (s) => { s.uncollected = String(30_000_000n * ADA); }, { payouts });
    expect(v.blocks[0].notes).toEqual(['Paid by the treasury, not collected by the contract yet: 30,000,000 ₳.', 'The two sources differ by 17 ₳ here.']);
  });

  it('shows no uncollected amount that is not the sum of the latest payouts', () => {
    // Koios once reported twice an older payout for contract 1, although all of it was collected.
    const payouts = [32_916_000n, 23_000_000n, 10_000_000n].map((ada, i) => ({ lovelace: ada * ADA, at: i + 1 }));
    const notes = (uncollected: bigint) => view(C1, (s) => { s.uncollected = String(uncollected * ADA); }, { payouts }).blocks[0].notes;
    expect(notes(65_832_000n)).toEqual(['The two sources differ by 61,010 ₳ here.']);
    expect(notes(33_000_000n)[0]).toBe('Paid by the treasury, not collected by the contract yet: 33,000,000 ₳.');
  });

  it('says when an entry also holds unknown tokens', () => {
    const v = view(C1, (s) => {
      s.payments = [{ ...s.payments[0], amounts: { ada: '1200000' }, otherAssets: true }];
      s.projects = [{ ...s.projects[0], milestones: [{ ...s.projects[0].milestones[0], amounts: { ada: '1200000' }, otherAssets: true }] }];
    });
    expect(v.payments[0].amounts).toBe('1 ₳ and other tokens');
    expect(v.projects[0].milestones[0].amounts).toBe('1 ₳ and other tokens');
    expect(v.projects[0].withdrawn).toBe('other tokens');
  });

  it('is stale after 7 days and not before', () => {
    expect(view(DEFI, undefined, { now: AT + 7 * DAY }).stale).toBeNull();
    expect(view(DEFI, undefined, { now: AT + 7 * DAY + 1 }).stale).toBe('Newer data could not be confirmed since Dec 30, 2026.');
  });

  it('always lists an entry with an unknown asset', () => {
    const v = view(DEFI, (s) => { for (const p of s.payments) p.otherAssets = true; });
    expect(v.payments).toHaveLength(6);
    expect(v.hiddenPayments).toBeNull();
  });
});
