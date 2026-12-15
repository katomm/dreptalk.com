import type { Cookie, Page } from '@playwright/test';
import type { KoiosFixture } from './fixtures.js';
import { expect, test } from './fixtures.js';
import { freshAccountIndex, signIn, waitForHydration } from './helpers.js';

// The proposer P from e2e/seed.sql, whose stake address the seed derives from
// this account index. The test checks it still matches. The co-proposer is a
// fresh account per run: new topics are rate-limited per account, and the
// draft step opens one on every run.
const P = { accountIndex: 2147480001, stakeAddr: 'stake_test1uqrf3k3rjdamuy5f30gxkr9wfzd6dm640dzy52e8x4cvjxcnw98lv' };
const C = { accountIndex: freshAccountIndex() };

// P's actions from the seed: two open ones with a thread each, one enacted.
const ACTIONS = [
  {
    id: 'e2ec0a000000000000000000000000000000000000000000000000000000c0a1#0',
    proposalId: 'gov_action1e2ecoproposerpfmsqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq1',
    type: 'TreasuryWithdrawals',
  },
  {
    id: 'e2ec0a000000000000000000000000000000000000000000000000000000c0a2#0',
    proposalId: 'gov_action1e2ecoproposersecondqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq2',
    type: 'InfoAction',
  },
  {
    id: 'e2ec0a000000000000000000000000000000000000000000000000000000c0a3#0',
    proposalId: 'gov_action1e2ecoproposerfinishedqqqqqqqqqqqqqqqqqqqqqqqqqqqq3',
    type: 'InfoAction',
  },
];
const MAIN = {
  title: 'PFMS: Bringing Government Scale Adoption to Cardano by Trivolve Tech',
  thread: '/t/pfms-bringing-government-scale-adoption-to-cardano-e2ec1/?tab=discussion',
};
const OTHER = {
  title: 'E2E Second Open Action of the Proposer',
  topicId: 'e2e-coprop-topic-2',
  thread: '/t/e2e-second-open-action-of-the-proposer-e2ec2/?tab=discussion',
};
const TEAM = 'Trivolve Tech';
const TEAM_BADGE = `Proposer team · ${TEAM}`;
const CO_NAME = 'Ravi';
const REPLY = `Reply from the proposer team, run ${Date.now()}`;

// Votes on the main action from the seed, all three with an anchor and a
// loaded rationale. The pending one waits for confirmation, so it takes no reply.
const VOTES_TAB = '/t/pfms-bringing-government-scale-adoption-to-cardano-e2ec1/?tab=positions';
const NO_VOTER = { id: 'drep1seedliamparkq2w4e6r8t0y1u3i5o7p9a1s3d5f7g9h1j3k5l7z9x1c3', name: 'Liam Park' };
const YES_VOTER = { id: 'drep1seedmayaokaforv5b7n9m1q3w5e7r9t1y3u5i7o9p1a3s5d7f9g1h3j5', name: 'Maya Okafor' };
const PENDING_VOTER = { id: 'drep1seedstefanvolkovk7l9z1x3c5v7b9n1m3q5w7e9r1t3y5u7i9o1p3a5', name: 'Stefan Volkov' };
const VOTE_REPLY = `Thanks for the detailed No, here is our answer, run ${Date.now()}`;
const voterRow = (page: Page, voterId: string) => page.locator(`[id="voter-${voterId}"]`);

/** Signs P in through the proposer door, with the fixture chain naming P as return address of the seeded actions. */
async function signInProposer(page: Page, koios: KoiosFixture): Promise<void> {
  await koios.set({ proposals: { [P.stakeAddr]: ACTIONS } });
  await signIn(page, 'proposer');
  await page.waitForURL('**/home/');
  await waitForHydration(page);
}

/**
 * A reply POST from inside the page, so it carries the browser's own origin and
 * session cookie. With voteRef it is a vote reply.
 */
