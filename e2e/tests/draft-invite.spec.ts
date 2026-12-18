import type { Browser, Cookie, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';
import { freshAccountIndex, signIn, waitForHydration } from './helpers.js';

// Three fresh accounts per run: the inviting DRep and two newcomers. On a dev
// machine the local database and the rate limiter keep their state between
// runs, so a seeded inviter would soon hit the open invite cap or the per-user
// rate limit, and new topics are rate-limited per account as well.
const BASE = freshAccountIndex();
const D = { accountIndex: BASE };
const N1 = { accountIndex: (BASE + 1) % 2 ** 31 };
const N2 = { accountIndex: (BASE + 2) % 2 ** 31 };

const RUN = Date.now();
const N1_NAME = 'Nadia';
const N2_NAME = 'Nils';
const TITLE = `E2E invited draft ${RUN}`;
const TITLE_EDITED = `E2E invited draft, revised ${RUN}`;
const BODY = `The first version of an invited draft, run ${RUN}.`;
const BODY_EDITED = `The revised version of an invited draft, run ${RUN}.`;
const REPLY = `Reply from the invited author, run ${RUN}`;
const DRAFTS = '/c/proposal-drafts/';
const NO_INVITE_HINT = 'Opening a draft takes a governance role or an invite.';
const INVITE_LINK = 'Invite them to open a draft';

/** A topic create POST, as the category composer sends it. */
const isCreateTopic = (r: { url(): string; request(): { method(): string } }): boolean =>
  r.url().endsWith('/api/topics') && r.request().method() === 'POST';

/** Redeems a draft invite link with the page's wallet and lands on the Proposal Drafts category. */
async function redeem(page: Page, url: string, name: string): Promise<void> {
  await page.goto(url);
  await waitForHydration(page);
  await expect(page.getByRole('heading', { name: 'Open a proposal draft' })).toBeVisible();
  await page.getByLabel('How should your posts be attributed?').fill(name);
  await page.getByRole('button', { name: 'Sign and continue' }).click();
  await page.waitForURL(`**${DRAFTS}`);
  await waitForHydration(page);
}

/** Fills the category composer with a draft that should never open. */
async function fillDraft(page: Page): Promise<void> {
  await page.getByLabel('Title').fill(`E2E revoked invite ${RUN}`);
  await page.getByPlaceholder('Write your message in Markdown...').fill('This draft should never open.');
}

/** A second browser context signed in with the DRep's session, for a revoke while a newcomer's page stays open. */
async function drepPage(browser: Browser, session: Cookie[]): Promise<Page> {
  const context = await browser.newContext({ extraHTTPHeaders: { 'cf-connecting-ip': `e2e-draft-invite-drep-${RUN}` } });
  await context.addCookies(session);
  return context.newPage();
}

// One story told by three people, each with their own wallet and browser
// context, so the tests run in order and share links and sessions through
// these variables.
test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 900 } });

const inviteUrls: string[] = [];
let drepSession: Cookie[] = [];
let n1Session: Cookie[] = [];
let threadUrl = '';
let invitedBy = '';

test.describe('DRep', () => {
  test.use({ walletOptions: { accountIndex: D.accountIndex } });

  test('creates two draft invites on home', async ({ page, wallet, koios }) => {
    await koios.set({ activeDreps: [wallet.drepId] });
    await signIn(page, 'drep');
    await page.waitForURL('**/home/');

    // Proposal Drafts points a role holder to the invite section on home.
    await page.goto(DRAFTS);
    await page.getByRole('link', { name: INVITE_LINK }).click();
    await page.waitForURL('**/home/#draft-invites');
    await waitForHydration(page);

    const section = page.locator('section[aria-labelledby="home-draft-invites-label"]');
    for (let i = 0; i < 2; i++) {
      await section.getByRole('button', { name: 'Invite someone to draft' }).click();
      const created = section.getByRole('status').filter({ hasText: 'Shown only once' });
      // The second click replaces the first link, so wait for a new one.
      await expect(created.locator('.pa__inviteurl')).not.toHaveText(inviteUrls[0] ?? '');
      const url = (await created.locator('.pa__inviteurl').textContent()) ?? '';
      expect(url).toMatch(/\/draft-invite\/redeem\?code=[A-Za-z0-9_-]+$/);
      inviteUrls.push(url);
    }
    expect(inviteUrls[0]).not.toBe(inviteUrls[1]);

    // The server-rendered list picks both up on the next load.
    await page.reload();
    await expect(section.locator('.pa__grant', { hasText: 'Link not used yet' })).toHaveCount(2);
    drepSession = await page.context().cookies();
  });
});

