import { expect, test } from './fixtures.js';

const SLUG = 'e2e-addendums-fixture-action';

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
