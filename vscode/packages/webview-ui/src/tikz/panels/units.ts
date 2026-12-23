/** Points per unit, TeX points as the engine counts them. */
export const UNIT_PT: Readonly<Record<string, number>> = {
  pt: 1,
  bp: 72.27 / 72,
  mm: 72.27 / 25.4,
  cm: 72.27 / 2.54,
  in: 72.27,
};

export interface Quantity {
  value: number;
  unit: string;
}

/** Reads `2cm`, `-1.5 mm` or `3`, which takes `fallback` as its unit. Undefined for anything else. */
export function parseQuantity(text: string, fallback: string): Quantity | undefined {
  const match = /^\s*([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*([a-z]*)\s*$/i.exec(text);
  if (!match) return undefined;
  const value = Number(match[1]!.replace(',', '.'));
  if (!Number.isFinite(value)) return undefined;
  return { value, unit: match[2]!.toLowerCase() || fallback };
}

/**
 * The number typed into a field whose own unit is `unit`: lengths are converted, so `1cm` in a field of points gives
 * 28.45. A unit that does not fit the field gives undefined.
 */
export function toFieldUnit(text: string, unit: string): number | undefined {
  const quantity = parseQuantity(text, unit);
  if (!quantity) return undefined;
  if (quantity.unit === unit) return quantity.value;
  const from = UNIT_PT[quantity.unit];
  const to = UNIT_PT[unit];
  return from === undefined || to === undefined ? undefined : (quantity.value * from) / to;
}

/** At most `digits` decimals, without trailing zeros. */
export function formatNumber(value: number, digits = 2): string {
  const rounded = Number(value.toFixed(digits));
  return String(Object.is(rounded, -0) ? 0 : rounded);
}
