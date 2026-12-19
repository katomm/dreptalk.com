import { describe, it, expect } from 'vitest';
import { PARAM_DEFS, PARAM_KEYS, paramListLabel } from './paramDefs.js';
import {
  formatValue,
  humanizeKey,
  PARAM_ALIASES,
  PARAM_REGISTRY,
  rewardAccountToBech32,
  decodeOnchainChanges,
  summarizeOnchain,
  parameterChangeScope,
  treasuryTotalLovelace,
  treasuryEntries,
  recipientKeyId,
  lineagePredecessor,
  lineagePredecessorTxIds,
  parseHardForkVersion,
  parseProposalPolicyHash,
  parseConstitutionScriptHash,
} from './onchain.js';
import conwayKeys from './__fixtures__/conwayPParamsKeys.json';

describe('formatValue', () => {
  it('formats lovelace as ada', () => {
    expect(formatValue('lovelace', 1000000000)).toBe('1,000 ₳');
  });
  it('formats a float ratio as percent', () => {
    expect(formatValue('ratio', 0.1)).toBe('10%');
  });
  it('formats a {numerator,denominator} ratio as percent', () => {
    expect(formatValue('ratio', { numerator: 2, denominator: 3 })).toBe('66.67%');
  });
  it('formats an int with grouping', () => {
    expect(formatValue('int', 90112)).toBe('90,112');
  });
  it('formats bytes', () => {
    expect(formatValue('bytes', 90112)).toBe('90,112 bytes');
  });
  it('formats exec units', () => {
    expect(formatValue('exUnits', { memory: 16500000, steps: 10000000000 })).toBe(
      '16,500,000 mem / 10,000,000,000 steps',
    );
  });
  it('summarises cost models', () => {
    expect(formatValue('costModels', { PlutusV1: [1, 2] })).toBe('Updated');
  });
});

describe('utxoCostPerByte', () => {
  it('prints lovelace per byte like the submit form', () => {
    expect(formatValue('lovelacePerByte', 4310)).toBe('4,310 lovelace/byte');
    expect(formatValue('lovelacePerByte', '4310')).toBe('4,310 lovelace/byte');
    expect(() => formatValue('lovelacePerByte', { numerator: 4310, denominator: 1 })).not.toThrow();
  });
});

describe('PARAM_REGISTRY Conway keys', () => {
  // A ParameterChange payload as Koios carries it: prev id, update map, policy hash.
  const payload = (update: Record<string, unknown>) =>
    JSON.stringify({
      tag: 'ParameterChange',
      contents: [
        { txId: 'e641ec802bb109e150e920c6c0387e85f2efd30944a46d08d08212bde540f69c', govActionIx: 0 },
        update,
        'fa24fb305126805cf2164c161d852a0e7330cf988f1fe558cf7d4a64',
      ],
    });

  it('keys every registry entry by a Conway name or a listed alias', () => {
    const conway = new Set<string>(conwayKeys);
    for (const key of Object.keys(PARAM_REGISTRY)) expect([key, conway.has(key)]).toEqual([key, true]);
    for (const [alias, target] of Object.entries(PARAM_ALIASES)) {
      expect([alias, target in PARAM_REGISTRY]).toEqual([alias, true]);
      expect(alias in PARAM_REGISTRY).toBe(false);
    }
    for (const seen of ['utxoCostPerByte', 'txFeePerByte', 'stakeAddressDeposit']) expect(conway.has(seen)).toBe(true);
  });

  it('decodes the real preprod utxoCostPerByte proposal', () => {
    const p = payload({ utxoCostPerByte: 3000 });
    expect(decodeOnchainChanges(p, JSON.stringify({ coins_per_utxo_size: 4310 }), 'preprod')).toEqual({
      kind: 'params',
      rows: [{ group: 'Economic', label: 'UTxO cost per byte', registryKey: 'utxoCostPerByte', oldValue: '4,310 lovelace/byte', newValue: '3,000 lovelace/byte' }],
    });
    expect(parameterChangeScope(p)).toEqual({ groups: ['economic'], touchesSecurity: true });
  });

  it('decodes the real preprod txFeePerByte proposal', () => {
    const p = JSON.stringify({
      tag: 'ParameterChange',
      contents: [
        { txId: '78a9aafe2e4e14828efa8cd5202fec08c996a9a00c7d56b317b6a95a80510db3', govActionIx: 0 },
        { txFeePerByte: 30 },
        'fa24fb305126805cf2164c161d852a0e7330cf988f1fe558cf7d4a64',
      ],
    });
    expect(decodeOnchainChanges(p, JSON.stringify({ min_fee_a: 44 }), 'preprod')).toEqual({
      kind: 'params',
      rows: [{ group: 'Economic', label: 'Min fee coefficient (a)', registryKey: 'txFeePerByte', oldValue: '44', newValue: '30' }],
    });
    expect(parameterChangeScope(p)).toEqual({ groups: ['economic'], touchesSecurity: true });
  });

  it('still decodes the old key names', () => {
    const ep = JSON.stringify({ coins_per_utxo_size: 4310, min_fee_a: 44, key_deposit: 2000000 });
    for (const [old, conway, value] of [
      ['coinsPerUTxOByte', 'utxoCostPerByte', 3000],
      ['minFeeA', 'txFeePerByte', 30],
      ['keyDeposit', 'stakeAddressDeposit', 4000000],
    ] as const) {
      const decoded = decodeOnchainChanges(payload({ [old]: value }), ep, 'preprod');
      expect(decoded?.kind === 'params' && decoded.rows[0].group).toBe('Economic');
      expect(decoded).toEqual(
        decodeOnchainChanges(payload({ [conway]: value }), ep, 'preprod'),
      );
      expect(parameterChangeScope(payload({ [old]: value }))).toEqual(parameterChangeScope(payload({ [conway]: value })));
    }
  });
});

