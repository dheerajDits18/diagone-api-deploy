import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER, resolveClientIp } from './client-ip';

const SECRET = 's'.repeat(40);
const req = (headers: Record<string, string>, ip = '10.0.0.5') => ({
  ip,
  header: (name: string) => headers[name.toLowerCase()],
});

describe('resolveClientIp', () => {
  it('uses the reported client IP when the secret matches', () => {
    expect(resolveClientIp(req({ [PROXY_SECRET_HEADER]: SECRET, [CLIENT_IP_HEADER]: '203.0.113.9' }), SECRET)).toEqual({ clientIp: '203.0.113.9', proxyCheck: 'trusted' });
    expect(resolveClientIp(req({ [PROXY_SECRET_HEADER]: SECRET, [CLIENT_IP_HEADER]: '2001:db8::1' }), SECRET).clientIp).toBe('2001:db8::1');
  });

  it('ignores the reported IP with a wrong secret or none', () => {
    expect(resolveClientIp(req({ [PROXY_SECRET_HEADER]: 'x'.repeat(40), [CLIENT_IP_HEADER]: '203.0.113.9' }), SECRET)).toEqual({ clientIp: '10.0.0.5', proxyCheck: 'untrusted' });
    expect(resolveClientIp(req({ [CLIENT_IP_HEADER]: '203.0.113.9' }), SECRET)).toEqual({ clientIp: '10.0.0.5', proxyCheck: 'untrusted' });
  });

  it('trusts nothing when no secret is set, even an empty one sent', () => {
    expect(resolveClientIp(req({ [PROXY_SECRET_HEADER]: '', [CLIENT_IP_HEADER]: '203.0.113.9' }), undefined)).toEqual({ clientIp: '10.0.0.5', proxyCheck: 'off' });
  });

  it('falls back to the caller\'s address when a trusted caller sends no valid IP', () => {
    expect(resolveClientIp(req({ [PROXY_SECRET_HEADER]: SECRET, [CLIENT_IP_HEADER]: 'not-an-ip' }), SECRET).clientIp).toBe('10.0.0.5');
    expect(resolveClientIp(req({ [PROXY_SECRET_HEADER]: SECRET }), SECRET).clientIp).toBe('10.0.0.5');
  });
});
