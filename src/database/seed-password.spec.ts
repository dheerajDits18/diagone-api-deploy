import { isLocalDatabase, seedPassword } from './seed';

describe('seed password', () => {
  it('recognises local databases only', () => {
    expect(isLocalDatabase('postgres://u:p@localhost:5432/d')).toBe(true);
    expect(isLocalDatabase('postgres://u:p@127.0.0.1/d')).toBe(true);
    expect(isLocalDatabase('postgresql://u:p@ep-x.aws.neon.tech/d?sslmode=require')).toBe(false);
    expect(isLocalDatabase('not a url')).toBe(false);
  });

  it('gives no password when SEED_PASSWORD is unset', () => {
    expect(seedPassword({ DATABASE_URL: 'postgres://u:p@db.example/d' })).toBeNull();
  });

  it('allows SEED_PASSWORD for a local database only', () => {
    expect(seedPassword({ SEED_PASSWORD: 'local-1', DATABASE_URL: 'postgres://u:p@localhost/d' })).toBe('local-1');
    expect(seedPassword({ SEED_PASSWORD: 'local-1' })).toBe('local-1');
    expect(() => seedPassword({ SEED_PASSWORD: 'local-1', DATABASE_URL: 'postgres://u:p@db.example/d' })).toThrow(/local database/);
  });
});
