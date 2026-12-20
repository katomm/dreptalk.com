// Parameter mentions: a ledger key written in a post body (minPoolCost,
// coinsPerUTxOByte, ...) links to its page in the protocol parameter archive.
// A display-time pass over stored, sanitized HTML, run from enhanceStoredHtml,
// so every post, comment and rationale gets it at render time with no backfill.
import { PARAM_ALIASES } from '../governance/onchain.js';
import { escapeHtml } from '../html/escape.js';
import { ARCHIVE, type ArchiveEntry, archiveByLedgerKey, archivePath } from './archive.js';

/**
 * Plain names by archive slug, the same as the plainName frontmatter of the
 * parameters content collection. A static copy because the markdown pipeline
 * also runs outside Astro (scripts, the preview API), where astro:content is
 * not available. The content test keeps the two in step.
 */
export const PARAM_PLAIN_NAMES: Readonly<Record<string, string>> = {
  'collateral-percentage': 'Script collateral as a share of the fee',
  'committee-max-term-length': 'Longest term of a committee member',
  'committee-min-size': 'Minimum size of the constitutional committee',
  'cost-models': 'Plutus cost models',
  'decentralisation-param': 'Decentralisation parameter (d)',
  'drep-activity': 'DRep activity period',
  'drep-deposit': 'Deposit to register as a DRep',
  'drep-voting-thresholds': 'DRep approval thresholds',
  'execution-unit-prices': 'Prices for running scripts',
  'gov-action-deposit': 'Deposit to submit a governance action',
  'gov-action-lifetime': 'Voting window of a governance action',
  'max-block-body-size': 'Maximum block size',
  'max-block-execution-units': 'Script limit per block',
  'max-block-header-size': 'Maximum block header size',
  'max-collateral-inputs': 'Maximum collateral inputs',
  'max-tx-execution-units': 'Script limit per transaction',
  'max-tx-size': 'Maximum transaction size',
  'max-value-size': 'Maximum size of the tokens in an output',
  'min-fee-ref-script-cost-per-byte': 'Fee per byte of a reference script',
  'min-pool-cost': 'Minimum fixed cost of a stake pool',
  'min-utxo-value': 'Minimum ada in an output',
  'monetary-expansion': 'Share of the reserves paid out each epoch',
  'pool-pledge-influence': 'Pledge influence on pool rewards',
  'pool-retire-max-epoch': 'Longest notice for retiring a pool',
  'pool-voting-thresholds': 'Stake pool approval thresholds',
  'protocol-version': 'Protocol version',
  'stake-address-deposit': 'Deposit to register a stake address',
  'stake-pool-deposit': 'Deposit to register a stake pool',
  'stake-pool-target-num': 'Target number of stake pools',
  'treasury-cut': 'Share of rewards that goes to the treasury',
  'tx-fee-fixed': 'Fixed fee of every transaction',
  'tx-fee-per-byte': 'Fee per byte of a transaction',
  'utxo-cost-per-byte': 'Minimum ada per byte of an output',
};

const SKIP_TAG = /^<(\/?)(?:a|code|pre|h[1-6])\b/i;
const CODE_NAME = /^<code>([A-Za-z0-9]+)<\/code>$/;

let lookup: { byName: ReadonlyMap<string, ArchiveEntry>; token: RegExp } | null = null;

// Built on first use: onchain.ts reaches this module through the markdown
// renderer, so PARAM_ALIASES is still uninitialised while the modules load.
function paramLookup(): { byName: ReadonlyMap<string, ArchiveEntry>; token: RegExp } {
  if (lookup) return lookup;
  // Every name that links: the archive ledger keys plus the old payload names.
  const byName = new Map<string, ArchiveEntry>(ARCHIVE.map((e) => [e.ledgerKey, e]));
  for (const [alias, target] of Object.entries(PARAM_ALIASES)) {
    const entry = archiveByLedgerKey(target);
    if (entry) byName.set(alias, entry);
  }
  // Longest names first, so no name stops at a shorter one it starts with. The
  // keys are plain ASCII letters, so they need no regex escaping.
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).join('|');
  // A tag (tracked for skip depth inside <a>, <code>, <pre> and headings, its
  // attributes are never matched) or a whole-word, case-sensitive name. Both
  // boundaries exclude letters, digits and underscores, so costModels never
  // matches inside costModelsV2.
  // An inline <code> holding exactly one name comes first, so it is matched as
  // one token and linked as a whole (authors often write keys as code).
  const token = new RegExp(
    `<code>(?:${names})<\\/code>|<\\/?(?:a|code|pre|h[1-6])\\b[^>]*>|<[^>]*>|(?<![A-Za-z0-9_])(?:${names})(?![A-Za-z0-9_])`,
    'g',
  );
  lookup = { byName, token };
  return lookup;
}

/**
 * Display-time pass: turn each parameter name in already-sanitized stored HTML
 * into a link to its archive page. Every mention links here, data-param marks
 * the slug so the client pass in firstMentions.ts can keep only the first link
 * per parameter on the page. The text stays the name the author wrote, always
 * as inline code, the title carries the plain name. Names inside a tag's attributes or inside
 * <a>/<code>/<pre>/<h1> to <h6> are left as they are, except an inline <code>
 * that holds exactly one name, which links as a whole. Idempotent, since a
 * second pass sees the names inside the links it made and skips them.
 */
export function linkifyParameters(html: string): string {
  const { byName, token: pattern } = paramLookup();
  let skipDepth = 0;
  return html.replace(pattern, (token: string): string => {
    const code = CODE_NAME.exec(token);
    if (code) {
      const entry = skipDepth > 0 ? undefined : byName.get(code[1]);
      return entry ? link(entry, token) : token;
    }
    if (token.charCodeAt(0) === 60 /* '<' */) {
      const tag = SKIP_TAG.exec(token);
      if (tag) skipDepth = tag[1] ? Math.max(0, skipDepth - 1) : skipDepth + 1;
      return token;
    }
    // A bare name renders as inline code too, so minPoolCost and `minPoolCost`
    // look the same, linked or (after the first mention) unlinked.
    const entry = skipDepth > 0 ? undefined : byName.get(token);
    return entry ? link(entry, `<code>${token}</code>`) : token;
  });
}

function link(entry: ArchiveEntry, inner: string): string {
  const title = escapeHtml(PARAM_PLAIN_NAMES[entry.slug] ?? entry.ledgerKey);
  return `<a class="chainid" data-param="${entry.slug}" href="${archivePath(entry.slug)}" rel="noopener" title="${title}">${inner}</a>`;
}
