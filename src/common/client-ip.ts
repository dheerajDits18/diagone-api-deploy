import { isIP } from 'node:net';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * The frontend's server calls the API for every browser, so `req.ip` is the frontend's address for
 * all users. When it proves itself with the shared secret, the client IP it reports is used for
 * rate limits and audit instead. Anyone else's copy of the header is ignored.
 */
export const PROXY_SECRET_HEADER = 'x-diagone-proxy-secret';
export const CLIENT_IP_HEADER = 'x-diagone-client-ip';

/** `off`: no secret is set. `trusted`: the secret matched. `untrusted`: it is set and the caller did not prove it. */
export type ProxyCheck = 'off' | 'trusted' | 'untrusted';

export type ClientIpRequest = Request & { clientIp?: string; proxyCheck?: ProxyCheck };

const sha = (v: string) => createHash('sha256').update(v).digest();

/** Equal-length digests, so the compare takes the same time whatever the caller sent. */
function secretMatches(given: string | undefined, secret: string): boolean {
  if (!given) return false;
  return timingSafeEqual(sha(given), sha(secret));
}

export function resolveClientIp(
  req: { ip?: string; header(name: string): string | undefined },
  secret: string | undefined,
): { clientIp: string | undefined; proxyCheck: ProxyCheck } {
  if (!secret) return { clientIp: req.ip, proxyCheck: 'off' };
  if (!secretMatches(req.header(PROXY_SECRET_HEADER), secret)) return { clientIp: req.ip, proxyCheck: 'untrusted' };
  const reported = req.header(CLIENT_IP_HEADER)?.trim();
  // A trusted caller that sends no valid IP still gets its own address, never an empty key.
  return { clientIp: reported && isIP(reported) ? reported : req.ip, proxyCheck: 'trusted' };
}

export function clientIpMiddleware(secret: string | undefined) {
  return (req: ClientIpRequest, _res: Response, next: NextFunction): void => {
    const { clientIp, proxyCheck } = resolveClientIp(req, secret);
    req.clientIp = clientIp;
    req.proxyCheck = proxyCheck;
    next();
  };
}

/** The address to key limits and audit on. */
export const clientIpOf = (req: { ip?: string; clientIp?: string }): string | undefined => req.clientIp ?? req.ip;
