// Gating rules of the three phase registries. The `when` predicates read only
// gates and optional bindings, so stand-in contexts exercise them without a
// Workers runtime. The tests assert the rules (which gate enables which phase,
// the orderings that matter) instead of full phase lists, so adding an
// ungated phase needs no edit here. The contexts are built field-by-field
// (casts only on opaque runtime handles) so that a new context field breaks
// this file at compile time instead of silently evaluating undefined gates.
import { describe, it, expect } from 'vitest';
import type { CardanoNetwork, NetworkConfig } from '../../config/network.js';
import type { QueryMeter } from '../queryBudget.js';
import type { CoreSyncContext, GovSyncKoios } from './context.js';
import { activePhaseNames } from './registry.js';
import { governancePhases, type GovernanceSyncContext } from './governance.js';
import { notificationPhases, type NotificationsSyncContext } from './notifications.js';
import { votePhases, type VoteSyncContext } from './votes.js';
import { drepPhases, initialDrepSyncState, type DrepSyncContext } from './dreps.js';

const R2_STUB = {} as R2Bucket;

const core: CoreSyncContext = {
  db: {} as D1Database,
  koios: {} as GovSyncKoios,
  cfg: {} as NetworkConfig,
  now: 0,
};

function govCtx(
  heavy: boolean,
  opts: { tessera?: boolean; pinGc?: boolean; site?: boolean; flows?: boolean; network?: CardanoNetwork; meter?: QueryMeter } = {},
): GovernanceSyncContext {
  return {
    ...core,
    cfg: { network: opts.network } as NetworkConfig,
    meter: opts.meter ?? { used: () => 0 },
    heavy,
    tessera: opts.tessera ? ({} as GovernanceSyncContext['tessera']) : null,
    state: { mirrorHealthy: false, addendumsHealthy: false },
    pinGc: opts.pinGc
      ? { groupId: 'grp', jwt: 'jwt', otherNetworkKoios: { anchoredHashes: async () => new Set<string>() } }
      : null,
    site: opts.site ? { fetch: async () => new Response() } : null,
    contractNamesKoios: {} as GovernanceSyncContext['contractNamesKoios'],
    flowSource: opts.flows ? { load: async () => null } : null,
  };
}

function notificationsCtx(): NotificationsSyncContext {
  return {
    ...core,
    meter: { used: () => 0 },
    senders: {
      webpush: (() => {}) as unknown as NotificationsSyncContext['senders']['webpush'],
      telegram: (() => {}) as unknown as NotificationsSyncContext['senders']['telegram'],
    },
    vapid: null,
    telegramBotToken: null,
  };
}

function voteCtx(opts: { hourly?: boolean; avatars?: boolean } = {}): VoteSyncContext {
  return {
    ...core,
    hourly: opts.hourly ?? false,
    avatars: opts.avatars === false ? null : R2_STUB,
    downscale: undefined,
  };
}

function drepCtx(opts: { avatars?: boolean; network?: CardanoNetwork } = {}): DrepSyncContext {
  return {
    ...core,
    cfg: { network: opts.network ?? 'preprod' } as NetworkConfig,
    avatars: opts.avatars === false ? null : R2_STUB,
    downscale: undefined,
    state: initialDrepSyncState(),
    outcomes: [],
  };
}

function expectSinglePrimaryFirst(defs: readonly { name: string; primary?: boolean }[]) {
  expect(defs.filter((d) => d.primary).map((d) => d.name)).toEqual([defs[0].name]);
}

function expectUniqueNames(defs: readonly { name: string }[]) {
  const all = defs.map((d) => d.name);
  expect(new Set(all).size).toBe(all.length);
}

function expectBefore(names: string[], first: string, later: string) {
  expect(names, `${first} is active`).toContain(first);
  expect(names, `${later} is active`).toContain(later);
  expect(names.indexOf(first), `${first} runs before ${later}`).toBeLessThan(names.indexOf(later));
}

