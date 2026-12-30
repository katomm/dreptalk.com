// Phase registry for the governance cron (*/5): discover governance actions
// every tick; the heavy tally/backfill/params phases run only when `heavy` is
// set (the scheduled minute is a multiple of 15), so those keep their old
// 15-minute cost. Notification delivery (fan-out, web push, Telegram) moved to
// its own trigger, phases/notifications.ts, so it gets its own D1 query budget.

import { syncContractNames, type ContractNameKoios } from '../../treasury/contractNamesSync.js';
import { syncContractFlows, type FlowKoios, type FlowSource } from '../../treasury/contractFlowsSync.js';
import { bytesToHex } from '../../crypto/hex.js';
import {
  syncGovernanceActions,
  createDeferredGovTopics,
  backfillActionMetadata,
  backfillGovTopicSubmittedAt,
  backfillGovTopicTitles,
  backfillGovOpenersWithoutAbstract,
  refreshTrendingScores,
} from '../../governance/sync.js';
import {
  syncGovernanceTallies,
  backfillVotedPower,
  backfillThresholdSnapshots,
  backfillGovStatusTimes,
} from '../../governance/tallySync.js';
import { syncProtocolParams } from '../../governance/paramsSync.js';
import { syncParamLog } from '../../governance/paramLogSync.js';
import { syncEpochTotals } from '../../params/epochTotals.js';
import { warmParamCards } from '../../params/ogWarm.js';
import { syncPoolEconomics } from '../../governance/poolEconomics.js';
import { collectUnreferencedPins } from '../../governance/pinCollector.js';
import { makePinataRemover } from '../../governance/pinata.js';
import { runCip100Sync } from '../../cip100/cron.js';
import { originForNetwork } from '../../cip100/origin.js';
import { runPostErasureSweep } from '../../db/postErasure.js';
import { refreshBulk } from '../../delegation/refresh.js';
import { fetchLatestEdition, type SiteFetcher } from '../../review/latestEdition.js';
import { announceLatestEdition } from '../../db/reviewAnnouncements.js';
import { syncSurveys, type SurveysTessera } from '../../surveys/sync.js';
import { drepGroupsAvailable } from '../../groups/gate.js';
import { runDrepGroupsPhase, toPhaseResult } from '../../groups/phase.js';
import { ADDENDUMS_QUERY_SHARE } from '../../addendums/constants.js';
import { addendumsAvailable } from '../../addendums/gate.js';
import { syncAddendums } from '../../addendums/sync.js';
import { allowance } from '../queryBudget.js';
import type { QueryMeter } from '../queryBudget.js';
import type { CoreSyncContext, GovSyncKoios } from './context.js';
import type { SyncPhaseDef } from './registry.js';

export interface GovernanceSyncContext extends CoreSyncContext {
  /** Heavy tick (scheduled minute % 15 === 0): tally/backfill/params phases run. */
  heavy: boolean;
  /** Null while TESSERA_BACKEND_URL is unset/empty (the maintainer's off switch
   * for CIP-179 surveys); the surveys phase is gated out entirely. */
  tessera: SurveysTessera | null;
  /**
   * Our Pinata group, the delete-capable token, and a Koios client for the
   * other network, which the collector asks before it deletes. Null disables
   * the collector.
   */
  pinGc: { groupId: string; jwt: string; otherNetworkKoios: Pick<GovSyncKoios, 'anchoredHashes'> } | null;
  /** Service binding to the app worker, which alone bundles the Governance
   * Review editions. Null where the binding is absent (preprod, local runs),
   * which gates the review-announce phase out. */
  site: SiteFetcher | null;
  /**
   * Koios client for the treasury-contract-names and treasury-flows phases: no
   * retries and a short timeout, so the requests a phase makes are the real
   * requests of a tick.
   */
  contractNamesKoios: ContractNameKoios & FlowKoios;
  /** SundaeSwap's treasury API. Null while SUNDAE_TREASURY_URL is unset or
   * empty, which gates the treasury-flows phase out entirely. */
  flowSource: FlowSource | null;
  state: GovernanceSyncState;
  /** Counts every D1 query of the run, so the DRep groups phase sizes its work to what is left. */
  meter: QueryMeter;
}

