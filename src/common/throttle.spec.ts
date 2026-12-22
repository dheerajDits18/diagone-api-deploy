import type { ExecutionContext } from '@nestjs/common';
import { byIp, byIpAndEmail, byIpAndToken, byRefreshToken, byUserOrIp, signInIpLimit } from './throttle';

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

  it('uses the trusted client IP over the caller\'s', async () => {
    expect(await byIp({ ip: '10.0.0.1', clientIp: '203.0.113.9' }, ctx)).toBe('ip:203.0.113.9');
    expect(await byUserOrIp({ ip: '10.0.0.1', clientIp: '203.0.113.9' }, ctx)).toBe('ip:203.0.113.9');
  });

  it('keys refresh by token only, without the token in clear', async () => {
    const a = await byRefreshToken({ ip: '10.0.0.1', body: { refreshToken: 'secret-refresh' } }, ctx);
    expect(a).not.toContain('secret');
    expect(a).toBe(await byRefreshToken({ ip: '10.0.0.2', body: { refreshToken: 'secret-refresh' } }, ctx));
    expect(a).not.toBe(await byRefreshToken({ ip: '10.0.0.1', body: { refreshToken: 'other' } }, ctx));
  });

  it('raises the sign-in IP cap only while no proxy secret is set', () => {
    const http = (proxyCheck?: string) => ({ switchToHttp: () => ({ getRequest: () => ({ proxyCheck }) }) }) as unknown as ExecutionContext;
    expect(signInIpLimit(http())).toBe(1_000);
    expect(signInIpLimit(http('off'))).toBe(1_000);
    expect(signInIpLimit(http('trusted'))).toBe(100);
    expect(signInIpLimit(http('untrusted'))).toBe(100);
  });
});