describe('PARAM_REGISTRY labels', () => {
  it('labels the offered parameters like the submit form', () => {
    for (const key of PARAM_KEYS) expect(PARAM_REGISTRY[PARAM_DEFS[key].ledgerKey].label).toBe(paramListLabel(key));
  });
});

describe('humanizeKey', () => {
  it('splits camelCase and capitalises', () => {
    expect(humanizeKey('someNewParam')).toBe('Some new param');
  });
});

describe('rewardAccountToBech32', () => {
  it('encodes a key-hash credential to a stake_test address (preprod)', () => {
    const out = rewardAccountToBech32(
      { credential: { keyHash: '3c79df2221075f32327bbf2aa8ccc22b3d2bc316b076e652eea9b2cd' } },
      'preprod',
    );
    expect(out.startsWith('stake_test1')).toBe(true);
  });
  it('returns a placeholder for a malformed credential', () => {
    expect(rewardAccountToBech32({ credential: {} }, 'preprod')).toBe('(unknown recipient)');
  });
});

const EP = JSON.stringify({
  gov_action_deposit: 100000000000,
  protocol_major: 10,
  protocol_minor: 0,
  treasury_growth_rate: 0.2,
});

const KH = '3c79df2221075f32327bbf2aa8ccc22b3d2bc316b076e652eea9b2cd';
const SH = 'a5e0d4b7c8f9a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f50';
const tw = (list: unknown[]) => ({ tag: 'TreasuryWithdrawals', contents: [list, null] });

describe('treasuryEntries', () => {
  it('returns one entry per item with lowercase keys', () => {
    expect(
      treasuryEntries(
        tw([
          [{ credential: { keyHash: KH.toUpperCase() } }, 5000000],
          [{ credential: { scriptHash: SH } }, 7000000],
        ]),
      ),
    ).toEqual([
      { key: { credType: 'keyHash', hash: KH }, lovelace: 5000000n },
      { key: { credType: 'scriptHash', hash: SH }, lovelace: 7000000n },
    ]);
  });
  it('keeps an entry without a valid hash as key null', () => {
    expect(treasuryEntries(tw([[{ credential: {} }, 5000000]]))).toEqual([{ key: null, lovelace: 5000000n }]);
    expect(treasuryEntries(tw([[{ credential: { keyHash: 'z'.repeat(56) } }, 1]]))).toEqual([{ key: null, lovelace: 1n }]);
  });
  it('skips non-array items and reads a non-whole amount as 0', () => {
    expect(treasuryEntries(tw(['x', [{ credential: { keyHash: KH } }, '12a']]))).toEqual([
      { key: { credType: 'keyHash', hash: KH }, lovelace: 0n },
    ]);
  });
  it('returns [] for non-treasury and malformed payloads', () => {
    expect(treasuryEntries(null)).toEqual([]);
    expect(treasuryEntries({ tag: 'InfoAction' })).toEqual([]);
    expect(treasuryEntries({ tag: 'TreasuryWithdrawals', contents: 'x' })).toEqual([]);
  });
  it('builds a stable key id', () => {
    expect(recipientKeyId({ credType: 'scriptHash', hash: SH })).toBe(`scriptHash:${SH}`);
  });
});

