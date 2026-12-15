import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractAddendumBody } from './extract.js';
import { decodeGovActionId } from './govActionId.js';

const DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(DIR, '__fixtures__/update.jsonld'), 'utf8')) as {
  hashAlgorithm: string;
  body: Record<string, unknown>;
};
const target = decodeGovActionId(FIXTURE.body.governanceActionId as string)!;

const codes = (doc: unknown) => extractAddendumBody(doc, target).extractWarnings.map((w) => w.code);

describe('extractAddendumBody schema checks', () => {
  it('accepts the CIP-0185 example document', () => {
    expect(codes(FIXTURE)).not.toContain('invalid-document');
  });

  it('flags a wrong hashAlgorithm, a string sequenceNumber and a missing updateContext', () => {
    expect(codes({ ...FIXTURE, hashAlgorithm: 'sha256' })).toContain('invalid-document');
    expect(codes({ ...FIXTURE, body: { ...FIXTURE.body, sequenceNumber: '1' } })).toContain('invalid-document');
    const { updateContext: _omit, ...noContext } = FIXTURE.body;
    expect(codes({ ...FIXTURE, body: noContext })).toContain('invalid-document');
  });
});
