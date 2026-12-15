// The two predefined delegation options as things a person can delegate to:
// their raw ids (the form Koios reports in account_info.delegated_drep and the
// dreps table keys them by), the readable URL of their page on this site, and
// the copy every surface shares. Pure and dependency free, so client islands
// can import it without pulling in the tx builder.
import { SPECIAL_DREP_IDS } from './special.js';

export type DefaultOption = 'abstain' | 'no_confidence';

export interface DefaultOptionInfo {
  option: DefaultOption;
  /** Raw id as Koios and the dreps table spell it. */
  drepId: (typeof SPECIAL_DREP_IDS)[number];
  /** Path segment under /dreps/, the canonical URL of the option's page. */
  slug: string;
  /** Display name, sentence case. */
  name: string;
  /** One sentence on what delegating to it does to the person's voting power. */
  effect: string;
}

const [ABSTAIN_ID, NO_CONFIDENCE_ID] = SPECIAL_DREP_IDS;

export const DEFAULT_OPTIONS: Record<DefaultOption, DefaultOptionInfo> = {
  abstain: {
    option: 'abstain',
    drepId: ABSTAIN_ID,
    slug: 'always-abstain',
    name: 'Always abstain',
    effect:
      'Your stake counts as delegated but stays out of every yes and no count, so it neither helps nor blocks any governance action.',
  },
  no_confidence: {
    option: 'no_confidence',
    drepId: NO_CONFIDENCE_ID,
    slug: 'always-no-confidence',
    name: 'Always no confidence',
    effect:
      'Your stake counts as a no on every governance action, except a motion of no confidence, where it counts as a yes.',
  },
};

export const DEFAULT_OPTION_LIST: readonly DefaultOptionInfo[] = [DEFAULT_OPTIONS.abstain, DEFAULT_OPTIONS.no_confidence];

/** The option behind a raw id or a page slug, or null for anything else. */
export function defaultOptionFor(key: string): DefaultOptionInfo | null {
  return DEFAULT_OPTION_LIST.find((o) => o.drepId === key || o.slug === key) ?? null;
}

/** The option behind a raw delegated id, or null for a regular DRep id. */
export function defaultOptionByDrepId(drepId: string): DefaultOptionInfo | null {
  return DEFAULT_OPTION_LIST.find((o) => o.drepId === drepId) ?? null;
}

export function defaultOptionHref(option: DefaultOption): string {
  return `/dreps/${DEFAULT_OPTIONS[option].slug}/`;
}

/**
 * What a vote delegation points at: a registered DRep by credential, or one of
 * the two predefined options, which carry no credential at all.
 */
export type DelegationTarget =
  | { kind: 'drep'; credentialHex: string; isScript: boolean }
  | { kind: DefaultOption };
