import * as bcrypt from 'bcryptjs';
import { timingDummyHash } from './auth.service';

describe('sign-in timing hash', () => {
  it('is a real cost-12 bcrypt hash, so comparing against it takes as long as a real account', async () => {
    const hash = await timingDummyHash();
    expect(hash).toMatch(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/);
    const started = Date.now();
    expect(await bcrypt.compare('any-password', hash)).toBe(false);
    expect(Date.now() - started).toBeGreaterThan(50);
  });

  it('is computed once', async () => {
    expect(await timingDummyHash()).toBe(await timingDummyHash());
  });
});