describe('governancePhases', () => {
  const allGates = govCtx(true, { tessera: true, pinGc: true, site: true, flows: true, network: 'preprod' });

  it('reaches every registered phase when all gates are open', () => {
    expect(activePhaseNames(governancePhases, allGates)).toEqual(governancePhases.map((d) => d.name));
  });

  it('runs discovery on every tick, the heavy phases only on a heavy tick', () => {
    const light = activePhaseNames(governancePhases, govCtx(false));
    const heavy = activePhaseNames(governancePhases, govCtx(true));
    expect(light).toContain('discovery');
    // A heavy tick only adds phases, it never drops one the light tick runs.
    for (const name of light) expect(heavy).toContain(name);
    for (const name of ['tallies', 'metadata', 'params', 'param-log', 'epoch-totals', 'pool-economics', 'delegation-refresh']) {
      expect(light).not.toContain(name);
      expect(heavy).toContain(name);
    }
  });

  it('announces review editions on heavy ticks with the app binding', () => {
    expect(activePhaseNames(governancePhases, govCtx(true, { site: true }))).toContain('review-announce');
    expect(activePhaseNames(governancePhases, govCtx(false, { site: true }))).not.toContain('review-announce');
    expect(activePhaseNames(governancePhases, govCtx(true))).not.toContain('review-announce');
  });

  it('warms the parameter share cards on heavy ticks with the app binding, after the epoch totals', () => {
    const names = activePhaseNames(governancePhases, govCtx(true, { site: true }));
    expectBefore(names, 'param-log', 'param-og');
    expectBefore(names, 'epoch-totals', 'param-og');
    expect(activePhaseNames(governancePhases, govCtx(false, { site: true }))).not.toContain('param-og');
    expect(activePhaseNames(governancePhases, govCtx(true))).not.toContain('param-og');
  });

  it('keeps the documented data dependencies in order', () => {
    const names = activePhaseNames(governancePhases, govCtx(true, { pinGc: true }));
    // A title recovered by metadata this run reaches its topic in the same run.
    expectBefore(names, 'metadata', 'gov-titles');
    // A document confirmed by metadata this run is never a pin-gc candidate.
    expectBefore(names, 'metadata', 'pin-gc');
    // Trending folds in the tallies and post dates written this run.
    expectBefore(names, 'tallies', 'trending');
    expectBefore(names, 'post-dates', 'trending');
    // The parameter log follows the protocol parameters refresh, the epoch totals follow the log,
    // the pool distribution follows the totals.
    expect(names.indexOf('param-log')).toBe(names.indexOf('params') + 1);
    expect(names.indexOf('epoch-totals')).toBe(names.indexOf('param-log') + 1);
    expect(names.indexOf('pool-economics')).toBe(names.indexOf('epoch-totals') + 1);
  });

  it('runs the surveys mirror only when the Tessera client is configured', () => {
    expect(activePhaseNames(governancePhases, govCtx(false))).not.toContain('surveys');
    expect(activePhaseNames(governancePhases, govCtx(true))).not.toContain('surveys');
    expect(activePhaseNames(governancePhases, govCtx(false, { tessera: true }))).toContain('surveys');
  });

  it('runs CIP-0185 addendums only on enabled networks and before pin-gc', () => {
    expect(activePhaseNames(governancePhases, govCtx(false, { network: 'preprod' }))).toContain('addendums');
    expect(activePhaseNames(governancePhases, govCtx(true, { network: 'mainnet' }))).not.toContain('addendums');
    const preprodHeavy = activePhaseNames(governancePhases, govCtx(true, { network: 'preprod', pinGc: true }));
    expectBefore(preprodHeavy, 'addendums', 'pin-gc');
  });

  it('runs the pin collector only on a heavy tick with a group and token configured', () => {
    // Unconfigured is the default everywhere today, so the phase must be absent
    // from the ordinary heavy tick rather than present and self-skipping.
    expect(activePhaseNames(governancePhases, govCtx(true))).not.toContain('pin-gc');
    expect(activePhaseNames(governancePhases, govCtx(false, { pinGc: true }))).not.toContain('pin-gc');
    expect(activePhaseNames(governancePhases, govCtx(true, { pinGc: true }))).toContain('pin-gc');
  });

  it('checks treasury contract names on every tick, before drep-groups', () => {
    for (const heavy of [true, false]) {
      const names = activePhaseNames(governancePhases, govCtx(heavy, { network: 'mainnet' }));
      expect(names).toContain('treasury-contract-names');
      expectBefore(names, 'treasury-contract-names', 'drep-groups');
    }
  });

  it('runs treasury-flows only on a heavy tick with a source, directly before drep-groups', () => {
    expect(activePhaseNames(governancePhases, govCtx(true, { network: 'mainnet' }))).not.toContain('treasury-flows');
    expect(activePhaseNames(governancePhases, govCtx(false, { network: 'mainnet', flows: true }))).not.toContain('treasury-flows');
    expect(activePhaseNames(governancePhases, govCtx(true, { network: 'mainnet', flows: true })).at(-2)).toBe('treasury-flows');
  });

  it('runs drep-groups last on every tick where groups run', () => {
    for (const heavy of [true, false]) {
      for (const network of ['preprod', 'mainnet'] as const) {
        expect(activePhaseNames(governancePhases, govCtx(heavy, { network })).at(-1)).toBe('drep-groups');
      }
    }
    expect(activePhaseNames(governancePhases, allGates).at(-1)).toBe('drep-groups');
  });

  it('marks exactly discovery as primary and keeps names unique', () => {
    expect(governancePhases[0].name).toBe('discovery');
    expectSinglePrimaryFirst(governancePhases);
    expectUniqueNames(governancePhases);
  });
});

