# Local development

Requires Node 24+. Local and preview run against the Cardano preprod testnet; set `CARDANO_NETWORK=preprod` in `.dev.vars`.

- `cp .dev.vars.example .dev.vars`: preprod config with every optional variable listed and commented out
- `npm install`
- `npm run db:migrate:local`: set up the local database (apply all migrations). Required before the first `npm run dev`; see [Database setup](#database-setup)
- `npm run db:seed:local`: optional fake forum data for local UI work; see [Seeding fake data](#seeding-fake-data)
- `npm run db:seed:from-main`: in a secondary git worktree, copy the primary worktree's local D1, KV and R2 state so the worktree renders real data without a sync (stop the dev server first)
- `npm run dev`: app dev server (Astro, with HMR)
- `npm test`: unit and integration tests
- `npm run typecheck`: type check
- `npm run lint`: lint with Biome (CI gate); `npm run lint:fix` applies safe fixes
- `npm run format`: format with Biome (`npm run format:check` to verify only)
- `npm run preview`: production build served via `wrangler dev`
- `npm run preflight`: the CI checks in one go except the browser tests, run before opening a pull request
- `npm run check:deployed`: verify the live site serves the assets its HTML references, after a deploy

## Database setup

The forum and governance pages read from a Cloudflare D1 (SQLite) database. In local dev both the app (through `@astrojs/cloudflare`) and the `gov-sync` cron worker use an on-disk D1 under `.wrangler/state`. That file is created automatically the first time a worker runs, but it has no tables until you apply the migrations, so a fresh clone fails with `no such table` on any page that touches the database. That missing schema is the "no database" problem a new fork hits.

Apply every migration in `migrations/` to the local database once, from the repo root:

```sh
npm run db:migrate:local        # wraps: wrangler d1 migrations apply DB --local --persist-to .wrangler/state
```

`DB` is the binding name (not the database name), and `--local` targets the SQLite file under `.wrangler/state`; the remote database is never touched. The app and the cron worker share the same `database_id` and the same `.wrangler/state`, so this single command migrates the database for both: there is nothing to migrate per worker. Re-run it whenever new files land in `migrations/`.

After migrating, the database exists but is empty: no governance actions, DReps, or tallies yet. None of that data ships in the repo. There are two ways to fill it: the seed script (fake data, instant, no network) or the governance syncs (real on-chain data), described in the next two sections. Local dev never fires the cron triggers on its own (the "crons don't run" you may have seen is expected, not a bug).

## Seeding fake data

For working on the forum UI you usually do not need real chain data. The seed script inserts a coherent fake data set: a handful of DReps, SPOs, and a CC member, discussion threads with conversations and replies, two governance actions with tallies and per-DRep votes, reactions, and one community-hidden post:

```sh
npm run db:seed:local           # wraps: wrangler d1 execute DB --local --file scripts/seed-dev.sql
```

It is re-runnable: every seeded row carries a recognizable id and is deleted and re-inserted on each run, so it also resets whatever you clicked together while testing. Timestamps are relative to "now" and the epoch numbers are calibrated for preprod, so the UI always looks current. Seed data and real synced data can coexist; re-seeding never touches synced rows. Local only: the script is never meant to run against a remote database.

## Running a governance sync locally

On-chain data is ingested by a standalone Cloudflare cron worker at `workers/gov-sync` that shares the app's D1 database. It has four cron triggers, and the worker dispatches on the cron expression, so to run a specific sync locally you pass that expression to `/__scheduled`. An expression the worker does not know is refused with a logged error rather than falling back to a default. Start the worker once, then trigger the run you need:

```sh
npm run sync:dev                                       # terminal 1: start the worker (wrangler dev, scheduled enabled)

# terminal 2: trigger a single run. Keep the * inside quotes so the shell does not expand them.
curl "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"     # governance actions (5-min cron); tallies and backfills only when the current minute is a multiple of 15
curl "http://localhost:8787/__scheduled?cron=2-59/5+*+*+*+*"  # notification fan-out + delegation digest + push/Telegram dispatch (5-min cron, two minutes after governance)
curl "http://localhost:8787/__scheduled?cron=*/20+*+*+*+*"    # per-post DRep vote lists (20-min cron)
curl "http://localhost:8787/__scheduled?cron=0+*/6+*+*+*"      # DRep profiles + voting power (6-hourly cron)
```

It polls Koios (preprod locally, per `CARDANO_NETWORK`) and writes to D1. Stake Participation on the governance overview needs the DRep run (it fills `dreps.voting_power`); the voted share also needs the vote run. The cron expressions mirror `src/lib/freshness.ts`.

On both networks the governance run ends with the `drep-groups` phase, which ingests DRep group events (metadata label 8416) at a safe depth of 10 blocks. It holds a lease in D1 so two runs never overlap and it works within a counted share of the run's D1 query allowance. Its tables come from `migrations/0124_drep_groups.sql` and later group migrations, applied manually per network with `npm run db:migrate:preprod` and `npm run db:migrate:mainnet`, never on deploy. To reprocess events from a block height, run `scripts/drep-groups-truncate.sh <preprod|mainnet> <height>`. It rewinds the processed state and does not reduce storage.

Group actions built on DRepTalk (founding, joins and leaves, approvals, policy and profile updates, dissolving) need `migrations/0126_drep_group_actions.sql` on top, applied the same way. It widens `pending_multisig_tx` for group transactions (subject, required signers, the initiator's fee inputs, validity end, resolution) and adds `drep_group_own_outcomes`, `drep_group_policy_keys`, `drep_group_anchor_refs`, `drep_group_join_notify` and `drep_group_profile_docs`. After the engine runs, the same phase resolves submitted group actions from the verdicts the engine wrote, marks actions whose validity ended without inclusion or whose fee input was spent, and drains the join request notifications. In the 6-hourly run (`cron=0+*/6+*+*+*`), `group-profile-docs-gc` deletes unanchored hosted profile documents after a 7 day grace, and `group-action-retention` deletes resolved group actions after 90 days. Locally, the group pages, the founding wizard at `/groups/new/` and the signing pages at `/groups/sign/<id>/` work against preprod. The founding and signing flows need a registered preprod key DRep in the browser wallet.

The first DRep run is the heavy one without a `KOIOS_API_KEY`: it enumerates every DRep from an empty database, which is rate-limit heavy on anonymous Koios. Set `KOIOS_API_KEY` in `.dev.vars` before the first run; a free [koios.rest](https://koios.rest) account is enough for local work (a Pro key is recommended for production), and the same token works on every network (see [Deployment](deployment.md)). Subsequent runs are incremental and much lighter.

The sync is built to survive a bad run. Koios calls retry transient failures (5xx, 429, network errors) with exponential backoff and honor `Retry-After`; all writes are idempotent upserts, so a re-run resumes where the last one left off; and the DRep run caps its CIP-119 anchor fetches per run, marking the rest `deferred` so a large backlog drains over the next few runs instead of exceeding the Workers subrequest limit. Every run is recorded in the `sync_runs` table with an `ok` / `partial` / `error` status and per-phase outcomes (one failing pass no longer skips the rest); `/debug/sync` shows the recent runs, durations, item counts, errors, and the next scheduled run.

---

See also: [Deployment](deployment.md) · [Contributing](../CONTRIBUTING.md) · [README](../README.md)
