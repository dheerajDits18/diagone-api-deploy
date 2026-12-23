import { issuedBeforePasswordChange } from './jwt.strategy';

describe('issuedBeforePasswordChange', () => {
  const changed = new Date('2027-01-08T10:00:00.500Z');

  it('compares milliseconds when the token has ims (R7)', () => {
    expect(
      issuedBeforePasswordChange({ ims: changed.getTime() - 1 }, changed),
    ).toBe(true);
    expect(
      issuedBeforePasswordChange({ ims: changed.getTime() }, changed),
    ).toBe(false);
    // Same second as the change but earlier: whole seconds alone would let it through.
    expect(
      issuedBeforePasswordChange(
        {
          ims: changed.getTime() - 400,
          iat: Math.floor(changed.getTime() / 1000),
        },
        changed,
      ),
    ).toBe(true);
  });

  it('falls back to whole seconds for tokens without ims, refusing the same second', () => {
    const sec = Math.floor(changed.getTime() / 1000);
    expect(issuedBeforePasswordChange({ iat: sec - 1 }, changed)).toBe(true);
    // Only tokens from before ims existed lack it, so the change's own second counts as before.
    expect(issuedBeforePasswordChange({ iat: sec }, changed)).toBe(true);
    expect(issuedBeforePasswordChange({ iat: sec + 1 }, changed)).toBe(false);
  });

  it('never refuses when the password was never changed', () => {
    expect(issuedBeforePasswordChange({ ims: 1 }, null)).toBe(false);
  });
});
