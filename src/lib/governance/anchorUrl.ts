// Anchor URL resolution: the scheme allowlist and the IPFS gateway mapping
// that turn an on-chain anchor URI into something a browser can open.
//
// A leaf on purpose. metadata.ts, where this used to live, pulls in the
// Markdown renderer (marked plus the xss sanitizer), the blake hasher and the
// document extractors, so a React island that only needs to link a reference
// would drag all of that into the client bundle. Nothing here imports
// anything, which is what lets the governance submit form's preview share the
// exact allowlist the action page links through instead of copying it.
// metadata.ts re-exports these, so every existing call site is unchanged.

/**
 * Public IPFS gateways, tried in order, for resolving an ipfs:// anchor.
 *
 * A list rather than a single gateway because the long-standing default,
 * ipfs.io, now answers every plain HTTPS fetch with 429 and a "switching to a
 * service worker gateway only" body, and its siblings (dweb.link, w3s.link,
 * nftstorage.link) do the same. With one hard-wired gateway that turned every
 * ipfs:// anchor on the site into "could not be retrieved", even though the
 * document was perfectly reachable elsewhere.
 *
 * ipfs.decoo.io used to be the third entry and was dropped once it started
 * answering 200 with an HTML page for every CID.
 *
 * Trusting the gateway is not required: whatever it hands back must still hash
 * to the on-chain anchor hash (see verifyAnchorDoc), so a hostile or broken
 * gateway can withhold a document but never substitute one. The first entry is
 * also the one used for reader-facing anchor links.
 *
 * The server-side fetch path may put a dedicated, token-gated gateway in front
 * of this list (see anchorFetchCandidates in metadata.ts). That gateway never
 * appears here: this module is bundled into browser islands.
 */
export const IPFS_GATEWAYS = [
  'https://gateway.pinata.cloud/ipfs/',
  'https://ipfs.filebase.io/ipfs/',
] as const;

/**
 * The "<cid>[/path]" part of a gateway URL, or null when the URL is not one.
 * Two forms count: path style (https://host/ipfs/<cid>) and subdomain style
 * (https://<cid>.ipfs.host/, as dweb.link serves CIDv1). For path style only
 * the path root counts, so an ordinary site that happens to have an /ipfs/
 * segment deeper in its path is not mistaken for a gateway. The CID is not
 * validated here: a gateway that does not know it answers 404, which the
 * fetch walk treats as a miss.
 */
function gatewayCidPath(url: URL): string | null {
  const m = /^\/ipfs\/([^/]+)(\/.*)?$/.exec(url.pathname);
  if (m) return m[1] + (m[2] ?? '');
  const sub = /^([a-z0-9]{40,})\.ipfs\.[^.]+\./i.exec(url.hostname);
  return sub ? sub[1] + (url.pathname === '/' ? '' : url.pathname) : null;
}

/**
 * The "<cid>[/path]" an anchor names, for an ipfs:// URL or a path-style
 * gateway https URL, or null for anything else (a plain http(s) URL, an
 * unsupported scheme, an unparseable string). The server-side fetch path uses
 * it to ask further gateways for the same content.
 */
export function anchorCidPath(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol === 'https:' || url.protocol === 'http:') return gatewayCidPath(url);
  if (url.protocol === 'ipfs:') return (url.host + url.pathname).replace(/^\/+/, '') || null;
  return null;
}

/**
 * Resolves an on-chain URL (anchor document or profile image) to a fetchable
 * URL: http(s) passes through, ipfs://<cid>/<path> maps to the public gateway,
 * anything else is unsupported (null). Exported so display surfaces can link
 * the anchor somewhere a browser can actually open (no ipfs: handler exists
 * for most users).
 */
export function resolveAnchorUrl(raw: string): string | null {
  return resolveAnchorUrls(raw)[0] ?? null;
}

/**
 * Every fetchable URL for an on-chain anchor, in the order they should be tried:
 * one per IPFS gateway for ipfs://, the URL itself followed by the other
 * gateways for an http(s) URL that is itself a gateway URL
 * (https://<gateway>/ipfs/<cid> or https://<cid>.ipfs.<gateway>/), a single entry for any other http(s) URL, and
 * none at all for an unsupported scheme. Only the fetch path walks the whole
 * list, display surfaces take the first entry via resolveAnchorUrl.
 *
 * The gateway form matters: proposers commonly anchor on a public gateway's
 * https URL (gateway.pinata.cloud, a quicknode or mypinata host), which makes
 * one slow or rate-limited host the only source for a document every gateway
 * can serve by CID. The on-chain hash guards the bytes wherever they come from,
 * so asking the fallback gateways for the same CID is as safe as for ipfs://.
 * The anchor's own host stays first: a private gateway may be the only one
 * that has the file pinned at all.
 */
export function resolveAnchorUrls(raw: string): string[] {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return [];
  }
  if (url.protocol === 'https:' || url.protocol === 'http:') {
    const cidPath = gatewayCidPath(url);
    if (!cidPath) return [url.href];
    const fallbacks = IPFS_GATEWAYS.map((gw) => gw + cidPath).filter((u) => u !== url.href);
    return [url.href, ...fallbacks];
  }
  if (url.protocol === 'ipfs:') {
    // ipfs://<cid>/<path> -> gateway. host holds the CID for ipfs:// URLs.
    const cidPath = (url.host + url.pathname).replace(/^\/+/, '');
    return cidPath ? IPFS_GATEWAYS.map((gw) => gw + cidPath) : [];
  }
  return [];
}
