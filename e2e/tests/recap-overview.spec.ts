import { expect, test } from '@playwright/test';

// Recap fixtures from e2e/seed.sql: the E2E Test DRep and the E2E Inactive DRep,
// each with a 2026 recap of a different governance type.

// recapHomeCardVisible in src/lib/recap/year.ts: from the launch instant until mid January.
const HOME_CARD_FROM = Date.UTC(2026, 11, 21, 17);
const HOME_CARD_UNTIL = Date.UTC(2027, 0, 18);

test('the overview lists the recaps and filters them by name and by type', async ({ page }) => {
  await page.goto('/recap/2026/');
  await expect(page.getByRole('heading', { level: 1, name: 'DRep recaps 2026' })).toBeVisible();
  const list = page.locator('[data-recap-list]');
  const full = list.getByRole('link', { name: /E2E Test DRep/ });
  const inactive = list.getByRole('link', { name: /E2E Inactive DRep/ });
  await expect(full).toHaveAttribute('href', '/recap/2026/e2e-test-drep/');
  await expect(inactive).toBeVisible();

  await page.getByRole('searchbox', { name: 'Search DReps by name' }).fill('inactive');
  await expect(inactive).toBeVisible();
  await expect(full).toBeHidden();
  await expect(page.locator('[data-recap-status]')).toHaveText('1 DRep.');

  await page.getByRole('searchbox', { name: 'Search DReps by name' }).fill('');
  const builder = page.locator('.rov__bar[data-type="builder"]');
  await builder.click();
  await expect(builder).toHaveAttribute('aria-pressed', 'true');
  await expect(inactive).toBeVisible();
  await expect(full).toBeHidden();
  // A second click clears the type.
  await builder.click();
  await expect(full).toBeVisible();
});

test('the home page links to the recap overview', async ({ page }) => {
  test.skip(Date.now() < HOME_CARD_FROM || Date.now() >= HOME_CARD_UNTIL, 'The home card is only shown around the turn of the year.');
  await page.goto('/');
  const card = page.getByRole('link', { name: /The DRep recaps 2026 are here/ });
  await expect(card).toHaveAttribute('href', '/recap/2026/');
});
