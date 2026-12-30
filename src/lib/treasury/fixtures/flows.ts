// Recorded answers of both sources (2026-12-30) for the contract flow tests.
import { evaluateInstance, parseSource, type ChainFacts, type FlowSnapshot, type SourceInstance } from '../contractFlows.js';
import koios from './koios-flows.json';
import source from './sundae-flows.json';

export const C1 = '9e65e4ed7d6fd86fc4827d2b45da6d2c601fb920e8bfd794b8ecc619';
export const C2 = '51486a2f1496d4d3a688a9b111971aa9b731ed045d900b601345ca4e';
export const DEFI = (source.data.instances.find((i) => i.identifier.startsWith('11d31717')) as { identifier: string }).identifier;

export const ADDRESS: Record<string, string> = {
  [C1]: 'stake17xzc8pt7fgf0lc0x7eq6z7z6puhsxmzktna7dluahrj6g6ghh5qjr',
  [C2]: 'stake1784sdxt6jjennmstphgdu7l7c2scf5d02a6cve2dgn5s2kq5u3j9v',
  [DEFI]: 'stake17x2x5cv4nlwptph8kxvnyw93pp2sp54dk54dpfp2ax7fkggaj3ty4',
};

/** A fresh deep copy of the recorded answer, safe to change in a test. */
export function rawSource() {
  return structuredClone(source);
}

export function instance(id: string): SourceInstance {
  return parseSource(rawSource()).instances.find((i) => i.identifier === id) as SourceInstance;
}

export function facts(id: string): ChainFacts {
  const account = koios.account_info.find((a) => a.stake_address === ADDRESS[id]) as (typeof koios.account_info)[number];
  return {
    utxo: account.utxo,
    rewards: account.rewards_available,
    assets: new Map(koios.account_assets.filter((a) => a.stake_address === ADDRESS[id]).map((a) => [`${a.policy_id}.${a.asset_name}`, a.quantity])),
    donations: new Map(koios.tx_info.map((t) => [t.tx_hash, t.treasury_donation])),
  };
}

export function snap(id: string): FlowSnapshot {
  const r = evaluateInstance(instance(id), facts(id));
  if (!r.ok) throw new Error(r.reason);
  return r.snapshot;
}