/**
 * Values that genuinely flow between phases in one run, kept apart from the
 * immutable config above so the type says which fields a phase may write.
 * Mirrors DrepSyncState.
 */
export interface GovernanceSyncState {
  /**
   * False until discovery completes without losing an import. Only the pin
   * collector reads it, and it has to: its "is this document anchored" test is
   * a join against our own governance_actions, so a run that dropped an import
   * would read a freshly anchored document as unreferenced and delete it.
   * A `when` predicate cannot express this, since the registry evaluates every
   * predicate before the first phase runs.
   */
  mirrorHealthy: boolean;
  /** False until CIP-0185 addendum chain discovery completes cleanly. */
  addendumsHealthy: boolean;
}

export function initialGovernanceSyncState(): GovernanceSyncState {
  return { mirrorHealthy: false, addendumsHealthy: false };
}

// Per-run tally budget: each run tallies at most this many (stale-first), paced
// apart, and the backlog drains over a few runs. Kept small so that even when
// every Koios call runs to the 25s timeout the run stays well within cron limits.
const TALLY_LIMIT = 12;
// See the pin-gc phase comment: chosen against the per-invocation D1 budget.
const PIN_GC_LIMIT = 50;
const TALLY_PACE_MS = 200;

/** Short random hex for topic slug suffixes. */
function randSuffix(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(4)));
}

const heavyOnly = (ctx: GovernanceSyncContext) => ctx.heavy;

