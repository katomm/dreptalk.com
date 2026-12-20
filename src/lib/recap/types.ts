// Shapes of the yearly DRep recap. RecapInput is everything the pure
// computation needs (built from D1 elsewhere). RecapPayload is what gets
// stored per DRep, JSON-safe, so lovelace amounts are decimal strings.

export type RecapVote = 'Yes' | 'No' | 'Abstain';

/** One row per cast, from the vote history and the current vote. */
export type RecapVoteEvent = {
  gaId: string;
  voterId: string;
  vote: RecapVote;
  blockTimeMs: number;
  hasRationale: boolean;
};

export type RecapAction = {
  id: string;
  type: string;
  status: string;
  submittedAtMs: number | null;
  decidedEpoch: number | null;
  withdrawalLovelace: bigint | null;
  title: string | null;
};

export type RecapDrep = {
  drepId: string;
  name: string | null;
  slug: string | null;
  registeredEpoch: number | null;
  listed: boolean;
  registered: boolean;
};

export type RecapInput = {
  dreps: RecapDrep[];
  votes: RecapVoteEvent[];
  actions: RecapAction[];
  /** Concluded, not dropped, with a live DRep vote, decided inside yearEpochs. */
  qualifyingActions: { id: string; decidedEpoch: number }[];
  yearEpochs: { start: number; end: number };
  power: { drepId: string; epoch: number; lovelace: bigint; delegators: number | null }[];
  rationaleWords: Map<string, { count: number; words: number }>;
  posts: Map<string, { posts: number; upvotes: number }>;
  badges: Map<string, string[]>;
  epochStartMs: (epoch: number) => number;
};

export type ArchetypeId =
  | 'builder'
  | 'early-bird'
  | 'in-sync'
  | 'ever-present'
  | 'independent'
  | 'explainer'
  | 'treasury-guardian'
  | 'rethinker'
  | 'deliberator';

/** `shareBelow` is the strict share within `group`, null when below 50. */
export type ArchetypeResult = { id: ArchetypeId; shareBelow: number | null; group: string };

export type RecapSummaryKey = 'votes' | 'participation' | 'rationale' | 'speed' | 'growth' | 'treasury' | 'posts';

export type RecapPayload = {
  drepId: string;
  name: string;
  votes: { total: number; yes: number; no: number; abstain: number };
  participation: { voted: number; eligible: number; shareBelow: number } | null;
  rationale: { pct: number; shareBelow: number | null } | null;
  speed: {
    medianHours: number;
    networkMedianHours: number;
    fastest: { gaId: string; title: string | null; hours: number };
  } | null;
  treasury: { rows: { gaId: string; title: string | null; lovelace: string; vote: RecapVote }[] } | null;
  growth: {
    fromLovelace: string;
    toLovelace: string;
    growthPct: number | null;
    series: string[];
    sinceMonth: string | null;
    delegatorDelta: number | null;
  } | null;
  community: { posts: number; upvotes: number; badges: string[] } | null;
  archetype: ArchetypeResult;
  summary: { key: RecapSummaryKey; value: string; label: string }[];
  asOf: number;
};
