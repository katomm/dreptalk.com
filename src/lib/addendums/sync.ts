import type { CardanoNetwork } from '../config/network.js';
import { getGovActionMetadataBody } from '../db/govActionMetadata.js';
import { type DedicatedGateway, fetchAnchorDoc, verifyAnchorDoc } from '../governance/metadata.js';
import { KOIOS_PAGE_CAP } from '../koios/client.js';
import type { GovSyncKoios } from '../sync/phases/context.js';
import { type Allowance, UNLIMITED } from '../sync/queryBudget.js';
import { isRecord } from '../util/isRecord.js';
import { parseUpdateAnchorMetadata } from './anchor.js';
import { canonicalizeCip100Body, detectUnmappedBodyFields } from './canonical.js';
import { checkCip169OnChainMatch } from './cip169.js';
import {
  ADDENDUM_DEPTH,
  ADDENDUM_DISCOVERY_PAGES_PER_RUN,
  ADDENDUM_FETCH_MAX_ATTEMPTS,
  ADDENDUM_FETCHES_PER_RUN,
  ADDENDUM_METADATA_BATCH_MAX,
  ADDENDUM_ORIG_MAX_ATTEMPTS,
  ADDENDUM_ORIG_META_PER_RUN,
  ADDENDUM_ROLLBACK_REWIND,
  ADDENDUMS_SCAN_AFTER_SLOT,
  CIP185_METADATA_LABEL,
} from './constants.js';
import {
  type AddendumAnchorInsert,
  getActionsNeedingAuthorSet,
  getAddendumSyncState,
  getAddendumsNeedingEval,
  getAnchorUrisForAddendum,
  getAuthorSetForAction,
  getPendingFetchAddendums,
  pruneAnchorsAboveHeight,
  recordAddendumFetched,
  recordAddendumFetchFailure,
  recordAnchorUriOutcomes,
  setAddendumSyncState,
  updateAddendumEvaluation,
  upsertAddendumAnchors,
  upsertAuthorSet,
} from './db.js';
import { classifyAddendumAuthorship } from './evaluate.js';
import { gcAddendumDocs } from './docs.js';
import { extractAddendumBody } from './extract.js';
import { fetchAddendumAcrossUris } from './fetch.js';
import { parseActionKey } from './govActionId.js';
import type {
  AddendumAuthorSet,
  AddendumAuthorSetStatus,
  AddendumWarning,
  VerifiedAuthorKey,
} from './types.js';
import { verifyCip100Witnesses } from './witness.js';

export type AddendumSyncKoios = Pick<
  GovSyncKoios,
  | 'tip'
  | 'blockAt'
  | 'firstBlockAfterSlot'
  | 'txByMetalabel'
  | 'txMetadataBatch'
  | 'txPositionBatch'
>;

export interface ResolveAuthorSetInput {
  gaId: string;
  type: string;
  anchorUrl: string | null;
  anchorHash: string | null;
  deposit: string | null;
  returnAddress: string | null;
  onchainPayload: string | null;
  existingAttempts?: number;
}

export interface ResolveAuthorSetDeps {
  db: D1Database;
  network: CardanoNetwork;
  now: number; // unix seconds
  gateway?: DedicatedGateway | null;
  fetcher?: typeof fetch;
  /** Default `'all'` persists all outcomes; `'verified-only'` avoids burning attempts on interactive paths. */
  persistMode?: 'all' | 'verified-only';
}

/**
 * Lazily verifies and persists the original governance action's author key set
 * `O` and CIP-0169 `body.onChain` match status. Once `'verified'`, the cached
 * author set is preserved even if the original anchor URL later goes offline.
 */
