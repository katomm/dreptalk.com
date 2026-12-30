// What a treasury contract did with its money: the answer of SundaeSwap's
// treasury API, checked against the chain and reduced to the snapshot the
// address page renders. Pure, the sync phase does the requests.
//
// Checked: the balance of every known asset and every return to the treasury.
// Not checked one by one: project status, project amounts and labels.
import { z } from 'zod';
import { HEX_56_SOURCE, HEX_HASH_256_RE } from '../crypto/hex.js';
import { cleanLabel } from './contractNames.js';

export const FLOW_ASSETS = [
  { key: 'ada', assetId: 'ada.lovelace', policyId: null, symbol: '₳' },
  { key: 'usdcx', assetId: '1f3aec8bfe7ea4fe14c5f121e2a92e301afe414147860d557cac7e34.5553444378', policyId: '1f3aec8bfe7ea4fe14c5f121e2a92e301afe414147860d557cac7e34', symbol: 'USDCx' },
  { key: 'usdm', assetId: 'c48cbb3d5e57ed56e276bc45f99ab39abe94e6cd7ac39fb402da47ad.0014df105553444d', policyId: 'c48cbb3d5e57ed56e276bc45f99ab39abe94e6cd7ac39fb402da47ad', symbol: 'USDM' },
] as const;
export type AssetKey = (typeof FLOW_ASSETS)[number]['key'];

const KEY_BY_ASSET = new Map<string, AssetKey>(FLOW_ASSETS.map((a) => [a.assetId, a.key]));
const milestoneStatus = z.enum(['Withdrawn', 'Cancelled', 'Paused', 'Active', 'Matured']);
/** Raise it when the stored shape changes, older snapshots are then ignored until the next check. */
export const SNAPSHOT_VERSION = 1;
const OUTFLOW_KINDS = new Set(['Disburse', 'Sweep']);
/** The balance may differ by 1,000 units or 0.05 % of what was received, whichever is larger. */
const MIN_TOLERANCE = 1_000_000_000n;

export const FLOWS_QUERY = `query TreasuryFlows {
  indexerStatus { healthy secondsSinceLastBlock }
  instances {
    identifier
    registry { treasuryScript { scriptHash } }
    totalReceived { assetId quantity }
    treasuryHistory { outflows { transaction kind label at { unixMilli } recipientInstance value { assetId quantity } } }
    projects { identifier label milestones { label status value { assetId quantity } withdrawnTransaction withdrawnAt { unixMilli } } }
  }
}`;

const digits = z.string().regex(/^\d+$/);
const txHash = z.string().regex(HEX_HASH_256_RE);
const scriptHash = z.string().regex(new RegExp(`^${HEX_56_SOURCE}$`));
const text = z.string().nullish();
const value = z.array(z.object({ assetId: z.string(), quantity: digits }));
const time = z.object({ unixMilli: digits }).nullish().transform((t) => (t ? Math.floor(Number(t.unixMilli) / 1000) : null));

const sourceSchema = z.object({
  errors: z.undefined().optional(),
  data: z.object({
    indexerStatus: z.object({ healthy: z.boolean(), secondsSinceLastBlock: z.number() }),
    instances: z.array(
      z.object({
        identifier: scriptHash,
        registry: z.object({ treasuryScript: z.object({ scriptHash }) }),
        totalReceived: value,
        treasuryHistory: z.object({
          outflows: z.array(z.object({ transaction: txHash, kind: z.string(), label: text, at: time, recipientInstance: scriptHash.nullish(), value })),
        }),
        projects: z.array(
          z.object({
            identifier: z.string(),
            label: text,
            milestones: z.array(
              z.object({
                label: text,
                status: z.string(),
                value,
                // The source sends "" for a milestone that was not withdrawn.
                withdrawnTransaction: z.union([txHash, z.literal(''), z.null()]).optional().transform((t) => t || null),
                withdrawnAt: time,
              }),
            ),
          }),
        ),
      }),
    ),
  }),
});
export type SourceInstance = z.infer<typeof sourceSchema>['data']['instances'][number];
type SourceValue = SourceInstance['totalReceived'];

/** Throws on GraphQL errors and on any value in an unexpected format. */
export function parseSource(json: unknown): { healthy: boolean; secondsSinceLastBlock: number; instances: SourceInstance[] } {
  const { indexerStatus, instances } = sourceSchema.parse(json).data;
  return { ...indexerStatus, instances };
}

const label = z.string().nullable();
/** Base units per known asset. All of them have six decimals. */
const amounts = z.object({ ada: digits.optional(), usdcx: digits.optional(), usdm: digits.optional() });
const snapshotSchema = z.object({
  version: z.literal(SNAPSHOT_VERSION),
  received: amounts,
  held: amounts,
  uncollected: digits,
  otherAssets: z.boolean(),
  projects: z.array(
    z.object({
      id: z.string(),
      label,
      milestones: z.array(z.object({ label, status: milestoneStatus, amounts, otherAssets: z.boolean(), tx: txHash.nullable(), at: z.number().nullable() })),
    }),
  ),
  payments: z.array(z.object({ label, amounts, otherAssets: z.boolean(), tx: txHash, at: z.number(), toInstance: scriptHash.nullable() })),
  returns: z.array(z.object({ lovelace: digits, tx: txHash, at: z.number() })),
});
export type FlowSnapshot = z.infer<typeof snapshotSchema>;
export type FlowProject = FlowSnapshot['projects'][number];
export type FlowMilestone = FlowProject['milestones'][number];
export type FlowPayment = FlowSnapshot['payments'][number];
export type FlowReturn = FlowSnapshot['returns'][number];
export type Amounts = z.infer<typeof amounts>;

