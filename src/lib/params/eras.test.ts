import { describe, expect, test } from 'vitest';
import mainnetProtocolMajor from './__fixtures__/mainnetProtocolMajor.json';
import { BOOTSTRAP_END_MAJOR, CONWAY_MAJOR, eraName, hardForkLabel, updateProposalTxIds } from './eras.js';

describe('eras', () => {
  test('every mainnet protocol version has a name', () => {
    for (const [, major] of mainnetProtocolMajor) expect(eraName(major)).not.toBeNull();
    expect(eraName(6)).toEqual({ major: 6, name: 'Lobster', era: 'Alonzo', intraEra: true });
    expect(eraName(11)).toEqual({ major: 11, name: 'van Rossem', era: 'Conway', intraEra: true });
    expect(eraName(1)).toBeNull();
    expect(hardForkLabel(9)).toBe('Chang');
    expect(hardForkLabel(12)).toBe('Hard fork to protocol version 12');
  });

  test('roadmap transaction IDs are mainnet only', () => {
    expect(updateProposalTxIds('mainnet', 9)).toHaveLength(2);
    for (let m = 2; m <= 11; m++) expect(updateProposalTxIds('preprod', m)).toEqual([]);
    expect(updateProposalTxIds('mainnet', 10)).toEqual([]);
    expect(updateProposalTxIds('mainnet', 3)).toEqual(['1fbd16c1d1b1933f2f97a313db8c749bdcf65a39d996515b0f5e5535baad68e8']);
    for (let m = 2; m <= 11; m++) for (const id of updateProposalTxIds('mainnet', m)) expect(id).toMatch(/^[0-9a-f]{64}$/);
  });

  test('Conway constants', () => {
    expect(CONWAY_MAJOR).toBe(9);
    expect(BOOTSTRAP_END_MAJOR).toBe(10);
  });
});
