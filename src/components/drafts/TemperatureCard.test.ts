import { describe, it, expect } from 'vitest';
import { answerError } from './TemperatureCard.js';

describe('answerError', () => {
  it('names the reason for every refusal the server gives', () => {
    expect(answerError(429, 'rate_limited')).toContain('Too many changes');
    expect(answerError(409, 'closed')).toContain('answers are closed');
    expect(answerError(403, 'drep inactive')).toContain('no longer active');
    expect(answerError(403, 'no governance role')).toContain('Only DReps, SPOs and committee members');
    expect(answerError(403, 'own draft')).toContain('your draft');
    expect(answerError(401, 'unauthorized')).toContain('sign in again');
  });

  it('falls back to a retry hint for anything else', () => {
    expect(answerError(500, 'internal error')).toBe('Your answer could not be saved. Please try again.');
    expect(answerError(502, undefined)).toBe('Your answer could not be saved. Please try again.');
  });

  it('keeps every message free of dashes and semicolons', () => {
    for (const [s, c] of [[429, 'rate_limited'], [409, 'closed'], [403, 'drep inactive'], [403, 'no governance role'], [403, 'own draft'], [401, undefined], [500, undefined]] as const) {
      expect(answerError(s, c)).not.toMatch(/[–—;]/);
    }
  });
});
