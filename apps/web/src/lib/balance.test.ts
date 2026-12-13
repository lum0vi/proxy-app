import { describe, expect, it } from 'vitest';
import { rubPrice, selectedUsd } from './balance';

describe('USD balance selection', () => {
  const limits = { min: '1.00', max: '100.00', default: '10.00', step: '0.01', currency: 'USD' as const };
  it('keeps cents after login and falls back for unsupported amounts', () => {
    expect(selectedUsd('12.34', limits)).toBe('12.34');
    expect(selectedUsd('100', limits)).toBe('100.00');
    for (const value of ['0.99', '100.01', '10.123', '1e1', null]) expect(selectedUsd(value, limits)).toBe('10.00');
  });
  it('matches half-up invoice rounding for fractional rates', () => {
    expect(rubPrice('10.00', '87.00000000')).toBe(870);
    expect(rubPrice('1.01', '87.50000000')).toBe(88.38);
    expect(rubPrice('1.01', '87.49999999')).toBe(88.37);
  });
});
