// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { majorityScript } from 'drep-groups';
import { scriptDisplayJson } from '@/lib/groups/codec.js';
import { drepIdForCredential, groupIdString } from '@/lib/groups/ids.js';

const signTx = vi.fn(async (_tx: string, _partial: boolean) => 'a0');
const submitTx = vi.fn(async (_tx: string) => 'e'.repeat(64));
const WALLET = {
  key: 'w',
  name: 'Test wallet',
  icon: '',
  supportsCip95: true,
  raw: { name: 'Test wallet', icon: '', enable: async () => ({ getNetworkId: async () => 0, signTx, submitTx }) },
};
vi.mock('@/lib/wallet/useCardanoWallets.js', () => ({
  useCardanoWallets: () => ({ wallets: [WALLET], selected: 'w', setSelected: () => {} }),
  rememberWallet: () => {},
}));
vi.mock('@/lib/wallet/networkGuard.js', () => ({ assertWalletNetwork: async () => {} }));
const buildGroupTx = vi.fn(async (_o: unknown) => ({ unsignedTxHex: '84aa', bodyHashHex: 'c'.repeat(64) }));
vi.mock('@/lib/groups/groupTx.js', () => ({ buildGroupTx: (o: unknown) => buildGroupTx(o), wallClockSlot: () => 1_000_900 }));

import GroupActions, { type GroupActionsProps, type GroupActionView } from './GroupActions.js';
import { JOIN_PERMISSIONED_NOTE } from './groupUi.js';
import { inviteLoginHref, joinLoginHref } from './inviteState.js';

const key = (c: string) => c.repeat(56);
const A = key('a');
const B = key('b');
const C = key('c');
const D = key('d');
const E = key('e');
const drep = (k: string) => drepIdForCredential({ kind: 'key', hash: k });
const NAMES: Record<string, string> = { [A]: 'Alice', [B]: 'Bob', [C]: 'Carol', [D]: 'Dave', [E]: 'Erin' };
const GID = groupIdString({ txHash: '10'.repeat(32), index: 0 });
const CAROL_JOIN = `${'30'.repeat(32)}#0`;

function policy(keys: string[], n: number) {
  const m = majorityScript(keys, n);
  return { hash: m.hash, json: scriptDisplayJson(m.script), keys: [...m.keys] };
}

const member = (k: string) => ({ drepId: drep(k), keyHash: k, name: NAMES[k] });

function view(o: Partial<GroupActionView> = {}): GroupActionView {
  const control = policy([A, B], 1);
  return {
    groupId: GID,
    mode: 'permissioned',
    status: 'active',
    seq: '0',
    serverSlot: 1_000_000,
    control,
    admission: control,
    resignedControl: [],
    resignedAdmission: [],
    names: NAMES,
    activeKeyMembers: [member(A), member(B)],
    activeMembers: [],
    pending: [],
    openControl: null,
    rows: [],
    viewer: null,
    signedIn: o.viewer != null,
    ...o,
  };
}

const viewer = (k: string, join: { joinId: string; state: 'pending' | 'active' } | null = null) => ({ keyHash: k, drepId: drep(k), join });

type Reply = { url: RegExp; body: unknown; status?: number };
const calls: Array<{ url: string; body: unknown }> = [];

interface ShowOptions {
  /** Props of the island beyond the group id and the network. */
  props?: Partial<Pick<GroupActionsProps, 'groupName' | 'mode' | 'pageStatus'>>;
  /** Status of the /state reply, a non-OK one answers with an error body. */
  stateStatus?: number;
  /** The /state reply waits for this promise, to see the island while it loads. */
  hold?: Promise<void>;
  /** The answer of every /state read after the first, for a state that changes under the island. */
  later?: GroupActionView;
}

function show(v: GroupActionView, replies: Reply[] = [], o: ShowOptions = {}) {
  let stateReads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/state')) {
        if (o.hold) await o.hold;
        const status = o.stateStatus ?? 200;
        stateReads += 1;
        return status === 200 ? Response.json(stateReads > 1 && o.later ? o.later : v) : Response.json({ error: 'failed' }, { status });
      }
      const r = replies.find((x) => x.url.test(url));
      return r ? Response.json(r.body, { status: r.status ?? 200 }) : Response.json({ error: 'unexpected' }, { status: 500 });
    }),
  );
  render(<GroupActions groupId={GID} network="preprod" groupName="Treasury Party" mode="permissioned" pageStatus="active" {...o.props} />);
}

