import type { ExecutionContext } from '@nestjs/common';
import { byIp, byIpAndEmail, byIpAndToken, byUserOrIp } from './throttle';

const ctx = {} as ExecutionContext;

describe('rate-limit keys', () => {
  it('keys signed-in calls by user and anonymous ones by IP', async () => {
    expect(await byUserOrIp({ ip: '10.0.0.1', user: { id: 'us_1' } }, ctx)).toBe('user:us_1');
    expect(await byUserOrIp({ ip: '10.0.0.1' }, ctx)).toBe('ip:10.0.0.1');
    expect(await byIp({ ip: '10.0.0.1', user: { id: 'us_1' } }, ctx)).toBe('ip:10.0.0.1');
  });

  it('keys sign-in by IP and account, case-insensitively, without the email in clear', async () => {
    const a = await byIpAndEmail({ ip: '10.0.0.1', body: { email: ' Ana@Example.com ' } }, ctx);
    const b = await byIpAndEmail({ ip: '10.0.0.1', body: { email: 'ana@example.com' } }, ctx);
    const c = await byIpAndEmail({ ip: '10.0.0.1', body: { email: 'bob@example.com' } }, ctx);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toContain('ana');
  });

  it('keys reset by IP and token without the token in clear', async () => {
    const k = await byIpAndToken({ ip: '10.0.0.1', body: { token: 'secret-token-value' } }, ctx);
    expect(k).not.toContain('secret');
    expect(k).not.toBe(await byIpAndToken({ ip: '10.0.0.1', body: { token: 'other' } }, ctx));
  });
});
