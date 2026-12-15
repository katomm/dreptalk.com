import { ed25519 } from '@noble/curves/ed25519.js';
import { blake2b } from '@noble/hashes/blake2.js';
import { expect, test } from './fixtures.js';
import { freshAccountIndex, waitForHydration } from './helpers.js';

test.use({ walletOptions: { accountIndex: freshAccountIndex() } });

// A committee seat whose hot key this test holds, plus one script seat.
const HOT_SECRET = new Uint8Array(32).fill(11);
const HOT_VKEY = Buffer.from(ed25519.getPublicKey(HOT_SECRET)).toString('hex');
const HOT_HASH = Buffer.from(blake2b(Buffer.from(HOT_VKEY, 'hex'), { dkLen: 28 })).toString('hex');
const OTHER_SECRET = new Uint8Array(32).fill(12);
// The seeded open info action.
const ACTION_TITLE = 'E2E Thread Map Governance Action';

const committee = [
  { status: 'authorized', cc_hot_id: 'cc_hot1e2ekeyseat', cc_cold_id: 'cc_cold1e2ekeyseat', cc_hot_hex: HOT_HASH, cc_cold_hex: 'c0'.repeat(28), expiration_epoch: 999, cc_hot_has_script: false, cc_cold_has_script: false },
  { status: 'authorized', cc_hot_id: 'cc_hot1e2escriptseat', cc_cold_id: 'cc_cold1e2escriptseat', cc_hot_hex: 'd1'.repeat(28), cc_cold_hex: 'c1'.repeat(28), expiration_epoch: 999, cc_hot_has_script: true, cc_cold_has_script: true },
];

function sign(secret: Uint8Array, bodyHashHex: string): string {
  return JSON.stringify({
    signature: Buffer.from(ed25519.sign(Buffer.from(bodyHashHex, 'hex'), secret)).toString('hex'),
    publicKey: Buffer.from(ed25519.getPublicKey(secret)).toString('hex'),
  });
}

test('a committee member votes with a rationale and an offline hot key signature', async ({ page, wallet, koios }) => {
  await koios.set({
    committee,
    accounts: { [wallet.addresses.reward]: { status: 'registered' } },
    utxos: (await wallet.utxos()).map((u) => ({ address: wallet.addresses.payment, txHash: u.txId, index: u.index, lovelace: String(u.lovelace) })),
  });
  await page.goto('/cc/vote/');
  await waitForHydration(page);

  // The key seat can vote, the script seat is named with the reason it cannot.
  await expect(page.getByRole('radio', { name: /cc_hot1e2ekeyseat/ })).toBeChecked();
  await expect(page.getByText('1 seat uses a script hot credential')).toBeVisible();
  // The page shares with the card of its help guide, which renders.
  const og = (await page.locator('meta[property="og:image"]').getAttribute('content'))!;
  expect(new URL(og).pathname).toBe('/og/help/voting-as-a-cc-member.png');
  expect((await page.request.get(new URL(og).pathname)).headers()['content-type']).toContain('image/png');

  await page.getByLabel('Governance action').selectOption({ label: `${ACTION_TITLE} (InfoAction)` });
  await page.getByRole('radio', { name: 'Constitutional', exact: true }).check();
  await page.getByLabel('Summary').fill('Info actions carry no constitutional risk.');
  await page.getByLabel('Rationale statement').fill('An info action changes nothing on chain, see Appendix I, section 8.');
  await page.getByRole('button', { name: 'Build vote transaction' }).click();

  const signSection = page.getByRole('region', { name: 'Sign with the hot key' });
  await expect(signSection).toBeVisible();
  const bodyHash = (await signSection.locator('code').first().textContent())!.trim();
  expect(bodyHash).toMatch(/^[0-9a-f]{64}$/);
  await expect(signSection.getByText(`cardano-signer sign --data-hex ${bodyHash}`)).toBeVisible();

  // A signature from another key is refused before anything is submitted.
  await signSection.getByLabel('Signature').fill(sign(OTHER_SECRET, bodyHash));
  await signSection.getByRole('button', { name: 'Check signature' }).click();
  await expect(page.getByRole('alert')).toContainText('different key than the hot key');

  await signSection.getByLabel('Signature').fill(sign(HOT_SECRET, bodyHash));
  await signSection.getByRole('button', { name: 'Check signature' }).click();
  await expect(signSection.getByText('Signature checked')).toBeVisible();
  await signSection.getByRole('button', { name: 'Pay the fee and submit' }).click();
  await expect(page.getByText('Vote submitted')).toBeVisible();

  const tx = await wallet.lastSubmittedTx();
  expect(tx).toBeDefined();
  // The committee voter [0, hot key hash] and the member's vkey witness are in the tx.
  expect(tx!).toContain(`8200581c${HOT_HASH}`);
  expect(tx!).toContain(`5820${HOT_VKEY}`);
  // The rationale anchor points at the hosted CIP-136 document.
  expect(Buffer.from(tx!, 'hex').toString('latin1')).toContain('/vote-rationale/');
});

test('without a key seat the page says so instead of offering a vote', async ({ page, koios }) => {
  await koios.set({ committee: [committee[1]] });
  await page.goto('/cc/vote/');
  await expect(page.getByText('No seat of the current committee has a key based hot credential')).toBeVisible();
});