/** A stored snapshot, null when it is absent, unreadable or of another version. */
export function parseSnapshot(json: string | null): FlowSnapshot | null {
  if (json == null) return null;
  try {
    return snapshotSchema.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
}

/** Sum of the given amounts per asset. */
export function sumAmounts(list: Amounts[]): Map<AssetKey, bigint> {
  const sums = new Map<AssetKey, bigint>();
  for (const a of list) {
    for (const { key } of FLOW_ASSETS) {
      const v = a[key];
      if (v != null) sums.set(key, (sums.get(key) ?? 0n) + BigInt(v));
    }
  }
  return sums;
}

function split(v: SourceValue): { amounts: Amounts; otherAssets: boolean } {
  const sums = new Map<AssetKey, bigint>();
  let otherAssets = false;
  for (const { assetId, quantity } of v) {
    const key = KEY_BY_ASSET.get(assetId);
    if (key) sums.set(key, (sums.get(key) ?? 0n) + BigInt(quantity));
    else otherAssets = true;
  }
  return { amounts: Object.fromEntries([...sums].map(([k, n]) => [k, String(n)])), otherAssets };
}

const clean = (raw: string | null | undefined) => (raw ? cleanLabel(raw) : null);

export interface ChainFacts {
  /** Lovelace in the UTxOs of the contract's stake address. */
  utxo: string;
  /** Rewards the contract has not collected yet. */
  rewards: string;
  /** Token quantity by "policy.nameHex". */
  assets: Map<string, string>;
  /** Treasury donation by transaction hash. */
  donations: Map<string, string>;
}

export type FlowCheck = { ok: true; snapshot: FlowSnapshot } | { ok: false; reason: string };

export function evaluateInstance(i: SourceInstance, chain: ChainFacts): FlowCheck {
  const fail = (reason: string): FlowCheck => ({ ok: false, reason });

  const projects: FlowProject[] = [];
  for (const p of i.projects) {
    const milestones: FlowMilestone[] = [];
    for (const m of p.milestones) {
      const status = milestoneStatus.safeParse(m.status).data;
      if (!status) return fail(`milestone status ${m.status} in ${p.identifier}`);
      if (m.status === 'Withdrawn' && (m.withdrawnTransaction == null || m.withdrawnAt == null)) {
        return fail(`withdrawn milestone without transaction or time in ${p.identifier}`);
      }
      milestones.push({ label: clean(m.label), status, ...split(m.value), tx: m.withdrawnTransaction, at: m.withdrawnAt });
    }
    projects.push({ id: p.identifier, label: clean(p.label), milestones });
  }

  const payments: FlowPayment[] = [];
  const returns: FlowReturn[] = [];
  const swept = new Map<string, bigint>();
  for (const o of i.treasuryHistory.outflows) {
    if (!OUTFLOW_KINDS.has(o.kind)) return fail(`outflow kind ${o.kind} in ${o.transaction}`);
    if (o.at == null) return fail(`outflow without a time in ${o.transaction}`);
    const v = split(o.value);
    if (o.kind === 'Disburse') {
      payments.push({ label: clean(o.label), ...v, tx: o.transaction, at: o.at, toInstance: o.recipientInstance ?? null });
      continue;
    }
    if (v.otherAssets || v.amounts.ada == null || Object.keys(v.amounts).length !== 1) return fail(`return with other tokens in ${o.transaction}`);
    returns.push({ lovelace: v.amounts.ada, tx: o.transaction, at: o.at });
    swept.set(o.transaction, (swept.get(o.transaction) ?? 0n) + BigInt(v.amounts.ada));
  }
  for (const [tx, sum] of swept) {
    const donation = chain.donations.get(tx);
    if (donation == null || BigInt(donation) !== sum) return fail(`return of ${sum} but donation of ${donation ?? 'nothing'} in ${tx}`);
  }

  const received = split(i.totalReceived);
  const receivedSums = sumAmounts([received.amounts]);
  const out = sumAmounts([
    ...payments.map((p) => p.amounts),
    ...returns.map((r) => ({ ada: r.lovelace })),
    ...projects.flatMap((p) => p.milestones.filter((m) => m.status !== 'Cancelled').map((m) => m.amounts)),
  ]);
  const held: Amounts = {};
  for (const { key, assetId, symbol } of FLOW_ASSETS) {
    const onChain = key === 'ada' ? chain.utxo : chain.assets.get(assetId);
    const got = receivedSums.get(key) ?? 0n;
    const expected = got - (out.get(key) ?? 0n);
    if (expected < 0n) return fail(`negative expected ${symbol}: ${expected}`);
    const diff = BigInt(onChain ?? '0') - expected;
    const share = (got * 5n) / 10_000n;
    const tolerance = share > MIN_TOLERANCE ? share : MIN_TOLERANCE;
    if (diff > tolerance || -diff > tolerance) return fail(`${symbol} balance differs by ${diff}`);
    if (onChain != null) held[key] = onChain;
  }

  const otherAssets = received.otherAssets || payments.some((p) => p.otherAssets) || projects.some((p) => p.milestones.some((m) => m.otherAssets));
  return { ok: true, snapshot: { version: SNAPSHOT_VERSION, received: received.amounts, held, uncollected: chain.rewards, otherAssets, projects, payments, returns } };
}
