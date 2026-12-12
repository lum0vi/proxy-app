import { describe, expect, it } from 'vitest';
import { initialBalance, normalizedBalance, rubCents, validBalance } from './balance';
const bounds = { min: '100.00', max: '100000.00', default: '1000.00', step: '0.01' };
describe('custom RUB balance input', () => {
  it('keeps kopecks exact and supports Russian decimal commas', () => {
    expect(rubCents('1234,56')).toBe(123456);
    expect(normalizedBalance('1234,5')).toBe('1234.50');
    expect(normalizedBalance('0.29')).toBe('0.29');
  });
  it.each(['', '-100', '99.99', '100000.01', '1e3', 'Infinity', '100.001', '100rub'])('rejects invalid/out-of-bounds amount %s', value => {
    expect(validBalance(value, bounds)).toBe(false);
  });
  it('preserves a valid landing-page selection and rejects an invalid deep link', () => {
    expect(initialBalance('1234.56', bounds)).toBe('1234.56');
    expect(initialBalance('-100', bounds)).toBe(bounds.default);
    expect(initialBalance(null, bounds)).toBe(bounds.default);
    expect(validBalance('100000', bounds)).toBe(true);
  });
  it('compares fractional bounds in integer kopecks without binary floating-point drift', () => {
    const narrow = { min: '1.13', max: '1.14', default: '1.13', step: '0.01' };
    expect(validBalance('1.13', narrow)).toBe(true);
    expect(validBalance('1.14', narrow)).toBe(true);
    expect(validBalance('1.15', narrow)).toBe(false);
  });
});
