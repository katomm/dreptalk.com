// Client-side builder for a Constitutional Committee vote by a seat whose hot
// credential is a key hash. The connected CIP-30 wallet only funds the fee:
// the vote is authorized by the committee member's hot key, which no browser
// wallet holds, so the member signs the body hash offline (see ccHotWitness)
// and the witness is folded in before submission (assembleScriptVoteTx does
// exactly that and is reused).
//
// The hot key is declared as a required signer, like the stake key of a
// vote delegation: the SDK sizes the fee only for declared signers, and the
// member's witness would otherwise leave the fee one vkey witness short.
import { Anchor, KeyHash, Transaction, TransactionBody, TransactionHash, Url, VotingProcedures } from '@evolution-sdk/evolution';
import { dreptalkCip20Metadatum, DREPTALK_CIP20_LABEL } from '../cardano/tx.js';
import { bytesToHex, hexToBytes } from '../crypto/hex.js';
import type { CardanoNetwork } from '../config/network.js';
import { buildGovActionId, makeClient } from './drepTx.js';
import { FUNDING_HEADROOM_LOVELACE, collectWalletUtxos, pickInputsToCover, type WalletApi } from './walletUtxos.js';

/** How a committee member can vote. The ledger calls them yes, no and abstain. */
export type CcVote = 'constitutional' | 'unconstitutional' | 'abstain';

export const CC_VOTE_LABEL: Record<CcVote, string> = {
  constitutional: 'Constitutional',
  unconstitutional: 'Unconstitutional',
  abstain: 'Abstain',
};

/** The ledger vote of a committee vote. Pure. */
export function ccVoteValue(vote: CcVote) {
  return vote === 'constitutional'
    ? VotingProcedures.yes()
    : vote === 'unconstitutional'
      ? VotingProcedures.no()
      : VotingProcedures.abstain();
}

/** The voting procedures of one committee vote. Pure, exported for tests and the devnet proof. */
export function ccVotingProcedures(args: {
  hotKeyHashHex: string;
  govActionId: string;
  vote: CcVote;
  anchorUrl?: string;
  anchorHashHex?: string;
}): VotingProcedures.VotingProcedures {
  const anchor =
    args.anchorUrl && args.anchorHashHex
      ? new Anchor.Anchor({ anchorUrl: new Url.Url({ href: args.anchorUrl }), anchorDataHash: hexToBytes(args.anchorHashHex) })
      : null;
  const voter = new VotingProcedures.ConstitutionalCommitteeVoter({ credential: KeyHash.fromHex(args.hotKeyHashHex) });
  const procedure = new VotingProcedures.VotingProcedure({ vote: ccVoteValue(args.vote), anchor });
  return VotingProcedures.singleVote(voter, buildGovActionId(args.govActionId), procedure);
}

/** The builder surface the queue helper needs, satisfied by every SDK tx builder. */
export interface CcVoteTxBuilder {
  vote(p: { votingProcedures: VotingProcedures.VotingProcedures }): this;
  addSigner(p: { keyHash: KeyHash.KeyHash }): this;
  attachMetadata(p: { label: bigint; metadata: ReturnType<typeof dreptalkCip20Metadatum> }): this;
}

/**
 * Queues the vote, the hot key as required signer and the CIP-20 tag. The one
 * place this chain lives, so the browser build and the devnet proof can not
 * drift apart.
 */
export function queueCcVoteOps<T extends CcVoteTxBuilder>(
  txb: T,
  parts: { votingProcedures: VotingProcedures.VotingProcedures; hotKeyHashHex: string },
): T {
  return txb
    .vote({ votingProcedures: parts.votingProcedures })
    .addSigner({ keyHash: KeyHash.fromHex(parts.hotKeyHashHex) })
    .attachMetadata({ label: DREPTALK_CIP20_LABEL, metadata: dreptalkCip20Metadatum() });
}

export interface BuildCcVoteOpts {
  walletApi: WalletApi;
  network: CardanoNetwork;
  /** 28-byte hot credential key hash of the seat, hex. */
  hotKeyHashHex: string;
  /** Stored governance action id, "<txHash>#<index>". */
  govActionId: string;
  vote: CcVote;
  anchorUrl?: string;
  anchorHashHex?: string;
  /** window.location.origin, base for the /api/koios proxy. */
  origin: string;
}

/**
 * Builds the unsigned committee vote tx, funded by the connected wallet.
 * Returns the tx hex (for the cardano-cli export) and the body hash the
 * member signs.
 */
export async function buildCcVoteTx(opts: BuildCcVoteOpts): Promise<{ unsignedTxHex: string; bodyHashHex: string }> {
  if (!/^[0-9a-f]{56}$/.test(opts.hotKeyHashHex)) throw new Error('The hot credential of this seat is not a key hash.');
  const votingProcedures = ccVotingProcedures(opts);
  const client = makeClient(opts.network, opts.origin, opts.walletApi);
  const availableUtxos = await collectWalletUtxos(opts.network, opts.origin, opts.walletApi);
  const inputs = pickInputsToCover(availableUtxos, FUNDING_HEADROOM_LOVELACE);

  const built = await queueCcVoteOps(client.newTx(), { votingProcedures, hotKeyHashHex: opts.hotKeyHashHex })
    .collectFrom({ inputs })
    .build({ availableUtxos });

  const tx = await built.toTransaction();
  return {
    unsignedTxHex: Transaction.toCBORHex(tx),
    bodyHashHex: bytesToHex(TransactionHash.toBytes(TransactionBody.toHash(tx.body))),
  };
}

/** A cardano-cli text envelope of the unsigned tx, for `transaction witness`. */
export function unsignedTxEnvelope(unsignedTxHex: string): string {
  return JSON.stringify({ type: 'Unwitnessed Tx ConwayEra', description: 'Committee vote built by DRepTalk', cborHex: unsignedTxHex }, null, 4);
}

/** The commands a member runs to sign, ready to copy. */
export function ccSignCommands(bodyHashHex: string): { signer: string; cli: string } {
  return {
    signer: `cardano-signer sign --data-hex ${bodyHashHex} --secret-key cc-hot.skey --json`,
    cli: 'cardano-cli latest transaction witness --tx-body-file cc-vote.unsigned.json --signing-key-file cc-hot.skey --out-file cc-vote.witness',
  };
}
