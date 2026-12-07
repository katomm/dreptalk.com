import { HEX_HASH_256_RE } from '../crypto/hex.js';
import { getGovActionMetadataBody } from '../db/govActionMetadata.js';
import {
  type AnchorStatus,
  type DedicatedGateway,
  fetchAnchorDoc,
  verifyAnchorDoc,
} from '../governance/metadata.js';
import type { AddendumFetchStatus } from './types.js';

const TEXT_ENCODER = new TextEncoder();

export interface UriFetchAttempt {
  uri: string;
  status: Exclude<AddendumFetchStatus, 'pending'>;
}

export type MultiUriFetchOutcome =
  | { ok: true; json: unknown; sourceUri: string; uriOutcomes: UriFetchAttempt[] }
  | {
      ok: false;
      status: Exclude<AddendumFetchStatus, 'pending' | 'ok'>;
      uriOutcomes: UriFetchAttempt[];
    };

export interface AnchorFetchDeps {
  db?: D1Database;
  dedicatedGateway?: DedicatedGateway | null;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

// When all candidate URIs for an addendum fail, prefer keeping retryable
// transport failures ahead of deterministic content errors so one bad mirror
// does not suppress retries for another mirror experiencing a transient outage.
const FAILURE_PRIORITY: Record<Exclude<AnchorStatus, 'ok'>, number> = {
  'rate-limited': 5,
  'fetch-failed': 4,
  'bad-content-type': 3,
  'hash-mismatch': 2,
  'parse-failed': 1,
  'too-large': 0,
  'unsupported-url': 0,
};

/**
 * Fetches an addendum document across every anchored URI for `(gaId, dataHash)`
 * via the shared `fetchAnchorDoc` security pipeline with strict raw-byte hash
 * checking. Continues past `hash-mismatch` or `parse-failed` mirrors so any
 * valid copy establishes the document's integrity while preserving per-URI status.
 */
export async function fetchAddendumAcrossUris(
  uris: readonly string[],
  expectedHash: string,
  deps: AnchorFetchDeps = {},
): Promise<MultiUriFetchOutcome> {
  if (uris.length === 0) {
    return { ok: false, status: 'fetch-failed', uriOutcomes: [] };
  }

  const normalizedHash = expectedHash.trim().toLowerCase();
  if (deps.db && HEX_HASH_256_RE.test(normalizedHash)) {
    const localBody = await getGovActionMetadataBody(deps.db, normalizedHash);
    if (localBody !== null) {
      const localRes = verifyAnchorDoc(TEXT_ENCODER.encode(localBody), normalizedHash, {
        strictHash: true,
      });
      if (localRes.status === 'ok') {
        return {
          ok: true,
          json: localRes.doc,
          sourceUri: uris[0],
          uriOutcomes: [{ uri: uris[0], status: 'ok' }],
        };
      }
    }
  }

  const uriOutcomes: UriFetchAttempt[] = [];
  let bestFailure: Exclude<AnchorStatus, 'ok'> = 'fetch-failed';
  let bestRank = -1;

  for (const uri of uris) {
    const res = await fetchAnchorDoc(uri, normalizedHash, {
      db: deps.db,
      gateway: deps.dedicatedGateway ?? null,
      fetchImpl: deps.fetcher,
      timeoutMs: deps.timeoutMs,
      strictHash: true,
    });
    uriOutcomes.push({ uri, status: res.status });
    if (res.status === 'ok') {
      return { ok: true, json: res.doc, sourceUri: uri, uriOutcomes };
    }
    const rank = FAILURE_PRIORITY[res.status] ?? 0;
    if (rank > bestRank) {
      bestRank = rank;
      bestFailure = res.status;
    }
  }

  return { ok: false, status: bestFailure, uriOutcomes };
}