describe('decodeOnchainChanges', () => {
  it('returns null for empty payload', () => {
    expect(decodeOnchainChanges(null, EP, 'preprod')).toBeNull();
  });

  it('returns null for malformed JSON', () => {
    expect(decodeOnchainChanges('{not json', EP, 'preprod')).toBeNull();
  });

  it('decodes a ParameterChange with old to new', () => {
    const p = JSON.stringify({ tag: 'ParameterChange', contents: [null, { govActionDeposit: 1000000000 }, 'fa'] });
    expect(decodeOnchainChanges(p, EP, 'preprod')).toEqual({
      kind: 'params',
      rows: [{ group: 'Governance', label: 'Governance action deposit', registryKey: 'govActionDeposit', oldValue: '100,000 ₳', newValue: '1,000 ₳' }],
    });
  });

  it('falls back to a humanized label for an unknown param key', () => {
    const p = JSON.stringify({ tag: 'ParameterChange', contents: [null, { someNewParam: 5 }, 'fa'] });
    expect(decodeOnchainChanges(p, EP, 'preprod')).toEqual({
      kind: 'params',
      rows: [{ group: 'Other', label: 'Some new param', registryKey: null, oldValue: null, newValue: '5' }],
    });
  });

  it('decodes a HardForkInitiation with old to new version', () => {
    const p = JSON.stringify({ tag: 'HardForkInitiation', contents: [null, { major: 11, minor: 0 }] });
    expect(decodeOnchainChanges(p, EP, 'preprod')).toEqual({ kind: 'hardfork', fromVersion: '10.0', toVersion: '11.0' });
  });

  it('reads the old version from a logged parameter row, where whole numbers are digit strings', () => {
    const p = JSON.stringify({ tag: 'HardForkInitiation', contents: [null, { major: 10, minor: 0 }] });
    const logged = JSON.stringify({ protocol_major: '9', protocol_minor: '0' });
    expect(decodeOnchainChanges(p, logged, 'preprod')).toEqual({ kind: 'hardfork', fromVersion: '9.0', toVersion: '10.0' });
    expect(decodeOnchainChanges(p, null, 'preprod')).toEqual({ kind: 'hardfork', fromVersion: null, toVersion: '10.0' });
  });

  it('decodes a TreasuryWithdrawals with total', () => {
    const p = JSON.stringify({
      tag: 'TreasuryWithdrawals',
      contents: [
        [[{ network: 'Testnet', credential: { keyHash: '3c79df2221075f32327bbf2aa8ccc22b3d2bc316b076e652eea9b2cd' } }, 5000000]],
        'fa',
      ],
    });
    const r = decodeOnchainChanges(p, EP, 'preprod') as {
      kind: 'treasury';
      rows: { address: string; ada: string }[];
      totalAda: string;
    };
    expect(r.kind).toBe('treasury');
    expect(r.rows[0].ada).toBe('5 ₳');
    expect(r.totalAda).toBe('5 ₳');
    expect(r.rows[0].address.startsWith('stake_test1')).toBe(true);
  });

  it('keeps an unknown recipient row and its amount in the total', () => {
    const p = JSON.stringify(tw([[{ credential: {} }, 5000000], [{ credential: { keyHash: KH } }, 1000000]]));
    const r = decodeOnchainChanges(p, EP, 'preprod') as { kind: 'treasury'; rows: { address: string; key: unknown }[]; totalAda: string };
    expect(r.rows[0]).toMatchObject({ address: '(unknown recipient)', key: null });
    expect(r.rows[1]).toMatchObject({ key: { credType: 'keyHash', hash: KH } });
    expect(r.totalAda).toBe('6 ₳');
  });

  it('does not throw on a 56-character non-hex hash', () => {
    const p = JSON.stringify(tw([[{ credential: { scriptHash: 'z'.repeat(56) } }, 1000000]]));
    expect(() => decodeOnchainChanges(p, EP, 'preprod')).not.toThrow();
  });

  it('decodes an UpdateCommittee threshold and members', () => {
    const p = JSON.stringify({
      tag: 'UpdateCommittee',
      contents: [
        null,
        [],
        { 'scriptHash-615b54137e73f090d2dddb04317bee41624f4013e5cfe4a5efa76d76': 372 },
        { numerator: 2, denominator: 3 },
      ],
    });
    const r = decodeOnchainChanges(p, EP, 'preprod') as {
      kind: 'committee';
      added: { label: string }[];
      threshold: string;
    };
    expect(r.kind).toBe('committee');
    expect(r.threshold).toBe('67%');
    expect(r.added[0].label).toContain('scriptHash');
  });

  it('renders a whole-percent committee threshold without dropping the trailing zero', () => {
    const p = JSON.stringify({ tag: 'UpdateCommittee', contents: [null, [], {}, { numerator: 1, denominator: 2 }] });
    const r = decodeOnchainChanges(p, EP, 'preprod') as { threshold: string };
    expect(r.threshold).toBe('50%');
  });

  it('keeps full cold-key hex and credential type for added and removed members', () => {
    const payload = {
      tag: 'UpdateCommittee',
      contents: [
        null,
        [{ keyHash: 'aa'.repeat(28) }, { scriptHash: 'cc'.repeat(28) }], // removed
        { [`keyHash-${'bb'.repeat(28)}`]: 780 }, // added, term 780
        { numerator: 2, denominator: 3 },
      ],
    };
    const changes = decodeOnchainChanges(JSON.stringify(payload), EP, 'preprod');
    if (changes?.kind !== 'committee') throw new Error('expected committee');
    expect(changes.added[0]).toMatchObject({ credentialType: 'keyHash', coldKeyHex: 'bb'.repeat(28), termEpoch: 780 });
    expect(changes.removed[0]).toMatchObject({ credentialType: 'keyHash', coldKeyHex: 'aa'.repeat(28) });
    expect(changes.removed[1]).toMatchObject({ credentialType: 'scriptHash', coldKeyHex: 'cc'.repeat(28) });
  });

  // Shape confirmed against mainnet Koios (see govActionMetadata.ts): the
  // constitution body sits at contents[1] with the anchor's url and dataHash.
  it('decodes a NewConstitution anchor, its document hash and the guardrails script', () => {
    const p = JSON.stringify({
      tag: 'NewConstitution',
      contents: [
        { txId: '8c653ee5c9800e6d31e79b5a7f7d4400c81d44717ad4db633dc18d4c07e4a4fd', govActionIx: 0 },
        {
          anchor: { url: 'ipfs://bafkreieyuknozbtewyurfqoagvplvykadn6a4u6wglupavdz46bbsnnl6e', dataHash: 'ab'.repeat(32) },
          script: 'fa24fb305126805cf2164c161d852a0e7330cf988f1fe558cf7d4a64',
        },
      ],
    });
    expect(decodeOnchainChanges(p, EP, 'preprod')).toEqual({
      kind: 'constitution',
      anchorUrl: 'ipfs://bafkreieyuknozbtewyurfqoagvplvykadn6a4u6wglupavdz46bbsnnl6e',
      dataHash: 'ab'.repeat(32),
      scriptHash: 'fa24fb305126805cf2164c161d852a0e7330cf988f1fe558cf7d4a64',
    });
  });

  it('reports a missing constitution document hash as null rather than dropping the field', () => {
    const p = JSON.stringify({
      tag: 'NewConstitution',
      contents: [null, { anchor: { url: 'https://example.com/con.json' }, script: null }],
    });
    expect(decodeOnchainChanges(p, EP, 'preprod')).toEqual({
      kind: 'constitution',
      anchorUrl: 'https://example.com/con.json',
      dataHash: null,
      scriptHash: null,
    });
  });

  it('returns a note for InfoAction', () => {
    const p = JSON.stringify({ tag: 'InfoAction' });
    expect(decodeOnchainChanges(p, EP, 'preprod')).toEqual({
      kind: 'note',
      tag: 'InfoAction',
      text: 'Informational action. No on-chain effect, the vote signals opinion only.',
    });
  });
});

