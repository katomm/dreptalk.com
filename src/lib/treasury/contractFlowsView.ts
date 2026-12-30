// Page model of "Where the money went next": turns one checked snapshot into
// the finished texts of the section. Pure, and the only place that decides
// figures, sorting, what is left out and every text that depends on the data.
// Fixed explanations live in the component. Every asset keeps its own block.
import { txExplorerUrl, type CardanoNetwork } from '../config/network.js';
import { formatAda, formatAdaCompact } from '../format/ada.js';
import { pct4 } from '../format/pct.js';
import { formatEpochDate } from '../governance/view.js';
import { FLOW_ASSETS, sumAmounts, type Amounts, type AssetKey, type FlowMilestone, type FlowSnapshot } from './contractFlows.js';

const UNIT = 1_000_000n;
/** Entries below this in every asset are contract tests and deposits, not budgets. */
const SMALL = 100n * UNIT;
const STALE_MS = 7 * 86_400_000;

export interface FlowAmount {
  /** "570.1M ₳" */
  text: string;
  /** "570,140,818 ₳" */
  title: string;
}

export type FlowPartKey = 'withdrawn' | 'open' | 'direct' | 'returned' | 'held';

export interface FlowBlock {
  asset: AssetKey;
  received: FlowAmount;
  parts: { key: FlowPartKey; label: string; amount: FlowAmount; pct: number }[];
  notes: string[];
}

export interface FlowProjectRow {
  label: string;
  withdrawn: string;
  progress: string;
  milestones: { label: string; amounts: string; state: string; href: string | null }[];
}

export interface FlowPaymentRow {
  label: string;
  amounts: string;
  date: string;
  href: string;
  to: { name: string; href: string } | null;
}

export interface FlowsView {
  checked: string;
  stale: string | null;
  blocks: FlowBlock[];
  projects: FlowProjectRow[];
  hiddenProjects: string | null;
  payments: FlowPaymentRow[];
  hiddenPayments: string | null;
  returns: { amount: string; date: string; href: string }[];
  otherAssets: boolean;
}

const PART_LABELS: Record<FlowPartKey, string> = {
  withdrawn: 'Withdrawn by projects',
  open: 'Still committed',
  direct: 'Direct payments',
  returned: 'Returned to the treasury',
  held: 'Held by the contract',
};

function flowAmount(asset: AssetKey, units: bigint): FlowAmount {
  const symbol = FLOW_ASSETS.find((a) => a.key === asset)?.symbol ?? '';
  // All known assets have six decimals, so the ada formatters fit.
  return { text: formatAdaCompact(String(units), 1, symbol) ?? '', title: formatAda(String(units), symbol) ?? '' };
}

/** The amounts of one entry. Unknown tokens are named without a figure, or their small ada deposit would read as the whole amount. */
function amountsText({ amounts, otherAssets }: { amounts: Amounts; otherAssets: boolean }): string {
  const all = [...sumAmounts([amounts])];
  const whole = all.filter(([, units]) => units >= UNIT);
  const texts = (whole.length > 0 ? whole : all).map(([key, units]) => flowAmount(key, units).title);
  return withOtherTokens(texts, otherAssets);
}

function withOtherTokens(texts: string[], otherAssets: boolean): string {
  if (texts.length === 0) return 'other tokens';
  return texts.join(', ') + (otherAssets ? ' and other tokens' : '');
}

const isSmall = (sums: Map<AssetKey, bigint>, otherAssets: boolean) => !otherAssets && [...sums.values()].every((v) => v < SMALL);

function hiddenText(count: number, unit: string): string | null {
  if (count === 0) return null;
  return count === 1 ? `1 entry under 100 ${unit} is not listed.` : `${count} entries under 100 ${unit} are not listed.`;
}

function milestoneState(m: FlowMilestone): string {
  if (m.status === 'Withdrawn') return m.at == null ? 'withdrawn' : `withdrawn ${formatEpochDate(m.at)}`;
  if (m.status === 'Cancelled') return 'cancelled';
  return m.status === 'Paused' ? 'paused' : 'open';
}

export interface FlowsViewInput {
  snapshot: FlowSnapshot;
  /** Unix ms of the check that produced the snapshot. */
  verifiedAt: number;
  /** What the treasury paid to the address by our own records, `at` in unix seconds, null when unknown. */
  payouts: { lovelace: bigint; at: number | null }[];
  now: number;
  network: CardanoNetwork;
  /** Contracts with their own page, by instance id. */
  contracts: Map<string, { name: string; address: string }>;
}

/**
 * Whether an uncollected amount is possible: collecting always empties the
 * account, so only the latest payouts together can be waiting. Koios has
 * reported other amounts for a moment.
 */
function isLatestPayouts(uncollected: bigint, payouts: FlowsViewInput['payouts']): boolean {
  let sum = 0n;
  for (const p of [...payouts].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) {
    sum += p.lovelace;
    if (sum >= uncollected) break;
  }
  return sum === uncollected;
}

