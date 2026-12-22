import { createHash } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerGetTrackerFunction, ThrottlerOptions } from '@nestjs/throttler';
import type { AuthUser } from './auth-user';
import { clientIpOf, type ProxyCheck } from './client-ip';

/**
 * Rate-limit keys. Every browser call reaches the API through the frontend's servers, so an
 * IP alone is shared by all users: key signed-in calls by user and sign-in calls by IP plus
 * the account. "IP" is the client IP the frontend server reports when it sends the shared
 * secret (see client-ip.ts), else the caller's own. Emails and tokens are hashed so no key
 * holds them in clear.
 */
type Req = { ip?: string; clientIp?: string; proxyCheck?: ProxyCheck; user?: AuthUser; body?: Record<string, unknown> };
const ipOf = (req: unknown) => clientIpOf(req as Req);

const digest = (value: unknown) => createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, 32);

/** Per user when signed in (the JWT guard runs first), else per IP. */
export const byUserOrIp: ThrottlerGetTrackerFunction = (req) => {
  const r = req as Req;
  return r.user?.id ? `user:${r.user.id}` : `ip:${ipOf(r)}`;
};

/** Per IP and account email, for sign-in and forgot-password. */
export const byIpAndEmail: ThrottlerGetTrackerFunction = (req) => {
  const r = req as Req;
  return `ip:${ipOf(r)}:email:${digest(String(r.body?.email ?? '').trim().toLowerCase())}`;
};

/** Per IP and link token, for reset-password. */
export const byIpAndToken: ThrottlerGetTrackerFunction = (req) => {
  const r = req as Req;
  return `ip:${ipOf(r)}:token:${digest(r.body?.token)}`;
};

/** Per IP only. */
export const byIp: ThrottlerGetTrackerFunction = (req) => `ip:${ipOf(req)}`;

/**
 * Per refresh token, for refresh. Each token works once and cannot be guessed, so junk tokens
 * only use up their own bucket and cannot block anyone else's refresh.
 */
export const byRefreshToken: ThrottlerGetTrackerFunction = (req) => `refresh:${digest((req as Req).body?.refreshToken)}`;

export const THROTTLERS: ThrottlerOptions[] = [
  /** Main limit, keyed per route group by the trackers above. */
  { name: 'default', ttl: 60_000, limit: 300, getTracker: byUserOrIp },
  /** Backstop per IP. Sign-in routes lower it to cap guessing across many accounts. */
  { name: 'ip', ttl: 60_000, limit: 3_000, getTracker: byIp },
];

/**
 * Per-IP cap for the public sign-in routes, across all accounts. Until PROXY_SHARED_SECRET is set,
 * every browser shares the frontend server's IP, so the cap is raised to 1,000; the per-account
 * limit and the account lock still stop guessing against one account.
 */
export const signInIpLimit = (ctx: ExecutionContext): number =>
  (ctx.switchToHttp().getRequest<Req>().proxyCheck ?? 'off') === 'off' ? 1_000 : 100;
export const SIGN_IN_IP_LIMIT = { ip: { limit: signInIpLimit, ttl: 60_000 } };
