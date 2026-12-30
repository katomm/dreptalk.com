/// <reference types="@cloudflare/workers-types" />
// Standalone cron worker: four triggers share this handler, dispatched on
// event.cron against the constants in src/lib/freshness.js (kept in sync with
// wrangler.toml's `crons`).
//   */5 * * * *      discover governance actions; the heavy active-action
//                     tallies + backfills only run on the quarter-hours
//                     (scheduled minute % 15 === 0).
//   2-59/5 * * * *    drain the delegator fan-out and dispatch pending web
//                     push/Telegram notifications, two minutes after each
//                     governance tick, in its own counted D1 query budget.
//   */20 * * * *      refresh the larger per-post vote lists (active actions only).
//   0 */6 * * *       enumerate every registered DRep and persist profile data.
// Shares the app's D1 database.
//
// This entry only builds the runtime context (bindings, Koios client, gates)
// and dispatches the cron kind to its phase registry in src/lib/sync/phases/;
// the phases themselves are ordinary testable application modules. Every run
// is recorded in the sync_runs table via recordSyncRun: each phase fails in
// isolation (a Koios hiccup in one phase no longer skips the rest), and the
// run row carries ok/partial/error plus per-phase outcomes for /debug/sync.
//
// Deployed separately from the app via Cloudflare Workers Builds. The build
// trigger watches the whole repository (watch path `*`), so changes to the
// shared src/lib code this worker bundles redeploy it automatically on merge.

import { resolveNetwork } from '../../../src/lib/config/network.js';
import { createKoiosClient } from '../../../src/lib/koios/client.js';
import { dedicatedGatewayFromEnv } from '../../../src/lib/governance/metadata.js';
import { resolveCronKind } from '../../../src/lib/freshness.js';
import { recordSyncRun, type PhaseFn } from '../../../src/lib/sync/runRecorder.js';
import type { SyncPhaseOutcome } from '../../../src/lib/db/syncRuns.js';
import { runPhases } from '../../../src/lib/sync/phases/registry.js';
import type { CoreSyncContext } from '../../../src/lib/sync/phases/context.js';
import { governancePhases, initialGovernanceSyncState } from '../../../src/lib/sync/phases/governance.js';
import { notificationPhases } from '../../../src/lib/sync/phases/notifications.js';
import { votePhases } from '../../../src/lib/sync/phases/votes.js';
import { drepPhases, initialDrepSyncState } from '../../../src/lib/sync/phases/dreps.js';
import { imagesDownscaler } from '../../../src/lib/dreps/avatarStore.js';
import { createTesseraClient } from 'cardano-tessera-client';
import { createFlowSource } from '../../../src/lib/treasury/contractFlowsSync.js';
import { countingDb } from '../../../src/lib/sync/queryBudget.js';
import { sendWebPush, type VapidConfig } from '../../../src/lib/push/webPush.js';
import { sendTelegramMessage } from '../../../src/lib/push/telegram.js';

// The binding shapes live once on the global Cloudflare.Env augmentation
// (src/env.d.ts, same TS program); this worker only narrows DB to required
// since every phase needs the database.
interface Env extends Cloudflare.Env {
  DB: D1Database;
  /** SundaeSwap's treasury API. Empty or unset switches the treasury-flows phase off. */
  SUNDAE_TREASURY_URL?: string;
}

/** R2 bucket for mirrored avatars/logos; a missing binding skips those phases (warned once per run). */
function avatarsBinding(env: Env): R2Bucket | null {
  if (!env.AVATARS) {
    console.warn('[gov-sync] AVATARS binding missing; avatar phases skipped');
    return null;
  }
  return env.AVATARS;
}

/** Both VAPID keys must be set (the private key is a secret) or push dispatch fails soft. */
function buildVapid(env: Env, siteOrigin: string): VapidConfig | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: siteOrigin };
}

/** The context core every registry shares: bindings resolved, Koios client built. */
function buildCore(env: Env): CoreSyncContext {
  const cfg = resolveNetwork(env.CARDANO_NETWORK ?? null);
  // proposal_voting_summary / proposal_votes are heavy aggregations that can take
  // 10-25s when Koios is under load. The default 10s timeout drops them and the
  // action never syncs, so wait longer here and retry transient failures with
  // exponential backoff (500ms then 1s, plus any server-sent Retry-After). The
  // per-run limits in the phase registries bound the worst-case wall time.
  const koios = createKoiosClient({
    baseUrl: cfg.koiosBaseUrl,
    token: env.KOIOS_API_KEY || undefined,
    timeoutMs: 25_000,
    retries: 2,
    retryDelayMs: 500,
  });
  // Dedicated Pinata gateway for anchor reads: the public gateways rate limit
  // this worker's shared egress. Both secrets or neither, and never logged.
  const gateway = dedicatedGatewayFromEnv(env.PINATA_GATEWAY_URL, env.PINATA_GATEWAY_KEY);
  return { db: env.DB, koios, cfg, now: Date.now(), gateway };
}