function buildBlocks({ snapshot: s, payouts, verifiedAt }: FlowsViewInput): FlowBlock[] {
  const milestones = s.projects.flatMap((p) => p.milestones);
  const sums: Record<FlowPartKey, Map<AssetKey, bigint>> = {
    withdrawn: sumAmounts(milestones.filter((m) => m.status === 'Withdrawn').map((m) => m.amounts)),
    open: sumAmounts(milestones.filter((m) => m.status !== 'Withdrawn' && m.status !== 'Cancelled').map((m) => m.amounts)),
    direct: sumAmounts(s.payments.map((p) => p.amounts)),
    returned: sumAmounts(s.returns.map((r) => ({ ada: r.lovelace }))),
    held: sumAmounts([s.held]),
  };
  const receivedSums = sumAmounts([s.received]);

  return FLOW_ASSETS.flatMap(({ key: asset }) => {
    const received = receivedSums.get(asset) ?? 0n;
    if (received < UNIT) return [];
    const all = (Object.keys(PART_LABELS) as FlowPartKey[]).map((key) => ({ key, units: sums[key].get(asset) ?? 0n }));
    const total = all.reduce((n, p) => n + p.units, 0n);
    const shown = all.filter((p) => p.units >= UNIT);
    const shownTotal = shown.reduce((n, p) => n + p.units, 0n);
    const notes: string[] = [];
    if (asset === 'ada') {
      const uncollected = BigInt(s.uncollected);
      // The snapshot is older than our records, so only payouts it can already
      // contain count. While one is uncollected our record of it may still be
      // missing, so there is no comparison at all.
      const paid = payouts.filter((p) => p.at == null || p.at * 1000 <= verifiedAt).reduce((n, p) => n + p.lovelace, 0n);
      const elsewhere = received - paid;
      if (uncollected > UNIT && isLatestPayouts(uncollected, payouts)) notes.push(`Paid by the treasury, not collected by the contract yet: ${flowAmount(asset, uncollected).title}.`);
      if (uncollected <= UNIT && elsewhere > UNIT) notes.push(`${flowAmount(asset, elsewhere).title} of this did not come directly from the treasury.`);
    }
    const diff = received > total ? received - total : total - received;
    if (diff > UNIT) notes.push(`The two sources differ by ${flowAmount(asset, diff).title} here.`);
    return [
      {
        asset,
        received: flowAmount(asset, received),
        parts: shown.map((p) => ({ key: p.key, label: PART_LABELS[p.key], amount: flowAmount(asset, p.units), pct: pct4(p.units, shownTotal) })),
        notes,
      },
    ];
  });
}

export function buildFlowsView(inp: FlowsViewInput): FlowsView {
  const { snapshot: s, network, contracts } = inp;
  const checked = formatEpochDate(Math.floor(inp.verifiedAt / 1000));
  const blocks = buildBlocks(inp);
  const unit = blocks.some((b) => b.asset !== 'ada') ? 'units' : '₳';

  const projects = s.projects.map((p) => ({
    ...p,
    total: sumAmounts(p.milestones.map((m) => m.amounts)),
    withdrawn: sumAmounts(p.milestones.filter((m) => m.status === 'Withdrawn').map((m) => m.amounts)),
  }));
  const listedProjects = projects
    .filter((p) => !isSmall(p.total, p.milestones.some((m) => m.otherAssets)))
    .sort((a, b) => {
      for (const { key } of FLOW_ASSETS) {
        const d = (b.total.get(key) ?? 0n) - (a.total.get(key) ?? 0n);
        if (d !== 0n) return d > 0n ? 1 : -1;
      }
      return 0;
    });
  const listedPayments = s.payments.filter((p) => !isSmall(sumAmounts([p.amounts]), p.otherAssets)).sort((a, b) => b.at - a.at);

  return {
    checked,
    stale: inp.now - inp.verifiedAt > STALE_MS ? `Newer data could not be confirmed since ${checked}.` : null,
    blocks,
    projects: listedProjects.map((p) => {
      // A token output always carries a few ada, which are no budget of their own.
      const budget = [...p.total].filter(([, units]) => units >= SMALL);
      const count = (status: string) => p.milestones.filter((m) => m.status === status).length;
      const cancelled = count('Cancelled');
      return {
        label: p.label ?? `Project ${p.id}`,
        withdrawn: withOtherTokens(budget.map(([key, units]) => `${flowAmount(key, p.withdrawn.get(key) ?? 0n).text} of ${flowAmount(key, units).text}`), p.milestones.some((m) => m.otherAssets)),
        progress: `${count('Withdrawn')} of ${p.milestones.length} withdrawn${cancelled > 0 ? `, ${cancelled} cancelled` : ''}`,
        milestones: p.milestones.map((m, i) => ({
          label: m.label ?? `Milestone ${i + 1}`,
          amounts: amountsText(m),
          state: milestoneState(m),
          href: m.tx ? txExplorerUrl(network, m.tx) : null,
        })),
      };
    }),
    hiddenProjects: hiddenText(projects.length - listedProjects.length, unit),
    payments: listedPayments.map((p) => {
      const target = p.toInstance ? contracts.get(p.toInstance) : undefined;
      return {
        label: p.label ?? 'Payment',
        amounts: amountsText(p),
        date: formatEpochDate(p.at),
        href: txExplorerUrl(network, p.tx),
        to: target ? { name: target.name, href: `/treasury/recipients/${target.address}/` } : null,
      };
    }),
    hiddenPayments: hiddenText(s.payments.length - listedPayments.length, unit),
    returns: [...s.returns].sort((a, b) => b.at - a.at).map((r) => ({ amount: flowAmount('ada', BigInt(r.lovelace)).title, date: formatEpochDate(r.at), href: txExplorerUrl(network, r.tx) })),
    otherAssets: s.otherAssets,
  };
}
