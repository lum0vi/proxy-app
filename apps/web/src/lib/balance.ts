export interface BalanceBounds { min: string; max: string; default: string; step: string }
export function rubCents(value: string): number | null {
  if (!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace(',', '.').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
export function validBalance(value: string, bounds: BalanceBounds): boolean {
  const cents = rubCents(value);
  const minimum = rubCents(bounds.min), maximum = rubCents(bounds.max);
  return cents !== null && minimum !== null && maximum !== null && cents >= minimum && cents <= maximum;
}
export function normalizedBalance(value: string): string {
  const cents = rubCents(value);
  return cents === null ? '' : `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}
export function initialBalance(value: string | null, bounds: BalanceBounds) {
  return value !== null && validBalance(value, bounds) ? normalizedBalance(value) : bounds.default;
}
