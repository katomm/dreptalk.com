import { expect, test } from './fixtures.js';
import { waitForHydration } from './helpers.js';

// Two synthetic versions from e2e/seed.sql: epoch 100 (replaced) and 200 (in force).

test('the constitution in force shows its parts with stable links', async ({ page }) => {
  await page.goto('/constitution/');
  await expect(page.getByRole('heading', { level: 1, name: 'Cardano Constitution' })).toBeVisible();
  // The document's own title stays visible under the short name.
  await expect(page.getByText('Sample Constitution', { exact: true })).toBeVisible();
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\/constitution\.png\?v=200$/);
  await expect(page.getByText('In force since epoch 200')).toBeVisible();
  await expect(page.locator('#term-active-voting-stake')).toContainText('The total amount of lovelace delegated to active DReps.');
  await expect(page.locator('#article-iii-section-3-1')).toContainText('state of confidence');
  await expect(page.locator('#param-03a')).toContainText('Script checked');
  await expect(page.locator('#param-04a')).toContainText('Not script checkable');
  // The source's hard wrapping is joined back into one paragraph.
  await expect(page.locator('#param-03a')).toContainText('critical to the operation of the blockchain requires');
  // A guardrail of exactly one parameter links to that parameter's page.
  await expect(page.locator('#tfpb-01 a[href="/protocol-parameters/tx-fee-per-byte/"]')).toBeVisible();

  const toc = page.getByRole('navigation', { name: 'Contents' });
  await toc.getByRole('link', { name: 'Section 3 Election Process' }).click();
  await expect(page).toHaveURL(/#article-iii-section-3$/);
});

test('an item label copies the link to that item', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/constitution/');
  await waitForHydration(page);
  await page.locator('#param-03a').getByRole('link', { name: /PARAM-03a/ }).click();
  await expect(page).toHaveURL(/#param-03a$/);
  await expect(page.locator('#param-03a')).toContainText('Link copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/constitution\/#param-03a$/);
});

test('a deep link lands on the item it names', async ({ page }) => {
  await page.goto('/constitution/#param-04a');
  await expect(page.locator('#param-04a')).toBeInViewport();
});

test('a replaced version says so and links to the one in force', async ({ page }) => {
  await page.goto('/constitution/epoch-100/');
  await expect(page.getByText('Was in force from epoch 100')).toBeVisible();
  await expect(page.getByText('This version was replaced in epoch 200.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Read the constitution in force' })).toHaveAttribute('href', '/constitution/');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

test('the version in force has one URL, unknown versions are not found', async ({ page }) => {
  await page.goto('/constitution/epoch-200/');
  expect(new URL(page.url()).pathname).toBe('/constitution/');
  const res = await page.goto('/constitution/epoch-7/');
  expect(res?.status()).toBe(404);
});

test('on a phone the contents start folded above the text', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/constitution/');
  await waitForHydration(page);
  const contents = page.locator('[data-cst-toc]');
  await expect(contents).not.toHaveAttribute('open', '');
  await contents.locator('summary').click();
  await expect(contents.getByRole('link', { name: 'Preamble' })).toBeVisible();
});
