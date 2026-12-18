// Protocol versions to their hard fork and era names (cardano.org roadmap).
// Keyed on the protocol major version, so the same map serves every network.
// Leaf module.
import type { CardanoNetwork } from '../config/network.js';

export interface EraInfo {
  major: number;
  /** The hard fork's name. */
  name: string;
  /** The ledger era the version belongs to. */
  era: string;
  /** A hard fork inside an era (no new ledger era). */
  intraEra: boolean;
}

/** The first protocol version of the Conway era (the Chang hard fork). */
export const CONWAY_MAJOR = 9;
/** The protocol version that ended the Conway bootstrap phase (the Plomin hard fork). */
export const BOOTSTRAP_END_MAJOR = 10;

const ERAS: readonly EraInfo[] = [
  { major: 2, name: 'Shelley', era: 'Shelley', intraEra: false },
  { major: 3, name: 'Allegra', era: 'Allegra', intraEra: false },
  { major: 4, name: 'Mary', era: 'Mary', intraEra: false },
  { major: 5, name: 'Alonzo', era: 'Alonzo', intraEra: false },
  { major: 6, name: 'Lobster', era: 'Alonzo', intraEra: true },
  { major: 7, name: 'Vasil', era: 'Babbage', intraEra: false },
  { major: 8, name: 'Valentine', era: 'Babbage', intraEra: true },
  { major: 9, name: 'Chang', era: 'Conway', intraEra: false },
  { major: 10, name: 'Plomin', era: 'Conway', intraEra: false },
  { major: 11, name: 'van Rossem', era: 'Conway', intraEra: true },
];

// The update proposal transactions the roadmap names for the hard forks before
// on-chain governance, mainnet only. Versions without an entry have no single
// listed transaction. From Plomin on a governance action triggers the hard
// fork, and the log links it.
const UPDATE_PROPOSAL_TX_IDS: Readonly<Record<CardanoNetwork, Readonly<Record<number, readonly string[]>>>> = {
  mainnet: {
    3: ['1fbd16c1d1b1933f2f97a313db8c749bdcf65a39d996515b0f5e5535baad68e8'],
    4: ['b7f5658a5aabced7f8599cf7bf7cb9d6f730b865a5a0430f2dc7488caf25752e'],
    7: [
      '3abda97c78c71e8a21473529aca94d78d364dfa1a866ef8245885e18085b4e4c',
      '8230f33cd7ad3f8601e94ea2b18abdc591187e190ea8ebecc25e20fc66200f13',
    ],
    8: [
      'a83f479c5635e1e563a19f6e72a1be59fb082bbf31de90cc176850ee799b08ac',
      '62c3c13187423c47f629e6187f36fbd61a9ba1d05d101588340cfbfdf47b22d2',
    ],
    9: [
      '9ba6a580bceb8f94e65a683e8291c89382835f46e3cf928eb521f5581ade4820',
      '4e377ceb5c5721257a3d7960f3053468bbea45ed8ac22cd559c69e757da5e0ae',
    ],
  },
  preprod: {},
};

/** The hard fork and era of a protocol version, or null for a version the map does not know. */
export function eraName(major: number): EraInfo | null {
  return ERAS.find((e) => e.major === major) ?? null;
}

/** The hard fork's name, or a neutral label for an unknown version. */
export function hardForkLabel(major: number): string {
  return eraName(major)?.name ?? `Hard fork to protocol version ${major}`;
}

/** The update proposal transactions behind a hard fork, empty when none is listed for the network. */
export function updateProposalTxIds(network: CardanoNetwork, major: number): readonly string[] {
  const byMajor = UPDATE_PROPOSAL_TX_IDS[network];
  return Object.hasOwn(byMajor, major) ? byMajor[major] : [];
}
