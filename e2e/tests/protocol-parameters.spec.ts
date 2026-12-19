import { expect, test } from './fixtures.js';

// A small synthetic change log from e2e/seed.sql: protocol major 2, 9 and 10,
// the fee per byte, the retired minimum output value, coinsPerUTxO per word and
// per byte, one DRep threshold and an open proposal that lowers the fee per byte.

const FEE_ROW = 'tr:has(a[href="/protocol-parameters/tx-fee-per-byte/"])';

test('the overview lists the parameters with the retired group and the open proposal', async ({ page }) => {
  await page.goto('/protocol-parameters/');
  await expect(page.getByRole('heading', { level: 1, name: 'Cardano protocol parameters' })).toBeVisible();
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\/protocol-parameters\.png\?v=/);

  await expect(page.locator('#retired a[href="/protocol-parameters/min-utxo-value/"]')).toBeVisible();
  await expect(page.locator(FEE_ROW).locator('.ptable__open')).toHaveText(/proposal open/);
});

test('the pool role chip hides the parameters a pool does not set', async ({ page }) => {
  await page.goto('/protocol-parameters/');
  const fee = page.locator(FEE_ROW);
  await expect(fee).toBeVisible();
  // The chips stay hidden until the island has hydrated.
  const chip = page.getByRole('button', { name: 'I run a pool' });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(fee).toBeHidden();
  await page.getByRole('button', { name: 'All' }).click();
  await expect(fee).toBeVisible();
});

test('a parameter page shows its limits and the history in the unit of the time', async ({ page }) => {
  await page.goto('/protocol-parameters/utxo-cost-per-byte/');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\/protocol-parameters\/utxo-cost-per-byte\.png\?v=/);
  await expect(page.locator('#limits .corr__rail').first()).toBeAttached();
  await expect(page.locator('#limits')).toContainText('Numeric limits');
  await expect(page.locator('#history')).toContainText('per word');
});

test('an unknown parameter is not found', async ({ page }) => {
  const res = await page.goto('/protocol-parameters/no-such-parameter/');
  expect(res?.status()).toBe(404);
});

test('the open proposal links its parameter to the archive', async ({ page }) => {
  await page.goto('/t/e2e-lower-the-fee-per-byte-e2epa1/');
  const changes = page.locator('.ocx').filter({ hasText: 'On-chain changes' });
  await expect(changes.locator('a[href="/protocol-parameters/tx-fee-per-byte/"]')).toBeVisible();
});

test('llms.txt lists the overview and every parameter page', async ({ request }) => {
  const res = await request.get('/llms.txt');
  expect(res.ok()).toBe(true);
  const text = await res.text();
  expect(text).toContain('/protocol-parameters/)');
  expect(text.match(/\/protocol-parameters\/[a-z0-9-]+\/\)/g)).toHaveLength(33);
});