describe('parseHardForkVersion', () => {
  it('parses the typed version off the same fixture decodeHardFork uses', () => {
    const payload = { tag: 'HardForkInitiation', contents: [null, { major: 11, minor: 0 }] };
    expect(parseHardForkVersion(payload)).toEqual({ major: 11, minor: 0 });
  });

  it('defaults minor to 0 when absent', () => {
    const payload = { tag: 'HardForkInitiation', contents: [null, { major: 12 }] };
    expect(parseHardForkVersion(payload)).toEqual({ major: 12, minor: 0 });
  });

  it('returns null for a non-hard-fork payload', () => {
    expect(parseHardForkVersion({ tag: 'InfoAction', contents: [] })).toBeNull();
  });

  it('returns null when the version object is missing', () => {
    expect(parseHardForkVersion({ tag: 'HardForkInitiation', contents: [null] })).toBeNull();
  });

  it('returns null for null or non-object input', () => {
    expect(parseHardForkVersion(null)).toBeNull();
    expect(parseHardForkVersion(undefined)).toBeNull();
    expect(parseHardForkVersion('not an object')).toBeNull();
  });
});

const GUARDRAIL = 'fa24fb305126805cf2164c161d852a0e7330cf988f1fe558cf7d4a64';

describe('parseProposalPolicyHash', () => {
  it('reads a ParameterChange policy hash from contents[2], the real preprod shape', () => {
    const payload = {
      tag: 'ParameterChange',
      contents: [
        { txId: '4aa45fe4266c114201733bbc641164b4d3eac51081afeee12ddc92235b58f45c', govActionIx: 0 },
        { minPoolCost: 75000000 },
        GUARDRAIL,
      ],
    };
    expect(parseProposalPolicyHash(payload)).toEqual({ kind: 'hash', hex: GUARDRAIL });
  });

  it('reads a TreasuryWithdrawals policy hash from contents[1], the real preprod shape', () => {
    const payload = {
      tag: 'TreasuryWithdrawals',
      contents: [
        [[{ network: 'Testnet', credential: { keyHash: '60adcde454590dbfe5935f8bc29619fe608d7cdd631580cc78b67763' } }, 1000000]],
        GUARDRAIL,
      ],
    };
    expect(parseProposalPolicyHash(payload)).toEqual({ kind: 'hash', hex: GUARDRAIL });
  });

  it('lowercases an uppercase hash', () => {
    const payload = { tag: 'TreasuryWithdrawals', contents: [[], GUARDRAIL.toUpperCase()] };
    expect(parseProposalPolicyHash(payload)).toEqual({ kind: 'hash', hex: GUARDRAIL });
  });

  it('reads an explicit null as proven absence, for both tags', () => {
    expect(parseProposalPolicyHash({ tag: 'TreasuryWithdrawals', contents: [[], null] })).toEqual({ kind: 'none' });
    expect(parseProposalPolicyHash({ tag: 'ParameterChange', contents: [null, { minPoolCost: 1 }, null] })).toEqual({
      kind: 'none',
    });
  });

  it('treats a missing slot as unreadable, never as absence', () => {
    expect(parseProposalPolicyHash({ tag: 'TreasuryWithdrawals', contents: [[]] })).toEqual({ kind: 'unreadable' });
    expect(parseProposalPolicyHash({ tag: 'ParameterChange', contents: [null, { minPoolCost: 1 }] })).toEqual({
      kind: 'unreadable',
    });
  });

  it('treats the old three-slot treasury shape as unreadable', () => {
    // The fixture this block used to carry put the hash where a treasury
    // withdrawal has no slot, which is how the index bug went unnoticed.
    expect(parseProposalPolicyHash({ tag: 'TreasuryWithdrawals', contents: [[], null, GUARDRAIL] })).toEqual({
      kind: 'unreadable',
    });
  });

  it('treats malformed hex as unreadable', () => {
    for (const bad of ['not-a-hash', 'deadbeef', 'z'.repeat(56), 42, {}]) {
      expect(parseProposalPolicyHash({ tag: 'ParameterChange', contents: [null, null, bad] })).toEqual({
        kind: 'unreadable',
      });
    }
  });

  it('treats an unrelated tag, a missing contents array or a non-object as unreadable', () => {
    expect(parseProposalPolicyHash({ tag: 'HardForkInitiation', contents: [] })).toEqual({ kind: 'unreadable' });
    expect(parseProposalPolicyHash({ tag: 'ParameterChange' })).toEqual({ kind: 'unreadable' });
    expect(parseProposalPolicyHash(null)).toEqual({ kind: 'unreadable' });
    expect(parseProposalPolicyHash(undefined)).toEqual({ kind: 'unreadable' });
  });
});

