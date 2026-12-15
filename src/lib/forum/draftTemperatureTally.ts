// The tally of a draft's temperature check. Pure: the rows and the DRep voting
// power come in, the numbers the card shows come out.
//
// DReps are weighted by their current voting power and set against the active
// DRep stake, the same denominator the on-chain thresholds use. SPOs and
// committee members are counted, DRepTalk keeps no pool stake.

export type Stance = 'support' | 'neutral' | 'oppose';
export type TemperatureRole = 'drep' | 'spo' | 'cc';
export const STANCES: readonly Stance[] = ['support', 'neutral', 'oppose'];

export interface TemperatureRow {
  voterRole: TemperatureRole;
  voterId: string;
  stance: Stance;
}

export interface DrepResponse {
  drepId: string;
  stance: Stance;
  /** Lovelace, 0 when the DRep has no known power. */
  power: number;
}

export interface TemperatureTally {
  /** DRep voting power per stance, lovelace. */
  drepPower: Record<Stance, number>;
  drepCount: Record<Stance, number>;
  /** Share of the active DRep stake that answered, 0 to 100, null without a known total. */
  respondedSharePct: number | null;
  /** Share of each stance within the answering DRep power, 0 to 100. */
  drepSharePct: Record<Stance, number>;
  spoCount: Record<Stance, number>;
  ccCount: Record<Stance, number>;
  /** DRep answers, strongest first. */
  dreps: DrepResponse[];
  total: number;
}

const zero = (): Record<Stance, number> => ({ support: 0, neutral: 0, oppose: 0 });

export function tallyTemperature(
  rows: readonly TemperatureRow[],
  drepPower: ReadonlyMap<string, number>,
  activeDrepStake: number | null,
): TemperatureTally {
  const t: TemperatureTally = {
    drepPower: zero(),
    drepCount: zero(),
    respondedSharePct: null,
    drepSharePct: zero(),
    spoCount: zero(),
    ccCount: zero(),
    dreps: [],
    total: rows.length,
  };
  for (const r of rows) {
    if (r.voterRole === 'drep') {
      const power = Math.max(0, drepPower.get(r.voterId) ?? 0);
      t.drepPower[r.stance] += power;
      t.drepCount[r.stance] += 1;
      t.dreps.push({ drepId: r.voterId, stance: r.stance, power });
    } else if (r.voterRole === 'spo') t.spoCount[r.stance] += 1;
    else t.ccCount[r.stance] += 1;
  }
  const answered = STANCES.reduce((s, k) => s + t.drepPower[k], 0);
  if (answered > 0) for (const k of STANCES) t.drepSharePct[k] = (t.drepPower[k] / answered) * 100;
  if (activeDrepStake && activeDrepStake > 0) t.respondedSharePct = Math.min(100, (answered / activeDrepStake) * 100);
  t.dreps.sort((a, b) => b.power - a.power || a.drepId.localeCompare(b.drepId));
  return t;
}