export default {
  async scheduled(event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    // Await the sync directly: it is the handler's whole job, so the runtime
    // keeps the invocation alive until it finishes (and `wrangler dev
    // --test-scheduled` only returns once it resolves).
    try {
      // Strict dispatch: an unknown cron runs nothing. Falling back to the
      // governance sync here would let a toml/constant typo silently run the
      // wrong sync on that schedule with no error.
      const kind = resolveCronKind(event.cron);
      if (!kind) {
        console.error(
          `[gov-sync] unknown cron "${event.cron}": no sync dispatched. Align wrangler.toml crons with the CRON_* constants in src/lib/freshness.ts.`,
        );
        return;
      }
      // Discovery runs every 5 min; its heavy tally/backfill phases run only on
      // the quarter-hours (minute % 15 === 0), so those keep the old 15-min
      // cost. Notifications run on their own trigger two minutes later. The
      // vote trigger fires every 20 min; the badges phase inside it is the
      // biggest D1 consumer, so it runs only on the top of the hour.
      const minute = new Date(event.scheduledTime).getUTCMinutes();
      const core = buildCore(env);
      // Built once per run; the Images binding is optional everywhere it is used.
      const downscale = env.IMAGES ? imagesDownscaler(env.IMAGES) : undefined;
      // outcomes is the recorder's live list of this run's finished phases.
      const run = (phase: PhaseFn, outcomes: readonly SyncPhaseOutcome[]): Promise<void> => {
        switch (kind) {
          case 'dreps': {
            const ctx = {
              ...core,
              avatars: avatarsBinding(env),
              downscale,
              state: initialDrepSyncState(),
              outcomes,
            };
            return runPhases(drepPhases, ctx, phase);
          }
          case 'votes': {
            const ctx = {
              ...core,
              hourly: minute === 0,
              avatars: avatarsBinding(env),
              downscale,
            };
            return runPhases(votePhases, ctx, phase);
          }
          case 'notifications': {
            // Every query of this run is counted: the phases size their work to
            // what is left of the invocation's D1 query budget.
            const counted = countingDb(core.db);
            const ctx = {
              ...core,
              db: counted.db,
              meter: counted.meter,
              vapid: buildVapid(env, core.cfg.siteOrigin),
              telegramBotToken: env.TELEGRAM_BOT_TOKEN ?? null,
              senders: { webpush: sendWebPush, telegram: sendTelegramMessage },
            };
            return runPhases(notificationPhases, ctx, phase);
          }
          default: {
            // Every governance query is counted so the groups phase can size its
            // work to what the earlier phases left.
            const counted = countingDb(core.db);
            const ctx = {
              ...core,
              db: counted.db,
              meter: counted.meter,
              heavy: minute % 15 === 0,
              // Non-empty TESSERA_BACKEND_URL switches the surveys phase on
              // (set on both networks). The client itself refuses a backend whose
              // /health network differs from this deployment's, or whose
              // contract major is not the one it was written against. Ten
              // seconds per request, body included: a stalled body with nothing
              // armed would park this phase and every phase behind it.
              tessera: env.TESSERA_BACKEND_URL
                ? createTesseraClient({
                    baseUrl: env.TESSERA_BACKEND_URL,
                    network: core.cfg.network,
                    timeoutMs: 10_000,
                  })
                : null,
              // Both halves required. The group is what proves a file is ours
              // to delete on an account shared with another project; the token
              // is the same PINATA_JWT the app uploads with, since Pinata has no
              // permission tier that can create a file but not delete one.
              // The other network's Koios answers whether a document this
              // network uploaded first also backs an anchor over there. The
              // token is tied to the account tier, so it works on both.
              pinGc:
                env.PINATA_GOV_GROUP_ID && env.PINATA_JWT
                  ? {
                      groupId: env.PINATA_GOV_GROUP_ID,
                      jwt: env.PINATA_JWT,
                      otherNetworkKoios: createKoiosClient({
                        baseUrl: resolveNetwork(core.cfg.network === 'preprod' ? 'mainnet' : 'preprod').koiosBaseUrl,
                        token: env.KOIOS_API_KEY || undefined,
                        timeoutMs: 25_000,
                        retries: 2,
                        retryDelayMs: 500,
                      }),
                    }
                  : null,
              // Mainnet only, set in wrangler.toml: the app worker that serves
              // the Governance Review editions, for the review-announce phase.
              site: env.SITE ?? null,
              // No retries and a short timeout, so the phase's request budget
              // bounds the real requests and the wall time of a tick.
              contractNamesKoios: createKoiosClient({
                baseUrl: core.cfg.koiosBaseUrl,
                token: env.KOIOS_API_KEY || undefined,
                timeoutMs: 10_000,
                retries: 0,
              }),
              flowSource: env.SUNDAE_TREASURY_URL ? createFlowSource(env.SUNDAE_TREASURY_URL) : null,
              state: initialGovernanceSyncState(),
            };
            return runPhases(governancePhases, ctx, phase);
          }
        }
      };
      const summary = await recordSyncRun(env.DB, kind, run);
      console.log(
        `[sync-run] kind=${kind} status=${summary.status} items=${summary.items} failed=${summary.failed}` +
          (summary.error ? ` error=${summary.error}` : ''),
      );
    } catch (err) {
      console.error(`[gov-sync] scheduled run failed (cron=${event.cron})`, err);
    }
  },

  // The cron drives scheduled() in production. This handler only reports health;
  // it deliberately does not run a sync, so there is no unauthenticated trigger.
  // Locally, use `wrangler dev --test-scheduled` and hit /__scheduled.
  async fetch(): Promise<Response> {
    return new Response('dreptalk gov-sync worker: scheduled cron only.\n', {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  },
};