describe('parseConstitutionScriptHash', () => {
  const anchor = { url: 'ipfs://bafkrei', dataHash: '7c05f74f644daac5be3b432357d133659cc76fff6a46bfb4355bc82c8992fa95' };

  it('reads the script hash next to the anchor', () => {
    const payload = { tag: 'NewConstitution', contents: [null, { anchor, script: GUARDRAIL }] };
    expect(parseConstitutionScriptHash(payload)).toEqual({ kind: 'hash', hex: GUARDRAIL });
  });

  it('reads an omitted script key as proven absence, the shape Koios serves for a constitution without guardrail', () => {
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: [null, { anchor }] })).toEqual({ kind: 'none' });
  });

  it('reads an explicit null script as proven absence', () => {
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: [null, { anchor, script: null }] })).toEqual({
      kind: 'none',
    });
  });

  it('treats a malformed script as unreadable', () => {
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: [null, { anchor, script: 'deadbeef' }] })).toEqual({
      kind: 'unreadable',
    });
  });

  it('treats a body without a usable anchor as unreadable, never as absence', () => {
    const unreadable = { kind: 'unreadable' };
    const shapes = [
      [null, { script: GUARDRAIL }],
      [null, { anchor: null }],
      [null, { anchor: [] }],
      [null, { anchor: {} }],
      [null, { anchor: { url: 'ipfs://x' } }],
      [null, { anchor: { url: 'ipfs://x', dataHash: 'zz' } }],
      [null, { anchor: { url: 42, dataHash: anchor.dataHash } }],
    ];
    for (const contents of shapes) {
      expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents })).toEqual(unreadable);
    }
  });

  it('treats a wrong contents shape as unreadable', () => {
    const unreadable = { kind: 'unreadable' };
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: [{ anchor: [] }] })).toEqual(unreadable);
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: [null, [{ anchor }]] })).toEqual(unreadable);
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: [null, { anchor }, null] })).toEqual(unreadable);
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: ['prev', { anchor }] })).toEqual(unreadable);
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: { 1: { anchor } } })).toEqual(unreadable);
    expect(parseConstitutionScriptHash([{ tag: 'NewConstitution' }])).toEqual(unreadable);
  });

  it('accepts a previous action object in the first slot', () => {
    const prevId = { txId: 'ab'.repeat(32), govActionIx: 0 };
    expect(parseConstitutionScriptHash({ tag: 'NewConstitution', contents: [prevId, { anchor }] })).toEqual({ kind: 'none' });
  });

  it('accepts the UpdateConstitution tag the decoder also accepts', () => {
    expect(parseConstitutionScriptHash({ tag: 'UpdateConstitution', contents: [null, { anchor }] })).toEqual({ kind: 'none' });
  });

  it('treats another tag or a non-object as unreadable', () => {
    expect(parseConstitutionScriptHash({ tag: 'ParameterChange', contents: [] })).toEqual({ kind: 'unreadable' });
    expect(parseConstitutionScriptHash(null)).toEqual({ kind: 'unreadable' });
  });
});

