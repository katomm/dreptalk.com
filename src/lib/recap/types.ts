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

/** A badge held, with its award tier (0 = untiered, 1 to 3 = bronze to gold). */
export type RecapBadge = { id: string; tier: number };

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
  /** Badges held, best first: highest tier, then fewest holders. */
  badges: Map<string, RecapBadge[]>;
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

/** `shareBelow` is the strict share within the archetype's group (named at render time), null when below 50. */
export type ArchetypeResult = { id: ArchetypeId; shareBelow: number | null };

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
    /** Hours with three decimals, so a few minutes still render exactly. */
    fastest: { gaId: string; title: string | null; hours: number };
  } | null;
  treasury: { rows: { gaId: string; title: string | null; lovelace: string; vote: RecapVote }[] } | null;
  growth: {
    fromLovelace: string;
    toLovelace: string;
    growthPct: number | null;
    series: string[];
    sinceMonth: string | null;
    /** Month of the last epoch in the series. */
    endMonth: string;
    delegatorDelta: number | null;
  } | null;
  community: { posts: number; upvotes: number; badges: RecapBadge[] } | null;
  archetype: ArchetypeResult;
  /**
   * Raw values, formatted at render time with the card formatters: a count,
   * a percent, hours, a growth percent (number) or ada delta (lovelace string),
   * or a lovelace string. Participation stores the voted count.
   */
  summary: { key: RecapSummaryKey; value: number | string }[];
  asOf: number;
};
