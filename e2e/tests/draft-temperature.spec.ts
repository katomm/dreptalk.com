import { expect, test } from './fixtures.js';
import { signIn } from './helpers.js';
import { freshAccountIndex } from './helpers.js';

const DRAFT = '/t/e2e-temperature-check-draft/';

test.use({ walletOptions: { accountIndex: freshAccountIndex() } });

test('a DRep answers the temperature check of a draft, changes and withdraws the answer', async ({ page, wallet, koios }) => {
  await koios.set({ activeDreps: [wallet.drepId] });
  await signIn(page, 'drep');
  await page.waitForURL('**/home/');

  await page.goto(DRAFT);
  const card = page.getByRole('region', { name: 'Temperature check' });
  await expect(card).toContainText('No answers yet.');
  await expect(card).toContainText('Answers here do not count on chain.');

  const answer = card.getByRole('group', { name: 'Your answer' });
  await answer.getByRole('button', { name: 'Support' }).click();
  await expect(answer.getByRole('button', { name: 'Support' })).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toContainText('Support 100%');
  await expect(card).toContainText('1 DRep');

  // The answer survives a reload and can be changed.
  await page.reload();
  await expect(card.getByRole('group', { name: 'Your answer' }).getByRole('button', { name: 'Support' })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Oppose' }).click();
  await expect(card).toContainText('Oppose 100%');

  await card.getByRole('button', { name: 'Withdraw my answer' }).click();
  await expect(card).toContainText('No answers yet.');

  // A refusal names its reason, here a draft that was connected meanwhile.
  await page.route('**/temperature', (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'closed' }) }),
  );
  await card.getByRole('button', { name: 'Neutral' }).click();
  await expect(card.getByRole('alert')).toContainText('answers are closed');
});

test('a visitor sees the card and who may answer', async ({ page }) => {
  await page.goto(DRAFT);
  const card = page.getByRole('region', { name: 'Temperature check' });
  await expect(card).toContainText('DReps, SPOs and committee members can answer.');
  await expect(card.getByRole('group', { name: 'Your answer' })).toHaveCount(0);
});