describe('summarizeOnchain', () => {
  it('summarizes treasury as a requested amount', () => {
    const p = JSON.stringify({
      tag: 'TreasuryWithdrawals',
      contents: [[[{ credential: { keyHash: '3c79df2221075f32327bbf2aa8ccc22b3d2bc316b076e652eea9b2cd' } }, 5000000]], 'fa'],
    });
    expect(summarizeOnchain(decodeOnchainChanges(p, EP, 'preprod'))).toEqual({
      prefix: 'Requesting',
      oldValue: null,
      value: '5 ₳',
      tone: 'amount',
    });
  });

  it('summarizes a single param as an old→new change', () => {
    const p = JSON.stringify({ tag: 'ParameterChange', contents: [null, { minPoolCost: 170000000 }, 'fa'] });
    const s = summarizeOnchain(decodeOnchainChanges(p, EP, 'preprod'));
    expect(s?.tone).toBe('change');
    expect(s?.prefix).toBe('Minimum pool cost');
    expect(s?.value).toBe('170 ₳');
  });

  it('counts multiple params instead of listing them', () => {
    const p = JSON.stringify({ tag: 'ParameterChange', contents: [null, { minPoolCost: 1, dRepDeposit: 2 }, 'fa'] });
    expect(summarizeOnchain(decodeOnchainChanges(p, EP, 'preprod'))).toEqual({
      prefix: null,
      oldValue: null,
      value: '2 parameters changed',
      tone: 'plain',
    });
  });

  it('summarizes a hard fork as a protocol version change', () => {
    const p = JSON.stringify({ tag: 'HardForkInitiation', contents: [null, { major: 11, minor: 0 }] });
    const s = summarizeOnchain(decodeOnchainChanges(p, EP, 'preprod'));
    expect(s).toMatchObject({ prefix: 'Protocol', value: '11.0', tone: 'change' });
  });

  it('shows a line for no-confidence but not for an info action', () => {
    const nc = JSON.stringify({ tag: 'NoConfidence' });
    expect(summarizeOnchain(decodeOnchainChanges(nc, EP, 'preprod'))).toMatchObject({ value: 'No-confidence motion' });
    const info = JSON.stringify({ tag: 'InfoAction' });
    expect(summarizeOnchain(decodeOnchainChanges(info, EP, 'preprod'))).toBeNull();
  });
});

