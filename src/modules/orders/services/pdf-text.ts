/** Characters above 0xff that the PDF's built-in fonts can draw. */
const EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const REPLACE: Record<string, string> = {
  '≥': '>=',
  '≤': '<=',
  '≠': '!=',
  '≈': '~',
  '−': '-',
  '‐': '-',
  '‑': '-',
  '→': '->',
  '←': '<-',
  '↑': 'up',
  '↓': 'down',
  '′': "'",
  '″': '"',
  Ω: 'ohm',
  '\u2126': 'ohm',
  '\u03bc': 'µ',
  α: 'alpha',
  β: 'beta',
  γ: 'gamma',
  δ: 'delta',
  Δ: 'delta',
  σ: 'sigma',
  Ł: 'L',
  ł: 'l',
  Đ: 'D',
  đ: 'd',
  ı: 'i',
};
const canDraw = (c: string) =>
  c === '\n' || /^[\x20-\x7e\xa0-\xff]$/.test(c) || EXTRA.includes(c);

/**
 * Text the PDF's fonts can draw. They garble any other character and the ones beside it, so "≥ 5 ms"
 * would read as something else: known symbols are written out, and the rest becomes "?".
 */
export function pdfText(value: string): string {
  if (/^[\x20-\x7e\n]*$/.test(value)) return value;
  return [...value.replace(/\r\n?/g, '\n').replace(/\t/g, ' ')]
    .map((c) => {
      if (canDraw(c)) return c;
      if (REPLACE[c] !== undefined) return REPLACE[c];
      // An accented letter without its accent, a small figure as a normal one.
      const plain = c.normalize('NFKD').replace(/\p{M}/gu, '');
      if (plain && [...plain].every(canDraw)) return plain;
      return /[\p{M}\p{C}]/u.test(c) ? '' : '?';
    })
    .join('');
}

/** The same for every text in a value. Dates and bytes stay as they are. */
export function pdfSafe<T>(value: T): T {
  if (typeof value === 'string') return pdfText(value) as T;
  if (Array.isArray(value)) return value.map(pdfSafe) as T;
  if (
    typeof value !== 'object' ||
    value === null ||
    value instanceof Date ||
    Buffer.isBuffer(value)
  )
    return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, pdfSafe(v)]),
  ) as T;
}
