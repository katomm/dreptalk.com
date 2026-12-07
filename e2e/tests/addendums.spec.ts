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
    page.getByText('No CIP-0185 addendums have been anchored on chain for this governance action yet.'),
  ).toBeVisible();
});

test('gates publishing UI and /api/addendums/context behind login when logged out', async ({
  page,
  request,
}) => {
  await page.goto(`/t/${SLUG}/?tab=addendums`);
  await page.getByText('Publish an addendum (CIP-0185)').click();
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
  await page.getByText('Publish an addendum (CIP-0185)').click();
  await waitForHydration(page);

  await expect(page.getByText('Target:')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('Update type').selectOption('Clarification');
  await page.getByLabel('Sequence number').fill('3');
  await page.getByPlaceholder('Explain what is being clarified').fill('E2E clarified scope statement.');

  await page.getByRole('radio', { name: /Bring your own URI/i }).check();
  await page.getByRole('button', { name: /Sign & generate downloadable JSON-LD/i }).click();

  await expect(page.getByText(/Step 2 of 2: Host your signed JSON-LD/i)).toBeVisible({ timeout: 20_000 });
  const externalUrl = 'https://example.org/addendums/e2e-addendum-clarification.jsonld';
  await page.getByLabel(/Hosted document URI/i).fill(externalUrl);
  await page.getByRole('button', { name: /Anchor on-chain \(label 1694\)/i }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Addendum anchor submitted on-chain' })).toBeVisible({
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