async function postReply(
  page: Page,
  topicId: string,
  bodyMd: string,
  voteRef?: { role: 'drep' | 'spo' | 'cc'; key: string },
): Promise<{ status: number; error?: string; existingPostId?: string | null }> {
  return page.evaluate(
    async ([id, body, ref]) => {
      const res = await fetch(`/api/topics/${id}/posts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ bodyMd: body, voteRef: ref ?? undefined }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; existingPostId?: string | null };
      return { status: res.status, error: json.error, existingPostId: json.existingPostId };
    },
    [topicId, bodyMd, voteRef ?? null] as const,
  );
}

// The tests are one story told by two people, each with their own wallet
// and browser context, so they run in order and share the invite link and C's
// session through these variables. The vote reply tests expect a fresh
// `npm run db:seed:e2e`, since a vote slot stays used once a reply exists.
test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 900 } });

let inviteUrl = '';
let coSession: Cookie[] = [];
let voteReplyPostId = '';

test.describe('proposer', () => {
  test.use({ walletOptions: { accountIndex: P.accountIndex } });

  test('sees their governance actions on home and invites a co-proposer with a team name', async ({ page, wallet, koios }) => {
    expect(wallet.addresses.reward).toBe(P.stakeAddr);
    await signInProposer(page, koios);

    await expect(page.getByText('Signed in as proposer of 3 governance actions')).toBeVisible();
    const openList = page.locator('.pa > .pa__list > .pa__item');
    await expect(openList.locator('.pa__title')).toHaveText([MAIN.title, OTHER.title]);
    const finishedToggle = page.getByRole('button', { name: 'Show finished actions (1)' });
    await expect(finishedToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.pa').getByText('E2E Finished Action of the Proposer')).toHaveCount(0);

    const item = page.locator('.pa__item', { hasText: MAIN.title });
    await item.getByRole('button', { name: 'Invite co-proposer' }).click();
    await item.getByLabel('Team name').selectOption(TEAM);
    await item.getByRole('button', { name: 'Create invite' }).click();
    const created = item.getByRole('status').filter({ hasText: 'Shown only once' });
    await expect(created).toBeVisible();
    inviteUrl = (await created.locator('.pa__inviteurl').textContent()) ?? '';
    expect(inviteUrl).toMatch(/\/co-proposer\/redeem\?code=[A-Za-z0-9_-]+$/);
  });

  test('replies to a No vote from the Votes tab, once per vote', async ({ page, koios }) => {
    await signInProposer(page, koios);
    await page.goto(VOTES_TAB);
    await waitForHydration(page);
    await expect(page.getByText('0 of 10 vote replies used')).toBeVisible();
    await expect(page.getByText('Your team can reply to each vote once')).toBeVisible();

    // A vote still waiting for confirmation has its rationale but no reply button.
    const pending = voterRow(page, PENDING_VOTER.id);
    await pending.locator('summary').click();
    await expect(pending.locator('.ga-positions__rationale-body')).toBeVisible();
    await expect(pending.getByRole('link', { name: 'Reply to this vote' })).toHaveCount(0);

    const noRow = voterRow(page, NO_VOTER.id);
    await noRow.locator('summary').click();
    await noRow.getByRole('link', { name: 'Reply to this vote' }).click();
    await page.waitForURL(/[?&]replyVote=drep(:|%3A)/);
    await waitForHydration(page);
    const composer = page.locator('#reply');
    await expect(composer.getByText(`Replying to the vote of ${NO_VOTER.name}`)).toBeVisible();
    await expect(
      composer.getByText("This is your team's one reply to this vote. You can edit it later. Follow-ups go in the thread."),
    ).toBeVisible();
    await expect(composer.locator('summary', { hasText: 'Show rationale' })).toBeVisible();

    await page.getByPlaceholder('Write your message in Markdown...').fill(VOTE_REPLY);
    await page.getByRole('button', { name: 'Post reply' }).click();
    await page.waitForURL(/[?&]tab=discussion#post-/);
    voteReplyPostId = new URL(page.url()).hash.replace('#post-', '');
    const reply = page.locator('article', { hasText: VOTE_REPLY });
    await expect(reply).toBeVisible();
    const card = reply.locator('.vrc');
    await expect(card).toContainText(`Replying to the vote of ${NO_VOTER.name}`);
    await expect(card.getByRole('link', { name: 'Read rationale' })).toBeVisible();

    // Back on the Votes tab the row links the reply and the counter moved.
    await page.goto(VOTES_TAB);
    await expect(page.getByText('1 of 10 vote replies used')).toBeVisible();
    await expect(noRow.getByRole('link', { name: 'View reply' })).toHaveAttribute('href', new RegExp(`#post-${voteReplyPostId}$`));
    await expect(noRow.getByRole('link', { name: 'Reply to this vote' })).toHaveCount(0);
  });
});

