// Whether a DRep's recap page (and its share image) exists, always read from the
// live dreps row so a later retirement or do-not-list flag removes the page even
// after the snapshot is frozen. The recap row itself is checked by the caller.
import type { Drep } from '../db/dreps.js';
import { SPECIAL_DREP_IDS } from '../dreps/special.js';

const SPECIAL = new Set<string>(SPECIAL_DREP_IDS);

export function recapPageAllowed(drep: Pick<Drep, 'drepId' | 'status' | 'doNotList'> | null): boolean {
  return !!drep && drep.status === 'registered' && !SPECIAL.has(drep.drepId) && !drep.doNotList;
}