describe('parameterChangeScope', () => {
  const pc = (map: Record<string, unknown>) =>
    JSON.stringify({ tag: 'ParameterChange', contents: [null, map, 'fa'] });

  it('ignores payload keys that name Object prototype members', () => {
    expect(parameterChangeScope(pc({ constructor: 1, toString: 2 }))).toEqual({ groups: [], touchesSecurity: false });
  });

  it('classifies a governance-only change with no security parameter', () => {
    expect(parameterChangeScope(pc({ committeeMinSize: 5 }))).toEqual({
      groups: ['governance'],
      touchesSecurity: false,
    });
  });

  it('flags a security-relevant change with its DRep group', () => {
    // minFeeA is economic for DReps and security-relevant for SPOs.
    expect(parameterChangeScope(pc({ minFeeA: 50 }))).toEqual({
      groups: ['economic'],
      touchesSecurity: true,
    });
  });

  it('treats govActionDeposit as governance group and security-relevant', () => {
    expect(parameterChangeScope(pc({ govActionDeposit: 100_000_000_000 }))).toEqual({
      groups: ['governance'],
      touchesSecurity: true,
    });
  });

  it('counts the execution unit and collateral input limits toward the network group', () => {
    // CIP-1694 lists all three in the network group, only the block limit is security-relevant.
    const units = { memory: 16_500_000, steps: 10_000_000_000 };
    expect(parameterChangeScope(pc({ maxTxExecutionUnits: units }))).toEqual({ groups: ['network'], touchesSecurity: false });
    expect(parameterChangeScope(pc({ maxBlockExecutionUnits: units }))).toEqual({ groups: ['network'], touchesSecurity: true });
    expect(parameterChangeScope(pc({ maxCollateralInputs: 3 }))).toEqual({ groups: ['network'], touchesSecurity: false });
  });

  it('collects every touched group; security is true if any parameter qualifies', () => {
    const s = parameterChangeScope(pc({ committeeMinSize: 5, maxTxSize: 16384 }))!;
    expect([...s.groups].sort()).toEqual(['governance', 'network']);
    expect(s.touchesSecurity).toBe(true); // maxTxSize is security-relevant
  });

  it('returns null for a missing, malformed, or non-parameter-change payload', () => {
    expect(parameterChangeScope(null)).toBeNull();
    expect(parameterChangeScope('{bad')).toBeNull();
    expect(parameterChangeScope(JSON.stringify({ tag: 'HardForkInitiation', contents: [] }))).toBeNull();
  });
});

const treasuryPayload = {
  tag: 'TreasuryWithdrawals',
  contents: [
    [
      [{ credential: { keyHash: 'a'.repeat(56) } }, 50_000_000_000_000],
      [{ credential: { keyHash: 'b'.repeat(56) } }, '25000000000000'],
    ],
  ],
};

describe('treasuryTotalLovelace', () => {
  it('sums number and string lovelace amounts', () => {
    expect(treasuryTotalLovelace(treasuryPayload)).toBe(75_000_000_000_000n);
  });

  it('keeps a string amount above 2^53 exact', () => {
    const payload = {
      tag: 'TreasuryWithdrawals',
      contents: [[[{ network: 'Mainnet', credential: { keyHash: 'ab'.repeat(28) } }, '9007199254740993']], null],
    };
    expect(treasuryTotalLovelace(payload)).toBe(9_007_199_254_740_993n);
  });

  it('counts an unreadable amount as 0', () => {
    const payload = { tag: 'TreasuryWithdrawals', contents: [[[{}, '12a'], [{}, null]], null] };
    expect(treasuryTotalLovelace(payload)).toBe(0n);
  });

  it('keeps an entry without a hash in the total', () => {
    expect(treasuryTotalLovelace(tw([[{ credential: {} }, 5000000]]))).toBe(5000000n);
  });

  it('returns 0n for a non-treasury payload', () => {
    expect(treasuryTotalLovelace({ tag: 'InfoAction', contents: [] })).toBe(0n);
    expect(treasuryTotalLovelace(null)).toBe(0n);
    expect(treasuryTotalLovelace({})).toBe(0n);
  });
});

