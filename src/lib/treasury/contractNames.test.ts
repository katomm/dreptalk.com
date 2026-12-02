import { describe, it, expect } from 'vitest';
import {
  candidateInstances,
  cleanLabel,
  DatumUnreadable,
  publishLabel,
  registryTreasuryHash,
  resolveContractName,
  type CandidateFacts,
} from './contractNames.js';
import {
  HLABS_INIT_TX_METADATA,
  HLABS_INSTANCE,
  HLABS_REGISTRY_ASSET,
  HLABS_REGISTRY_DATUM,
  HLABS_SCRIPT_HASH,
  INTERSECT1_FUND_TX_METADATA,
  INTERSECT1_INSTANCE,
} from './contractNames.fixtures.js';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const mint = clone(HLABS_REGISTRY_ASSET.minting_tx_metadata) as Record<string, unknown>;
const OTHER_HASH = 'b'.repeat(56);

const hlabs = (over: Partial<CandidateFacts> = {}): CandidateFacts => ({
  instance: HLABS_INSTANCE,
  registryUtxos: 1,
  treasuryHash: HLABS_SCRIPT_HASH,
  mintTx: HLABS_REGISTRY_ASSET.minting_tx_hash,
  mintMetadata: mint,
  ...over,
});
const intersect = (over: Partial<CandidateFacts> = {}): CandidateFacts => ({
  instance: INTERSECT1_INSTANCE,
  registryUtxos: 1,
  treasuryHash: OTHER_HASH,
  mintTx: 'f'.repeat(64),
  mintMetadata: clone(INTERSECT1_FUND_TX_METADATA.metadata) as Record<string, unknown>,
  ...over,
});

describe('candidateInstances', () => {
  it('collects unique instances from 1694 metadata', () => {
    const list = [
      clone(HLABS_INIT_TX_METADATA),
      clone(INTERSECT1_FUND_TX_METADATA),
      clone(HLABS_INIT_TX_METADATA),
      { metadata: { '674': { msg: ['x'] } } },
      { metadata: { '1694': { instance: 'not-a-policy', body: {} } } },
      { metadata: null },
    ] as { metadata: Record<string, unknown> | null }[];
    expect(candidateInstances(list)).toEqual([HLABS_INSTANCE, INTERSECT1_INSTANCE]);
  });

  it('reads instance from the top level, never from body', () => {
    expect(candidateInstances([{ metadata: { '1694': { body: { instance: HLABS_INSTANCE } } } }])).toEqual([]);
  });

  it('lowercases instances', () => {
    expect(candidateInstances([{ metadata: { '1694': { instance: HLABS_INSTANCE.toUpperCase() } } }])).toEqual([HLABS_INSTANCE]);
  });
});

describe('registryTreasuryHash', () => {
  it('reads the treasury hash from a registry datum', () => {
    expect(registryTreasuryHash(clone(HLABS_REGISTRY_DATUM))).toBe(HLABS_SCRIPT_HASH);
    const upper = clone(HLABS_REGISTRY_DATUM) as unknown as { fields: { fields: { bytes: string }[] }[] };
    upper.fields[0].fields[0].bytes = HLABS_SCRIPT_HASH.toUpperCase();
    expect(registryTreasuryHash(upper)).toBe(HLABS_SCRIPT_HASH);
  });

  it('returns foreign for another layout', () => {
    expect(registryTreasuryHash({ constructor: 1, fields: [] })).toBe('foreign');
    const keyCred = clone(HLABS_REGISTRY_DATUM) as unknown as { fields: { constructor: number }[] };
    keyCred.fields[0].constructor = 0;
    expect(registryTreasuryHash(keyCred)).toBe('foreign');
    expect(registryTreasuryHash({ constructor: 0, fields: [] })).toBe('foreign');
  });

  it('throws DatumUnreadable for null', () => {
    expect(() => registryTreasuryHash(null)).toThrow(DatumUnreadable);
    expect(() => registryTreasuryHash('d879')).toThrow(DatumUnreadable);
  });
});