export async function resolveActionAuthorSet(
  action: ResolveAuthorSetInput,
  deps: ResolveAuthorSetDeps,
): Promise<AddendumAuthorSet> {
  const cached = await getAuthorSetForAction(deps.db, action.gaId);
  if (cached && cached.status === 'verified') {
    return cached;
  }

  const persistAll = (deps.persistMode ?? 'all') === 'all';
  const attempts = (action.existingAttempts ?? cached?.attempts ?? 0) + 1;

  if (!action.anchorUrl || !action.anchorHash) {
    const out: AddendumAuthorSet = {
      gaId: action.gaId,
      anchorUrl: action.anchorUrl,
      anchorHash: action.anchorHash,
      status: 'no-anchor',
      authorKeys: [],
      onchainMismatch: false,
      onchainMismatchReason: null,
      attempts,
      verifiedAt: null,
      updatedAt: deps.now,
    };
    if (persistAll) await upsertAuthorSet(deps.db, out);
    return out;
  }

  // CIP-0185: O comes only from original metadata whose raw bytes match the
  // on-chain anchor hash, so no reserialization tolerance here.
  let docResult = await fetchAnchorDoc(action.anchorUrl, action.anchorHash, {
    db: deps.db,
    gateway: deps.gateway ?? null,
    fetchImpl: deps.fetcher,
    strictHash: true,
  });

  // Also check gov_action_metadata by exact anchorHash in case DRepTalk pinned
  // the original CIP-108 doc and gateways are slow or rate-limiting.
  if (docResult.status !== 'ok' && docResult.status !== 'hash-mismatch') {
    const localBody = await getGovActionMetadataBody(deps.db, action.anchorHash.toLowerCase());
    if (localBody !== null) {
      docResult = verifyAnchorDoc(new TextEncoder().encode(localBody), action.anchorHash, { strictHash: true });
    }
  }

  if (docResult.status !== 'ok' || !isRecord(docResult.doc)) {
    const failedStatus: AddendumAuthorSetStatus =
      docResult.status === 'hash-mismatch'
        ? 'hash-mismatch'
        : docResult.status === 'parse-failed'
          ? 'parse-failed'
          : 'fetch-failed';
    const out: AddendumAuthorSet = {
      gaId: action.gaId,
      anchorUrl: action.anchorUrl,
      anchorHash: action.anchorHash,
      status: failedStatus,
      authorKeys: [],
      onchainMismatch: false,
      onchainMismatchReason: null,
      attempts,
      verifiedAt: null,
      updatedAt: deps.now,
    };
    if (persistAll) await upsertAuthorSet(deps.db, out);
    return out;
  }

  const doc = docResult.doc;
  let authorKeys: VerifiedAuthorKey[] = [];
  if (isRecord(doc.body)) {
    try {
      const { bodyHashHex } = await canonicalizeCip100Body(doc, { safe: false });
      const verified = await verifyCip100Witnesses(doc.authors, bodyHashHex);
      // More authors than we check would leave keys out of O and make updates
      // look complete too early, so such a document keeps its authors unknown.
      if (verified.truncated) throw new Error('original metadata lists more authors than are checked');
      authorKeys = verified.validSigners.map(s => ({
        pubKeyHex: s.pubKeyHex,
        name: s.name,
      }));
    } catch {
      const out: AddendumAuthorSet = {
        gaId: action.gaId,
        anchorUrl: action.anchorUrl,
        anchorHash: action.anchorHash,
        status: 'canonicalize-failed',
        authorKeys: [],
        onchainMismatch: false,
        onchainMismatchReason: null,
        attempts,
        verifiedAt: null,
        updatedAt: deps.now,
      };
      if (persistAll) await upsertAuthorSet(deps.db, out);
      return out;
    }
  }

  const cip169 = checkCip169OnChainMatch(
    doc,
    {
      type: action.type,
      deposit: action.deposit,
      returnAddress: action.returnAddress,
      onchainPayload: action.onchainPayload,
    },
    deps.network,
  );

  const out: AddendumAuthorSet = {
    gaId: action.gaId,
    anchorUrl: action.anchorUrl,
    anchorHash: action.anchorHash,
    status: 'verified',
    authorKeys,
    onchainMismatch: cip169.mismatch,
    onchainMismatchReason: cip169.reason,
    attempts,
    verifiedAt: deps.now,
    updatedAt: deps.now,
  };
  await upsertAuthorSet(deps.db, out);
  return out;
}

export interface SyncAddendumsInput {
  db: D1Database;
  koios: AddendumSyncKoios;
  network: CardanoNetwork;
  now: number; // unix seconds
  gateway?: DedicatedGateway | null;
  fetcher?: typeof fetch;
  budget?: Allowance;
  /** Also delete hosted documents no anchor referenced (heavy ticks only, it has a week of grace). */
  cleanupHostedDocs?: boolean;
}

export interface SyncAddendumsResult {
  healthy: boolean;
  anchorsDiscovered: number;
  addendumsFetched: number;
  authorSetsResolved: number;
  evaluated: number;
}

