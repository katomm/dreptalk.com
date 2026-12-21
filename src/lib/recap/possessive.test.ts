import { describe, expect, it } from 'vitest';
import { possessive } from './possessive.js';

describe('possessive', () => {
  it("adds 's to a name that does not end in s", () => {
    expect(possessive('YUTA')).toBe("YUTA's");
    expect(possessive('Yoroi W₳llet')).toBe("Yoroi W₳llet's");
  });

  it('adds only the apostrophe to a name ending in s', () => {
    expect(possessive('Krypto Labs')).toBe("Krypto Labs'");
    expect(possessive('TriangleForces')).toBe("TriangleForces'");
    expect(possessive('ADAS')).toBe("ADAS'");
  });
});
