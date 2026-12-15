// Devnet proof for committee votes: a vote built with the app's own queue
// helper, funded by one account, signed for the seat by the committee
// member's hot key the way cardano-signer signs it (a bare Ed25519 signature
// of the body hash), checked by the app's witness check, assembled and
// accepted by a real Conway ledger. Runs only through `npm run test:devnet`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Anchor,
  Bip32PrivateKey,
  Bytes32,
  Ed25519Signature,
  GovernanceAction,
  KeyHash,
  PrivateKey,
  RewardAccount,
  TransactionBody,
  TransactionHash,
  TransactionWitnessSet,
  Url,
  VKey,
} from '@evolution-sdk/evolution';
import { mnemonicToEntropy } from '@scure/bip39';
import { ed25519 } from '@noble/curves/ed25519.js';
import * as Container from '@evolution-sdk/devnet/Container';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { startDevnet, show, TEST_MNEMONIC, type DevnetClient, type DevnetHandle } from './__devnet__/cluster.js';
import { ccSignCommands, ccVotingProcedures, queueCcVoteOps, unsignedTxEnvelope } from './ccVoteTx.js';
import { keyHashOf } from './ccHotWitness.js';
import { checkCcWitness } from './ccHotWitness.js';
import { singleWitnessSetHex } from './multisigWitness.js';
import { bytesToHex } from '../crypto/hex.js';
import { Transaction } from '@evolution-sdk/evolution';

const FUNDER = 0;
const MEMBER = 3;

let devnet: DevnetHandle | undefined;
const dev = () => devnet as DevnetHandle;

const anchor = (path: string) =>
  new Anchor.Anchor({ anchorUrl: new Url.Url({ href: `https://example.com/${path}` }), anchorDataHash: Bytes32.fromHex('0'.repeat(64)) });

/** The payment key of an account of the test seed, which the devnet committee uses as hot key. */
function paymentKey(account: number) {
  const root = Bip32PrivateKey.fromBip39Entropy(mnemonicToEntropy(TEST_MNEMONIC, wordlist), '');
  return Bip32PrivateKey.toPrivateKey(Bip32PrivateKey.derivePath(root, `m/1852'/1815'/${account}'/0/0`));
}

async function settle(client: DevnetClient, txHash: TransactionHash.TransactionHash) {
  expect(await client.awaitTx(txHash, 500)).toBe(true);
}