test.describe('first newcomer', () => {
  test.use({ walletOptions: { accountIndex: N1.accountIndex } });

  test('redeems, opens a draft, replies and edits it', async ({ page }) => {
    expect(inviteUrls, 'the invite links from the DRep test').toHaveLength(2);
    await redeem(page, inviteUrls[0]!, N1_NAME);

    // The invite is the only authority, so there is no picker and no hint.
    await expect(page.getByText(NO_INVITE_HINT)).toHaveCount(0);
    // An invitee cannot invite others.
    await expect(page.getByRole('link', { name: INVITE_LINK })).toHaveCount(0);
    await expect(page.getByLabel('Post as')).toHaveCount(0);
    await page.getByLabel('Title').fill(TITLE);
    await page.getByPlaceholder('Write your message in Markdown...').fill(BODY);
    const created = page.waitForResponse(isCreateTopic);
    await page.getByRole('button', { name: 'Post topic' }).click();
    expect((await created).status()).toBe(201);
    await page.waitForURL('**/t/**');
    await waitForHydration(page);
    threadUrl = new URL(page.url()).pathname;

    const sidebar = page.getByRole('region', { name: 'Invite' });
    await expect(sidebar).toContainText(/Invited by DRep \S+/);
    invitedBy = ((await sidebar.locator('.draft-card__note').textContent()) ?? '').trim();
    expect(invitedBy).toMatch(/^Invited by DRep \S+/);
    const opening = page.locator('article').first();
    await expect(opening).toContainText(invitedBy);
    // Only the inviter or a moderator may withdraw the invite.
    await expect(sidebar.getByRole('button', { name: 'Withdraw invite' })).toHaveCount(0);

    // A reply in the own draft.
    await page.getByPlaceholder('Write your message in Markdown...').fill(REPLY);
    await page.getByRole('button', { name: 'Post reply' }).click();
    await expect(page.locator('article', { hasText: REPLY })).toBeVisible();
    await waitForHydration(page);

    // An edit of the opening post.
    await page.locator('article').first().locator('[data-edit-post]').click();
    await expect(page.getByRole('button', { name: 'Save edit' })).toBeVisible();
    const editor = page.getByPlaceholder('Write your message in Markdown...');
    await expect(editor).toHaveValue(BODY);
    await editor.fill(BODY_EDITED);
    await page.getByRole('button', { name: 'Save edit' }).click();
    await expect(page.locator('article').first()).toContainText(BODY_EDITED);
    await waitForHydration(page);

    // An edit of the title.
    await page.getByRole('button', { name: 'Edit title' }).click();
    const titleForm = page.locator('[data-title-editor]');
    await titleForm.locator('[data-input]').fill(TITLE_EDITED);
    await titleForm.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { level: 1, name: TITLE_EDITED })).toBeVisible();

    n1Session = await page.context().cookies();
  });
});

test.describe('second newcomer', () => {
  test.use({ walletOptions: { accountIndex: N2.accountIndex } });

  test('is refused once the DRep revokes the redeemed invite before a draft exists', async ({ page, browser }) => {
    expect(drepSession, 'the session from the DRep test').not.toHaveLength(0);
    await redeem(page, inviteUrls[1]!, N2_NAME);
    await expect(page.getByText(NO_INVITE_HINT)).toHaveCount(0);
    await fillDraft(page);

    // The DRep revokes while the newcomer's composer is still open.
    const drep = await drepPage(browser, drepSession);
    await drep.goto(new URL('/home/', page.url()).href);
    await waitForHydration(drep);
    const row = drep.locator('.pa__grant', { hasText: 'Link redeemed, no draft yet' });
    await expect(row).toHaveCount(1);
    // The first newcomer's draft shows with its title and who opened it.
    const opened = drep.locator('.pa__grant', { hasText: TITLE_EDITED });
    await expect(opened.getByRole('link', { name: TITLE_EDITED })).toBeVisible();
    await expect(opened).toContainText(`Opened by ${N1_NAME} on `);
    drep.once('dialog', (d) => void d.accept());
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(drep.locator('.pa__grant', { hasText: 'Link redeemed, no draft yet' })).toHaveCount(0);
    await drep.context().close();

    // The page loaded with the invite, so the composer still writes under it.
    const refused = page.waitForResponse(isCreateTopic);
    await page.getByRole('button', { name: 'Post topic' }).click();
    expect((await refused).status()).toBe(403);
    expect((await refused).request().postDataJSON()).toMatchObject({ actAs: 'invite' });
    await expect(page).toHaveURL(new RegExp(`${DRAFTS}$`));

    // After a reload the invite is gone: the hint is back and the category
    // renders no composer for a session that cannot open a draft.
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByText(NO_INVITE_HINT)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Start a new topic' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Post topic' })).toHaveCount(0);
  });
});

test.describe('DRep again', () => {
  test.use({ walletOptions: { accountIndex: D.accountIndex } });

  test('withdraws the used invite from the draft sidebar', async ({ page }) => {
    expect(threadUrl, 'the draft from the first newcomer test').not.toBe('');
    await page.context().addCookies(drepSession);
    await page.goto(threadUrl);
    await waitForHydration(page);

    const sidebar = page.getByRole('region', { name: 'Invite' });
    await expect(sidebar.locator('.draft-card__note')).toHaveText(invitedBy);
    page.once('dialog', (d) => void d.accept());
    await sidebar.getByRole('button', { name: 'Withdraw invite' }).click();
    await expect(sidebar.locator('.draft-card__note')).toHaveText(`${invitedBy}, invite withdrawn`);
    await expect(sidebar.getByRole('button', { name: 'Withdraw invite' })).toHaveCount(0);
  });
});

test.describe('first newcomer after the revoke', () => {
  test.use({ walletOptions: { accountIndex: N1.accountIndex } });

  test('keeps the draft but can no longer reply or edit', async ({ page }) => {
    expect(n1Session, 'the session from the first newcomer test').not.toHaveLength(0);
    // The same session as before the revoke: every write re-checks the invite.
    await page.context().addCookies(n1Session);
    await page.goto(threadUrl);
    await waitForHydration(page);

    await expect(page.getByRole('heading', { level: 1, name: TITLE_EDITED })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Invite' }).locator('.draft-card__note')).toHaveText(`${invitedBy}, invite withdrawn`);
    await expect(page.locator('article').first()).toContainText(`${invitedBy}, invite withdrawn`);
    await expect(page.getByRole('button', { name: 'Post reply' })).toHaveCount(0);
    await expect(page.locator('[data-edit-post]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Edit title' })).toHaveCount(0);
    await expect(page.getByText('The invite for this draft was withdrawn, so you can no longer write in it.')).toBeVisible();
    // The revoke took the role off the session as well.
    await expect(page.getByText('Draft author', { exact: true })).toHaveCount(0);
  });
});
