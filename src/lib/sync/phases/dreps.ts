// Phase registry for the DRep cron (0 */6): enumerate every registered DRep and
// persist profile data, then the derived per-epoch and per-profile passes.
// Three values genuinely flow between phases (the delegator counts observed by
// the dreps phase, whether that phase refreshed the dreps table at all, and
// the epoch the voting-power history captured). They live in an explicitly
// typed per-run state rather than ad-hoc locals.

import { syncDreps, backfillRegisteredEpochs, backfillDrepSlugs } from '../../dreps/sync.js';
import { syncDrepHandles } from '../../drepLink/sync.js';
import { syncDrepVotingPowerHistory } from '../../dreps/votingPowerHistorySync.js';
import { runDrepStatsDigest } from '../../db/drepStatsDigest.js';
import { backfillVoteHistorySweep } from '../../governance/voteHistoryBackfill.js';
import { syncCurrentEpochStats, backfillEpochStats } from '../../analytics/epochStatsSync.js';
import { getFollowedDrepIds } from '../../db/delegatorFollows.js';
import { drepGroupsAvailable } from '../../groups/gate.js';
import { gcProfileDocs } from '../../groups/profileDocs.js';
import { pruneResolvedGroupActions } from '../../groups/actionStore.js';
import { pruneNotifications } from '../../db/notificationRetention.js';
import {
  listCohortCandidates,
  listQualifyingDecidedEpochs,
  listDrepVoteCounts,
  listDrepRationaleCounts,
  replaceReportCards,
} from '../../db/drepReportCard.js';
import { computeReportCards } from '../../analytics/reportCardView.js';
import { writeVotingTimingSnapshot } from '../../db/votingTimingSnapshot.js';
import { loadVotingTimingSnapshot } from '../../analytics/votingTimingSnapshot.js';
import { epochFromUnix } from '../../config/network.js';
import {
  storeDrepAvatars,
  gcDrepAvatars,
  type ImageDownscaler,
} from '../../dreps/avatarStore.js';
import {
  listReferencedPoolImageHashes,
  backfillPoolSlugs,
} from '../../db/pools.js';

import { syncConstitutions } from '../../constitution/sync.js';
import { runRecapSyncPhase } from '../../recap/phase.js';
import { notifyRecapsReady } from '../../recap/notify.js';
import { confirmRecapDelegations } from '../../recap/delegations.js';
import type { SyncPhaseOutcome } from '../../db/syncRuns.js';
import type { CoreSyncContext } from './context.js';
import type { SyncPhaseDef } from './registry.js';
import { poolsPhase, mirrorPoolAvatars } from './shared.js';

/** Cross-phase state of one DRep run. Keep this small and explicit. */
export interface DrepSyncState {
  /**
   * Delegator counts Koios actually delivered in this run's dreps phase, for
   * the voting-power-history epoch stamp. Stays empty when the dreps phase
   * failed, which leaves the epoch's counts NULL until a later pass observes them.
   */
  observedDelegatorCounts: ReadonlyMap<string, number>;
  /**
   * True once the dreps phase of this run has refreshed the dreps table
   * (DrepSyncResult.tableRefreshed). The epoch-stats phase reads the header
   * group of the DRep list from that table and must not take a table left
   * over from an earlier run for an observation of this one. At an epoch
   * rollover that would be the previous epoch's group. Stays false when the
   * phase throws.
   */
  drepsFresh: boolean;
  /**
   * The epoch the history phase captured this run, so the digest only ever
   * evaluates data written in the same pass. Set only after the history sync
   * returned, so a failed fetch skips the digest until the next run.
   */
  vpHistoryEpoch: number | null;
}

export function initialDrepSyncState(): DrepSyncState {
  return { observedDelegatorCounts: new Map(), drepsFresh: false, vpHistoryEpoch: null };
}

export interface DrepSyncContext extends CoreSyncContext {
  /** R2 bucket for mirrored avatars; the avatar phase is skipped without it. */
  avatars: R2Bucket | null;
  /** Downscaler from the Images binding, undefined when the binding is absent. */
  downscale: ImageDownscaler | undefined;
  state: DrepSyncState;
  /**
   * Outcomes of this run's phases so far, filled by the run recorder as each
   * phase finishes. The recap phase reads it to know whether the sources it
   * builds on succeeded in this run.
   */
  outcomes: readonly SyncPhaseOutcome[];
}

