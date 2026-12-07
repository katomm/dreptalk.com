import * as TransactionMetadatum from '@evolution-sdk/evolution/TransactionMetadatum';
import { DREPTALK_CIP20_LABEL, dreptalkCip20Metadatum } from '../cardano/tx.js';
import type { CardanoNetwork } from '../config/network.js';
import { hexToBytes } from '../crypto/hex.js';
import { type DrepTxBuilder, makeClient, signAndSubmit } from '../governance/drepTx.js';
import {
  collectWalletUtxos,
  FUNDING_HEADROOM_LOVELACE,
  pickInputsToCover,
  type WalletApi,
} from '../governance/walletUtxos.js';
import { chunkUriForMetadata } from './anchor.js';
import { CIP185_ANCHOR_TYPE, CIP185_METADATA_LABEL_BIGINT } from './constants.js';

export interface AddendumAnchorParts {
  txHash: string;
  index: number;
  dataHash: string;
  uri: string;
}

/**
 * Builds the CIP-0185 `GovernanceActionUpdateAnchor` metadatum for transaction
 * metadata label `1694`, chunking `uri` into <=64 UTF-8 byte strings.
 */
export function buildUpdateAnchorMetadatum(
  parts: AddendumAnchorParts,
): TransactionMetadatum.TransactionMetadatum {
  const txHash = parts.txHash.trim().toLowerCase();
  const dataHash = parts.dataHash.trim().toLowerCase();
  if (hexToBytes(txHash).length !== 32) {
    throw new Error('txHash must be a 32-byte hex string');
  }
  if (!Number.isSafeInteger(parts.index) || parts.index < 0) {
    throw new Error('index must be a non-negative integer');
  }
  if (hexToBytes(dataHash).length !== 32) {
    throw new Error('dataHash must be a 32-byte hex string');
  }

  const uriChunks = chunkUriForMetadata(parts.uri.trim()).map(c => TransactionMetadatum.text(c));
  return TransactionMetadatum.fromEntries([
    [TransactionMetadatum.text('@type'), TransactionMetadatum.text(CIP185_ANCHOR_TYPE)],
    [TransactionMetadatum.text('txHash'), TransactionMetadatum.text(txHash)],
    [TransactionMetadatum.text('index'), TransactionMetadatum.int(BigInt(parts.index))],
    [TransactionMetadatum.text('dataHash'), TransactionMetadatum.text(dataHash)],
    [TransactionMetadatum.text('uri'), TransactionMetadatum.array(uriChunks)],
  ]);
}

/**
 * Queues the CIP-0185 label `1694` anchor metadatum and DRepTalk's CIP-20
 * attribution tag (label `674`) onto an Evolution SDK tx builder.
 */
export function queueAddendumAnchorOps(
  txb: DrepTxBuilder,
  parts: AddendumAnchorParts,
): DrepTxBuilder {
  return txb
    .attachMetadata({
      label: CIP185_METADATA_LABEL_BIGINT,
      metadata: buildUpdateAnchorMetadatum(parts),
    })
    .attachMetadata({
      label: DREPTALK_CIP20_LABEL,
      metadata: dreptalkCip20Metadatum(),
    });
}

export interface SubmitAddendumAnchorOpts extends AddendumAnchorParts {
  walletApi: WalletApi;
  network: CardanoNetwork;
  origin: string;
}

/**
 * Builds, signs, and submits a lightweight transaction anchoring a CIP-0185
 * `GovernanceActionUpdateAnchor` under metadata label `1694`.
 */
export async function submitAddendumAnchor(
  opts: SubmitAddendumAnchorOpts,
): Promise<{ txHash: string }> {
  const client = makeClient(opts.network, opts.origin, opts.walletApi);
  const availableUtxos = await collectWalletUtxos(opts.network, opts.origin, opts.walletApi);
  const inputs = pickInputsToCover(availableUtxos, FUNDING_HEADROOM_LOVELACE);

  const built = await queueAddendumAnchorOps(client.newTx(), {
    txHash: opts.txHash,
    index: opts.index,
    dataHash: opts.dataHash,
    uri: opts.uri,
  })
    .collectFrom({ inputs })
    .build({ availableUtxos });

  return signAndSubmit(built, opts.walletApi);
}
