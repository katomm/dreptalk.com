import { availableOn, type CardanoNetwork } from '../config/network.js';

/**
 * The networks CIP-0185 Governance Action Addendums run on. Single switch for
 * every addendums surface: discovery/sync, API routes, tab bar, banner, and
 * publishing UI. Mainnet stays untouched until flipped on here.
 */
export const ADDENDUMS_NETWORKS: readonly CardanoNetwork[] = ['preprod'];

/** Whether CIP-0185 governance action addendums are enabled on `network`. */
export function addendumsAvailable(
  network: CardanoNetwork | undefined,
  networks: readonly CardanoNetwork[] = ADDENDUMS_NETWORKS,
): boolean {
  return network !== undefined && availableOn(networks, network);
}