// Per-run anchor-fetch budget for the DRep sync. The first sync from an empty
// database would otherwise fetch every DRep's CIP-119 anchor in one invocation
// and blow the Workers subrequest limit; with the budget, the backlog drains
// over a few 6-hour runs (deferred anchors resume automatically). Steady-state
// runs fetch only changed anchors and never come near the cap.
const DREP_ANCHOR_LIMIT = 400;

// Historical epochs fetched per run. ~150 epochs exist per network at
// introduction. At 36 per run and four 6-hour runs per day the backfill
// drains in about a day, so the homepage sparklines and the share card,
// which draw only the gapless tail of the series, get their trend within
// a day of a fresh deploy. Each epoch costs one totals call plus a few
// history pages, well inside a run's subrequest budget.
const EPOCH_STATS_BACKFILL_PER_RUN = 36;

export const drepPhases: readonly SyncPhaseDef<DrepSyncContext>[] = [
  {
    name: 'dreps',
    primary: true,
    run: async (ctx) => {
      // Loaded once per run and threaded into the writers below: an active/inactive
      // flip for a followed DRep gets a delegator status-change fan-out job atomic
      // with its status write.
      const followedDrepIds = await getFollowedDrepIds(ctx.db);
      const r = await syncDreps({
        koios: ctx.koios, db: ctx.db, fetchImpl: fetch, gateway: ctx.gateway, now: Date.now(), maxAnchorFetches: DREP_ANCHOR_LIMIT,
        // Inline base64 avatars are decoded and stored in R2 during the sync (they
        // are self-contained); linked images are handled by the avatars phase below.
        bucket: ctx.avatars ?? undefined,
        downscale: ctx.downscale,
        followedDrepIds,
      });
      ctx.state.observedDelegatorCounts = r.observedDelegatorCounts;
      ctx.state.drepsFresh = r.tableRefreshed;
      console.log(
        `[drep-sync] total=${r.total} updated=${r.updated} skipped=${r.skipped} ` +
          `deactivated=${r.deactivated} anchorsFetched=${r.anchorsFetched} ` +
          `anchorsDeferred=${r.anchorsDeferred} failed=${r.failed}`,
      );
      return { items: r.total, failed: r.failed };
    },
  },
  {
    // Capture per-epoch voting power snapshots for the list delta chip and the
    // profile sparkline. Self-healing: fetches only epochs not yet stored (newest
    // first, budgeted per run), prunes below the retention floor, and projects the
    // latest two snapshots onto the dreps rows. Inserts are chunked to stay under
    // D1's 100 bound-parameter-per-query limit. A fetch failure here must not fail
    // the DRep sync that already succeeded.
    name: 'voting-power-history',
    run: async (ctx) => {
      const tip = await ctx.koios.tip();
      // Full-history retention: the absolute floor is the network's first DRep
      // power epoch (mainnet 508, preprod 164), the same source the epoch-stats
      // backfill uses. A Koios miss falls back to the legacy relative window.
      const floorEpoch = await ctx.koios.firstDrepPowerEpoch().catch(() => null);
      const r = await syncDrepVotingPowerHistory({
        koios: ctx.koios,
        db: ctx.db,
        currentEpoch: tip.epoch_no,
        floorEpoch,
        observedDelegatorCounts: ctx.state.observedDelegatorCounts,
      });
      ctx.state.vpHistoryEpoch = tip.epoch_no;
      console.log(
        `[drep-vp-history] window=${r.window[0]}..${r.window[r.window.length - 1]} ` +
          `fetched=${r.fetchedEpochs.length} inserted=${r.inserted} pruned=${r.pruned} ` +
          `remaining=${r.remaining} stamped=${r.stamped}`,
      );
      return { items: r.inserted };
    },
  },
  {
    // Epoch digest for DRep account holders: one notification when voting power
    // or delegator count moved beyond the thresholds. Idempotent per epoch via
    // the notifications event_key index, so running every pass is safe and the
    // 5-minute dispatcher picks the rows up on its next sweep. No second
    // koios.tip(): the epoch rides over from the history phase.
    name: 'drep-stats-digest',
    run: async (ctx) => {
      if (ctx.state.vpHistoryEpoch === null) return { items: 0 };
      const r = await runDrepStatsDigest(ctx.db, ctx.state.vpHistoryEpoch);
      console.log(`[drep-stats] epoch=${ctx.state.vpHistoryEpoch} candidates=${r.candidates} fired=${r.fired}`);
      return { items: r.fired };
    },
  },
  {
    // Report-card percentiles for the DRep profiles: batch the per-DRep
    // participation and rationale rates with the exact profile semantics,
    // rank them in the cohort, and atomically swap the small table. Runs on
    // the same 6-hourly cadence as the profile sync. A failure here leaves
    // the previous percentiles standing.
    name: 'drep-report-card',
    run: async (ctx) => {
      const [candidates, qualifyingEpochs, voteCounts, rationaleCounts] = await Promise.all([
        listCohortCandidates(ctx.db),
        listQualifyingDecidedEpochs(ctx.db),
        listDrepVoteCounts(ctx.db),
        listDrepRationaleCounts(ctx.db),
      ]);
      const rows = computeReportCards({ candidates, qualifyingEpochs, voteCounts, rationaleCounts, now: Date.now() });
      await replaceReportCards(ctx.db, rows);
      console.log(`[drep-report-card] cohort=${rows.length} candidates=${candidates.length}`);
      return { items: rows.length };
    },
  },
  {
    // Network-wide vote-timing aggregates for the analytics hub and the
    // governance record page, precomputed into a single row so those pages do
    // not run four window-function queries per render.
    //
    // It deliberately depends on no other phase. The gov-sync worker dispatches
    // exclusively by cron kind, so dreps, votes and governance run in separate
    // invocations with separate phase lists: a position next to drep-report-card
    // establishes no ordering against the vote or tally phases, and runRecorder
    // isolates failures anyway. The phase therefore computes from whatever is
    // currently persisted, which is what the accepted refresh delay allows.
    //
    // On failure the previous snapshot stays and keeps being served. A page only
    // falls back to computing live when there is no usable row at all, so a
    // failing run here does not push load back onto the request path.
    name: 'voting-timing-snapshot',
    run: async (ctx) => {
      const computedAt = Date.now();
      const payload = await loadVotingTimingSnapshot(ctx.db, ctx.cfg);
      await writeVotingTimingSnapshot(ctx.db, payload, computedAt, epochFromUnix(computedAt / 1000, ctx.cfg));
      console.log(
        `[voting-timing-snapshot] drepTypes=${payload.drepByType.length} spoTypes=${payload.spoByType.length} halfBasis=${payload.half.basis}`,
      );
      return { items: 1 };
    },
  },
  {
    // Complete drep_vote_history from the chain with the superseded votes the
    // live tracking missed (drives the vote-change stat and the "changed from X"
    // chips). Active actions are swept on every run, decided ones once more
    // after their final vote pull.
    name: 'vote-history-sweep',
    run: async (ctx) => {
      const sweep = await backfillVoteHistorySweep({ koios: ctx.koios, db: ctx.db, now: Date.now() });
      if (sweep.pending > 0) {
        console.log(
          `[vote-history-sweep] pending=${sweep.pending} swept=${sweep.swept} inserted=${sweep.inserted} failed=${sweep.failed}`,
        );
      }
      // Failed actions count as failed items, so the recap does not freeze on an incomplete sweep.
      return { items: sweep.inserted, failed: sweep.failed };
    },
  },
  {
    // One governance_epoch_stats row for the epoch the history phase captured
    // this run. Runs after the vote-history sweep so the vote-derived columns
    // see the freshest sweep state, and is recomputed every run: intra-epoch
    // votes and late delegator stamps converge onto the same row until the
    // epoch rolls. The unexpired columns need this run's dreps phase to have
    // refreshed the dreps table (state.drepsFresh). Metric definitions live
    // in analytics/epochStatsContract.ts.
    name: 'epoch-stats',
    run: async (ctx) => {
      if (ctx.state.vpHistoryEpoch === null) return { items: 0 };
      const r = await syncCurrentEpochStats({
        db: ctx.db, koios: ctx.koios, cfg: ctx.cfg, epoch: ctx.state.vpHistoryEpoch,
        drepsFresh: ctx.state.drepsFresh,
      });
      console.log(`[epoch-stats] epoch=${ctx.state.vpHistoryEpoch} written=${r.written}`);
      return { items: r.written ? 1 : 0 };
    },
  },
  {
    // Self-draining historical backfill of governance_epoch_stats, oldest
    // epoch first, EPOCH_STATS_BACKFILL_PER_RUN epochs per run (transient
    // Koios fetches, nothing enters the history table). No-op once every
    // epoch since the network's first DRep power data is stored. Also repairs
    // the vote-derived columns of rows flagged incomplete once the
    // vote-history sweep drained.
    name: 'epoch-stats-backfill',
    run: async (ctx) => {
      if (ctx.state.vpHistoryEpoch === null) return { items: 0 };
      const r = await backfillEpochStats({
        db: ctx.db, koios: ctx.koios, cfg: ctx.cfg,
        currentEpoch: ctx.state.vpHistoryEpoch, budget: EPOCH_STATS_BACKFILL_PER_RUN,
      });
      if (r.inserted > 0 || r.repaired > 0 || r.remaining > 0) {
        console.log(`[epoch-stats-backfill] inserted=${r.inserted} repaired=${r.repaired} remaining=${r.remaining}`);
      }
      return { items: r.inserted + r.repaired };
    },
  },
  {
    // Backfill registration epochs for any DReps still missing one (drives the
    // participation stat). No-op once all are filled; only new DReps cost a page.
    name: 'registered-epochs',
    run: async (ctx) => {
      const reg = await backfillRegisteredEpochs({ koios: ctx.koios, db: ctx.db, cfg: ctx.cfg });
      console.log(`[drep-reg-backfill] missing=${reg.missing} resolved=${reg.resolved} pages=${reg.pages}`);
      return { items: reg.resolved };
    },
  },
  {
    // Mint profile slugs for newly named DReps (pure D1, no Koios). A profile
    // without a slug simply keeps its id URL until the next run.
    name: 'slugs',
    run: async (ctx) => {
      const slugs = await backfillDrepSlugs(ctx.db);
      if (slugs.missing > 0) console.log(`[drep-slugs] missing=${slugs.missing} assigned=${slugs.assigned}`);
      return { items: slugs.assigned };
    },
  },
  {
    // drep.link handles for DReps the launch seed never saw, plus the grace
    // lifecycle. Pure D1, idle until the seed marker exists. Runs after
    // registered-epochs so registration order is known.
    name: 'drep-handles',
    run: async (ctx) => {
      const r = await syncDrepHandles(ctx.db, Math.floor(ctx.now / 1000));
      if (r.assigned || r.skipped || r.released || r.restored || r.deleted) {
        console.log(
          `[drep-handles] assigned=${r.assigned} skipped=${r.skipped} released=${r.released} restored=${r.restored} deleted=${r.deleted}`,
        );
      }
      return { items: r.assigned + r.released + r.deleted };
    },
  },
  {
    // Mint profile slugs for newly named pools (pure D1, no Koios). Mirrors the
    // DRep slugs phase above; a pool without a slug simply keeps its id URL.
    name: 'pool-slugs',
    run: async (ctx) => {
      const slugs = await backfillPoolSlugs(ctx.db);
      if (slugs.missing > 0) console.log(`[pool-slugs] missing=${slugs.missing} assigned=${slugs.assigned}`);
      return { items: slugs.assigned };
    },
  },
  poolsPhase,
  {
    // Store new/changed avatars in R2 and GC orphaned objects. A failure here
    // must not fail the DRep sync that already succeeded (phase isolation).
    // Avatar fetches give up on a source after AVATAR_FETCH_MAX_ATTEMPTS failures
    // (see avatarStore), so a permanently broken image stops being retried every
    // run instead of pinning this sync at 'partial' forever.
    name: 'avatars',
    when: (ctx) => ctx.avatars !== null,
    run: async (ctx) => {
      // The when-gate above is the single skip decision; the cast only narrows
      // the type it already guaranteed.
      const bucket = ctx.avatars as R2Bucket;
      const a = await storeDrepAvatars({ db: ctx.db, bucket, fetchImpl: fetch, downscale: ctx.downscale });
      console.log(`[drep-avatars] scanned=${a.scanned} stored=${a.stored} cleared=${a.cleared} failed=${a.failed}`);
      const p = await mirrorPoolAvatars(ctx.db, bucket, ctx.downscale);
      const poolHashes = await listReferencedPoolImageHashes(ctx.db);
      const gc = await gcDrepAvatars({ db: ctx.db, bucket, nowMs: Date.now(), extraReferenced: poolHashes });
      console.log(`[drep-avatars-gc] scanned=${gc.scanned} deleted=${gc.deleted}`);
      return { items: a.stored + (p.items ?? 0), failed: a.failed + (p.failed ?? 0) };
    },
  },
  {
    // Enacted constitutions for the /constitution/ viewer. One Koios call per
    // run, an anchor fetch only while a version still lacks its verified text.
    name: 'constitutions',
    run: async (ctx) => {
      const r = await syncConstitutions(ctx.db, { anchor: { gateway: ctx.gateway }, now: Math.floor(ctx.now / 1000) });
      if (r.fetched || r.failed) console.log(`[constitutions] listed=${r.listed} fetched=${r.fetched} failed=${r.failed}`);
      return { items: r.fetched, failed: r.failed };
    },
  },
  {
    // Inbox retention: read personal notifications go 90 days after creation,
    // all of them after 365 days. Batched and capped per run, the backlog (if
    // any) drains over the next runs.
    name: 'notification-retention',
    run: async (ctx) => {
      const r = await pruneNotifications(ctx.db, Date.now());
      if (r.deleted > 0 || r.capped) {
        console.log(`[notification-retention] deleted=${r.deleted} batches=${r.batches} capped=${r.capped}`);
      }
      return { items: r.deleted };
    },
  },
  {
    // Hosted group profile documents that no chain transaction or open signature collection
    // references go after a grace period. Runs with the 6-hourly phases, capped per run.
    name: 'group-profile-docs-gc',
    when: (ctx) => drepGroupsAvailable(ctx.cfg.network),
    run: async (ctx) => {
      const r = await gcProfileDocs(ctx.db, Date.now());
      if (r.deleted > 0) console.log(`[group-profile-docs-gc] deleted=${r.deleted}`);
      return { items: r.deleted };
    },
  },
  {
    // Group and member rows of the signing table go 90 days after they resolved, capped per run.
    // Open rows stay. A deleted row no longer protects its profile document, which by then is far
    // past the document grace.
    name: 'group-action-retention',
    when: (ctx) => drepGroupsAvailable(ctx.cfg.network),
    run: async (ctx) => {
      const deleted = await pruneResolvedGroupActions(ctx.db, Date.now());
      if (deleted > 0) console.log(`[group-action-retention] deleted=${deleted}`);
      return { items: deleted };
    },
  },
  {
    // The yearly DRep recap, recomputed from persisted votes and history and
    // swapped atomically. Last, so it runs after voting-power-history and
    // vote-history-sweep of the same run. The snapshot freezes on the first
    // run at or after FINALIZE_AT_MS whose recap sources are clean (see
    // runRecapSyncPhase, with a backstop a week later). A finalized year
    // costs one meta read per run. After it, every linked account of a DRep
    // with a recap gets its one recap_ready notification (from the launch
    // instant on). A notify failure only logs, the recap itself is written.
    name: 'drep-recap',
    run: async (ctx) => {
      const r = await runRecapSyncPhase(ctx.db, ctx.cfg, ctx.now, ctx.outcomes);
      try {
        const { notified } = await notifyRecapsReady(ctx.db, ctx.now);
        if (notified > 0) console.log(`[drep-recap] notified=${notified}`);
      } catch (err) {
        console.warn('[drep-recap] recap_ready notifications failed', err);
      }
      return { items: r.written };
    },
  },
  {
    // Delegations reported from a recap page, confirmed against their chain
    // certificate. At most one Koios batch per run, none while nothing is
    // pending. Reports the chain rules out are dropped at once, reports
    // without a verdict expire after 48 hours.
    name: 'recap-delegation-confirm',
    run: async (ctx) => {
      const r = await confirmRecapDelegations(ctx.db, ctx.koios, ctx.now);
      if (r.confirmed || r.rejected || r.expired) {
        console.log(`[recap-delegation-confirm] confirmed=${r.confirmed} rejected=${r.rejected} expired=${r.expired}`);
      }
      return { items: r.confirmed };
    },
  },
];
