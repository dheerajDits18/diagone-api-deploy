import { DEV_ACCESS_SECRET, validateEnv } from './env';

const strong = 'x'.repeat(48);

describe('validateEnv', () => {
  it('uses development defaults only when NODE_ENV says so', () => {
    expect(validateEnv({ NODE_ENV: 'development' }).JWT_ACCESS_SECRET).toBe(
      DEV_ACCESS_SECRET,
    );
    expect(validateEnv({ NODE_ENV: 'test' }).DATABASE_URL).toContain(
      'localhost',
    );
  });

  it('applies production rules when NODE_ENV is missing', () => {
    expect(() => validateEnv({ DATABASE_URL: 'postgres://db/x' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
    expect(
      validateEnv({
        DATABASE_URL: 'postgres://db/x',
        JWT_ACCESS_SECRET: strong,
      }).NODE_ENV,
    ).toBe('production');
  });

  it('refuses the development or example secret outside development', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://db/x',
        JWT_ACCESS_SECRET: DEV_ACCESS_SECRET,
      }),
    ).toThrow(/development or example/);
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://db/x',
        JWT_ACCESS_SECRET: 'change-me-to-a-long-random-string-of-32-plus-chars',
      }),
    ).toThrow(/development or example/);
  });

  it('trusts one proxy hop outside development and none locally', () => {
    expect(validateEnv({ NODE_ENV: 'development' }).TRUST_PROXY_HOPS).toBe(0);
    expect(
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://db/x',
        JWT_ACCESS_SECRET: strong,
      }).TRUST_PROXY_HOPS,
    ).toBe(1);
  });

  it('refuses a proxy hop count that is not a whole number, 0 or more', () => {
    for (const v of ['-1', '1.5', 'two'])
      expect(() =>
        validateEnv({ NODE_ENV: 'development', TRUST_PROXY_HOPS: v }),
      ).toThrow(/TRUST_PROXY_HOPS/);
    expect(
      validateEnv({ NODE_ENV: 'development', TRUST_PROXY_HOPS: '2' })
        .TRUST_PROXY_HOPS,
    ).toBe(2);
  });

  it('accepts no proxy secret, refuses a short or example one', () => {
    expect(
      validateEnv({ NODE_ENV: 'development' }).PROXY_SHARED_SECRET,
    ).toBeUndefined();
    expect(
      validateEnv({ NODE_ENV: 'development', PROXY_SHARED_SECRET: '' })
        .PROXY_SHARED_SECRET,
    ).toBeUndefined();
    expect(() =>
      validateEnv({ NODE_ENV: 'development', PROXY_SHARED_SECRET: 'short' }),
    ).toThrow(/at least 32/);
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        PROXY_SHARED_SECRET: `change-me-${strong}`,
      }),
    ).toThrow(/example/);
    expect(
      validateEnv({ NODE_ENV: 'development', PROXY_SHARED_SECRET: strong })
        .PROXY_SHARED_SECRET,
    ).toBe(strong);
  });

  it('sets up email only with both a Brevo key and a sender address', () => {
    expect(validateEnv({ NODE_ENV: 'development' }).EMAIL).toBeUndefined();
    expect(
      validateEnv({ NODE_ENV: 'development', BREVO_API_KEY: '', MAIL_FROM: '' })
        .EMAIL,
    ).toBeUndefined();
    expect(() =>
      validateEnv({ NODE_ENV: 'development', BREVO_API_KEY: 'k' }),
    ).toThrow(/MAIL_FROM/);
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        MAIL_FROM: 'no-reply@example.com',
      }),
    ).toThrow(/BREVO_API_KEY/);
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        BREVO_API_KEY: 'k',
        MAIL_FROM: 'not-an-address',
      }),
    ).toThrow(/MAIL_FROM/);
    expect(
      validateEnv({
        NODE_ENV: 'development',
        BREVO_API_KEY: 'k',
        MAIL_FROM: 'no-reply@example.com',
      }).EMAIL,
    ).toEqual({
      apiKey: 'k',
      from: 'no-reply@example.com',
      fromName: 'Diagone',
    });
  });

  it('has no AI key unless one is given', () => {
    expect(
      validateEnv({ NODE_ENV: 'development' }).ANTHROPIC_API_KEY,
    ).toBeUndefined();
    expect(
      validateEnv({ NODE_ENV: 'development', ANTHROPIC_API_KEY: ' ' })
        .ANTHROPIC_API_KEY,
    ).toBeUndefined();
    expect(
      validateEnv({ NODE_ENV: 'development', ANTHROPIC_API_KEY: 'k' })
        .ANTHROPIC_API_KEY,
    ).toBe('k');
  });

  it('requires a database outside development and refuses unknown environments', () => {
    expect(() =>
      validateEnv({ NODE_ENV: 'production', JWT_ACCESS_SECRET: strong }),
    ).toThrow(/DATABASE_URL/);
    expect(() =>
      validateEnv({ NODE_ENV: 'staging', JWT_ACCESS_SECRET: strong }),
    ).toThrow(/NODE_ENV/);
  });

  it('uses object storage only when every S3 setting is given', () => {
    const base = { NODE_ENV: 'development' };
    expect(validateEnv(base).S3).toBeUndefined();
    const all = {
      S3_ENDPOINT: 'https://s3.example.test',
      S3_REGION: 'auto',
      S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'k',
      S3_SECRET_ACCESS_KEY: 's',
    };
    expect(validateEnv({ ...base, ...all }).S3?.bucket).toBe('b');
    expect(() => validateEnv({ ...base, S3_BUCKET: 'b' })).toThrow(
      /Object storage needs all/,
    );
  });
});
