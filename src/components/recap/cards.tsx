// The cards of the yearly recap story, one component per card, all fed from
// the stored RecapPayload. compute.ts has already applied every "shown when"
// rule, so a card is shown exactly when its payload section is not null.
import { motion } from 'motion/react';
import { type ReactNode, useContext } from 'react';
import { badgeImagePath, getBadge, TIER_SLUGS } from '../../../config/badges.js';
import { ARCHETYPE_COPY, ARCHETYPE_GROUPS, COHORT_GROUP, PARTICIPATION_GROUP } from '@/lib/recap/archetype.js';
import { formatAdaCompact } from '@/lib/format/ada.js';
import { RECAP_YEAR } from '@/lib/recap/year.js';
import type { RecapPayload } from '@/lib/recap/types.js';
import {
  adaShort,
  clip,
  duration,
  durationText,
  growthText,
  growthValue,
  keepUnits,
  lovelaceToAda,
  NBSP,
  pct,
  sparkPoints,
  summaryStat,
} from './format.js';
import { Avatar, Blob, CountUp, Grow, ReduceMotion, Rise, Stack } from './motionParts.js';
import { ARCHETYPE_SHAPES } from './shapes.js';

export type CardId =
  | 'intro'
  | 'votes'
  | 'participation'
  | 'rationale'
  | 'speed'
  | 'treasury'
  | 'growth'
  | 'community'
  | 'type'
  | 'summary';

/** The story's cards in order, skipping the sections the payload left out. */
export function visibleCards(p: RecapPayload): CardId[] {
  const ids: CardId[] = ['intro', 'votes'];
  if (p.participation) ids.push('participation');
  if (p.rationale) ids.push('rationale');
  if (p.speed) ids.push('speed');
  if (p.treasury) ids.push('treasury');
  if (p.growth) ids.push('growth');
  if (p.community) ids.push('community');
  ids.push('type', 'summary');
  return ids;
}

export const VIOLET = '#6d28d9';
const DARK = '#14101c';
const LIME = '#d9f99d';
const CORAL = '#ff6b5e';
const TEAL = '#0f766e';
const YELLOW = '#fde047';
const LAVENDER = '#c4b5fd';
const WHITE = '#ffffff';

/**
 * Background and ink per card. The ink also colours the progress bars and the
 * wordmark. The glow is the halo behind the stage on wide screens: the card
 * colour, violet for dark cards, whose dark halo would read as a shadow.
 */
export const CARD_COLORS: Record<CardId, { bg: string; ink: string; glow: string }> = {
  intro: { bg: VIOLET, ink: WHITE, glow: VIOLET },
  votes: { bg: DARK, ink: WHITE, glow: VIOLET },
  participation: { bg: LIME, ink: DARK, glow: LIME },
  rationale: { bg: CORAL, ink: DARK, glow: CORAL },
  speed: { bg: TEAL, ink: WHITE, glow: TEAL },
  treasury: { bg: YELLOW, ink: DARK, glow: YELLOW },
  growth: { bg: DARK, ink: WHITE, glow: VIOLET },
  community: { bg: LAVENDER, ink: DARK, glow: LAVENDER },
  type: { bg: DARK, ink: WHITE, glow: VIOLET },
  summary: { bg: VIOLET, ink: WHITE, glow: VIOLET },
};

export function IntroCard({ p, avatarUrl }: { p: RecapPayload; avatarUrl: string | null }) {
  return (
    <>
      <Blob style={{ width: 340, height: 340, right: -120, top: -60, background: '#8b5cf6' }} />
      <Blob style={{ width: 220, height: 220, left: -80, bottom: -40, background: '#5b21b6' }} delay={0.1} />
      <Stack>
        <Rise>
          <Avatar name={p.name} url={avatarUrl} size="lg" />
        </Rise>
        <Rise>
          <h2 className="recap-title">
            {p.name}'s {RECAP_YEAR} in Cardano governance
          </h2>
        </Rise>
        <Rise className="recap-mid recap-accent">{ARCHETYPE_COPY[p.archetype.id].name}</Rise>
        <Rise>
          <p className="recap-small">A year of votes, reasons and decisions, in {p.votes.total} on-chain votes.</p>
        </Rise>
      </Stack>
    </>
  );
}

export function VotesCard({ p }: { p: RecapPayload }) {
  const { yes, no, abstain } = p.votes;
  const sum = yes + no + abstain || 1;
  const parts = [
    { label: 'Yes', n: yes, color: LIME },
    { label: 'No', n: no, color: CORAL },
    { label: 'Abstain', n: abstain, color: LAVENDER },
  ].filter((part) => part.n > 0);
  return (
    <Stack>
      <Rise>
        <p>Votes cast in {RECAP_YEAR}</p>
      </Rise>
      <Rise className="recap-big">
        <CountUp to={p.votes.total} />
      </Rise>
      <Rise className="recap-split">
        {parts.map((part, k) => (
          <Grow key={part.label} pct={(part.n / sum) * 100} delay={0.5 + k * 0.15} style={{ background: part.color }}>
            {part.n}
          </Grow>
        ))}
      </Rise>
      <Rise className="recap-legend">
        {parts.map((part) => (
          <span key={part.label}>
            <b style={{ background: part.color }} />
            {part.label}
          </span>
        ))}
      </Rise>
    </Stack>
  );
}