async function discoverAnchors(
  input: SyncAddendumsInput,
  budget: Allowance,
): Promise<{ healthy: boolean; caughtUp: boolean; anchorsDiscovered: number }> {
  const tip = await input.koios.tip();
  const safeTargetHeight = Math.max(0, tip.block_no - ADDENDUM_DEPTH);
  const state = await getAddendumSyncState(input.db);

  let scanCursorHeight = state.lastBlockHeight;
  if (scanCursorHeight >= 0 && state.lastBlockHash) {
    const blk = await input.koios.blockAt(scanCursorHeight);
    if (!blk || blk.hash !== state.lastBlockHash) {
      const rewindHeight = Math.max(-1, scanCursorHeight - ADDENDUM_ROLLBACK_REWIND);
      await pruneAnchorsAboveHeight(input.db, rewindHeight, input.now);
      scanCursorHeight = rewindHeight;
    }
  }

  if (scanCursorHeight < 0) {
    const floorSlot = ADDENDUMS_SCAN_AFTER_SLOT[input.network];
    if (floorSlot !== null) {
      const firstBlock = await input.koios.firstBlockAfterSlot(floorSlot);
      if (firstBlock) {
        scanCursorHeight = Math.max(-1, firstBlock.height - 1);
      } else {
        // Chain hasn't reached floorSlot yet (or no block after it); keep -1 so next run re-checks.
        return { healthy: true, caughtUp: true, anchorsDiscovered: 0 };
      }
    }
  }

  const afterHeight = Math.max(0, scanCursorHeight);
  let anchorsDiscovered = 0;
  let maxProcessedHeight = scanCursorHeight;
  let reachedSafeTip = true;

  for (let page = 0; page < ADDENDUM_DISCOVERY_PAGES_PER_RUN; page++) {
    if (!budget.covers(15)) {
      reachedSafeTip = false;
      break;
    }

    const offset = page * KOIOS_PAGE_CAP;
    const rows = await input.koios.txByMetalabel(
      CIP185_METADATA_LABEL,
      afterHeight,
      KOIOS_PAGE_CAP,
      offset,
    );
    const eligible = rows.filter(r => r.block_height <= safeTargetHeight);
    const hitDepthCeiling = rows.some(r => r.block_height > safeTargetHeight);

    for (const r of eligible) {
      if (r.block_height > maxProcessedHeight) {
        maxProcessedHeight = r.block_height;
      }
    }

    if (eligible.length > 0) {
      const eligibleByTx = new Map(eligible.map(r => [r.tx_hash, r]));
      const txHashes = eligible.map(r => r.tx_hash);
      const parsedMatches: Array<{
        txHash: string;
        gaId: string;
        dataHash: string;
        uri: string;
        blockHeight: number;
        blockHash: string;
        absSlot: number | null;
        blockTime: number | null;
      }> = [];

      for (let i = 0; i < txHashes.length; i += ADDENDUM_METADATA_BATCH_MAX) {
        const chunk = txHashes.slice(i, i + ADDENDUM_METADATA_BATCH_MAX);
        const metaRows = await input.koios.txMetadataBatch(chunk);
        for (const mRow of metaRows) {
          const meta1694 = mRow.metadata?.[String(CIP185_METADATA_LABEL)];
          const parsed = parseUpdateAnchorMetadata(meta1694);
          if (!parsed) continue;
          const mlRow = eligibleByTx.get(mRow.tx_hash);
          if (!mlRow) continue;
          parsedMatches.push({
            txHash: mRow.tx_hash,
            gaId: parsed.gaId,
            dataHash: parsed.dataHash,
            uri: parsed.uri,
            blockHeight: mlRow.block_height,
            blockHash: mlRow.block_hash,
            absSlot: mlRow.absolute_slot ?? null,
            blockTime: mlRow.tx_timestamp ?? null,
          });
        }
      }

      if (parsedMatches.length > 0) {
        const posRows = await input.koios.txPositionBatch(parsedMatches.map(m => m.txHash));
        const posByTx = new Map(posRows.map(p => [p.tx_hash, p]));

        const inserts: AddendumAnchorInsert[] = [];
        for (const match of parsedMatches) {
          const pos = posByTx.get(match.txHash);
          if (!pos) {
            throw new Error(`Missing txPosition row for label 1694 tx ${match.txHash}`);
          }
          inserts.push({
            txHash: match.txHash,
            gaId: match.gaId,
            dataHash: match.dataHash,
            uri: match.uri,
            blockHeight: pos.block_height,
            blockHash: pos.block_hash,
            absSlot: pos.absolute_slot ?? match.absSlot ?? pos.block_height,
            txIndex: pos.tx_block_index,
            blockTime: pos.tx_timestamp ?? match.blockTime ?? input.now,
            discoveredAt: input.now,
          });
        }

        anchorsDiscovered += await upsertAddendumAnchors(input.db, inserts);
      }
    }

    if (hitDepthCeiling || rows.length < KOIOS_PAGE_CAP) {
      reachedSafeTip = true;
      break;
    }

    if (page === ADDENDUM_DISCOVERY_PAGES_PER_RUN - 1) {
      reachedSafeTip = false;
    }
  }

  let newCursorHeight: number;
  if (reachedSafeTip) {
    newCursorHeight = Math.max(scanCursorHeight, safeTargetHeight);
  } else {
    // Rewind 1 block below the highest processed height so another page with
    // additional txs at the boundary block is never skipped on the next run.
    newCursorHeight = Math.max(scanCursorHeight, maxProcessedHeight - 1);
  }

  if (newCursorHeight >= 0 && (newCursorHeight !== state.lastBlockHeight || !state.lastBlockHash)) {
    const blk = await input.koios.blockAt(newCursorHeight);
    await setAddendumSyncState(input.db, {
      lastBlockHeight: newCursorHeight,
      lastBlockHash: blk?.hash ?? null,
      lastSyncedAt: input.now,
    });
  } else if (state.lastSyncedAt !== input.now) {
    await setAddendumSyncState(input.db, {
      lastBlockHeight: state.lastBlockHeight,
      lastBlockHash: state.lastBlockHash,
      lastSyncedAt: input.now,
    });
  }

  return { healthy: true, caughtUp: reachedSafeTip, anchorsDiscovered };
}

