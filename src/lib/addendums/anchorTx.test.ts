import * as TransactionMetadatum from '@evolution-sdk/evolution/TransactionMetadatum';
import { describe, expect, it, vi } from 'vitest';
import { DREPTALK_CIP20_LABEL } from '../cardano/tx.js';
import type { DrepTxBuilder } from '../governance/drepTx.js';
import { buildUpdateAnchorMetadatum, queueAddendumAnchorOps } from './anchorTx.js';
import { CIP185_ANCHOR_TYPE, CIP185_METADATA_LABEL_BIGINT } from './constants.js';

const TX_HASH = 'ab'.repeat(32);
const DATA_HASH = 'ef'.repeat(32);

describe('anchorTx metadata builder', () => {
  it('constructs a valid CIP-0185 GovernanceActionUpdateAnchor CBOR metadatum with chunked URI', () => {
    const uri = `https://example.org/addendums/${'path/'.repeat(16)}update.jsonld`;
    const meta = buildUpdateAnchorMetadatum({
      txHash: TX_HASH,
      index: 3,
      dataHash: DATA_HASH,
      uri,
    });

    const roundTrip = TransactionMetadatum.fromCBORBytes(TransactionMetadatum.toCBORBytes(meta));
    expect(roundTrip).toBeInstanceOf(Map);
    const map = roundTrip as Map<
      TransactionMetadatum.TransactionMetadatum,
      TransactionMetadatum.TransactionMetadatum
    >;
    expect(map.get('@type')).toBe(CIP185_ANCHOR_TYPE);
    expect(map.get('txHash')).toBe(TX_HASH);
    expect(map.get('index')).toBe(3n);
    expect(map.get('dataHash')).toBe(DATA_HASH);
    const uriChunks = map.get('uri') as string[];
    expect(Array.isArray(uriChunks)).toBe(true);
    expect(uriChunks.length).toBeGreaterThan(1);
    expect(uriChunks.join('')).toBe(uri);
  });

  it('queues both label 1694 and CIP-20 label 674 on the transaction builder', () => {
    const attached: Array<{ label: bigint; metadata: unknown }> = [];
    const builder = {
      attachMetadata: vi.fn((arg: { label: bigint; metadata: unknown }) => {
        attached.push(arg);
        return builder;
      }),
    } as unknown as DrepTxBuilder;

    queueAddendumAnchorOps(builder, {
      txHash: TX_HASH,
      index: 0,
      dataHash: DATA_HASH,
      uri: 'ipfs://bafybeigdyrzt5',
    });

    expect(attached.map(a => a.label)).toEqual([
      CIP185_METADATA_LABEL_BIGINT,
      DREPTALK_CIP20_LABEL,
    ]);
  });
});