export function ParticipationCard({ p }: { p: RecapPayload }) {
  const part = p.participation;
  if (!part) return null;
  return (
    <>
      <Blob style={{ width: 420, height: 420, right: -200, bottom: -160, border: '40px solid #bef264' }} />
      <Stack>
        <Rise>
          <p>Voted on</p>
        </Rise>
        <Rise className="recap-mid">
          {part.voted} of {part.eligible} decided actions
        </Rise>
        <Rise>
          <p>A larger share than</p>
        </Rise>
        <Rise className="recap-big">
          <CountUp to={part.shareBelow} />
          {NBSP}%
        </Rise>
        <Rise>
          <p>of {PARTICIPATION_GROUP}.</p>
        </Rise>
      </Stack>
    </>
  );
}

export function RationaleCard({ p }: { p: RecapPayload }) {
  const r = p.rationale;
  if (!r) return null;
  const line =
    r.pct === 100
      ? 'Not a single vote without a reason.'
      : r.shareBelow !== null
        ? `More often than ${pct(r.shareBelow)} of ${COHORT_GROUP}.`
        : null;
  return (
    <Stack>
      <Rise>
        <p>Rationale published with</p>
      </Rise>
      <Rise className="recap-big">
        <CountUp to={r.pct} />
        {NBSP}%
      </Rise>
      <Rise>
        <p>of {p.votes.total} votes.</p>
      </Rise>
      {line && <Rise className="recap-mid recap-mid--line">{line}</Rise>}
    </Stack>
  );
}

export function SpeedCard({ p }: { p: RecapPayload }) {
  const s = p.speed;
  if (!s) return null;
  const own = duration(s.medianHours);
  const fastest = durationText(s.fastest.hours);
  return (
    <Stack>
      <Rise>
        <p>Typical time from proposal to vote</p>
      </Rise>
      <Rise className="recap-big">
        <CountUp to={own.value} decimals={own.decimals} />
        <span className="recap-unit">
          {NBSP}
          {own.unit}
        </span>
      </Rise>
      <Rise className="recap-cmp">
        <div>
          {p.name}
          <Grow className="recap-cmp__bar" pct={(s.medianHours / s.networkMedianHours) * 100} delay={0.5} style={{ background: LIME }} />
        </div>
        <div>
          All DReps, {durationText(s.networkMedianHours)}
          <Grow className="recap-cmp__bar" pct={100} delay={0.65} style={{ background: '#ffffff55' }} />
        </div>
      </Rise>
      <Rise>
        <p className="recap-small">
          {s.fastest.title
            ? `Fastest: ${fastest} after "${clip(s.fastest.title, 70)}" went on chain.`
            : `Fastest: ${fastest} after an action went on chain.`}
        </p>
      </Rise>
    </Stack>
  );
}

export function TreasuryCard({ p }: { p: RecapPayload }) {
  const t = p.treasury;
  if (!t) return null;
  const yes = t.rows.filter((r) => r.vote === 'Yes').length;
  const single = t.rows.length === 1;
  return (
    <>
      <Blob style={{ width: 300, height: 300, left: -100, top: -90, background: '#facc15' }} />
      <Stack>
        <Rise>
          <p>
            {single
              ? `The treasury withdrawal ${p.name} voted on in ${RECAP_YEAR}`
              : `The largest treasury withdrawals ${p.name} voted on in ${RECAP_YEAR}`}
          </p>
        </Rise>
        <Rise className="recap-mid">{single ? `Voted ${t.rows[0].vote}` : `Yes on ${yes} of ${t.rows.length}`}</Rise>
        <Rise className="recap-rows">
          {t.rows.map((r) => (
            <div key={r.gaId} className="recap-row">
              <b>{formatAdaCompact(r.lovelace)}</b>
              <span className="recap-row__title">{r.title ? clip(r.title, 48) : 'Treasury withdrawal'}</span>
              <span className={`recap-vote recap-vote--${r.vote.toLowerCase()}`}>{r.vote}</span>
            </div>
          ))}
        </Rise>
      </Stack>
    </>
  );
}

