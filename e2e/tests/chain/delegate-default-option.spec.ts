// Chain-write tier, one vote delegation on preprod: a spare account of the test seed delegates
// its voting power to a predefined option through the option's page, the chain confirms the
// certificate, and My DRep shows the option after the follow-up sign-in.
//
// Accounts 0 to 3 carry the demo DReps' voting power, so this runs on a spare account
// (E2E_DELEGATE_ACCOUNT, default 4) whose stake key is already registered. Pick the option with
// E2E_DELEGATE_OPTION=abstain|no_confidence (default abstain). Running the other option next
// switches the same account back and forth at the cost of one network fee per run.
import { expect, test } from 'cip30-test-wallet/playwright';
import { bech32 } from 'bech32';
import { isVerify, waitForHydration } from '../helpers.js';
import { chainWallet } from './groups.js';

const ACCOUNT = Number(process.env.E2E_DELEGATE_ACCOUNT ?? 4);
const OPTION = (process.env.E2E_DELEGATE_OPTION ?? 'abstain') as 'abstain' | 'no_confidence';
const TARGET = {
  abstain: { slug: 'always-abstain', name: 'always abstain', koios: 'drep_always_abstain', cbor: '8102' },
  no_confidence: { slug: 'always-no-confidence', name: 'always no confidence', koios: 'drep_always_no_confidence', cbor: '8103' },
}[OPTION];
const KOIOS = 'https://preprod.koios.rest/api/v1';

if (ACCOUNT < 4) throw new Error('accounts 0 to 3 carry the demo DReps, use a spare account');

test.use({ walletOptions: chainWallet(ACCOUNT) });

async function delegatedDrep(stakeAddr: string): Promise<string | null> {
  const res = await fetch(`${KOIOS}/account_info`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ _stake_addresses: [stakeAddr] }),
  });
  const [row] = (await res.json()) as Array<{ delegated_drep: string | null }>;
  return row?.delegated_drep ?? null;
}

test(`a wallet delegates to ${TARGET.name} on preprod`, async ({ page, wallet }) => {
  test.setTimeout(15 * 60_000);
  const stakeAddr = wallet.addresses.reward;
  const before = await delegatedDrep(stakeAddr);
  console.log(`[e2e] account ${ACCOUNT} ${stakeAddr} delegated_drep before: ${before}`);
  expect(before, 'already delegated there, run the other option first').not.toBe(TARGET.koios);

  await page.goto(`/dreps/${TARGET.slug}/`);
  await waitForHydration(page);
  await page.getByRole('button', { name: `Delegate voting power to ${TARGET.name}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Delegate voting power' });
  await dialog.getByRole('button', { name: 'Connect wallet' }).click();
  await dialog.getByRole('button', { name: `Delegate to ${TARGET.name}` }).click();
  await expect(dialog.getByText('Delegation submitted')).toBeVisible({ timeout: 120_000 });

  const tx = await wallet.lastSubmittedTx();
  const rewardHex = Buffer.from(bech32.fromWords(bech32.decode(stakeAddr, 1023).words)).toString('hex');
  expect(tx!).toContain(`83098200581c${rewardHex.slice(2)}${TARGET.cbor}`);
  const txHash = (await dialog.getByRole('link').filter({ hasText: /^[0-9a-f]{64}$/ }).textContent())!.trim();
  console.log(`[e2e] submitted ${txHash}`);

  // The chain has to settle before the sign-in, so My DRep reads the new delegation.
  await expect
    .poll(() => delegatedDrep(stakeAddr), { timeout: 10 * 60_000, intervals: [20_000] })
    .toBe(TARGET.koios);
  console.log(`[e2e] Koios reports delegated_drep ${TARGET.koios}`);

  const verify = page.waitForResponse(isVerify);
  await dialog.getByRole('button', { name: 'Track my delegation' }).click();
  expect((await verify).status()).toBe(200);
  await page.goto('/my-drep/');
  await expect(page.getByText(`Your voting power is delegated to the ${TARGET.name} option`)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('is being confirmed on chain')).toHaveCount(0);
});
