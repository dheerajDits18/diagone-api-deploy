import { describe, expect, it } from 'vitest';
import { pdfSafe, pdfText } from './pdf-text';

describe('pdfText', () => {
  it('leaves alone what the fonts can draw', () => {
    const text = 'José: 12 µV ± 2 °/s, ½ – “quoted”\nx²';
    expect(pdfText(text)).toBe(text);
  });

  it('writes out symbols, so a limit never reads as something else', () => {
    expect(pdfText('≥ 5 kΩ, ≤ 8 μV, −3')).toBe('>= 5 kohm, <= 8 µV, -3');
    expect(pdfText('Łukasz Nguyễn x₂')).toBe('Lukasz Nguyen x2');
    expect(pdfText('e\u0301a\u200bb')).toBe('eab');
    expect(pdfText('李 5')).toBe('? 5');
  });

  it('covers every text in a value and keeps dates and bytes', () => {
    const at = new Date();
    const logo = Buffer.from('≥');
    const out = pdfSafe({ at, logo, a: [{ b: '≥' }], c: null, n: 1 });
    expect(out).toEqual({ at, logo, a: [{ b: '>=' }], c: null, n: 1 });
    expect(out.at).toBe(at);
    expect(out.logo).toBe(logo);
  });
});
