import { Transaction } from '@evolution-sdk/evolution';
import { expect, expectSignedBy, test } from './fixtures.js';
import { freshAccountIndex, signIn, waitForHydration } from './helpers.js';

const SLUG = 'e2e-addendums-fixture-action';
const GA_TX_HASH = 'e2ea000000000000000000000000000000000000000000000000000000000001';

test.use({ walletOptions: { accountIndex: freshAccountIndex(), utxos: [{ lovelace: 20_000_000n }] } });

test('shows verified count on Addendums tab, reveals two buckets on hover, and separates verified vs unverified views', async ({
  page,
}) => {
  await page.goto(`/t/${SLUG}/`);
  const banner = page.getByRole('region', { name: 'Governance action addendums' });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('1 Clarification addendum published');
  await expect(banner).toContainText('1 unverified submission also on chain');
  await expect(banner.getByRole('link', { name: 'View addendums (1)' })).toBeVisible();

  const tabLink = page.getByRole('link', { name: 'Addendums (1)', exact: true });
  await expect(tabLink).toBeVisible();

  // Hovering the Addendums tab reveals the interactive two-bucket breakdown card.
  await tabLink.hover();
  const hovercard = page.locator('#ga-addendums-hovercard');
  await expect(hovercard).toBeVisible();
  await expect(hovercard).toContainText('Verified');
  await expect(hovercard).toContainText('Unverified');

  // Choose the Unverified bucket directly from the hovercard -> isolated view.
  await hovercard.getByRole('link', { name: /Unverified/i }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${SLUG}/\\?tab=addendums&bucket=unverified`));
  await expect(page.getByText('Unverified, treat with caution')).toBeVisible();
  await expect(page.getByText('Unverified: not signed by original authors')).toBeVisible();
  await expect(page.getByText('Budget milestone breakdown added for clarity.')).toHaveCount(0);

  // Switch to the Verified bucket via the segmented control -> isolated view.
  const bucketNav = page.getByRole('navigation', { name: 'Addendum verification buckets' });
  await bucketNav.getByRole('link', { name: /^Verified/ }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${SLUG}/\\?tab=addendums&bucket=verified`));
  await expect(page.getByText('Budget milestone breakdown added for clarity.')).toBeVisible();
  await expect(page.getByText('100k ada across 2 milestones')).toBeVisible();
  await expect(page.getByText('Author-endorsed (not yet ratified as binding)')).toBeVisible();
  await expect(page.getByText('Unverified: not signed by original authors')).toHaveCount(0);

  const verifySummary = page.getByText('Cryptographic verification & on-chain anchor details').first();
  await verifySummary.click();
  await expect(page.getByText('Anchor transaction').first()).toBeVisible();
});