describe('committee vote on a Conway devnet', () => {
  let funder: DevnetClient;
  let member: DevnetClient;
  let hotKeyHashHex: string;
  let actionTx: TransactionHash.TransactionHash;

  beforeAll(async () => {
    devnet = await startDevnet('dreptalk-cc-vote');
    funder = dev().client(FUNDER);
    member = dev().client(MEMBER);
    const memberAddress = await member.address();
    hotKeyHashHex = KeyHash.toHex(memberAddress.paymentCredential as KeyHash.KeyHash);

    // The member's seat authorizes its hot key (the payment key, as in the
    // genesis committee of the cluster).
    const auth = await member
      .newTx()
      .authCommitteeHot({ coldCredential: memberAddress.paymentCredential, hotCredential: memberAddress.paymentCredential })
      .build({ availableUtxos: [dev().genesisUtxo(MEMBER)] })
      .then((b) => b.sign())
      .then((b) => b.submit());
    await settle(member, auth);

    // An info action to vote on, proposed by the funder.
    const funderAddress = await funder.address();
    const stake = funderAddress.stakingCredential!;
    actionTx = await funder
      .newTx()
      .registerStake({ stakeCredential: stake })
      .propose({
        governanceAction: new GovernanceAction.InfoAction({}),
        rewardAccount: new RewardAccount.RewardAccount({ networkId: 0, stakeCredential: stake }),
        anchor: anchor('info.json'),
      })
      .build({ availableUtxos: [dev().genesisUtxo(FUNDER)] })
      .then((b) => b.sign())
      .then((b) => b.submit());
    await settle(funder, actionTx);
  });

  afterAll(async () => {
    await devnet?.stop();
  }, 120_000);

  it('accepts a vote signed offline with the hot key and funded by another wallet', async () => {
    const govActionId = `${TransactionHash.toHex(actionTx)}#0`;
    const votingProcedures = ccVotingProcedures({
      hotKeyHashHex,
      govActionId,
      vote: 'constitutional',
      anchorUrl: 'https://dreptalk.com/vote-rationale/devnet.json',
      anchorHashHex: 'ab'.repeat(32),
    });
    const built = await queueCcVoteOps(funder.newTx(), { votingProcedures, hotKeyHashHex }).build();
    const tx = await built.toTransaction();
    const bodyHash = TransactionBody.toHash(tx.body);
    const bodyHashHex = bytesToHex(TransactionHash.toBytes(bodyHash));

    // What cardano-signer prints for `sign --data-hex <body hash> --json`.
    const key = paymentKey(MEMBER);
    const signerJson = JSON.stringify({
      signature: bytesToHex(Ed25519Signature.toBytes(PrivateKey.sign(key, TransactionHash.toBytes(bodyHash)))),
      publicKey: bytesToHex(VKey.toBytes(VKey.fromPrivateKey(key))),
    });
    const checked = checkCcWitness({ input: signerJson, bodyHashHex, hotKeyHashHex });
    expect(checked.ok, show(checked)).toBe(true);
    if (!checked.ok) return;

    // The funder signs its inputs, the member witness is folded in, submit.
    const funderWitness = await built.partialSign();
    const memberWitness = TransactionWitnessSet.fromCBORHex(singleWitnessSetHex(checked.witness));
    const submitted = await (await built.assemble([funderWitness, memberWitness])).submit();
    await settle(funder, submitted);

    const proposals = await dev().ogmios<Array<{ proposal: { transaction: { id: string } }; votes: Array<{ issuer: { role: string; id: string }; vote: string }> }>>(
      'queryLedgerState/governanceProposals',
    );
    const ours = proposals.find((p) => p.proposal.transaction.id === TransactionHash.toHex(actionTx));
    expect(ours, show(proposals)).toBeDefined();
    expect(ours!.votes).toEqual(
      expect.arrayContaining([expect.objectContaining({ issuer: expect.objectContaining({ role: 'constitutionalCommittee', id: hotKeyHashHex }), vote: 'yes' })]),
    );
  });

  // The member's side with the real cardano-cli, exactly the command the page
  // shows: a seat whose hot key is a plain ed25519 key (as `governance committee
  // key-gen-hot` makes), the unsigned tx in the downloaded text envelope, and the
  // witness file the CLI writes, pasted back into the app's check.
  it('accepts a witness made by the real cardano-cli from the downloaded transaction', async () => {
    const seat = dev().client(4);
    const seatAddress = await seat.address();
    const hotSeed = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);
    const hotVkey = ed25519.getPublicKey(hotSeed);
    const hotKeyHashHex = keyHashOf(bytesToHex(hotVkey));
    const auth = await seat
      .newTx()
      .authCommitteeHot({ coldCredential: seatAddress.paymentCredential, hotCredential: KeyHash.fromHex(hotKeyHashHex) })
      .build({ availableUtxos: [dev().genesisUtxo(4)] })
      .then((b) => b.sign())
      .then((b) => b.submit());
    await settle(seat, auth);

    const votingProcedures = ccVotingProcedures({ hotKeyHashHex, govActionId: `${TransactionHash.toHex(actionTx)}#0`, vote: 'unconstitutional' });
    const built = await queueCcVoteOps(funder.newTx(), { votingProcedures, hotKeyHashHex }).build();
    const tx = await built.toTransaction();
    const bodyHashHex = bytesToHex(TransactionHash.toBytes(TransactionBody.toHash(tx.body)));

    // Files as the member has them: the page's download and a cardano-cli hot key.
    const node = dev().cluster.cardanoNode;
    const skey = JSON.stringify({ type: 'ConstitutionalCommitteeHotSigningKey_ed25519', description: 'Constitutional Committee Hot Signing Key', cborHex: `5820${bytesToHex(hotSeed)}` });
    const write = (path: string, body: string) =>
      Container.execCommand(node, ['sh', '-c', `printf '%s' '${body.replace(/'/g, "'\\''")}' > ${path}`]);
    await write('/tmp/cc-vote.unsigned.json', unsignedTxEnvelope(Transaction.toCBORHex(tx)));
    await write('/tmp/cc-hot.skey', skey);
    const command = ccSignCommands(bodyHashHex).cli
      .replace('cc-vote.unsigned.json', '/tmp/cc-vote.unsigned.json')
      .replace('cc-hot.skey', '/tmp/cc-hot.skey')
      .replace('cc-vote.witness', '/tmp/cc-vote.witness');
    // Through sh so a CLI error comes back in the output instead of an empty witness.
    const cliOut = await Container.execCommand(node, ['sh', '-c', `${command} 2>&1`]);
    expect(cliOut.trim(), 'cardano-cli printed an error').toBe('');
    const witnessFile = await Container.execCommand(node, ['cat', '/tmp/cc-vote.witness']);

    const checked = checkCcWitness({ input: witnessFile, bodyHashHex, hotKeyHashHex });
    expect(checked.ok, show(checked)).toBe(true);
    if (!checked.ok) return;
    const submitted = await (await built.assemble([await built.partialSign(), TransactionWitnessSet.fromCBORHex(singleWitnessSetHex(checked.witness))])).submit();
    await settle(funder, submitted);

    const proposals = await dev().ogmios<Array<{ proposal: { transaction: { id: string } }; votes: Array<{ issuer: { role: string; id: string }; vote: string }> }>>(
      'queryLedgerState/governanceProposals',
    );
    const ours = proposals.find((p) => p.proposal.transaction.id === TransactionHash.toHex(actionTx));
    expect(ours!.votes).toEqual(
      expect.arrayContaining([expect.objectContaining({ issuer: expect.objectContaining({ role: 'constitutionalCommittee', id: hotKeyHashHex }), vote: 'no' })]),
    );
  });

  it('rejects the signature of another key for the seat', async () => {
    const other = paymentKey(4);
    const input = JSON.stringify({ signature: bytesToHex(Ed25519Signature.toBytes(PrivateKey.sign(other, new Uint8Array(32)))), publicKey: bytesToHex(VKey.toBytes(VKey.fromPrivateKey(other))) });
    expect(checkCcWitness({ input, bodyHashHex: '00'.repeat(32), hotKeyHashHex })).toEqual({ ok: false, reason: 'wrong key' });
  });
});