afterEach(() => {
  cleanup();
  calls.length = 0;
  signTx.mockClear();
  submitTx.mockClear();
  buildGroupTx.mockClear();
  vi.unstubAllGlobals();
});

describe('GroupActions buttons by role', () => {
  it('offers nothing to a visitor without a DRep login, but shows a confirming action', async () => {
    show(view({ rows: [{ id: null, kind: 'group_create', status: 'submitted' }] }));
    expect(await screen.findByText(/Founding: confirming/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link', { name: /signing page/ })).toBeNull();
  });

  it('says an action in progress whose coin another transaction spent can no longer be submitted', async () => {
    show(view({ rows: [{ id: 'r1', kind: 'group_approve', status: 'collecting', inputSpent: true }] }));
    expect(await screen.findByText(/can no longer be submitted$/)).toBeTruthy();
    expect(screen.queryByText(/collecting signatures/)).toBeNull();
  });

  it('lets a key DRep join an open group as a self-declared member', async () => {
    show(view({ mode: 'open', admission: null, viewer: viewer(C) }));
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request to join' })).toBeNull();
  });

  it('lets a key DRep request to join a permissioned group', async () => {
    show(view({ viewer: viewer(C) }));
    expect(await screen.findByRole('button', { name: 'Request to join' })).toBeTruthy();
  });

  it('lets a pending member leave and says leaving is always possible', async () => {
    show(view({ viewer: viewer(C, { joinId: CAROL_JOIN, state: 'pending' }) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.getByText(/Leaving is always possible with your own signature, also while your request is pending/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /join/i })).toBeNull();
    cleanup();
    // While the own leave is open it is shown with its signing page and Leave is not offered again.
    show(view({ viewer: viewer(C, { joinId: CAROL_JOIN, state: 'pending' }), rows: [{ id: 'r1', kind: 'group_leave', status: 'collecting' }] }));
    expect(await screen.findByText(/Leave: collecting signatures/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Leave' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open the signing page' }).getAttribute('href')).toBe('/groups/sign/r1/');
  });

  it('gives admins the request queue with approve and remove, members do not get it', async () => {
    const pending = [{ joinId: CAROL_JOIN, drepId: drep(C), name: 'Carol' }];
    show(view({ pending, viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    expect(await screen.findByRole('checkbox', { name: 'Carol' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    cleanup();
    show(view({ pending, viewer: viewer(D, { joinId: `${'02'.repeat(32)}#1`, state: 'active' }) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});

describe('GroupActions initiation rules', () => {
  const separate = { control: policy([A], 1), admission: policy([B], 1), activeKeyMembers: [member(A), member(B)] };
  const carol = [{ joinId: CAROL_JOIN, drepId: drep(C), name: 'Carol' }];

  it('lets a control only key approve just with the update, and not remove', async () => {
    show(view({ ...separate, pending: carol, viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Carol' }));
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /Also update the management policy/ })).toBeNull();
    expect(screen.getByText(/only together with an update/)).toBeTruthy();
    expect(screen.getByText(/2 of 2 must sign/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('gives an admission only key approve and remove but no policy update', async () => {
    show(
      view({
        ...separate,
        activeKeyMembers: [member(A), member(B), member(C)],
        pending: [{ joinId: `${'40'.repeat(32)}#0`, drepId: drep(D), name: 'Dave' }],
        viewer: viewer(B, { joinId: `${'02'.repeat(32)}#1`, state: 'active' }),
      }),
    );
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
    expect(screen.getByText(/still managed by/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update the policy' })).toBeNull();
  });
});

describe('GroupActions combined update offer', () => {
  it('carries 3 of 4 to 4 of 5 when Carol is approved, with more than half and decline', async () => {
    const control = policy([A, B, D, E], 3);
    show(
      view({
        control,
        admission: control,
        activeKeyMembers: [member(A), member(B), member(D), member(E)],
        pending: [{ joinId: CAROL_JOIN, drepId: drep(C), name: 'Carol' }],
        viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }),
      }),
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Carol' }));
    expect(screen.getByText(/4 of 5 must sign \(80%\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'More than half' }));
    expect(screen.getByText(/3 of 5 must sign \(60%\)/)).toBeTruthy();
    // Declining the update leaves a plain approval.
    fireEvent.click(screen.getByRole('checkbox', { name: /Also update the management policy/ }));
    expect(screen.queryByText(/of 5 must sign/)).toBeNull();
  });

  it('names an applicant in the offer by the name of the request, which the policy names lack', async () => {
    // The state route names the policy keys only, the applicant's name comes with the request.
    const names = { [A]: 'Alice', [B]: 'Bob' };
    show(
      view({
        names,
        pending: [{ joinId: CAROL_JOIN, drepId: drep(C), name: 'Carol' }],
        viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }),
      }),
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Carol' }));
    expect(screen.getAllByRole('checkbox', { name: 'Carol' })).toHaveLength(2);
    expect(screen.getByText('Each newly listed admin has to sign the update: Carol.')).toBeTruthy();
  });

  it('holds the offer back while another management action is open', async () => {
    show(
      view({
        pending: [{ joinId: CAROL_JOIN, drepId: drep(C), name: 'Carol' }],
        openControl: { id: 'u9' },
        viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }),
      }),
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Carol' }));
    expect(screen.getByText(/Another management action is open/)).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /Also update the management policy/ })).toBeNull();
  });
});

describe('GroupActions drift notice', () => {
  const drifted = { activeKeyMembers: [member(A), member(B), member(C)] };
  const TEXT = 'The group is still managed by: Alice, Bob. Members not in the policy: Carol.';

  it('shows members the drift text without the button', async () => {
    show(view({ ...drifted, viewer: viewer(C, { joinId: CAROL_JOIN, state: 'active' }) }));
    expect(await screen.findByText(TEXT)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Update the policy' })).toBeNull();
  });

  it('shows no notice to a pending request', async () => {
    show(view({ ...drifted, viewer: viewer(D, { joinId: `${'40'.repeat(32)}#0`, state: 'pending' }) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.queryByText(/still managed by/)).toBeNull();
  });

  it('names admins who are no longer members also next to members outside the policy', async () => {
    show(view({ activeKeyMembers: [member(A), member(C)], viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    expect(await screen.findByText('The group is still managed by: Alice, Bob. Members not in the policy: Carol. No longer members: Bob.')).toBeTruthy();
  });

  it('gives admins the button, pre-filled with every active key member', async () => {
    show(view({ ...drifted, viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    expect(await screen.findByText(TEXT)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Update the policy' }));
    // 1 of 2 carried to three keys.
    expect(screen.getByText(/2 of 3 must sign \(67%\)/)).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Carol' })).toBeTruthy();
  });

  it('shows no notice in an open group', async () => {
    show(view({ ...drifted, mode: 'open', admission: null, viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.queryByText(/still managed by/)).toBeNull();
  });
});

describe('GroupActions leave warning', () => {
  it('warns an admin whose leave leaves the threshold unreachable', async () => {
    show(view({ control: policy([A, B], 2), admission: null, mode: 'open', viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    expect(await screen.findByText(/can no longer reach its threshold/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update the policy first' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Leave' })).toBeTruthy();
  });

  it('does not warn when the remaining admins still reach it', async () => {
    show(view({ control: policy([A, B], 1), admission: null, mode: 'open', viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.queryByText(/can no longer reach its threshold/)).toBeNull();
  });
});

describe('GroupActions resigned admins', () => {
  const ALICE_JOIN = { joinId: `${'01'.repeat(32)}#1`, state: 'active' as const };

  it('gives a key that resigned from control no leave warning', async () => {
    show(view({ control: policy([A, B], 2), admission: null, mode: 'open', resignedControl: [A], viewer: viewer(A, ALICE_JOIN) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.queryByText(/can no longer reach its threshold/)).toBeNull();
  });

  it('does not count a resigned admin among those who still reach the threshold', async () => {
    show(view({ control: policy([A, B], 1), admission: null, mode: 'open', resignedControl: [B], viewer: viewer(A, ALICE_JOIN) }));
    expect(await screen.findByText(/can no longer reach its threshold/)).toBeTruthy();
  });

  it('does not report a member who resigned from control as outside the policy', async () => {
    show(view({ resignedControl: [B], resignedAdmission: [B], viewer: viewer(A, ALICE_JOIN) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.queryByText(/still managed by/)).toBeNull();
  });

  it('offers no second resign while the own one is in progress', async () => {
    show(view({ control: policy([A, B, E], 2), admission: null, mode: 'open', viewer: viewer(A, ALICE_JOIN), rows: [{ id: 'z0', kind: 'group_resign', status: 'collecting' }] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the group' }));
    expect(screen.queryByRole('button', { name: 'Resign as admin' })).toBeNull();
  });

  it('shows no drift notice when the admins left cannot satisfy the control policy', async () => {
    const three = policy([A, B, C], 2);
    for (const v of [
      // 1 of 1 where Alice resigned, Bob is still a member.
      view({ control: policy([A], 1), admission: policy([A], 1), resignedControl: [A], resignedAdmission: [A], viewer: viewer(B, { joinId: `${'02'.repeat(32)}#1`, state: 'active' }) }),
      // 2 of 3 where only Carol is left.
      view({ control: three, admission: three, activeKeyMembers: [member(B), member(C), member(D)], resignedControl: [A, B], resignedAdmission: [A, B], viewer: viewer(C, { joinId: `${'03'.repeat(32)}#1`, state: 'active' }) }),
    ]) {
      show(v);
      expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
      expect(screen.queryByText(/still managed by/)).toBeNull();
      cleanup();
    }
  });

  it('gives no freeze warning for an admission only resign while control is already frozen', async () => {
    // Control 1 of 1 where Alice resigned, Bob still holds the admission role.
    show(view({ control: policy([A], 1), admission: policy([B], 1), resignedControl: [A], viewer: viewer(B, { joinId: `${'02'.repeat(32)}#1`, state: 'active' }) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the group' }));
    expect(screen.getByRole('heading', { name: 'Resign as admin' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Review and sign' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/Nobody will be able to change or dissolve/)).toBeNull();
    expect(screen.queryByText(/Type the group name/)).toBeNull();
  });

  it('offers no update and no dissolve once the control policy is frozen, only the resign', async () => {
    // 2 of 3 where Bob and Carol resigned: Alice alone cannot reach the threshold.
    const three = policy([A, B, C], 2);
    show(view({ control: three, admission: three, resignedControl: [B, C], resignedAdmission: [B, C], viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the group' }));
    expect(screen.getByRole('heading', { name: 'Resign as admin' })).toBeTruthy();
    for (const name of ['Edit the profile', 'Change admins or threshold', 'Dissolve the group']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByText(/Nobody will be able to change or dissolve/)).toBeNull();
  });

  it('offers update and dissolve next to the resign while the control policy is not frozen', async () => {
    const three = policy([A, B, C], 2);
    show(view({ control: three, admission: three, resignedControl: [C], resignedAdmission: [C], viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the group' }));
    for (const name of ['Edit the profile', 'Change admins or threshold', 'Dissolve the group', 'Resign as admin']) expect(screen.getByRole('button', { name })).toBeTruthy();
  });

  it('completes a resign in one wallet step with the key as its only signer', async () => {
    show(view({ control: policy([A, B, E], 2), admission: null, mode: 'open', viewer: viewer(A, ALICE_JOIN) }), [
      { url: /\/api\/groups\/actions$/, body: { id: 'z1' } },
      { url: /\/witness$/, body: { accepted: [A], ignored: [], satisfied: true } },
      { url: /\/submit$/, body: { assembledTxHex: '84bb' } },
      { url: /\/submitted$/, body: { ok: true } },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: 'Manage the group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resign as admin' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Build and sign' }));
    await waitFor(() => expect(submitTx).toHaveBeenCalledWith('84bb'));
    expect((buildGroupTx.mock.calls[0][0] as { requiredSigners: string[] }).requiredSigners).toEqual([A]);
    const post = calls.find((c) => c.url.endsWith('/api/groups/actions'));
    expect(post?.body).toMatchObject({ intent: { kind: 'group_resign', group: GID, key: A }, selected: [] });
  });
});

describe('GroupActions member removal', () => {
  const BOB_JOIN = `${'02'.repeat(32)}#1`;
  const SCRIPT_MEMBER = drepIdForCredential({ kind: 'script', hash: key('f') });
  const activeMembers = [
    { joinId: `${'01'.repeat(32)}#1`, drepId: drep(A), name: 'Alice' },
    { joinId: BOB_JOIN, drepId: drep(B), name: 'Bob' },
    { joinId: `${'03'.repeat(32)}#0`, drepId: SCRIPT_MEMBER, name: 'Script council' },
  ];
  const both = policy([A, B], 2);

  it('lets an admin remove an active member after a confirmation naming them', async () => {
    show(
      view({ control: both, admission: both, activeMembers, viewer: viewer(A, { joinId: activeMembers[0].joinId, state: 'active' }) }),
      [{ url: /\/api\/groups\/actions$/, body: { id: 'r5' } }],
    );
    expect(await screen.findByRole('button', { name: 'Remove Bob' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Script council' })).toBeTruthy();
    // The admin leaves with Leave, not by removing themselves.
    expect(screen.queryByRole('button', { name: 'Remove Alice' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Bob' }));
    expect(screen.getByText('Remove Bob from the group? Their delegations do not change.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Remove Bob from the group/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Build and sign' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Bob' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Build and sign' }));
    expect(await screen.findByText(/\/groups\/sign\/r5\//)).toBeTruthy();
    expect(signTx).not.toHaveBeenCalled();
    const post = calls.find((c) => c.url.endsWith('/api/groups/actions'));
    expect(post?.body).toMatchObject({ intent: { kind: 'group_remove', group: GID, joins: [BOB_JOIN] }, selected: [A, B] });
  });

  it('picks active members as signers before a former member still in the policy, and marks the former one', async () => {
    const members = [activeMembers[0], { joinId: `${'05'.repeat(32)}#1`, drepId: drep(C), name: 'Carol' }, activeMembers[2]];
    const drifted = policy([A, B, C], 2);
    show(
      view({
        control: drifted,
        admission: drifted,
        activeKeyMembers: [member(A), member(C)],
        activeMembers: members,
        viewer: viewer(A, { joinId: members[0].joinId, state: 'active' }),
      }),
      [{ url: /\/api\/groups\/actions$/, body: { id: 'r6' } }],
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Script council' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    expect((await screen.findByRole('checkbox', { name: 'Signer Carol' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Signer Bob (no longer a member)' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Build and sign' }));
    expect(await screen.findByText(/\/groups\/sign\/r6\//)).toBeTruthy();
    const post = calls.find((c) => c.url.endsWith('/api/groups/actions'));
    expect(post?.body).toMatchObject({ selected: [A, C] });
  });

  it('gives a member who is not an admin no remove control', async () => {
    show(view({ activeMembers, viewer: viewer(D, { joinId: `${'04'.repeat(32)}#1`, state: 'active' }) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: /^Remove/ })).toHaveLength(0);
  });

  it('gives the admins of an open group no remove control', async () => {
    show(view({ mode: 'open', admission: null, activeMembers, viewer: viewer(A, { joinId: activeMembers[0].joinId, state: 'active' }) }));
    expect(await screen.findByRole('button', { name: 'Leave' })).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: /^Remove/ })).toHaveLength(0);
  });
});

describe('GroupActions building', () => {
  it('completes a key DRep join in one wallet step', async () => {
    show(view({ mode: 'open', admission: null, viewer: viewer(C) }), [
      { url: /\/api\/groups\/actions$/, body: { id: 'j1' } },
      { url: /\/witness$/, body: { accepted: [C], ignored: [], satisfied: true } },
      { url: /\/submit$/, body: { assembledTxHex: '84bb' } },
      { url: /\/submitted$/, body: { ok: true } },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Build and sign' }));
    await waitFor(() => expect(submitTx).toHaveBeenCalledWith('84bb'));
    expect(screen.getByText(/shows as confirming/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Build and sign' })).toBeNull();
    const built = buildGroupTx.mock.calls[0][0] as { requiredSigners: string[]; tipSlot: number };
    expect(built.requiredSigners).toEqual([C]);
    // The browser clock runs 15 minutes fast, the validity end follows the server's slot.
    expect(built.tipSlot).toBeGreaterThanOrEqual(1_000_000);
    expect(built.tipSlot).toBeLessThanOrEqual(1_000_000 + 600);
    expect(signTx).toHaveBeenCalledWith('84aa', true);
    const post = calls.find((c) => c.url.endsWith('/api/groups/actions'));
    expect(post?.body).toMatchObject({ intent: { kind: 'group_join', group: GID, member: drep(C) }, unsignedTxCbor: '84aa', selected: [] });
  });

  it('asks a sole signer to submit on the signing page when sending fails after signing', async () => {
    show(view({ mode: 'open', admission: null, viewer: viewer(C) }), [
      { url: /\/api\/groups\/actions$/, body: { id: 'j2' } },
      { url: /\/witness$/, body: { accepted: [C], ignored: [], satisfied: true } },
      { url: /\/submit$/, body: { error: 'service unavailable' }, status: 503 },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Build and sign' }));
    expect(await screen.findByText('One more step: submit the transaction')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the signing page to submit' }).getAttribute('href')).toBe('/groups/sign/j2/');
    expect(screen.queryByText(/other signers/)).toBeNull();
    expect(submitTx).not.toHaveBeenCalled();
  });

  it('shows the signing link when more than the initiator must sign', async () => {
    const both = policy([A, B], 2);
    show(
      view({
        control: both,
        admission: both,
        activeKeyMembers: [member(A), member(B)],
        pending: [{ joinId: CAROL_JOIN, drepId: drep(C), name: 'Carol' }],
        viewer: viewer(A, { joinId: `${'01'.repeat(32)}#1`, state: 'active' }),
      }),
      [{ url: /\/api\/groups\/actions$/, body: { id: 'a7' } }],
    );
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Carol' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Also update the management policy/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Build and sign' }));
    expect(await screen.findByText(/\/groups\/sign\/a7\//)).toBeTruthy();
    expect(screen.getByText('Next step: add your signature')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the signing page to sign' }).getAttribute('href')).toBe('/groups/sign/a7/');
    expect(screen.queryByRole('button', { name: 'Build and sign' })).toBeNull();
    expect((screen.getByRole('checkbox', { name: 'Carol' }) as HTMLInputElement).checked).toBe(false);
    expect(signTx).not.toHaveBeenCalled();
    const post = calls.find((c) => c.url.endsWith('/api/groups/actions'));
    expect(post?.body).toMatchObject({ intent: { kind: 'group_approve', group: GID, joins: [CAROL_JOIN] }, selected: [A, B] });
  });
});

describe('GroupActions join hint', () => {
  const LINK = { name: 'Log in as a DRep to join' };

  it('tells a signed out visitor that DReps can request to join', async () => {
    show(view({ viewer: null, signedIn: false }));
    expect(await screen.findByText(/DReps can request to join this group\./)).toBeTruthy();
    expect(screen.getByRole('link', LINK).getAttribute('href')).toBe(joinLoginHref(GID));
    expect(joinLoginHref(GID)).toBe(`/login/?next=${encodeURIComponent(`/groups/${GID}/`)}&role=drep`);
  });

  it('says DReps can join an open group', async () => {
    show(view({ mode: 'open', viewer: null, signedIn: false }), [], { props: { mode: 'open' } });
    expect(await screen.findByText(/DReps can join this group\./)).toBeTruthy();
  });

  it('shows no hint to a signed in visitor', async () => {
    show(view({ viewer: null, signedIn: true, rows: [{ id: null, kind: 'group_create', status: 'submitted' }] }));
    expect(await screen.findByText(/Founding: confirming/)).toBeTruthy();
    expect(screen.queryByRole('link', LINK)).toBeNull();
  });

  it('shows no hint on a dissolved or closing group', async () => {
    show(view({ status: 'dissolved', viewer: null, signedIn: false, rows: [{ id: null, kind: 'group_create', status: 'submitted' }] }));
    expect(await screen.findByText(/Founding: confirming/)).toBeTruthy();
    expect(screen.queryByRole('link', LINK)).toBeNull();
    cleanup();
    show(view({ viewer: null, signedIn: false, rows: [{ id: null, kind: 'group_create', status: 'submitted' }] }), [], { props: { pageStatus: 'dissolved' } });
    expect(await screen.findByText(/Founding: confirming/)).toBeTruthy();
    expect(screen.queryByRole('link', LINK)).toBeNull();
  });

  it('shows no hint when the state cannot be read', async () => {
    show(view(), [], { stateStatus: 500 });
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/state'))).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('link', LINK)).toBeNull();
  });
});

describe('GroupActions invite link', () => {
  const HEADING = 'You are invited to join Treasury Party';
  const CLOSED = 'This group no longer takes new members.';
  const invite = (url = '/groups/x/?invite') => {
    window.history.replaceState(null, '', url);
    const el = document.createElement('div');
    el.id = 'group-invite';
    document.body.appendChild(el);
  };
  const box = () => within(document.getElementById('group-invite') as HTMLElement);
  const manage = () => screen.queryByRole('region', { name: 'Manage' });

  afterEach(() => {
    document.getElementById('group-invite')?.remove();
    window.history.replaceState(null, '', '/');
  });

  const expectLoginBox = async () => {
    expect(await box().findByRole('heading', { name: HEADING })).toBeTruthy();
    expect(box().getByText(JOIN_PERMISSIONED_NOTE)).toBeTruthy();
    expect(box().getByRole('link', { name: 'Log in as a DRep' }).getAttribute('href')).toBe(inviteLoginHref(GID));
  };

  it('asks a signed out visitor to log in as a DRep', async () => {
    invite();
    show(view({ viewer: null, signedIn: false }));
    await expectLoginBox();
    expect(screen.queryByRole('link', { name: 'Log in as a DRep to join' })).toBeNull();
  });

  it('asks to log in when the state cannot be read', async () => {
    invite();
    show(view(), [], { stateStatus: 500 });
    await expectLoginBox();
  });

  it('says a dissolved group takes no members when the state cannot be read', async () => {
    invite();
    show(view(), [], { stateStatus: 500, props: { pageStatus: 'dissolved' } });
    expect(await box().findByText(CLOSED)).toBeTruthy();
    expect(box().queryByRole('link', { name: 'Log in as a DRep' })).toBeNull();
    expect(box().queryByRole('heading', { name: HEADING })).toBeNull();
  });

  it('shows no login while the state loads, then the join', async () => {
    invite();
    let release = () => {};
    const hold = new Promise<void>((r) => {
      release = r;
    });
    show(view({ viewer: viewer(C) }), [], { hold });
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/state'))).toBe(true));
    expect(box().queryByRole('link', { name: 'Log in as a DRep' })).toBeNull();
    expect(box().queryByRole('heading', { name: HEADING })).toBeNull();
    release();
    expect(await box().findByRole('button', { name: 'Request to join' })).toBeTruthy();
  });

  it('tells a signed in visitor without a DRep that only DReps join', async () => {
    invite();
    show(view({ viewer: null, signedIn: true }));
    expect(await box().findByText('Only DReps can join groups.')).toBeTruthy();
    expect(box().queryByRole('link', { name: 'Log in as a DRep' })).toBeNull();
    expect(box().queryByRole('heading', { name: HEADING })).toBeNull();
  });

  it('moves the join of a key DRep into the box', async () => {
    invite();
    show(view({ viewer: viewer(C) }));
    expect(await box().findByRole('heading', { name: HEADING })).toBeTruthy();
    expect(await box().findByRole('button', { name: 'Request to join' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Request to join' })).toHaveLength(1);
    const section = manage() as HTMLElement;
    expect(within(section).queryByRole('button', { name: 'Request to join' })).toBeNull();
    // Nothing but the membership was in Manage, so its body is empty and the page hides the card.
    expect(section.querySelector('.group-manage__body')?.childNodes.length).toBe(0);
  });

  it('shows the own join in progress in the box and offers no second join', async () => {
    invite();
    show(view({ viewer: viewer(C), rows: [{ id: 'j1', kind: 'group_join', status: 'collecting', inputSpent: true }] }));
    expect(await box().findByText(/can no longer be submitted, a coin/)).toBeTruthy();
    // Only the panel renders the membership section, so the panel has loaded once it is in the box.
    expect(await box().findByRole('region', { name: 'Your membership' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /join/i })).toBeNull();
    expect(box().queryByRole('heading', { name: HEADING })).toBeNull();
  });

  it('shows the own leave in progress in the box', async () => {
    invite();
    show(view({ viewer: viewer(C, { joinId: CAROL_JOIN, state: 'active' }), rows: [{ id: 'l1', kind: 'group_leave', status: 'collecting', inputSpent: true }] }));
    expect(await box().findByText(/can no longer be submitted, a coin/)).toBeTruthy();
    expect(await box().findByRole('region', { name: 'Your membership' })).toBeTruthy();
    expect(box().queryByRole('heading', { name: HEADING })).toBeNull();
    expect(box().queryByRole('button', { name: 'Leave' })).toBeNull();
  });

  it('lists the rows of the box only once, the Manage card hides when nothing else remains', async () => {
    invite();
    show(view({ viewer: viewer(C), rows: [{ id: 'j1', kind: 'group_join', status: 'collecting', inputSpent: true }] }));
    expect(await box().findByText(/can no longer be submitted, a coin/)).toBeTruthy();
    expect(screen.getAllByText(/can no longer be submitted, a coin/)).toHaveLength(1);
    expect(screen.queryByRole('region', { name: 'Group actions in progress' })).toBeNull();
  });

  it('keeps another row in the Manage list next to the box rows', async () => {
    invite();
    show(
      view({
        viewer: viewer(C),
        rows: [
          { id: 'j1', kind: 'group_join', status: 'collecting', inputSpent: true },
          { id: 'u1', kind: 'group_update', status: 'collecting', inputSpent: true },
        ],
      }),
    );
    expect(await box().findByText(/can no longer be submitted, a coin/)).toBeTruthy();
    const list = await screen.findByRole('region', { name: 'Group actions in progress' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  });

  it('keeps the outcome in the box when the reload turns the state into in progress', async () => {
    invite();
    show(
      view({ mode: 'open', admission: null, viewer: viewer(C) }),
      [
        { url: /\/api\/groups\/actions$/, body: { id: 'j1' } },
        { url: /\/witness$/, body: { accepted: [C], ignored: [], satisfied: true } },
        { url: /\/submit$/, body: { assembledTxHex: '84bb' } },
        { url: /\/submitted$/, body: { ok: true } },
      ],
      { later: view({ mode: 'open', admission: null, viewer: viewer(C), rows: [{ id: 'j1', kind: 'group_join', status: 'collecting', inputSpent: false }] }) },
    );
    fireEvent.click(await box().findByRole('button', { name: 'Join' }));
    fireEvent.click(await box().findByRole('button', { name: 'Build and sign' }));
    await waitFor(() => expect(submitTx).toHaveBeenCalledWith('84bb'));
    expect(await box().findByText(/shows as confirming/)).toBeTruthy();
    // The reload changed the box to the in progress state, the outcome stays in it.
    await waitFor(() => expect(box().queryByRole('heading', { name: HEADING })).toBeNull());
    expect(box().getByText(/shows as confirming/)).toBeTruthy();
  });

  it('shows the error of a failed join start inside the box', async () => {
    invite();
    const SCRIPT_DREP = drepIdForCredential({ kind: 'script', hash: key('f') });
    show(view({ mode: 'open', admission: null, viewer: { keyHash: null, drepId: SCRIPT_DREP, join: null } as unknown as GroupActionView['viewer'] }), [
      { url: /\/api\/drep\/multisig\/script$/, body: { error: 'down' }, status: 500 },
    ]);
    fireEvent.click(await box().findByRole('button', { name: 'Join' }));
    expect(await box().findByText('Could not load your DRep script.')).toBeTruthy();
  });

  it('says a dissolved group takes no members, also to a DRep', async () => {
    invite();
    show(view({ status: 'dissolved', viewer: viewer(C) }));
    expect(await box().findByText(CLOSED)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /join/i })).toBeNull();
    expect(box().queryByRole('heading', { name: HEADING })).toBeNull();
  });

  it('shows a pending request in the box', async () => {
    invite();
    show(view({ viewer: viewer(C, { joinId: CAROL_JOIN, state: 'pending' }) }));
    expect(await box().findByText('Your request to join is pending')).toBeTruthy();
    expect(box().queryByRole('heading', { name: HEADING })).toBeNull();
  });

  it('shows the membership in the box with a link to copy', async () => {
    invite();
    const writeText = vi.fn(async (_s: string) => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    show(view({ viewer: viewer(C, { joinId: CAROL_JOIN, state: 'active' }) }));
    expect(await box().findByText('You are a member of this group')).toBeTruthy();
    fireEvent.click(box().getByRole('button', { name: 'Copy invite link' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/groups/${GID}/?invite`);
    expect(await box().findByText('Link copied')).toBeTruthy();
  });

  it('leaves the box empty without the invite flag', async () => {
    invite('/groups/x/');
    show(view({ viewer: viewer(C) }));
    const section = await screen.findByRole('region', { name: 'Manage' });
    expect(await within(section).findByRole('button', { name: 'Request to join' })).toBeTruthy();
    expect(document.getElementById('group-invite')?.childNodes.length).toBe(0);
  });
});
