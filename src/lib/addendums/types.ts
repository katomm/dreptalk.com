import type { CIP185_UPDATE_TYPES } from './constants.js';

export type AddendumUpdateType = (typeof CIP185_UPDATE_TYPES)[number];

export interface AddendumBindingStatement {
  field: string;
  originalText?: string;
  revisedText: string;
  rationale?: string;
}

export interface AddendumReference {
  '@type'?: 'GovernanceMetadata' | 'Other';
  label: string;
  uri: string;
  referenceHash?: {
    hashAlgorithm: 'blake2b-256';
    hashDigest: string;
  };
}

export interface AddendumExternalUpdate {
  title: string;
  uri: string;
}

export interface VerifiedAuthorKey {
  pubKeyHex: string;
  name: string | null;
}

export interface VerifiedDocumentSigner {
  pubKeyHex: string;
  name: string | null;
  witnessAlgorithm: 'ed25519' | 'CIP-0008';
}

export type AddendumAuthorSetStatus =
  | 'verified'
  | 'no-anchor'
  | 'fetch-failed'
  | 'hash-mismatch'
  | 'parse-failed'
  | 'canonicalize-failed';

export interface AddendumAuthorSet {
  gaId: string;
  anchorUrl: string | null;
  anchorHash: string | null;
  status: AddendumAuthorSetStatus;
  authorKeys: VerifiedAuthorKey[];
  onchainMismatch: boolean;
  onchainMismatchReason: string | null;
  attempts: number;
  verifiedAt: number | null;
  updatedAt: number;
}

export type AddendumFetchStatus =
  | 'pending'
  | 'ok'
  | 'unsupported-url'
  | 'fetch-failed'
  | 'rate-limited'
  | 'too-large'
  | 'bad-content-type'
  | 'hash-mismatch'
  | 'parse-failed';

export type AddendumVerificationStatus =
  | 'pending'
  | 'author-complete'
  | 'author-partial'
  | 'deposit-account'
  | 'deposit-account-authors-unknown'
  | 'unverified'
  | 'action-mismatch'
  | 'hash-mismatch'
  | 'fetch-failed';

export type AddendumWarningCode =
  | 'fetch-failed'
  | 'hash-mismatch'
  | 'action-mismatch'
  | 'missing-witness'
  | 'invalid-witness'
  | 'non-author-witness'
  | 'authors-unknown'
  | 'context-array-conflict'
  | 'unmapped-body-fields'
  | 'original-onchain-mismatch'
  | 'sequence-conflict'
  | 'invalid-supersede'
  | 'unrecognized-update-type'
  | 'unexpected-doc-type'
  | 'invalid-document'
  | 'late-update';

export interface AddendumWarning {
  code: AddendumWarningCode;
  message: string;
}

export interface StoredAddendum {
  gaId: string;
  dataHash: string;
  firstTxHash: string;
  firstUri: string;
  firstBlockHeight: number;
  firstAbsSlot: number;
  firstTxIndex: number;
  firstBlockTime: number;
  anchorCount: number;
  fetchStatus: AddendumFetchStatus;
  fetchAttempts: number;
  bodyHash: string | null;
  validSigners: VerifiedDocumentSigner[];
  invalidWitnessCount: number;
  totalWitnessCount: number;
  docType: string | null;
  signedGovActionId: string | null;
  actionMatch: boolean;
  updateType: string | null;
  sequenceNumber: number | null;
  supersedes: number | null;
  updateContextHtml: string | null;
  bindingStatements: AddendumBindingStatement[] | null;
  references: AddendumReference[] | null;
  comment: string | null;
  externalUpdates: AddendumExternalUpdate[] | null;
  extractWarnings: AddendumWarning[];
  verificationStatus: AddendumVerificationStatus;
  signedOriginalCount: number;
  originalAuthorCount: number | null;
  matchedAuthors: VerifiedAuthorKey[];
  warnings: AddendumWarning[];
  evaluatedAt: number | null;
  updatedAt: number;
}

export interface AnchorUriStatus {
  txHash: string;
  uri: string;
  lastFetchStatus: AddendumFetchStatus | null;
  lastFetchedAt: number | null;
}

export interface AddendumTimelineItem {
  dataHash: string;
  firstTxHash: string;
  firstUri: string;
  firstBlockHeight: number;
  firstAbsSlot: number;
  firstTxIndex: number;
  firstBlockTime: number;
  anchorCount: number;
  anchors?: AnchorUriStatus[];
  fetchStatus: AddendumFetchStatus;
  fetchAttempts: number;
  docType: string | null;
  signedGovActionId: string | null;
  actionMatch: boolean;
  updateType: string | null;
  isKnownUpdateType: boolean;
  sequenceNumber: number | null;
  supersedes: number | null;
  updateContextHtml: string | null;
  bindingStatements: AddendumBindingStatement[] | null;
  references: AddendumReference[] | null;
  comment: string | null;
  externalUpdates: AddendumExternalUpdate[] | null;
  validSigners: VerifiedDocumentSigner[];
  matchedAuthors: VerifiedAuthorKey[];
  verificationStatus: AddendumVerificationStatus;
  signedOriginalCount: number;
  originalAuthorCount: number | null;
  authorityBadge: 'author-endorsed' | 'informational' | 'warning';
  authorityLabel: string;
  authorshipLabel: string;
  isLateUpdate: boolean;
  hasSequenceConflict: boolean;
  supersededBySeq: number | null;
  warnings: AddendumWarning[];
}

export interface AddendumBannerSummary {
  totalCount: number;
  verifiedCount: number;
  unverifiedCount: number;
  hasWithdrawal: boolean;
  headline: string;
  detail: string;
  tone: 'info' | 'warning' | 'danger';
}

export interface AddendumTimelineView {
  items: AddendumTimelineItem[];
  verifiedItems: AddendumTimelineItem[];
  unverifiedItems: AddendumTimelineItem[];
  verifiedCount: number;
  unverifiedCount: number;
  banner: AddendumBannerSummary | null;
  originalOnchainMismatch: boolean;
  originalOnchainMismatchReason: string | null;
}

export interface AddendumPublishContext {
  gaId: string;
  govActionId: string;
  actionTitle: string | null;
  actionType: string;
  actionStatus: string;
  nextSequenceNumber: number;
  priorSequences: Array<{
    sequenceNumber: number;
    updateType: string | null;
    authorComplete: boolean;
  }>;
  authorSetStatus: AddendumAuthorSetStatus | 'pending';
  originalAuthors: VerifiedAuthorKey[];
  depositReturnAddress: string | null;
  depositReturnKeyHashHex: string | null;
  fallbackEligible: boolean;
  /** Whether DRepTalk would host a document signed by the right key (authors, deposit key, or still unknown). */
  hostingEligible: boolean;
  pinningAvailable: boolean;
}
