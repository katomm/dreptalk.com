import { describe, expect, it } from 'vitest';
import { epochStartUnix, resolveNetwork } from '../config/network.js';
import { encodeBech32 } from '../crypto/bech32.js';
import { blake2b224 } from '../crypto/blake.js';
import { hexToBytes } from '../crypto/hex.js';
import { buildAddendumTimelineView, classifyAddendumAuthorship } from './evaluate.js';
import type { AddendumAuthorSet, StoredAddendum, VerifiedDocumentSigner } from './types.js';

const PUB_A = 'aa'.repeat(32);
const PUB_B = 'bb'.repeat(32);
const PUB_OTHER = 'cc'.repeat(32);
const PUB_RETURN_KEY = 'dd'.repeat(32);

const RETURN_KEY_HASH = blake2b224(hexToBytes(PUB_RETURN_KEY));
const RETURN_KEY_ADDR = encodeBech32('stake_test', new Uint8Array([0xe0, ...RETURN_KEY_HASH]));
const RETURN_SCRIPT_ADDR = encodeBech32('stake_test', new Uint8Array([0xf0, ...RETURN_KEY_HASH]));

const CFG = resolveNetwork('preprod');
const GA_ID = `${'11'.repeat(32)}#0`;

function makeAuthorSet(overrides: Partial<AddendumAuthorSet> = {}): AddendumAuthorSet {
  return {
    gaId: GA_ID,
    anchorUrl: 'ipfs://orig',
    anchorHash: '99'.repeat(32),
    status: 'verified',
    authorKeys: [
      { pubKeyHex: PUB_A, name: 'Alice' },
      { pubKeyHex: PUB_B, name: 'Bob' },
    ],
    onchainMismatch: false,
    onchainMismatchReason: null,
    attempts: 1,
    verifiedAt: 1_700_000_000,
    updatedAt: 1_700_000_000,
    ...overrides,
  };
}

function signer(pubKeyHex: string, name: string | null = 'Signer'): VerifiedDocumentSigner {
  return { pubKeyHex, name, witnessAlgorithm: 'CIP-0008' };
}

function makeStored(overrides: Partial<StoredAddendum> = {}): StoredAddendum {
  return {
    gaId: GA_ID,
    dataHash: 'ee'.repeat(32),
    firstTxHash: 'ff'.repeat(32),
    firstUri: 'ipfs://update',
    firstBlockHeight: 100,
    firstAbsSlot: 1000,
    firstTxIndex: 0,
    firstBlockTime: 1_700_000_100,
    anchorCount: 1,
    fetchStatus: 'ok',
    fetchAttempts: 1,
    bodyHash: '77'.repeat(32),
    validSigners: [signer(PUB_A, 'Alice'), signer(PUB_B, 'Bob')],
    invalidWitnessCount: 0,
    totalWitnessCount: 2,
    docType: 'GovernanceActionUpdate',
    signedGovActionId: 'gov_action1...',
    actionMatch: true,
    updateType: 'Clarification',
    sequenceNumber: 1,
    supersedes: null,
    updateContextHtml: '<p>Clarification</p>',
    bindingStatements: null,
    references: null,
    comment: null,
    externalUpdates: null,
    extractWarnings: [],
    verificationStatus: 'author-complete',
    signedOriginalCount: 2,
    originalAuthorCount: 2,
    matchedAuthors: [
      { pubKeyHex: PUB_A, name: 'Alice' },
      { pubKeyHex: PUB_B, name: 'Bob' },
    ],
    warnings: [],
    evaluatedAt: 1_700_000_200,
    updatedAt: 1_700_000_200,
    ...overrides,
  };
}

