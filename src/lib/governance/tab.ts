// Active-tab parsing for the governance detail page (?tab=).
export type GaTabId = 'overview' | 'discussion' | 'positions' | 'onchain' | 'history' | 'addendums';

export interface GaTabDef {
  id: GaTabId;
  label: string;
}

export const GA_TABS: GaTabDef[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'discussion', label: 'Discussion' },
  { id: 'positions', label: 'Votes' },
  { id: 'onchain', label: 'On-chain Data' },
  { id: 'history', label: 'History' },
  { id: 'addendums', label: 'Addendums' },
];

/** Resolves the active tab from a ?tab= value; unknown or gated falls back to overview. */
export function parseGaTab(
  param: string | null | undefined,
  opts?: { allowAddendums?: boolean },
): GaTabId {
  if (param === 'addendums' && !opts?.allowAddendums) return 'overview';
  return GA_TABS.some(t => t.id === param) ? (param as GaTabId) : 'overview';
}

export type AddendumsBucket = 'verified' | 'unverified';

/** Resolves the active bucket on ?tab=addendums; defaults to 'verified'. */
export function parseAddendumsBucket(param: string | null | undefined): AddendumsBucket {
  return param === 'unverified' ? 'unverified' : 'verified';
}