/**
 * Runs one bounded CIP-0185 addendum sync pass:
 * 1. Chain discovery for label 1694 `GovernanceActionUpdateAnchor` txs (depth + rollback safe)
 * 2. Off-chain fetch, URDNA2015 canonicalization, signature check, and field extraction
 * 3. Lazy verification of original CIP-108 author key sets `O` and CIP-0169 match checks
 * 4. Authorship classification and persistence
 */
export async function syncAddendums(input: SyncAddendumsInput): Promise<SyncAddendumsResult> {
  const budget = input.budget ?? UNLIMITED;

  let healthy = false;
  let caughtUp = false;
  let anchorsDiscovered = 0;
  try {
    const discovery = await discoverAnchors(input, budget);
    healthy = discovery.healthy;
    caughtUp = discovery.caughtUp;
    anchorsDiscovered = discovery.anchorsDiscovered;
  } catch (err) {
    console.error('[addendums] anchor discovery failed', err);
    healthy = false;
  }

  // Hosted documents no anchor ever referenced go only after a clean discovery
  // that reached the safe tip, so an anchor that was merely not seen yet never
  // costs a document its hosting.
  if (healthy && caughtUp && input.cleanupHostedDocs && budget.covers(1)) {
    try {
      const gc = await gcAddendumDocs(input.db, input.now);
      if (gc.deleted > 0) console.log(`[addendums] hosted documents deleted=${gc.deleted}`);
    } catch (err) {
      console.error('[addendums] hosted document cleanup failed', err);
    }
  }

  let addendumsFetched = 0;
  if (budget.covers(10)) {
    const pending = await getPendingFetchAddendums(input.db, {
      maxAttempts: ADDENDUM_FETCH_MAX_ATTEMPTS,
      limit: ADDENDUM_FETCHES_PER_RUN,
      now: input.now,
    });

    for (const item of pending) {
      if (!budget.covers(6)) break;
      const uris = await getAnchorUrisForAddendum(input.db, item.gaId, item.dataHash);
      const fetched = await fetchAddendumAcrossUris(uris, item.dataHash, {
        db: input.db,
        dedicatedGateway: input.gateway ?? null,
        fetcher: input.fetcher,
      });

      if (fetched.uriOutcomes.length > 0) {
        await recordAnchorUriOutcomes(
          input.db,
          item.gaId,
          item.dataHash,
          fetched.uriOutcomes,
          input.now,
        );
      }

      if (!fetched.ok) {
        await recordAddendumFetchFailure(input.db, {
          gaId: item.gaId,
          dataHash: item.dataHash,
          fetchStatus: fetched.status,
          attempts: item.fetchAttempts + 1,
          updatedAt: input.now,
        });
        addendumsFetched++;
        continue;
      }

      if (!isRecord(fetched.json)) {
        await recordAddendumFetchFailure(input.db, {
          gaId: item.gaId,
          dataHash: item.dataHash,
          fetchStatus: 'parse-failed',
          attempts: item.fetchAttempts + 1,
          updatedAt: input.now,
        });
        addendumsFetched++;
        continue;
      }

      const doc = fetched.json;
      const parsedAction = parseActionKey(item.gaId) ?? { txHash: '', index: -1 };
      const extracted = extractAddendumBody(doc, parsedAction);
      const extraWarnings: AddendumWarning[] = [...extracted.extractWarnings];

      const unmapped = await detectUnmappedBodyFields(doc);
      if (unmapped.contextIsArray) {
        extraWarnings.push({
          code: 'context-array-conflict',
          message:
            'Document uses an array @context (such as combining CIP-0185 and CIP-0100 contexts), which drops unmapped fields during CIP-0100 hashing.',
        });
      }
      if (unmapped.unmappedFields.length > 0) {
        extraWarnings.push({
          code: 'unmapped-body-fields',
          message: `Body contains field(s) not covered by author signatures: ${unmapped.unmappedFields.join(', ')}.`,
        });
      }

      let bodyHashHex: string | null = null;
      let validSigners: Array<{
        pubKeyHex: string;
        name: string | null;
        witnessAlgorithm: 'ed25519' | 'CIP-0008';
      }> = [];
      let invalidWitnessCount = 0;
      const totalWitnessCount = Array.isArray(doc.authors) ? doc.authors.length : 0;

      try {
        const canon = await canonicalizeCip100Body(doc, { safe: false });
        bodyHashHex = canon.bodyHashHex;
        const witnessed = await verifyCip100Witnesses(doc.authors, bodyHashHex);
        validSigners = witnessed.validSigners;
        invalidWitnessCount = witnessed.invalidCount;
      } catch {
        invalidWitnessCount = Math.max(1, totalWitnessCount);
        extraWarnings.push({
          code: 'invalid-witness',
          message: 'Document body could not be canonicalized for witness verification.',
        });
      }

      await recordAddendumFetched(input.db, {
        gaId: item.gaId,
        dataHash: item.dataHash,
        fetchAttempts: item.fetchAttempts + 1,
        bodyHash: bodyHashHex,
        validSigners,
        invalidWitnessCount,
        totalWitnessCount,
        docType: extracted.docType,
        signedGovActionId: extracted.signedGovActionId,
        actionMatch: extracted.actionMatch,
        updateType: extracted.updateType,
        sequenceNumber: extracted.sequenceNumber,
        supersedes: extracted.supersedes,
        updateContextHtml: extracted.updateContextHtml,
        bindingStatements: extracted.bindingStatements,
        references: extracted.references,
        comment: extracted.comment,
        externalUpdates: extracted.externalUpdates,
        extractWarnings: extraWarnings,
        updatedAt: input.now,
      });
      addendumsFetched++;
    }
  }

  let authorSetsResolved = 0;
  if (budget.covers(8)) {
    const actions = await getActionsNeedingAuthorSet(input.db, {
      maxAttempts: ADDENDUM_ORIG_MAX_ATTEMPTS,
      limit: ADDENDUM_ORIG_META_PER_RUN,
    });
    for (const act of actions) {
      if (!budget.covers(4)) break;
      await resolveActionAuthorSet(act, {
        db: input.db,
        network: input.network,
        now: input.now,
        gateway: input.gateway,
        fetcher: input.fetcher,
      });
      authorSetsResolved++;
    }
  }

  let evaluated = 0;
  if (budget.covers(4)) {
    const queue = await getAddendumsNeedingEval(input.db, 100);
    const authorSetCache = new Map<string, AddendumAuthorSet | null>();
    for (const entry of queue) {
      if (!budget.covers(2)) break;
      const { addendum, returnAddress } = entry;
      if (!authorSetCache.has(addendum.gaId)) {
        authorSetCache.set(addendum.gaId, await getAuthorSetForAction(input.db, addendum.gaId));
      }
      const authorSet = authorSetCache.get(addendum.gaId) ?? null;
      const res = classifyAddendumAuthorship({
        fetchStatus: addendum.fetchStatus,
        actionMatch: addendum.actionMatch,
        validSigners: addendum.validSigners,
        invalidWitnessCount: addendum.invalidWitnessCount,
        totalWitnessCount: addendum.totalWitnessCount,
        authorSet,
        returnAddress,
        extraWarnings: addendum.extractWarnings,
      });
      await updateAddendumEvaluation(input.db, {
        gaId: addendum.gaId,
        dataHash: addendum.dataHash,
        verificationStatus: res.verificationStatus,
        signedOriginalCount: res.signedOriginalCount,
        originalAuthorCount: res.originalAuthorCount,
        matchedAuthors: res.matchedAuthors,
        warnings: res.warnings,
        evaluatedAt: input.now,
        updatedAt: input.now,
      });
      evaluated++;
    }
  }

  return {
    healthy,
    anchorsDiscovered,
    addendumsFetched,
    authorSetsResolved,
    evaluated,
  };
}