describe('classifyAddendumAuthorship (CIP-0185 rules & negative cases 1-7)', () => {
  it('marks hash mismatch (Neg #3) and fetch failures (Neg #2)', () => {
    const hashBad = classifyAddendumAuthorship({
      fetchStatus: 'hash-mismatch',
      actionMatch: true,
      validSigners: [],
      invalidWitnessCount: 0,
      totalWitnessCount: 0,
      authorSet: makeAuthorSet(),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(hashBad.verificationStatus).toBe('hash-mismatch');
    expect(hashBad.warnings.map(w => w.code)).toContain('hash-mismatch');

    const fetchBad = classifyAddendumAuthorship({
      fetchStatus: 'fetch-failed',
      actionMatch: false,
      validSigners: [],
      invalidWitnessCount: 0,
      totalWitnessCount: 0,
      authorSet: makeAuthorSet(),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(fetchBad.verificationStatus).toBe('fetch-failed');
    expect(fetchBad.warnings.map(w => w.code)).toContain('fetch-failed');
  });

  it('rejects action mismatch (Neg #1/#2) even if signed by all original authors', () => {
    const res = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: false,
      validSigners: [signer(PUB_A), signer(PUB_B)],
      invalidWitnessCount: 0,
      totalWitnessCount: 2,
      authorSet: makeAuthorSet(),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(res.verificationStatus).toBe('action-mismatch');
  });

  it('never verifies a document with structure the signatures may not cover', () => {
    for (const code of ['unmapped-body-fields', 'context-array-conflict', 'unexpected-doc-type', 'invalid-document'] as const) {
      const res = classifyAddendumAuthorship({
        fetchStatus: 'ok',
        actionMatch: true,
        validSigners: [signer(PUB_A), signer(PUB_B)],
        invalidWitnessCount: 0,
        totalWitnessCount: 2,
        authorSet: makeAuthorSet(),
        returnAddress: RETURN_KEY_ADDR,
        extraWarnings: [{ code, message: 'problem' }],
      });
      expect(res.verificationStatus).toBe('unverified');
      expect(res.warnings.map(w => w.code)).toContain(code);
    }
  });

  it('marks invalid witness (Neg #4) and missing witness (Neg #5) unverified', () => {
    const invalid = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: true,
      validSigners: [signer(PUB_A)],
      invalidWitnessCount: 1,
      totalWitnessCount: 2,
      authorSet: makeAuthorSet(),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(invalid.verificationStatus).toBe('unverified');
    expect(invalid.warnings.map(w => w.code)).toContain('invalid-witness');

    const missing = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: true,
      validSigners: [],
      invalidWitnessCount: 0,
      totalWitnessCount: 0,
      authorSet: makeAuthorSet(),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(missing.verificationStatus).toBe('unverified');
    expect(missing.warnings.map(w => w.code)).toContain('missing-witness');
  });

  it('rejects non-author witnesses (Neg #6) and differentiates partial vs complete authors', () => {
    const nonAuthor = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: true,
      validSigners: [signer(PUB_A), signer(PUB_OTHER)],
      invalidWitnessCount: 0,
      totalWitnessCount: 2,
      authorSet: makeAuthorSet(),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(nonAuthor.verificationStatus).toBe('unverified');
    expect(nonAuthor.warnings.map(w => w.code)).toContain('non-author-witness');

    const partial = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: true,
      validSigners: [signer(PUB_A)],
      invalidWitnessCount: 0,
      totalWitnessCount: 1,
      authorSet: makeAuthorSet(),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(partial.verificationStatus).toBe('author-partial');
    expect(partial.signedOriginalCount).toBe(1);
    expect(partial.originalAuthorCount).toBe(2);

    const complete = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: true,
      validSigners: [signer(PUB_A), signer(PUB_B)],
      invalidWitnessCount: 0,
      totalWitnessCount: 2,
      authorSet: makeAuthorSet(),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(complete.verificationStatus).toBe('author-complete');
    expect(complete.signedOriginalCount).toBe(2);
  });

  it('enforces deposit return key fallback when O is empty/unknown and rejects script deposit credentials (Neg #7)', () => {
    const emptyO = makeAuthorSet({ authorKeys: [] });

    const keyFallback = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: true,
      validSigners: [signer(PUB_RETURN_KEY)],
      invalidWitnessCount: 0,
      totalWitnessCount: 1,
      authorSet: emptyO,
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(keyFallback.verificationStatus).toBe('deposit-account');

    // Script returnAddress -> NO fallback in v1 (Neg #7).
    const scriptFallback = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: true,
      validSigners: [signer(PUB_RETURN_KEY)],
      invalidWitnessCount: 0,
      totalWitnessCount: 1,
      authorSet: emptyO,
      returnAddress: RETURN_SCRIPT_ADDR,
    });
    expect(scriptFallback.verificationStatus).toBe('unverified');

    // Unknown O + deposit return key -> deposit-account-authors-unknown + warning.
    const unknownO = classifyAddendumAuthorship({
      fetchStatus: 'ok',
      actionMatch: true,
      validSigners: [signer(PUB_RETURN_KEY)],
      invalidWitnessCount: 0,
      totalWitnessCount: 1,
      authorSet: makeAuthorSet({ status: 'fetch-failed', authorKeys: [] }),
      returnAddress: RETURN_KEY_ADDR,
    });
    expect(unknownO.verificationStatus).toBe('deposit-account-authors-unknown');
    expect(unknownO.warnings.map(w => w.code)).toContain('authors-unknown');
  });
});

describe('buildAddendumTimelineView (CIP-0185 authority, supersedes, Neg #8/#9/#10, late updates)', () => {
  it('labels authoritative updates author-endorsed and general Update informational', () => {
    const item1 = makeStored({
      dataHash: '01'.repeat(32),
      sequenceNumber: 1,
      updateType: 'Clarification',
    });
    const item2 = makeStored({
      dataHash: '02'.repeat(32),
      sequenceNumber: 2,
      updateType: 'Update',
    });
    const view = buildAddendumTimelineView({
      addendums: [item2, item1],
      authorSet: makeAuthorSet(),
      action: { status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: 400 },
      cfg: CFG,
    });

    expect(view.items.map(i => i.sequenceNumber)).toEqual([1, 2]);
    expect(view.items[0].authorityBadge).toBe('author-endorsed');
    expect(view.items[1].authorityBadge).toBe('informational');
    expect(view.banner?.tone).toBe('info');
  });

  it('enforces supersedes scope constraint (Neg #8): partial/deposit updates cannot displace author-complete', () => {
    const item1 = makeStored({
      dataHash: '01'.repeat(32),
      sequenceNumber: 1,
      verificationStatus: 'author-complete',
      updateType: 'Commitment',
    });
    const item2 = makeStored({
      dataHash: '02'.repeat(32),
      sequenceNumber: 2,
      supersedes: 1,
      verificationStatus: 'author-partial',
      signedOriginalCount: 1,
    });
    const view = buildAddendumTimelineView({
      addendums: [item1, item2],
      authorSet: makeAuthorSet(),
      action: { status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: 400 },
      cfg: CFG,
    });

    expect(view.items[0].supersededBySeq).toBeNull();
    expect(view.items[1].warnings.map(w => w.code)).toContain('invalid-supersede');

    // Now an author-complete update #3 legitimately supersedes #1.
    const item3 = makeStored({
      dataHash: '03'.repeat(32),
      sequenceNumber: 3,
      supersedes: 1,
      verificationStatus: 'author-complete',
      updateType: 'Correction',
    });
    const view2 = buildAddendumTimelineView({
      addendums: [item1, item3],
      authorSet: makeAuthorSet(),
      action: { status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: 400 },
      cfg: CFG,
    });
    expect(view2.items[0].supersededBySeq).toBe(3);
  });

  it('disqualifies authority on context-array conflict (Neg #9) and CIP-0169 mismatch (Neg #10)', () => {
    const neg9 = makeStored({
      dataHash: '01'.repeat(32),
      warnings: [{ code: 'context-array-conflict', message: 'Array @context dropped body fields' }],
    });
    const view9 = buildAddendumTimelineView({
      addendums: [neg9],
      authorSet: makeAuthorSet(),
      action: { status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: 400 },
      cfg: CFG,
    });
    expect(view9.items[0].authorityBadge).toBe('informational');

    const neg10 = makeStored({
      dataHash: '02'.repeat(32),
      warnings: [{ code: 'original-onchain-mismatch', message: 'Copied signature warning' }],
    });
    const view10 = buildAddendumTimelineView({
      addendums: [neg10],
      authorSet: makeAuthorSet({ onchainMismatch: true, onchainMismatchReason: 'Reward mismatch' }),
      action: { status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: 400 },
      cfg: CFG,
    });
    expect(view10.originalOnchainMismatch).toBe(true);
    expect(view10.items[0].authorityBadge).toBe('informational');
    expect(view10.banner?.tone).toBe('warning');
  });

  it('detects sequence conflicts, late updates, unrecognized update types, and Withdrawal danger banner', () => {
    const ratifiedEpoch = 250;
    const cutoff = epochStartUnix(ratifiedEpoch, CFG);
    const conflictA = makeStored({
      dataHash: '01'.repeat(32),
      firstAbsSlot: 100,
      firstTxIndex: 2,
      sequenceNumber: 1,
    });
    const conflictB = makeStored({
      dataHash: '02'.repeat(32),
      firstAbsSlot: 100,
      firstTxIndex: 0,
      sequenceNumber: 1,
      updateType: 'CustomType',
      firstBlockTime: cutoff + 10,
      warnings: [{ code: 'unrecognized-update-type', message: 'Unknown updateType' }],
    });
    const withdraw = makeStored({
      dataHash: '03'.repeat(32),
      sequenceNumber: 2,
      updateType: 'Withdrawal',
      firstBlockTime: cutoff - 10,
    });

    const view = buildAddendumTimelineView({
      addendums: [conflictA, conflictB, withdraw],
      authorSet: makeAuthorSet(),
      action: { status: 'ratified', ratifiedEpoch, decidedEpoch: 250, expiryEpoch: 260 },
      cfg: CFG,
    });

    // conflictB had lower txIndex (0 < 2) so comes first.
    expect(view.items[0].firstTxIndex).toBe(0);
    expect(view.items[0].hasSequenceConflict).toBe(true);
    expect(view.items[0].isLateUpdate).toBe(true);
    expect(view.items[0].isKnownUpdateType).toBe(false);
    expect(view.items[0].authorityBadge).toBe('informational');
    expect(view.items[1].hasSequenceConflict).toBe(true);
    expect(view.banner?.tone).toBe('danger');
    expect(view.banner?.hasWithdrawal).toBe(true);
  });

  it('uses decisionBoundaryEpoch for enacted actions lacking ratifiedEpoch and drops Author-endorsed on late/conflicting/superseded updates', () => {
    // Enacted at decidedEpoch=251 without ratifiedEpoch -> decisionBoundaryEpoch is 250.
    const cutoff = epochStartUnix(250, CFG);
    const superseded = makeStored({
      dataHash: '01'.repeat(32),
      sequenceNumber: 1,
      updateType: 'Clarification',
      firstBlockTime: cutoff - 100,
    });
    const superseder = makeStored({
      dataHash: '02'.repeat(32),
      sequenceNumber: 2,
      supersedes: 1,
      updateType: 'Correction',
      firstBlockTime: cutoff + 5, // Late under enacted boundary (decidedEpoch - 1 = 250).
    });
    const conflictA = makeStored({
      dataHash: '03'.repeat(32),
      sequenceNumber: 3,
      updateType: 'Narrowing',
      firstBlockTime: cutoff - 50,
    });
    const conflictB = makeStored({
      dataHash: '04'.repeat(32),
      sequenceNumber: 3,
      updateType: 'Clarification',
      firstBlockTime: cutoff - 40,
    });

    const view = buildAddendumTimelineView({
      addendums: [superseded, superseder, conflictA, conflictB],
      authorSet: makeAuthorSet(),
      action: { status: 'enacted', ratifiedEpoch: null, decidedEpoch: 251, expiryEpoch: 260 },
      cfg: CFG,
    });

    // #1 was superseded, #2 was late, #3A and #3B share sequence 3 -> NONE may retain author-endorsed!
    expect(view.items.map(i => i.authorityBadge)).toEqual([
      'informational',
      'informational',
      'informational',
      'informational',
    ]);
    expect(view.items[0].supersededBySeq).toBe(2);
    expect(view.items[1].isLateUpdate).toBe(true);
    expect(view.items[2].hasSequenceConflict).toBe(true);
    expect(view.items[3].hasSequenceConflict).toBe(true);
  });

  it('requires author-complete for withdrawal danger banner, lets CIP-0169 mismatch win, shows partial signers, and omits banner when unverified-only', () => {
    // 1. Unverified-only anchors: zero verifiedCount, no overview banner, card stays visible.
    const unverifiedOnly = buildAddendumTimelineView({
      addendums: [
        makeStored({
          verificationStatus: 'unverified',
          signedOriginalCount: 0,
          matchedAuthors: [],
        }),
      ],
      authorSet: makeAuthorSet(),
      action: { status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: 400 },
      cfg: CFG,
    });
    expect(unverifiedOnly.verifiedCount).toBe(0);
    expect(unverifiedOnly.unverifiedCount).toBe(1);
    expect(unverifiedOnly.verifiedItems).toEqual([]);
    expect(unverifiedOnly.unverifiedItems).toHaveLength(1);
    expect(unverifiedOnly.banner).toBeNull();
    expect(unverifiedOnly.items).toHaveLength(1);

    // 2. Partial withdrawal does NOT fire the red danger banner and lists signing authors cleanly.
    const partialWithdraw = buildAddendumTimelineView({
      addendums: [
        makeStored({
          updateType: 'Withdrawal',
          verificationStatus: 'author-partial',
          signedOriginalCount: 1,
          originalAuthorCount: 2,
          matchedAuthors: [{ pubKeyHex: PUB_A, name: 'Alice' }],
        }),
        makeStored({
          dataHash: '99'.repeat(32),
          sequenceNumber: 2,
          verificationStatus: 'unverified',
          signedOriginalCount: 0,
          matchedAuthors: [],
        }),
      ],
      authorSet: makeAuthorSet(),
      action: { status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: 400 },
      cfg: CFG,
    });
    expect(partialWithdraw.verifiedCount).toBe(1);
    expect(partialWithdraw.unverifiedCount).toBe(1);
    expect(partialWithdraw.verifiedItems.map(i => i.sequenceNumber)).toEqual([1]);
    expect(partialWithdraw.unverifiedItems.map(i => i.sequenceNumber)).toEqual([2]);
    expect(partialWithdraw.banner?.tone).toBe('info');
    expect(partialWithdraw.banner?.hasWithdrawal).toBe(false);
    expect(partialWithdraw.banner?.detail).toContain('Alice');
    expect(partialWithdraw.banner?.detail).not.toContain('unverified submission');

    // 3. CIP-0169 originalOnchainMismatch wins over an author-complete Withdrawal banner.
    const mismatchWins = buildAddendumTimelineView({
      addendums: [
        makeStored({
          updateType: 'Withdrawal',
          verificationStatus: 'author-complete',
          warnings: [{ code: 'original-onchain-mismatch', message: 'Mismatch' }],
        }),
      ],
      authorSet: makeAuthorSet({ onchainMismatch: true, onchainMismatchReason: 'Policy mismatch' }),
      action: { status: 'active', ratifiedEpoch: null, decidedEpoch: null, expiryEpoch: 400 },
      cfg: CFG,
    });
    expect(mismatchWins.banner?.tone).toBe('warning');
    expect(mismatchWins.banner?.hasWithdrawal).toBe(false);
  });
});