test.describe('co-proposer', () => {
  test.use({ walletOptions: { accountIndex: C.accountIndex } });

  test('redeems the invite and writes as proposer team only in that action thread and in drafts', async ({ page }) => {
    expect(inviteUrl, 'the invite link from the proposer test').not.toBe('');

    // A fresh browser context, signed out: the invite names action and team before anything is signed.
    await page.goto(inviteUrl);
    await waitForHydration(page);
    await expect(page.getByRole('heading', { name: 'You have been invited' })).toBeVisible();
    await expect(page.getByText(MAIN.title)).toBeVisible();
    await expect(page.getByText(ACTIONS[0]!.id)).toBeVisible();
    await expect(page.getByText(`Team: ${TEAM}`)).toBeVisible();

    await page.getByLabel('How should your posts be attributed?').fill(CO_NAME);
    await page.getByRole('button', { name: 'Sign and join' }).click();
    await page.waitForURL('**/home/');
    await waitForHydration(page);

    const mandates = page.locator('section', { has: page.getByText('You write for', { exact: true }) });
    await expect(mandates.locator('.pa__title')).toHaveText([MAIN.title]);
    await expect(mandates).toContainText(TEAM_BADGE);
    // A grant does not enroll the account in delegation tracking, so the callout stays away.
    await expect(page.getByText(/Delegation tracking has not been set up/)).toHaveCount(0);

    // The action's own thread: the reply composer is there, the reply carries the team badge.
    await page.goto(MAIN.thread);
    await waitForHydration(page);
    await page.getByPlaceholder('Write your message in Markdown...').fill(REPLY);
    await page.getByRole('button', { name: 'Post reply' }).click();
    const reply = page.locator('article', { hasText: REPLY });
    await expect(reply).toBeVisible();
    // A plain reload checks the badge on the server-rendered thread.
    await page.goto(MAIN.thread);
    await expect(reply).toContainText(CO_NAME);
    const badge = reply.locator('.author-identity__badge--mandate');
    await expect(badge).toHaveText(TEAM_BADGE);
    await expect(badge).toHaveAttribute('title', /^Invited by .+, which submitted this action$/);

    // The team shares the vote reply slots: C sees P's reply, and a second
    // reply to the same vote is refused. An ordinary reply still goes through.
    expect(voteReplyPostId, 'the vote reply from the proposer test').not.toBe('');
    await page.goto(VOTES_TAB);
    await expect(page.getByText('1 of 10 vote replies used')).toBeVisible();
    await expect(voterRow(page, NO_VOTER.id).getByRole('link', { name: 'View reply' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Proposer replied' })).toHaveCount(0);
    expect(await postReply(page, 'e2e-coprop-topic-1', 'A second answer to the same vote.', { role: 'drep', key: NO_VOTER.id })).toEqual({
      status: 409,
      error: 'vote_reply_taken',
      existingPostId: voteReplyPostId,
    });
    expect((await postReply(page, 'e2e-coprop-topic-1', `A plain reply from the co-proposer, run ${Date.now()}`)).status).toBe(201);

    // A grant alone opens vote mode for a vote nobody on the team answered yet.
    await page.goto(`/t/pfms-bringing-government-scale-adoption-to-cardano-e2ec1/?tab=discussion&replyVote=drep:${YES_VOTER.id}#reply`);
    await waitForHydration(page);
    await expect(page.locator('#reply').getByText(`Replying to the vote of ${YES_VOTER.name}`)).toBeVisible();

    // Another thread of the same return address: no composer, and the API refuses a reply.
    await page.goto(OTHER.thread);
    await waitForHydration(page);
    await expect(page.getByRole('heading', { name: OTHER.title })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Post reply' })).toHaveCount(0);
    expect(await postReply(page, OTHER.topicId, 'Not covered by the grant.')).toEqual({ status: 403, error: 'forbidden' });

    // Proposal Drafts: one proposer and no writer role of its own, so no picker,
    // and the draft is written for that proposer.
    await page.goto('/c/proposal-drafts/');
    await waitForHydration(page);
    await expect(page.getByLabel('Post as')).toHaveCount(0);
    await page.getByLabel('Title').fill(`E2E draft for the proposer ${Date.now()}`);
    const created = page.waitForResponse((r) => r.url().endsWith('/api/topics') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Post topic' }).click();
    expect((await created).status()).toBe(201);
    await page.waitForURL('**/t/**');
    await waitForHydration(page);
    const draftBadge = page.locator('article').first().locator('.author-identity__badge--mandate');
    await expect(draftBadge).toHaveText(/^for \S+/);
    await expect(draftBadge).not.toContainText('Proposer team');

    coSession = await page.context().cookies();
  });
});

test.describe('visitor', () => {
  test('sees that the proposer replied to the vote, without the team controls', async ({ page }) => {
    // A fresh context with no session cookie.
    await page.goto(VOTES_TAB);
    await expect(voterRow(page, NO_VOTER.id).getByRole('link', { name: 'Proposer replied' })).toHaveAttribute(
      'href',
      new RegExp(`#post-${voteReplyPostId}$`),
    );
    await expect(page.getByText(/vote replies used/)).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'View reply' })).toHaveCount(0);
  });
});

test.describe('proposer again', () => {
  test.use({ walletOptions: { accountIndex: P.accountIndex } });

  test('sees the co-proposer under the action and removes them', async ({ page, koios }) => {
    await signInProposer(page, koios);
    const item = page.locator('.pa__item', { hasText: MAIN.title });
    const grant = item.locator('.pa__grant', { hasText: CO_NAME });
    await expect(grant).toContainText(TEAM_BADGE);
    await grant.getByRole('button', { name: 'Remove' }).click();
    await expect(item.locator('.pa__grant', { hasText: CO_NAME })).toHaveCount(0);
    await expect(item).toContainText('No co-proposers');
  });
});

test.describe('co-proposer after removal', () => {
  test.use({ walletOptions: { accountIndex: C.accountIndex } });

  test('keeps the old badge but can no longer reply in the action thread', async ({ page }) => {
    expect(coSession, 'the session from the co-proposer test').not.toHaveLength(0);
    // The same session as before the removal: the write re-checks the grant, not the session.
    await page.context().addCookies(coSession);

    await page.goto('/home/');
    await expect(page.getByText('You write for', { exact: true })).toHaveCount(0);

    await page.goto(MAIN.thread);
    await waitForHydration(page);
    const reply = page.locator('article', { hasText: REPLY });
    await expect(reply.locator('.author-identity__badge--mandate')).toHaveText(TEAM_BADGE);
    await expect(page.getByRole('button', { name: 'Post reply' })).toHaveCount(0);
    expect(await postReply(page, 'e2e-coprop-topic-1', 'After the removal.')).toEqual({ status: 403, error: 'forbidden' });
  });
});