describe('notificationPhases', () => {
  it('runs the fan-out and the digest before the webpush and telegram dispatch, in a fixed order', () => {
    expect(notificationPhases.map((d) => d.name)).toEqual(['delegation-fanout', 'delegation-digest', 'webpush', 'telegram']);
  });

  it('reaches every registered phase with no gate to skip', () => {
    expect(activePhaseNames(notificationPhases, notificationsCtx())).toEqual(notificationPhases.map((d) => d.name));
  });

  it('keeps names unique', () => {
    expectUniqueNames(notificationPhases);
  });
});

describe('votePhases', () => {
  it('reaches every registered phase on an hourly tick with the R2 binding', () => {
    expect(activePhaseNames(votePhases, voteCtx({ hourly: true }))).toEqual(votePhases.map((d) => d.name));
  });

  it('runs badges only on the hourly tick', () => {
    expect(activePhaseNames(votePhases, voteCtx())).not.toContain('badges');
    expect(activePhaseNames(votePhases, voteCtx({ hourly: true }))).toContain('badges');
  });

  it('runs the hosted rationale GC only on the hourly tick', () => {
    expect(activePhaseNames(votePhases, voteCtx())).not.toContain('vote-rationale-gc');
    expect(activePhaseNames(votePhases, voteCtx())).not.toContain('short-lived-rows-gc');
    expect(activePhaseNames(votePhases, voteCtx({ hourly: true }))).toContain('vote-rationale-gc');
    expect(activePhaseNames(votePhases, voteCtx({ hourly: true }))).toContain('short-lived-rows-gc');
  });

  it('skips the pool-avatar mirror when the R2 binding is missing', () => {
    expect(activePhaseNames(votePhases, voteCtx())).toContain('pool-avatars');
    expect(activePhaseNames(votePhases, voteCtx({ avatars: false }))).not.toContain('pool-avatars');
  });

  it('marks exactly votes as primary and keeps names unique', () => {
    expect(votePhases[0].name).toBe('votes');
    expectSinglePrimaryFirst(votePhases);
    expectUniqueNames(votePhases);
  });
});

describe('drepPhases', () => {
  it('reaches every registered phase with the R2 binding', () => {
    expect(activePhaseNames(drepPhases, drepCtx())).toEqual(drepPhases.map((d) => d.name));
  });

  it('runs the group profile cleanup and the group action retention where groups run', () => {
    for (const name of ['group-profile-docs-gc', 'group-action-retention']) {
      expect(activePhaseNames(drepPhases, drepCtx({ network: 'preprod' }))).toContain(name);
      expect(activePhaseNames(drepPhases, drepCtx({ network: 'mainnet' }))).toContain(name);
    }
  });

  it('skips the R2-backed avatar phase when the binding is missing', () => {
    const withoutBucket = activePhaseNames(drepPhases, drepCtx({ avatars: false }));
    expect(activePhaseNames(drepPhases, drepCtx())).toContain('avatars');
    expect(withoutBucket).not.toContain('avatars');
    expect(withoutBucket).toContain('dreps');
  });

  it('computes the epoch stats after the vote-history sweep of the same run', () => {
    expectBefore(activePhaseNames(drepPhases, drepCtx()), 'vote-history-sweep', 'epoch-stats');
  });

  it('marks exactly dreps as primary and keeps names unique', () => {
    expect(drepPhases[0].name).toBe('dreps');
    expectSinglePrimaryFirst(drepPhases);
    expectUniqueNames(drepPhases);
  });
});
