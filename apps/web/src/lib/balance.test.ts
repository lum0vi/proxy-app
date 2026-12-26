import { describe, expect, it } from 'vitest';
import { rubPrice, selectedUsd, usdFromRub } from './balance';

describe('USD balance selection', () => {
  const limits = { min: '1.00', max: '100.00', default: '10.00', step: '0.01', currency: 'USD' as const };
  it('keeps cents after login and falls back for unsupported amounts', () => {
    expect(selectedUsd('12.34', limits)).toBe('12.34');
    expect(selectedUsd('100', limits)).toBe('100.00');
    for (const value of ['0.99', '100.01', '10.123', '1e1', null]) expect(selectedUsd(value, limits)).toBe('10.00');
  });
  it('converts rubles to the nearest cent and keeps the invoice consistent', () => {
    expect(usdFromRub('875', '87.50000000')).toBe(10);
    expect(usdFromRub('1000', '90')).toBe(11.11);
    expect(rubPrice('11.11', '90')).toBe(999.90);
    expect(usdFromRub('80.40', '80')).toBe(1.01);
    expect(usdFromRub('80.40', '80.00000001')).toBe(1);
    expect(usdFromRub('87.50', '87.49500000')).toBe(1);
  });
  it('matches half-up invoice rounding for fractional rates', () => {
    expect(rubPrice('10.00', '87.00000000')).toBe(870);
    expect(rubPrice('1.01', '87.50000000')).toBe(88.38);
    expect(rubPrice('1.01', '87.49999999')).toBe(88.37);
  });
});
