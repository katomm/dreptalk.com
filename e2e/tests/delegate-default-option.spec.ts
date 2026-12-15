import { expect, expectSignedBy, test } from './fixtures.js';
import { bech32 } from 'bech32';
import { freshAccountIndex, isVerify, waitForHydration } from './helpers.js';

// The follow-up login creates an account.
test.use({ walletOptions: { accountIndex: freshAccountIndex() } });

// A Conway vote_deleg certificate is [9, stake_credential, drep]. With a key
// stake credential that is 83 09 8200581c<28-byte hash> followed by the drep,
// which for the predefined options is the one-element array [2] or [3].
function voteDelegCertHex(rewardAddressHex: string, drepCbor: string): string {
  return `8309${'8200581c'}${rewardAddressHex.slice(2)}${drepCbor}`;
}

/** The wallet's reward address as raw hex, the form getRewardAddresses returns. */
function rewardAddressHex(wallet: { addresses: { reward: string } }): string {
  return Buffer.from(bech32.fromWords(bech32.decode(wallet.addresses.reward, 1023).words)).toString('hex');
}

for (const [rawId, slug, name] of [
  ['drep_always_abstain', 'always-abstain', 'Always abstain'],
  ['drep_always_no_confidence', 'always-no-confidence', 'Always no confidence'],
] as const) {
  test(`the raw ${rawId} id and its sub pages redirect to the option page`, async ({ page }) => {
    for (const path of [`/dreps/${rawId}/`, `/dreps/${rawId}/badges/`]) {
      const res = await page.goto(path);
      expect(new URL(page.url()).pathname).toBe(`/dreps/${slug}/`);
      expect(res?.status()).toBe(200);
    }
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    // A share card of its own, which renders as an image.
    const og = await page.locator('meta[property="og:image"]').getAttribute('content');
    expect(og).toMatch(new RegExp(`/og/default-option/${slug}\\.png\\?v=`));
    const card = await page.request.get(new URL(og!).pathname + new URL(og!).search);
    expect(card.status()).toBe(200);
    expect(card.headers()['content-type']).toContain('image/png');
  });
}

test('a visitor delegates to always abstain, tracks it, and sees it on the dashboard', async ({ page, wallet, koios }) => {
  await koios.setRegisteredWallet(wallet);

  await page.goto('/dreps/always-abstain/');
  await waitForHydration(page);
  await page.getByRole('button', { name: 'Delegate voting power to always abstain' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delegate voting power' });
  await expect(dialog.getByText('To Always abstain')).toBeVisible();
  // No DRep id line: the option has no credential to show or copy.
  await expect(dialog.getByRole('button', { name: 'Copy DRep id' })).toHaveCount(0);
  await expect(dialog.getByRole('link', { name: 'What the default options do' })).toHaveAttribute('href', '/help/default-delegation-options/');
  await dialog.getByRole('button', { name: 'Connect wallet' }).click();
  await dialog.getByRole('button', { name: 'Delegate to always abstain' }).click();
  await expect(dialog.getByText('Delegation submitted')).toBeVisible();
  await expect(dialog.getByText('Your voting power moves to always abstain once the transaction is confirmed.')).toBeVisible();

  const tx = await wallet.lastSubmittedTx();
  expect(tx).toBeDefined();
  expectSignedBy(tx!, wallet, { roles: ['payment', 'stake'] });
  expect(tx!).toContain(voteDelegCertHex(rewardAddressHex(wallet), '8102'));

  const verify = page.waitForResponse(isVerify);
  // The dialog reloads the page after the sign-in. Navigating away while that
  // reload is in flight aborts one of the two, so wait for it to finish.
  const reloaded = page.waitForEvent('load');
  await dialog.getByRole('button', { name: 'Track my delegation' }).click();
  expect((await verify).status()).toBe(200);
  await reloaded;
  await page.goto('/my-drep/');
  await expect(page.getByRole('status').filter({ hasText: 'is being confirmed on chain' })).toContainText('always abstain');
});

test('a visitor delegates to always no confidence', async ({ page, wallet, koios }) => {
  await koios.setRegisteredWallet(wallet);

  await page.goto('/dreps/always-no-confidence/');
  await waitForHydration(page);
  await page.getByRole('button', { name: 'Delegate voting power to always no confidence' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delegate voting power' });
  await dialog.getByRole('button', { name: 'Connect wallet' }).click();
  await dialog.getByRole('button', { name: 'Delegate to always no confidence' }).click();
  await expect(dialog.getByText('Delegation submitted')).toBeVisible();

  const tx = await wallet.lastSubmittedTx();
  expect(tx!).toContain(voteDelegCertHex(rewardAddressHex(wallet), '8103'));
});
