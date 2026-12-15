import { describe, it, expect } from 'vitest';
import { blake2b256 } from '../crypto/blake.js';
import { bytesToHex } from '../crypto/hex.js';
import { buildCcRationale, CC_SUMMARY_MAX } from './ccRationale.js';
import { internalVoteFromDoc } from './ccInternalVote.js';

const base = { summary: 'Within the treasury guardrails.', rationaleStatement: 'The withdrawal stays under the **Net Change Limit**.' };

describe('buildCcRationale', () => {
  it('builds a CIP-136 document whose hash covers its exact bytes', () => {
    const r = buildCcRationale(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const doc = JSON.parse(r.body);
    expect(doc.hashAlgorithm).toBe('blake2b-256');
    expect(doc['@context'].body['@id']).toBe('CIP136:body');
    expect(doc.body).toEqual(base);
    expect(r.hash).toBe(bytesToHex(blake2b256(new TextEncoder().encode(r.body))));
  });

  it('is deterministic for the same input', () => {
    expect(buildCcRationale(base)).toEqual(buildCcRationale({ ...base }));
  });

  it('keeps optional sections, references and the internal vote, leaves empty ones out', () => {
    const r = buildCcRationale({
      ...base,
      precedentDiscussion: '',
      conclusion: 'Constitutional.',
      internalVote: { constitutional: 3, unconstitutional: 1 },
      references: [{ type: 'RelevantArticles', label: 'TREASURY-01a', uri: 'https://dreptalk.com/constitution/#treasury-01a' }],
    });
    if (!r.ok) throw new Error(r.error);
    const body = JSON.parse(r.body).body;
    expect(Object.keys(body)).toEqual(['summary', 'rationaleStatement', 'conclusion', 'internalVote', 'references']);
    expect(body.references[0]).toEqual({ '@type': 'RelevantArticles', label: 'TREASURY-01a', uri: 'https://dreptalk.com/constitution/#treasury-01a' });
    // The reader DRepTalk already uses for committee rationales understands it.
    expect(internalVoteFromDoc(JSON.parse(r.body))).toMatchObject({ constitutional: 3, unconstitutional: 1 });
  });

  it('requires the two compulsory fields and the summary limit', () => {
    expect(buildCcRationale({ ...base, summary: ' ' })).toEqual({ ok: false, error: 'A summary is required.' });
    expect(buildCcRationale({ ...base, rationaleStatement: '' })).toEqual({ ok: false, error: 'A rationale statement is required.' });
    expect(buildCcRationale({ ...base, summary: 'x'.repeat(CC_SUMMARY_MAX + 1) }).ok).toBe(false);
    expect(buildCcRationale({ ...base, summary: 'x'.repeat(CC_SUMMARY_MAX) }).ok).toBe(true);
  });

  it('names the seat as author when a name is given', () => {
    const r = buildCcRationale({ ...base, authorName: 'Example Seat' });
    if (!r.ok) throw new Error(r.error);
    expect(JSON.parse(r.body).authors).toEqual([{ name: 'Example Seat' }]);
    const without = buildCcRationale(base);
    if (!without.ok) throw new Error(without.error);
    expect(JSON.parse(without.body)).not.toHaveProperty('authors');
  });

  it('refuses an over long statement instead of cutting it', () => {
    expect(buildCcRationale({ ...base, rationaleStatement: 'x'.repeat(60001) })).toMatchObject({ ok: false });
  });

  it('rejects bad counts and links', () => {
    expect(buildCcRationale({ ...base, internalVote: { abstain: -1 } }).ok).toBe(false);
    expect(buildCcRationale({ ...base, internalVote: { abstain: 1.5 } }).ok).toBe(false);
    expect(buildCcRationale({ ...base, references: [{ type: 'Other', label: 'x', uri: 'javascript:alert(1)' }] }).ok).toBe(false);
    expect(buildCcRationale({ ...base, references: [{ type: 'Other', label: '', uri: 'https://a.b' }] }).ok).toBe(false);
  });
});