export function GrowthCard({ p }: { p: RecapPayload }) {
  const reduce = useContext(ReduceMotion);
  const g = p.growth;
  if (!g) return null;
  const from = lovelaceToAda(g.fromLovelace);
  const to = lovelaceToAda(g.toLovelace);
  const since = g.sinceMonth ?? 'January';
  const span = since === g.endMonth ? `Voting power in ${since}` : `Voting power, ${since} to ${g.endMonth}`;
  const delta = g.delegatorDelta;
  const delegators =
    delta === null || delta === 0
      ? '.'
      : `, and ${Math.abs(delta)} ${delta > 0 ? 'more' : 'fewer'} ${Math.abs(delta) === 1 ? 'delegator' : 'delegators'} than in ${since} (net).`;
  return (
    <Stack>
      <Rise>
        <p>{span}</p>
      </Rise>
      <Rise className="recap-mid">{growthText(growthValue(g))}</Rise>
      <Rise>
        <svg className="recap-spark" viewBox="0 0 300 140" aria-hidden="true">
          <motion.polyline
            points={sparkPoints(g.series.map(lovelaceToAda))}
            fill="none"
            stroke={LIME}
            strokeWidth="5"
            strokeLinejoin="round"
            strokeLinecap="round"
            initial={reduce ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.8, delay: 0.5, ease: 'easeInOut' }}
          />
        </svg>
      </Rise>
      <Rise>
        <p>
          {adaShort(from)} to {adaShort(to)}
          {delegators}
        </p>
      </Rise>
    </Stack>
  );
}

/** Badge artworks shown at most (two rows of four), the rest collapse into "+N more". */
export const MAX_BADGES = 8;

/** "Active Voice (gold)" for a tiered award, the plain name otherwise. */
function badgeLabel(id: string, tier: number): string {
  const name = getBadge(id)?.name ?? id;
  const slug = TIER_SLUGS[tier];
  return slug ? `${name} (${slug})` : name;
}

export function CommunityCard({ p }: { p: RecapPayload }) {
  const c = p.community;
  if (!c) return null;
  // The payload lists the best badges first (highest tier, then rarest).
  const more = c.badges.length - MAX_BADGES;
  const chips = c.badges.length > 0 && (
    <Rise className="recap-badges">
      {c.badges.slice(0, MAX_BADGES).map((b) => (
        // The artwork colour shows the tier, the tooltip spells it out.
        <figure key={b.id} title={badgeLabel(b.id, b.tier)}>
          <img src={badgeImagePath(b.id, b.tier)} alt="" width={68} height={68} decoding="async" />
          <figcaption>{getBadge(b.id)?.name ?? b.id}</figcaption>
        </figure>
      ))}
      {more > 0 && <span className="recap-badges__more">+{more} more</span>}
    </Rise>
  );
  if (c.posts > 0) {
    return (
      <Stack>
        <Rise>
          <p>On DRepTalk in {RECAP_YEAR}</p>
        </Rise>
        <Rise className="recap-big">
          <CountUp to={c.posts} />
        </Rise>
        <Rise>
          <p>
            posts{c.upvotes > 0 ? `, ${c.upvotes} ${c.upvotes === 1 ? 'upvote' : 'upvotes'} from the community` : ''}
          </p>
        </Rise>
        {chips}
      </Stack>
    );
  }
  return (
    <Stack>
      <Rise>
        <p>Badges on DRepTalk</p>
      </Rise>
      <Rise className="recap-big">
        <CountUp to={c.badges.length} />
      </Rise>
      {chips}
    </Stack>
  );
}

export function TypeCard({ p }: { p: RecapPayload }) {
  const reduce = useContext(ReduceMotion);
  const copy = ARCHETYPE_COPY[p.archetype.id];
  return (
    <Stack>
      <Rise>
        <p>Governance type</p>
      </Rise>
      <Rise>
        <motion.svg
          className="recap-shape"
          viewBox="0 0 150 150"
          aria-hidden="true"
          initial={reduce ? false : { rotate: -90, scale: 0.3 }}
          animate={{ rotate: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 120, damping: 12, delay: 0.3 }}
        >
          {ARCHETYPE_SHAPES[p.archetype.id]}
        </motion.svg>
      </Rise>
      <Rise>
        <h2 className="recap-title recap-title--type">{copy.name}</h2>
      </Rise>
      <Rise>
        <p>{copy.line}</p>
      </Rise>
      <Rise>
        <p className="recap-small">{keepUnits(copy.why(p.archetype.shareBelow, ARCHETYPE_GROUPS[p.archetype.id]))}</p>
      </Rise>
    </Stack>
  );
}

export function SummaryCard({ p, avatarUrl, cta }: { p: RecapPayload; avatarUrl: string | null; cta: ReactNode }) {
  return (
    <>
      <Blob style={{ width: 360, height: 360, right: -170, top: -120, background: '#7c3aed' }} />
      <Blob style={{ width: 260, height: 260, left: -120, bottom: -110, background: '#5b21b6' }} delay={0.1} />
      <Stack>
        <Rise className="recap-who">
          <Avatar name={p.name} url={avatarUrl} size="sm" />
          <div>
            <div className="recap-who__name">{p.name}</div>
            <div className="recap-who__type">
              {ARCHETYPE_COPY[p.archetype.id].name} · {RECAP_YEAR}
            </div>
          </div>
        </Rise>
        <Rise className={`recap-stats recap-stats--${p.summary.length}`}>
          {p.summary.map((s) => {
            const stat = summaryStat(s, p);
            return (
              <div key={s.key}>
                <b>{stat.value}</b>
                <span>{stat.label}</span>
              </div>
            );
          })}
        </Rise>
        <Rise className="recap-cta">{cta}</Rise>
      </Stack>
    </>
  );
}