describe('lineagePredecessor', () => {
  const payload = (contents: unknown) => JSON.stringify({ tag: 'ParameterChange', contents });

  it('reads the predecessor pointer of a lineage-tracked action', () => {
    expect(lineagePredecessor(payload([{ txId: 'abc', govActionIx: 0 }, { committeeMinSize: 5 }]))).toBe('abc#0');
  });

  it('is null for the first action of a lineage, which names no predecessor', () => {
    expect(lineagePredecessor(payload([null, { major: 10 }]))).toBeNull();
  });

  it('is null for a type whose first payload element is not a pointer', () => {
    // Treasury withdrawals put the withdrawal list first, info actions carry
    // no contents at all.
    expect(lineagePredecessor(payload([[['addr', 1000]], 'hash']))).toBeNull();
    expect(lineagePredecessor(JSON.stringify({ tag: 'InfoAction' }))).toBeNull();
  });

  it('is null for absent or malformed payloads instead of throwing', () => {
    expect(lineagePredecessor(null)).toBeNull();
    expect(lineagePredecessor('not json')).toBeNull();
    expect(lineagePredecessor(payload([{ txId: 'abc' }]))).toBeNull();
  });
});

describe('lineagePredecessorTxIds', () => {
  const payload = (txId: string) => JSON.stringify({ tag: 'ParameterChange', contents: [{ txId, govActionIx: 0 }, {}] });

  it('collects the distinct predecessor transaction ids', () => {
    expect(lineagePredecessorTxIds([payload('a'), payload('b'), payload('a')])).toEqual(['a', 'b']);
  });

  it('skips payloads that name no predecessor', () => {
    expect(lineagePredecessorTxIds([null, 'not json', JSON.stringify({ tag: 'InfoAction' })])).toEqual([]);
  });
});
describe('ParameterChange display of the staking parameters', () => {
  const decode = (map: Record<string, unknown>, ep: Record<string, unknown> = {}) =>
    decodeOnchainChanges(
      JSON.stringify({ tag: 'ParameterChange', contents: [null, map, null] }),
      JSON.stringify(ep),
      'mainnet',
    );

  it('groups k and a0 as technical with their old values', () => {
    const view = decode(
      { stakePoolTargetNum: 600, poolPledgeInfluence: 0.35 },
      { optimal_pool_count: 500, influence: 0.3 },
    );
    expect(view).toEqual({
      kind: 'params',
      rows: [
        { group: 'Technical', label: 'Target number of pools (k)', registryKey: 'stakePoolTargetNum', oldValue: '500', newValue: '600' },
        { group: 'Technical', label: 'Pledge influence (a0)', registryKey: 'poolPledgeInfluence', oldValue: '0.3', newValue: '0.35' },
      ],
    });
  });

  it('never hides a small change in rho or minPoolCost', () => {
    const view = decode(
      { monetaryExpansion: 0.003001, minPoolCost: 170000001 },
      { monetary_expand_rate: 0.003, min_pool_cost: '170000000' },
    );
    expect(view).toMatchObject({
      rows: [
        { label: 'Monetary expansion (rho)', oldValue: '0.3%', newValue: '0.3001%' },
        { label: 'Minimum pool cost', oldValue: '170 ₳', newValue: '170.000001 ₳' },
      ],
    });
  });

  it('groups an integer given as a numeric string, as the preview passes it', () => {
    const view = decode({ stakePoolTargetNum: '2000' }, { optimal_pool_count: 500 });
    expect(view).toMatchObject({ rows: [{ oldValue: '500', newValue: '2,000' }] });
  });

  it('reads a rational given as numerator and denominator', () => {
    const view = decode({ treasuryCut: { numerator: 1, denominator: 4 } });
    expect(view).toMatchObject({ rows: [{ label: 'Treasury cut (tau)', newValue: '25%' }] });
  });

  it('never throws on a rational with a fractional numerator', () => {
    const v = { numerator: 1.5, denominator: 2 };
    expect(() => decode({ treasuryCut: v })).not.toThrow();
    expect(decode({ treasuryCut: v })).toMatchObject({ rows: [{ label: 'Treasury cut (tau)', newValue: String(v) }] });
  });

  it('counts k and a0 toward the technical group', () => {
    expect(
      parameterChangeScope(JSON.stringify({ tag: 'ParameterChange', contents: [null, { stakePoolTargetNum: 600 }, null] })),
    ).toEqual({ groups: ['technical'], touchesSecurity: false });
  });
});