export const governancePhases: readonly SyncPhaseDef<GovernanceSyncContext>[] = [
  {
    name: 'discovery',
    primary: true,
    run: async (ctx) => {
      const disc = await syncGovernanceActions({
        koios: ctx.koios, db: ctx.db, network: ctx.cfg.network, now: ctx.now, rand: randSuffix, gateway: ctx.gateway,
      });
      console.log(
        `[gov-sync] total=${disc.total} created=${disc.created} deferred=${disc.deferred}` +
          ` skipped=${disc.skipped} failed=${disc.failed}`,
      );
      // Recorded for the pin collector, which must not delete on a mirror that
      // just lost an import. A deferred action is not a lost import: its row is
      // written, so its anchor hash protects the pin.
      // Set after the sync returned, so a throw leaves it false.
      ctx.state.mirrorHealthy = disc.failed === 0;
      return { items: disc.total, failed: disc.failed };
    },
  },
  {
    // Open the threads discovery held back because the action's anchor was not
    // readable yet (a freshly pinned IPFS document, typically). Every tick, not
    // heavy-only: the whole point is to get the thread out within minutes, and
    // the candidate set is empty on a settled run.
    name: 'gov-deferred-topics',
    run: async (ctx) => {
      const r = await createDeferredGovTopics({
        db: ctx.db, network: ctx.cfg.network, now: ctx.now, rand: randSuffix, fetchImpl: fetch, gateway: ctx.gateway, limit: 10,
      });
      if (r.scanned > 0) {
        console.log(`[gov-deferred-topics] scanned=${r.scanned} created=${r.created} deferred=${r.deferred} failed=${r.failed}`);
      }
      return { items: r.created, failed: r.failed };
    },
  },
  {
    // CIP-179 surveys mirrored from the Tessera backend. Right after discovery
    // so an action imported this run opens its linked survey's thread in the
    // same run. Every tick: the phase is one change request when nothing moved.
    name: 'surveys',
    when: (ctx) => ctx.tessera !== null,
    run: async (ctx) => {
      if (!ctx.tessera) return { items: 0 };
      const r = await syncSurveys({
        db: ctx.db, tessera: ctx.tessera, now: ctx.now, rand: randSuffix,
      });
      console.log(
        `[surveys] notReady=${r.notReady} written=${r.written} published=${r.published}` +
          ` rolledBack=${r.rolledBack} finalCounts=${r.finalCounts} tallies=${r.tallies}` +
          ` failed=${r.failed}`,
      );
      return { items: r.written + r.published + r.finalCounts + r.tallies, failed: r.failed };
    },
  },
  {
    // The tip lookup lives inside the tally phase: tallies are its only consumer,
    // so a tip failure surfaces as a failed tallies phase, not a failed discovery.
    name: 'tallies',
    when: heavyOnly,
    run: async (ctx) => {
      const tip = await ctx.koios.tip();
      const tally = await syncGovernanceTallies({
        koios: ctx.koios,
        db: ctx.db,
        currentEpoch: tip.epoch_no,
        now: ctx.now,
        network: ctx.cfg.network,
        limit: TALLY_LIMIT,
        paceMs: TALLY_PACE_MS,
      });
      console.log(`[gov-tally] active=${tally.active} updated=${tally.updated} frozen=${tally.frozen} reSynced=${tally.reSynced} failed=${tally.failed}`);
      return { items: tally.updated + tally.reSynced, failed: tally.failed };
    },
  },
  {
    // Re-date gov_status feed events to their on-chain epoch boundary when the stored
    // time drifted (e.g. a backlog of terminal transitions caught up in one run, which
    // would otherwise all read "just now"). Pure D1, only-changed; a no-op once settled.
    name: 'gov-status-times',
    when: heavyOnly,
    run: async (ctx) => {
      const fixed = await backfillGovStatusTimes({ db: ctx.db, network: ctx.cfg.network, limit: 500 });
      console.log(`[gov-status-times] scanned=${fixed.scanned} updated=${fixed.updated}`);
      return { items: fixed.updated };
    },
  },
  {
    name: 'voted-power',
    when: heavyOnly,
    run: async (ctx) => {
      const backfill = await backfillVotedPower({ koios: ctx.koios, db: ctx.db, limit: 25, now: ctx.now });
      console.log(`[gov-backfill] scanned=${backfill.scanned} updated=${backfill.updated} failed=${backfill.failed}`);
      return { items: backfill.updated, failed: backfill.failed };
    },
  },
  {
    name: 'threshold-backfill',
    when: heavyOnly,
    run: async (ctx) => {
      const bf = await backfillThresholdSnapshots({ koios: ctx.koios, db: ctx.db, now: ctx.now, network: ctx.cfg.network, limit: 15, paceMs: 100 });
      console.log(`[gov-threshold-backfill] actions=${bf.actions} failed=${bf.failed}`);
      return { items: bf.actions, failed: bf.failed };
    },
  },
  {
    name: 'metadata',
    when: heavyOnly,
    run: async (ctx) => {
      const metaBackfill = await backfillActionMetadata({ db: ctx.db, network: ctx.cfg.network, now: Date.now(), fetchImpl: fetch, gateway: ctx.gateway, limit: 10 });
      console.log(`[gov-meta-backfill] scanned=${metaBackfill.scanned} updated=${metaBackfill.updated} failed=${metaBackfill.failed}`);
      return { items: metaBackfill.updated, failed: metaBackfill.failed };
    },
  },
  {
    // Reconcile topic titles + opening posts with the (now-present) action title. Runs
    // after the metadata phase so a title recovered this run is propagated to its topic in
    // the same run. Pure D1, only-changed; a settled run writes nothing.
    name: 'gov-titles',
    when: heavyOnly,
    run: async (ctx) => {
      const titles = await backfillGovTopicTitles({ db: ctx.db, network: ctx.cfg.network, limit: 200 });
      console.log(`[gov-title-backfill] scanned=${titles.scanned} updated=${titles.updated}`);
      // Openers of actions without an abstract: keep the stand-in line in step with
      // the anchor verdict. A handful of rows, only-changed.
      const openers = await backfillGovOpenersWithoutAbstract({ db: ctx.db, network: ctx.cfg.network, limit: 200 });
      console.log(`[gov-opener-backfill] scanned=${openers.scanned} updated=${openers.updated}`);
      return { items: titles.updated + openers.updated };
    },
  },
  {
    name: 'addendums',
    when: (ctx) => addendumsAvailable(ctx.cfg.network),
    run: async (ctx) => {
      const res = await syncAddendums({
        db: ctx.db,
        koios: ctx.koios,
        network: ctx.cfg.network,
        now: Math.floor(ctx.now / 1000),
        gateway: ctx.gateway,
        budget: allowance(ctx.meter, ADDENDUMS_QUERY_SHARE),
        cleanupHostedDocs: ctx.heavy,
      });
      if (res.healthy) ctx.state.addendumsHealthy = true;
      console.log(
        `[addendums] healthy=${res.healthy} anchors=${res.anchorsDiscovered} fetched=${res.addendumsFetched}` +
          ` authors=${res.authorSetsResolved} evaluated=${res.evaluated}`,
      );
      return { items: res.anchorsDiscovered + res.addendumsFetched + res.evaluated };
    },
  },
  {
    // Unpin InfoAction metadata documents that no governance action anchored:
    // abandoned submissions, and anything pinned to abuse the submit endpoint.
    // After 'metadata' so a document confirmed this run is never a candidate.
    //
    // Sized against the D1 query budget, which is the binding limit here and not
    // subrequests: each candidate costs a claim plus one terminal write, so 50
    // is ~101 queries of the 1000 an invocation gets, leaving room for the nine
    // phases behind this one. Drain rate is the lesser concern, since the seven
    // day grace means this is never racing a live submission.
    name: 'pin-gc',
    when: (ctx) => ctx.heavy && ctx.pinGc !== null,
    run: async (ctx) => {
      // Narrowing only: `when` already required it. Configuring no group keeps
      // the phase out of the run entirely, which is the refusal that matters.
      const gc = ctx.pinGc;
      if (!gc) return { items: 0 };
      // The anchored test is a join against our own mirror, so a run that lost
      // an import would read a freshly anchored document as unreferenced.
      if (!ctx.state.mirrorHealthy) {
        // Discovery logs its own counts, so this only says it stood down.
        console.log('[pin-gc] skipped: discovery did not complete cleanly');
        return { items: 0 };
      }
      const res = await collectUnreferencedPins({
        db: ctx.db,
        remover: makePinataRemover(gc.jwt),
        groupId: gc.groupId,
        anchoredElsewhere: (hashes) => gc.otherNetworkKoios.anchoredHashes(hashes),
        now: Math.floor(ctx.now / 1000),
        limit: PIN_GC_LIMIT,
        excludeKinds:
          addendumsAvailable(ctx.cfg.network) && !ctx.state.addendumsHealthy ? ['cip185'] : undefined,
        protectAddendumAnchors: addendumsAvailable(ctx.cfg.network),
      });
      console.log(
        `[pin-gc] scanned=${res.scanned} deleted=${res.deleted} failed=${res.failed} foreign=${res.foreign}` +
          ` elsewhere=${res.elsewhere} backlog=${res.backlog}`,
      );
      return { items: res.deleted, failed: res.failed };
    },
  },
  {
    // Correct post dates for existing no-reply governance topics (sync-time -> submission
    // time). Idempotent: a no-op once corrected. The whole backlog is low hundreds, so
    // one generous limit drains it in a single run.
    name: 'post-dates',
    when: heavyOnly,
    run: async (ctx) => {
      const postDate = await backfillGovTopicSubmittedAt({ db: ctx.db, network: ctx.cfg.network, limit: 500 });
      console.log(`[gov-postdate-backfill] scanned=${postDate.scanned} updated=${postDate.updated}`);
      return { items: postDate.updated };
    },
  },
  {
    // Recompute the materialized trending sort key so the list page can order and
    // page in the database. Runs after discovery, tallies, and the post-date backfill so
    // it folds in everything this run changed. Only-changed writes; a no-op once settled.
    name: 'trending',
    when: heavyOnly,
    run: async (ctx) => {
      const trending = await refreshTrendingScores({ db: ctx.db });
      console.log(`[gov-trending] scanned=${trending.scanned} updated=${trending.updated}`);
      return { items: trending.updated };
    },
  },
  {
    // Refresh the cached CIP-1694 voting thresholds + committee quorum. Changes
    // only via governance, so this is a cheap once-per-run call with an
    // only-changed write (see governance/paramsSync.ts for the details).
    name: 'params',
    when: heavyOnly,
    run: async (ctx) => {
      const r = await syncProtocolParams({ koios: ctx.koios, db: ctx.db, now: ctx.now });
      return { items: r.written };
    },
  },
  {
    // Extend the per-field log of protocol parameter changes by the epochs Koios
    // has beyond the log state (one range read), then link the rows an enacted
    // ParameterChange or HardForkInitiation wrote. Heavy-only: parameters move once per epoch at most.
    name: 'param-log',
    when: heavyOnly,
    run: async (ctx) => {
      const r = await syncParamLog({ db: ctx.db, koios: ctx.koios, cfg: ctx.cfg, now: ctx.now });
      console.log(`[gov-param-log] from=${r.fromEpoch} to=${r.toEpoch} inserted=${r.inserted} linked=${r.linked}`);
      return { items: r.inserted + r.linked };
    },
  },
  {
    // Extend the per epoch reserves, treasury and supply the reward history charts
    // read, one Koios range read. Heavy-only: the pots move once per epoch.
    name: 'epoch-totals',
    when: heavyOnly,
    run: async (ctx) => {
      const r = await syncEpochTotals({ db: ctx.db, koios: ctx.koios, cfg: ctx.cfg, now: ctx.now });
      console.log(`[gov-epoch-totals] inserted=${r.inserted} to=${r.toEpoch}`);
      return { items: r.inserted };
    },
  },
  {
    // Precompute the pool distribution for the parameter change impact panels:
    // one Koios read per epoch, stored as a single D1 row that the routes serve.
    // Heavy-only: the distribution moves once per epoch, a lagging epoch at the
    // boundary is retried on the next heavy tick.
    name: 'pool-economics',
    when: heavyOnly,
    run: async (ctx) => {
      const r = await syncPoolEconomics({ db: ctx.db, koios: ctx.koios, cfg: ctx.cfg, now: ctx.now });
      console.log(`[gov-pool-economics] epoch=${r.epoch} written=${r.written} failed=${r.failed}`);
      return { items: r.written, failed: r.failed };
    },
  },
  {
    // Render and store the protocol parameter share cards whose version changed
    // with this run's log and totals, so a preview bot never waits for a render.
    // Asks the app through the service binding, which preprod does not have:
    // there a card renders on its first request and is stored once per change.
    name: 'param-og',
    when: (ctx) => ctx.site !== null && ctx.heavy,
    run: async (ctx) => {
      const r = await warmParamCards(ctx.site!, ctx.cfg.siteOrigin);
      if (r.failed > 0) console.warn(`[gov-param-og] requested=${r.requested} failed=${r.failed}`);
      return { items: r.requested - r.failed, failed: r.failed };
    },
  },
  {
    // Announce a newly deployed Governance Review edition to every account,
    // delivered by the notifications cron's webpush/telegram phases on the next
    // tick. Runs only where the binding to the app worker exists, which is
    // mainnet, the one network with a review. Heavy ticks only: an edition goes
    // out every few epochs, so a quarter-hour of delay costs nothing.
    name: 'review-announce',
    when: (ctx) => ctx.site !== null && ctx.heavy,
    run: async (ctx) => {
      const latest = await fetchLatestEdition(ctx.site!, ctx.cfg.siteOrigin);
      const outcome = latest ? await announceLatestEdition(ctx.db, latest, Date.now()) : 'none';
      if (outcome !== 'none') console.log(`[review-announce] ${outcome} edition=${latest!.edition}`);
      return { items: outcome === 'announced' ? 1 : 0 };
    },
  },
  {
    // Re-resolve delegator follows whose last Koios check is a day or more stale
    // (or never attempted). gov-sync works in unix milliseconds throughout;
    // delegator_follows timestamps are unix seconds (like users.last_verified_at),
    // so convert once here. The due window inside refreshBulk caps this to at most
    // one Koios attempt per address per day. Heavy-only (every 15 min): a day-capped
    // refresh gains nothing from the 5-minute cadence and it is a Koios call.
    name: 'delegation-refresh',
    when: heavyOnly,
    run: async (ctx) => {
      const nowSec = Math.floor(Date.now() / 1000);
      const res = await refreshBulk(ctx.db, ctx.koios, nowSec);
      console.log(`[delegation-refresh] attempted=${res.attempted} resolved=${res.resolved} changed=${res.changed} failed=${res.failed} unknown=${res.unknown}`);
      return { items: res.resolved, failed: res.failed };
    },
  },
  {
    // Erasure: a deleted post's text is removed from every store it lives in once
    // its retention window has passed. Runs before the cip100 phase, but the
    // order is not load-bearing: the two phases operate on disjoint row sets.
    name: 'post-erasure',
    run: async (ctx) => {
      const r = await runPostErasureSweep(ctx.db, { now: ctx.now, limit: 200 });
      // Logged only when there is something to say, but `remaining` and `failed`
      // are always part of it: a backlog that is not draining has to be visible
      // rather than reading as a quiet run.
      if (r.stamped > 0 || r.erased > 0 || r.failed > 0 || r.remaining > 0) {
        console.log(
          `[post-erasure] stamped=${r.stamped} erased=${r.erased} failed=${r.failed} remaining=${r.remaining}`,
        );
      }
      return { items: r.erased, failed: r.failed };
    },
  },
  {
    // CIP-100 documents: a bounded reconcile batch. Cheap enough for every tick,
    // and running it often keeps the citable state close to the live state.
    name: 'cip100',
    run: async (ctx) => {
      const r = await runCip100Sync(ctx.db, {
        origin: originForNetwork(ctx.cfg.network),
        network: ctx.cfg.network,
        now: ctx.now,
        limit: 200,
      });
      console.log(`[cip100] reconciled=${r.reconciled} skipped=${r.skipped} failed=${r.failed}`);
      return { items: r.reconciled, failed: r.failed };
    },
  },
  {
    // One treasury recipient per tick: the name its SundaeSwap treasury
    // contract published on chain. Bounded by a 12-request budget on a client
    // without retries. Before drep-groups, which must stay last.
    name: 'treasury-contract-names',
    run: async (ctx) => {
      const r = await syncContractNames({ db: ctx.db, koios: ctx.contractNamesKoios, cfg: ctx.cfg, now: ctx.now });
      return { items: r.checked ? 1 : 0, failed: r.failed };
    },
  },
  {
    // What the treasury contracts did with their money, at most hourly: one
    // request to the treasury API and at least three to Koios. Before drep-groups,
    // which must stay last.
    name: 'treasury-flows',
    when: (ctx) => ctx.heavy && ctx.flowSource != null,
    run: async (ctx) => {
      if (!ctx.flowSource) return { items: 0, failed: 0 };
      const r = await syncContractFlows({ db: ctx.db, koios: ctx.contractNamesKoios, source: ctx.flowSource, cfg: ctx.cfg, now: ctx.now });
      return { items: r.checked, failed: r.failed };
    },
  },
  {
    // DRep groups: ingest, engine, jobs and profile upkeep under the groups lease. Last, so it sizes
    // its work to the queries the earlier phases left. A light tick leaves most of the allowance, a
    // heavy tick may leave too little, then the phase skips steps and the next tick continues.
    name: 'drep-groups',
    when: (ctx) => drepGroupsAvailable(ctx.cfg.network),
    run: async (ctx) => {
      const report = await runDrepGroupsPhase({
        db: ctx.db,
        koios: ctx.koios,
        meter: ctx.meter,
        gateway: ctx.gateway ?? null,
        network: ctx.cfg.network,
        now: ctx.now,
      });
      return toPhaseResult(report);
    },
  },
];
