// Every internal dimension in this app is stored in MILLIMETRES.
// Inches exist only at the edges: the number fields the user types into,
// and the labels drawn on the print template.

export const MM_PER_IN = 25.4;

export const inToMm = (i) => i * MM_PER_IN;
export const mmToIn = (mm) => mm / MM_PER_IN;

/** Millimetres -> pixels at a given DPI. This is the only place that conversion lives. */
export const mmToPx = (mm, dpi) => (mm / MM_PER_IN) * dpi;
export const pxToMm = (px, dpi) => (px / dpi) * MM_PER_IN;

/** Convert a stored mm value into whatever unit the UI is currently showing. */
export const fromMm = (mm, unit) => (unit === 'in' ? mmToIn(mm) : mm);
/** Convert a value the user typed (in the current UI unit) back to mm. */
export const toMm = (v, unit) => (unit === 'in' ? inToMm(v) : v);

/** Trim trailing zeros so "152.40" reads as "152.4" and "6.00" as "6". */
export function trim(n, decimals = 2) {
  if (!Number.isFinite(n)) return '0';
  return parseFloat(n.toFixed(decimals)).toString();
}

/** A dimension formatted for display, e.g. "152.4 mm" or "6 in". */
export function formatLen(mm, unit) {
  return unit === 'in' ? `${trim(mmToIn(mm), 3)} in` : `${trim(mm, 1)} mm`;
}

/** "152.4 × 101.6 mm" — used on template panel labels. */
export function formatSize(wMm, hMm, unit) {
  return unit === 'in'
    ? `${trim(mmToIn(wMm), 3)} × ${trim(mmToIn(hMm), 3)} in`
    : `${trim(wMm, 1)} × ${trim(hMm, 1)} mm`;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
