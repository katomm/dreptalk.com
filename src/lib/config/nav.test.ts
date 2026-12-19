import { describe, expect, it } from 'vitest';
import { isNavGroup, navFor, navLinksFor } from './nav.js';

describe('navFor', () => {
  it.each(['mainnet', 'preprod'] as const)('links DRep groups on %s', (network) => {
    const hrefs = navFor(network).flatMap((e) => (isNavGroup(e) ? e.items : [e])).map((l) => l.href);
    expect(hrefs).toContain('/groups/');
    expect(navLinksFor(network).some((l) => l.href === '/groups/')).toBe(true);
  });

  it.each(['mainnet', 'preprod'] as const)('links the protocol parameters from Learn on %s', (network) => {
    const learn = navFor(network).find((e) => isNavGroup(e) && e.label === 'Learn');
    expect(learn && isNavGroup(learn) ? learn.items.map((l) => l.href) : []).toContain('/protocol-parameters/');
    const link = navLinksFor(network).find((l) => l.href === '/protocol-parameters/');
    expect(link?.label).toBe('Protocol parameters');
    expect(link?.label).not.toMatch(/[\u2192\u2190]|->/);
  });
});