test('lists only verified addendums in the History tab and links to their card', async ({ page }) => {
  await page.goto(`/t/${SLUG}/?tab=history`);
  const milestone = page.getByRole('link', { name: /Clarification published by the authors/ });
  await expect(milestone).toBeVisible();
  await expect(page.getByText(/Update published by the authors/)).toHaveCount(0);
  await milestone.click();
  await expect(page).toHaveURL(/tab=addendums&bucket=verified#addendum-[0-9a-f]{64}$/);
  await expect(page.locator(':target')).toBeVisible();
});

test('omits banner and renders Addendums (0) with clean empty state for actions without addendums', async ({
  page,
}) => {
  await page.goto('/c/governance-actions/');
  const firstAction = page.locator('a[href^="/t/"]:not([href*="e2e-addendums-fixture-action"])').first();
  await firstAction.click();
  await expect(page.getByRole('region', { name: 'Governance action addendums' })).toHaveCount(0);

  const tabLink = page.getByRole('link', { name: 'Addendums (0)', exact: true });
  await expect(tabLink).toBeVisible();
  await tabLink.click();
  await expect(
    page.getByText('No addendums have been published for this governance action yet.'),
  ).toBeVisible();
});

test('gates publishing UI and /api/addendums/context behind login when logged out', async ({
  page,
  request,
}) => {
  await page.goto(`/t/${SLUG}/?tab=addendums`);
  await page.getByText('Publish an addendum', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in to publish an addendum' })).toBeVisible();

  const unauthRes = await request.get(`/api/addendums/context?gaId=${encodeURIComponent(`${GA_TX_HASH}#0`)}`);
  expect(unauthRes.status()).toBe(401);
});

test('signed-in user signs, prepares external JSON-LD, and anchors CIP-0185 label 1694 + 674 on-chain', async ({
  page,
  wallet,
  koios,
}) => {
  await koios.setRegisteredWallet(wallet);

  await signIn(page, 'delegator');
  await page.waitForURL('**/home/', { waitUntil: 'commit' });

  await page.goto(`/t/${SLUG}/?tab=addendums`);
  await page.getByText('Publish an addendum', { exact: true }).click();
  await waitForHydration(page);

  // The wallet is not an author of this action, so hosting it yourself is the only way and preselected.
  await expect(page.getByText('We could not find the authors of this action.')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Type of addendum').selectOption('Clarification');
  await page.getByText('Advanced', { exact: true }).click();
  await page.getByLabel('Addendum number', { exact: true }).fill('3');
  await expect(page.getByRole('checkbox', { name: /Host it myself/ })).toBeChecked();
  await page.getByPlaceholder('Explain what you clarify').fill('E2E clarified scope statement.');
  await page.getByRole('button', { name: 'Preview addendum' }).click();

  await expect(page.getByRole('article', { name: 'Addendum preview' })).toContainText('E2E clarified scope statement.');
  await page.getByRole('button', { name: 'Sign', exact: true }).click();

  await expect(page.getByText('Upload the signed file, then paste its link')).toBeVisible({ timeout: 20_000 });
  const externalUrl = 'https://example.org/addendums/e2e-addendum-clarification.jsonld';
  await page.getByLabel('Link to the uploaded file').fill(externalUrl);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Addendum published' })).toBeVisible({
    timeout: 30_000,
  });

  const submittedHex = await wallet.lastSubmittedTx();
  expect(submittedHex).toBeDefined();
  expectSignedBy(submittedHex!, wallet, { roles: ['payment'] });

  const parsed = Transaction.fromCBORHex(submittedHex!);
  const aux = parsed.auxiliaryData;
  expect(aux?._tag).toBe('ConwayAuxiliaryData');
  const metadata = aux && aux._tag === 'ConwayAuxiliaryData' ? aux.metadata : undefined;
  expect(metadata).toBeDefined();

  const meta1694 = metadata!.get(1694n) as Map<unknown, unknown> | undefined;
  expect(meta1694).toBeInstanceOf(Map);
  expect(meta1694!.get('@type')).toBe('GovernanceActionUpdateAnchor');
  expect(meta1694!.get('txHash')).toBe(GA_TX_HASH);
  expect(meta1694!.get('index')).toBe(0n);
  expect(typeof meta1694!.get('dataHash')).toBe('string');
  const uriChunks = meta1694!.get('uri') as string[];
  expect(Array.isArray(uriChunks)).toBe(true);
  expect(uriChunks.join('')).toBe(externalUrl);

  const meta674 = metadata!.get(674n) as Map<unknown, unknown> | undefined;
  expect(meta674).toBeInstanceOf(Map);
  expect(meta674!.get('msg')).toEqual(['dreptalk.com']);
});

// Proposer Q from e2e/seed.sql, the deposit return account of the second fixture action.
const Q = { accountIndex: 2147480002, stakeAddr: 'stake_test1upjdcg0y4rdda2qak5aje9k3cfpf0rtr4fh78ja0w82dnuqawam7n' };
const HOSTED_SLUG = 'e2e-addendums-proposer-action';
const HOSTED_GA_TX_HASH = 'e2ea000000000000000000000000000000000000000000000000000000000002';

test.describe('proposer publishing', () => {
  test.use({ walletOptions: { accountIndex: Q.accountIndex, utxos: [{ lovelace: 20_000_000n }] } });

  test('previews and publishes an addendum hosted on DRepTalk in one go', async ({ page, wallet, koios, request }) => {
    expect(wallet.addresses.reward).toBe(Q.stakeAddr);
    await koios.setRegisteredWallet(wallet);
    await signIn(page, 'delegator');
    await page.waitForURL('**/home/', { waitUntil: 'commit' });

    // Without addendums yet the publish section opens on its own for a signed-in viewer.
    await page.goto(`/t/${HOSTED_SLUG}/?tab=addendums`);
    await waitForHydration(page);

    await expect(page.getByText('Signed with the wallet that receives the deposit back')).toBeVisible({ timeout: 15_000 });
    await page.getByLabel('Type of addendum').selectOption('Narrowing');
    await page.getByPlaceholder('Explain what you clarify').fill('The budget is reduced to **50k ada**.');
    await page.getByRole('button', { name: 'Preview addendum' }).click();

    const preview = page.getByRole('article', { name: 'Addendum preview' });
    await expect(preview).toContainText('Narrowing #1');
    await expect(preview.locator('strong')).toHaveText('50k ada');
    await expect(page.getByText('DRepTalk hosts the addendum.')).toBeVisible();
    await page.getByRole('button', { name: 'Sign and publish' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Addendum published' })).toBeVisible({
      timeout: 30_000,
    });

    const submittedHex = await wallet.lastSubmittedTx();
    expect(submittedHex).toBeDefined();
    const parsed = Transaction.fromCBORHex(submittedHex!);
    const aux = parsed.auxiliaryData;
    const metadata = aux && aux._tag === 'ConwayAuxiliaryData' ? aux.metadata : undefined;
    const meta1694 = metadata!.get(1694n) as Map<unknown, unknown>;
    expect(meta1694.get('txHash')).toBe(HOSTED_GA_TX_HASH);
    const dataHash = meta1694.get('dataHash') as string;
    const uri = (meta1694.get('uri') as string[]).join('');
    expect(uri).toBe(`https://preprod.dreptalk.com/addendum/${dataHash}.jsonld`);

    // The hosted document is served from DRepTalk itself.
    const doc = await request.get(`/addendum/${dataHash}.jsonld`);
    expect(doc.status()).toBe(200);
    expect(await doc.text()).toContain('The budget is reduced');
  });
});
