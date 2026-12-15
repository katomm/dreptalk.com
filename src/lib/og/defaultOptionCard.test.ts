import { describe, it, expect } from 'vitest';
import { defaultOptionCardHtml } from './templates.js';
import { DEFAULT_OPTIONS } from '../dreps/defaultOptions.js';

describe('defaultOptionCardHtml', () => {
  it('shows the option name, its effect and the figures', () => {
    const html = defaultOptionCardHtml({
      name: DEFAULT_OPTIONS.abstain.name,
      effect: DEFAULT_OPTIONS.abstain.effect,
      stats: [{ value: '1.4B ₳', label: 'voting power' }, { value: '4,123', label: 'delegators' }],
    });
    expect(html).toContain('Always abstain');
    expect(html).toContain('Default option');
    expect(html).toContain('4,123');
    expect(html).not.toMatch(/[–—]/);
  });
});
