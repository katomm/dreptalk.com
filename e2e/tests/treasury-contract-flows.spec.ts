import { expect, test } from './fixtures.js';

// Seeded in e2e/seed.sql: one contract with a checked snapshot (12 projects, a
// payment to the second contract, one return), one contract with only a name,
// one contract with a single small payment and a key address paid by the same action.

const FIRST = '/treasury/recipients/stake_test17rqurswpc8qurswpc8qurswpc8qurswpc8qurswpc8qursg4qllme/';
const SECOND = '/treasury/recipients/stake_test17rpv9skzctpv9skzctpv9skzctpv9skzctpv9skzctpv9ssxwrtu4/';
const THIRD = '/treasury/recipients/stake_test17rzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3xycnzvf3qfs7v9r/';
const KEY = '/treasury/recipients/stake_test1urpu8s7rc0pu8s7rc0pu8s7rc0pu8s7rc0pu8s7rc0pu8sclnapd4/';
const HEADING = 'Where the money went next';

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('a contract page shows parts, projects, payments and returns', async ({ page }) => {
    await page.goto(FIRST);
    const flows = page.locator('#flows');
    await expect(flows.getByRole('heading', { name: HEADING })).toBeVisible();
    await expect(flows).toContainText('Checked ');
    await expect(flows.locator('.cf__stale')).toHaveCount(0);
    for (const [label, amount] of [['Withdrawn by projects', '162K ₳'], ['Still committed', '12K ₳'], ['Direct payments', '50K ₳'], ['Returned to the treasury', '8K ₳'], ['Held by the contract', '68K ₳']]) {
      await expect(flows.locator('.cf__part', { hasText: label })).toContainText(amount);
    }
    await expect(flows.getByText('<b>Bold</b> project')).toBeVisible();
    await expect(flows.getByText('E2E project 11')).toBeHidden();
    await flows.getByText('Show all 12 projects').click();
    await expect(flows.getByText('E2E project 11')).toBeVisible();

    const first = flows.locator('.cf__project').first();
    await first.locator('summary').click();
    await expect(first.getByText('Milestone 1')).toBeVisible();
    await expect(first.getByRole('link', { name: /Transaction/ })).toHaveAttribute('href', /transaction\?id=0+1&?/);

    const payment = flows.locator('.cf__row', { hasText: 'E2E transfer to the second contract' });
    await expect(payment.getByRole('link', { name: 'E2E Second Contract' })).toHaveAttribute('href', SECOND);
    await expect(flows.locator('.cf__row a[href*="transaction?id="]')).not.toHaveCount(0);
  });

  test('a contract without data says so and a key address has no section', async ({ page }) => {
    await page.goto(SECOND);
    await expect(page.locator('#flows')).toContainText('There is no data here on what happened to the money after it reached this script address.');
    await page.goto(KEY);
    await expect(page.getByRole('heading', { name: 'Per year' })).toBeVisible();
    await expect(page.locator('#flows')).toHaveCount(0);
  });

  test('small payments that are not listed are still explained', async ({ page }) => {
    await page.goto(THIRD);
    await expect(page.locator('#flows')).toContainText('1 entry under 100 ₳ is not listed.');
  });

  test('both treasury pages link the contracts with data', async ({ page }) => {
    for (const path of ['/treasury/', '/treasury/recipients/']) {
      await page.goto(path);
      const note = page.getByText('See what these contracts did with the money:');
      await expect(note.getByRole('link', { name: 'E2E First Contract' })).toHaveAttribute('href', FIRST);
    }
  });
});

test('the section fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(FIRST);
  await page.getByText('Show all 12 projects').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