describe('publishLabel', () => {
  it('reads the published name', () => {
    expect(publishLabel(mint, HLABS_INSTANCE)).toBe('Hlabs Treasury');
  });

  it('joins a split label', () => {
    const m = clone(mint) as { '1694': { body: { label: unknown } } };
    m['1694'].body.label = ["Amaru's Treasury 2025 (Mer", 'cenaries Scope)'];
    expect(publishLabel(m, HLABS_INSTANCE)).toBe("Amaru's Treasury 2025 (Mercenaries Scope)");
  });

  it('rejects non-publish and malformed labels', () => {
    const set = (body: unknown, instance?: string) => {
      const m = clone(mint) as { '1694': Record<string, unknown> };
      m['1694'].body = body;
      if (instance !== undefined) m['1694'].instance = instance;
      return m;
    };
    expect(publishLabel(set({ event: 'initialize', label: 'X' }), HLABS_INSTANCE)).toBeNull();
    expect(publishLabel(set({ event: 'publish', label: 42 }), HLABS_INSTANCE)).toBeNull();
    expect(publishLabel(set({ event: 'publish', label: '  ' }), HLABS_INSTANCE)).toBeNull();
    expect(publishLabel(set(undefined), HLABS_INSTANCE)).toBeNull();
    expect(publishLabel(set({ event: 'publish', label: 'X' }, INTERSECT1_INSTANCE), HLABS_INSTANCE)).toBeNull();
    expect(publishLabel(null, HLABS_INSTANCE)).toBeNull();
  });
});

describe('cleanLabel', () => {
  it('cleans control characters and long labels', () => {
    expect(cleanLabel('  Hlabs\u0007  Treasury\n')).toBe('Hlabs Treasury');
    expect(cleanLabel('\u0000')).toBeNull();
    const l120 = 'x'.repeat(120);
    expect(cleanLabel(l120)).toBe(l120);
    const cut = cleanLabel('y'.repeat(121)) as string;
    expect(cut).toHaveLength(120);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('removes format characters and never splits a surrogate pair', () => {
    expect(cleanLabel('Hlabs\u202e Treasury\u200b')).toBe('Hlabs Treasury');
    const cut = cleanLabel(`${'x'.repeat(118)}😀😀😀`) as string;
    expect(Array.from(cut)).toHaveLength(120);
    expect(cut).toBe(`${'x'.repeat(118)}😀…`);
  });
});

describe('resolveContractName', () => {
  it('keeps only the candidate whose registry names the hash', () => {
    expect(resolveContractName(HLABS_SCRIPT_HASH, [intersect(), hlabs()])).toEqual({
      status: 'named',
      instance: HLABS_INSTANCE,
      label: 'Hlabs Treasury',
      publishTx: HLABS_REGISTRY_ASSET.minting_tx_hash,
    });
  });

  it('never names from a fund label', () => {
    const r = resolveContractName(OTHER_HASH, [intersect({ mintMetadata: clone(INTERSECT1_FUND_TX_METADATA.metadata) as Record<string, unknown> })]);
    expect(r).toEqual({ status: 'none', instance: INTERSECT1_INSTANCE, reason: 'no-label' });
  });

  it('is ambiguous when two registries name the hash', () => {
    expect(resolveContractName(HLABS_SCRIPT_HASH, [hlabs(), intersect({ treasuryHash: HLABS_SCRIPT_HASH })])).toEqual({
      status: 'none',
      instance: null,
      reason: 'ambiguous',
    });
  });

  it('drops a candidate with two registry UTxOs', () => {
    expect(resolveContractName(HLABS_SCRIPT_HASH, [hlabs({ registryUtxos: 2 })])).toEqual({ status: 'none', instance: null, reason: 'no-match' });
  });

  it('treats a foreign layout as a mismatch and an empty list as no candidate', () => {
    expect(resolveContractName(HLABS_SCRIPT_HASH, [hlabs({ treasuryHash: 'foreign' })]).status).toBe('none');
    expect(resolveContractName(HLABS_SCRIPT_HASH, [])).toEqual({ status: 'none', instance: null, reason: 'no-candidate' });
  });

  it('is none with no-label when the mint transaction is unknown', () => {
    expect(resolveContractName(HLABS_SCRIPT_HASH, [hlabs({ mintTx: null })])).toEqual({ status: 'none', instance: HLABS_INSTANCE, reason: 'no-label' });
  });

  it('compares hashes case-insensitively', () => {
    expect(resolveContractName(HLABS_SCRIPT_HASH.toUpperCase(), [hlabs()]).status).toBe('named');
  });
});
