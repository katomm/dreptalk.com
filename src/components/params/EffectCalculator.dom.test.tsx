// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { maxPool, pot } from '@/lib/governance/paramImpact.js';
import EffectCalculator from './EffectCalculator';

afterEach(cleanup);

const result = () => screen.getByTestId('calc-result').textContent ?? '';

describe('EffectCalculator', () => {
  it('updates the minimum ada sentence when another example output is picked', () => {
    render(<EffectCalculator kind="minUtxo" rate={4310} />);
    // (160 + 71 bytes) x 4,310 lovelace.
    expect(result()).toContain('0.99561 ada');
    fireEvent.click(screen.getByLabelText('10 tokens, 1 policy'));
    // (160 + 224 bytes) x 4,310 lovelace.
    expect(result()).toContain('1.65504 ada');
    expect(result()).toContain('An output with 10 tokens under 1 policy (224 bytes)');
    fireEvent.click(screen.getByLabelText('With 1 token'));
    expect(result()).toContain('An output with 1 token (116 bytes)');
    expect(result()).not.toMatch(/with with/i);
  });

  it('updates the fee when the size slider moves', () => {
    render(<EffectCalculator kind="fee" a={44} b={155381} />);
    // 44 x 300 + 155,381 lovelace.
    expect(result()).toContain('0.168581 ada');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '1000' } });
    expect(result()).toContain('0.199381 ada');
  });

  it('marks every result as an estimate and lists its assumptions', () => {
    render(<EffectCalculator kind="refScript" costPerByte={15} />);
    expect(screen.getByText(/estimate/i)).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Assumptions' }).children.length).toBeGreaterThan(0);
    // 10,000 bytes at 15 lovelace, all in the first tier.
    expect(result()).toContain('0.15 ada');
  });

  it('caps the reward at the saturation point', () => {
    const props = { reservesAda: 6.5e9, supplyAda: 38e9, k: 500, a0: 0.3, rho: 0.003, tau: 0.2 } as const;
    render(<EffectCalculator kind="reward" {...props} />);
    const at = (value: string) => {
      fireEvent.change(screen.getByRole('slider'), { target: { value } });
      return Number((/about ([\d,.]+) ada a year/.exec(result())?.[1] ?? '').replaceAll(',', ''));
    };
    // At 200,000,000 ada the reward equals the reward at the saturation point (supply / k).
    const point = props.supplyAda / props.k;
    const atPoint = maxPool(point, 0, props.k, props.a0, props.supplyAda) * pot(props, props) * 73;
    const top = at('1000');
    expect(top).toBeCloseTo(atPoint, 0);
    expect(at('990')).toBe(top);
    expect(result()).toContain('saturation');
  });

  it('writes the reward assumptions as percentages', () => {
    render(<EffectCalculator kind="reward" reservesAda={6.5e9} supplyAda={38e9} k={500} a0={0.3} rho={0.003} tau={0.2} />);
    const text = screen.getByRole('list').textContent ?? '';
    expect(text).toContain('0.3% of the reserves per epoch');
    expect(text).toContain('The treasury takes 20% of this');
  });

  it('keeps a single step of a logarithmic slider', () => {
    render(<EffectCalculator kind="saturation" supplyAda={38e9} k={500} />);
    const slider = screen.getByRole('slider') as HTMLInputElement;
    const start = Number(slider.value);
    fireEvent.change(slider, { target: { value: String(start + 1) } });
    expect(Number(slider.value)).toBe(start + 1);
  });

  it('shows the pledge bonus for the example pool', () => {
    render(<EffectCalculator kind="pledge" supplyAda={38e9} k={500} a0={0.3} rho={0.003} tau={0.2} />);
    expect(result()).toMatch(/10,000,000 ada/);
    expect(result()).toMatch(/%/);
  });
});
