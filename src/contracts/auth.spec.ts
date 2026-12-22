import { PASSWORD_CHECKS, PASSWORD_RULE } from './auth';

describe('password rule', () => {
  it.each(['Short1a', 'alllowercase1', 'ALLUPPERCASE1', 'NoNumbersHere', 'x'.repeat(126) + 'A1b'])('refuses %s', (p) => {
    expect(PASSWORD_RULE.test(p)).toBe(false);
    expect(PASSWORD_CHECKS.every((c) => c.test(p))).toBe(false);
  });

  it.each(['Valid-Pass-1', 'abcdefghI9', 'x'.repeat(125) + 'A1b'])('accepts %s', (p) => {
    expect(PASSWORD_RULE.test(p)).toBe(true);
    expect(PASSWORD_CHECKS.every((c) => c.test(p))).toBe(true);
  });
});
