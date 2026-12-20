// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Avatar } from './motionParts.js';

afterEach(cleanup);

describe('recap avatar', () => {
  it('falls back to the initial when the picture fails to load', () => {
    const { container } = render(<Avatar name="yuta" url="/api/avatar/missing" size="lg" />);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    fireEvent.error(img as HTMLImageElement);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.recap-avatar--initial')?.textContent).toBe('Y');
  });

  it('shows the initial when there is no picture', () => {
    const { container } = render(<Avatar name="Peter" url={null} size="sm" />);
    expect(container.querySelector('.recap-avatar--initial')?.textContent).toBe('P');
  });
});
