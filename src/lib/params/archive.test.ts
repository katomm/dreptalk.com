import { describe, expect, test } from 'vitest';
import mainnetLogKeys from './__fixtures__/mainnetLogKeys.json';
import {
  ARCHIVE,
  ARCHIVE_INDEX_PATH,
  archiveByLedgerKey,
  archiveBySlug,
  archivePath,
  archivePaths,
  archivePredecessor,
  archiveSuccessor,
  SECURITY_GROUP,
} from './archive.js';
import { PARAM_REGISTRY } from '../governance/onchain.js';
import { payloadKoiosFields } from '../governance/paramLog.js';

describe('ARCHIVE', () => {
  test('every logged mainnet field belongs to exactly one entry', () => {
    for (const f of mainnetLogKeys) expect(ARCHIVE.filter((e) => e.koiosFields.includes(f))).toHaveLength(1);
  });

  test('33 entries, unique slugs, slugs are kebab case', () => {
    expect(ARCHIVE).toHaveLength(33);
    expect(new Set(ARCHIVE.map((e) => e.slug)).size).toBe(33);
    for (const e of ARCHIVE) expect(e.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  test('scalar fields follow PARAM_REGISTRY and composite fields follow payloadKoiosFields', () => {
    for (const e of ARCHIVE) {
      if (Object.hasOwn(PARAM_REGISTRY, e.ledgerKey)) expect([...e.koiosFields].sort()).toEqual(payloadKoiosFields(e.ledgerKey).sort());
    }
  });

  test('every current registry key has an archive entry', () => {
    for (const key of Object.keys(PARAM_REGISTRY)) expect(ARCHIVE.some((e) => e.ledgerKey === key)).toBe(true);
  });

  test('groups follow PARAM_REGISTRY', () => {
    for (const e of ARCHIVE) if (Object.hasOwn(PARAM_REGISTRY, e.ledgerKey)) expect(e.group).toBe(PARAM_REGISTRY[e.ledgerKey].group);
    expect(archiveBySlug('max-collateral-inputs')!.group).toBe('Network');
    expect(archiveBySlug('protocol-version')!.group).toBe('Protocol');
    expect(archiveBySlug('decentralisation-param')!.group).toBe('Technical');
    expect(archiveBySlug('min-utxo-value')!.group).toBe('Economic');
  });

  test('retired entries', () => {
    expect(archiveBySlug('min-utxo-value')!.retiredSinceMajor).toBe(5);
    expect(archiveBySlug('decentralisation-param')!.retiredSinceMajor).toBe(7);
    expect(archiveBySlug('protocol-version')!.retiredSinceMajor).toBeNull();
    expect(ARCHIVE.filter((e) => e.retiredSinceMajor !== null)).toHaveLength(2);
  });

  test('constitution names where the constitution uses another name', () => {
    expect(archiveBySlug('gov-action-deposit')!.constitutionName).toBe('govDeposit');
    expect(archiveBySlug('min-fee-ref-script-cost-per-byte')!.constitutionName).toBe('minFeeRefScriptCoinsPerByte');
    expect(ARCHIVE.filter((e) => e.constitutionName !== null)).toHaveLength(2);
  });

  test('lookups by slug and by ledger key', () => {
    expect(archiveBySlug('tx-fee-fixed')!.ledgerKey).toBe('txFeeFixed');
    expect(archiveBySlug('nope')).toBeNull();
    expect(archiveByLedgerKey('utxoCostPerByte')!.slug).toBe('utxo-cost-per-byte');
    expect(archiveByLedgerKey('coinsPerUTxOByte')).toBeNull();
    expect(archiveByLedgerKey('nope')).toBeNull();
  });

  test('paths: the overview first, then one page per entry', () => {
    expect(ARCHIVE_INDEX_PATH).toBe('/protocol-parameters/');
    expect(archivePath('tx-fee-per-byte')).toBe('/protocol-parameters/tx-fee-per-byte/');
    const paths = archivePaths();
    expect(paths).toHaveLength(34);
    expect(paths[0]).toBe('/protocol-parameters/');
    for (const e of ARCHIVE) expect(paths).toContain(`/protocol-parameters/${e.slug}/`);
  });

  test('forYou templates follow the writing rules', () => {
    for (const e of ARCHIVE) {
      expect(e.forYou.trim().length).toBeGreaterThan(0);
      expect(e.forYou).toMatch(/\.$/);
      expect(e.forYou).not.toMatch(/[;\u2013\u2014\u2015]|ADA/);
      expect(e.roles.length).toBeGreaterThan(0);
    }
  });
});

describe('SECURITY_GROUP', () => {
  test('names ten archive parameters that are in use', () => {
    expect([...SECURITY_GROUP].sort()).toEqual([
      'govActionDeposit',
      'maxBlockBodySize',
      'maxBlockExecutionUnits',
      'maxBlockHeaderSize',
      'maxTxSize',
      'maxValueSize',
      'minFeeRefScriptCostPerByte',
      'txFeeFixed',
      'txFeePerByte',
      'utxoCostPerByte',
    ]);
    for (const key of SECURITY_GROUP) {
      const e = ARCHIVE.find((x) => x.ledgerKey === key);
      expect(e, key).toBeDefined();
      expect(e?.retiredSinceMajor, key).toBeNull();
    }
    expect(SECURITY_GROUP.has('monetaryExpansion')).toBe(false);
  });
});

describe('successors', () => {
  test('a successor is a current entry and a retired entry names it', () => {
    for (const e of ARCHIVE.filter((x) => x.successorSlug !== null)) {
      const next = archiveSuccessor(e);
      expect(e.retiredSinceMajor, e.slug).not.toBeNull();
      expect(next?.retiredSinceMajor, e.slug).toBeNull();
      expect(e.successorNote, e.slug).not.toBeNull();
      expect(archivePredecessor(next!)).toBe(e);
    }
    expect(archivePredecessor(archiveBySlug('utxo-cost-per-byte')!)?.slug).toBe('min-utxo-value');
    expect(archivePredecessor(archiveBySlug('tx-fee-per-byte')!)).toBeNull();
  });
});
