import { createHash } from 'node:crypto';
import type { ThrottlerGetTrackerFunction, ThrottlerOptions } from '@nestjs/throttler';
import type { AuthUser } from './auth-user';

/**
 * Rate-limit keys. Every browser call reaches the API through the frontend's servers, so an
 * IP alone is shared by all users: key signed-in calls by user and sign-in calls by IP plus
 * the account. Emails and tokens are hashed so no key holds them in clear.
 */
type Req = { ip?: string; user?: AuthUser; body?: Record<string, unknown> };

const digest = (value: unknown) => createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, 32);

/** Per user when signed in (the JWT guard runs first), else per IP. */
export const byUserOrIp: ThrottlerGetTrackerFunction = (req) => {
  const r = req as Req;
  return r.user?.id ? `user:${r.user.id}` : `ip:${r.ip}`;
};

/** Per IP and account email, for sign-in and forgot-password. */
export const byIpAndEmail: ThrottlerGetTrackerFunction = (req) => {
  const r = req as Req;
  return `ip:${r.ip}:email:${digest(String(r.body?.email ?? '').trim().toLowerCase())}`;
};

/** Per IP and link token, for reset-password. */
export const byIpAndToken: ThrottlerGetTrackerFunction = (req) => {
  const r = req as Req;
  return `ip:${r.ip}:token:${digest(r.body?.token)}`;
};

/** Per IP only. */
export const byIp: ThrottlerGetTrackerFunction = (req) => `ip:${(req as Req).ip}`;

export const THROTTLERS: ThrottlerOptions[] = [
  /** Main limit, keyed per route group by the trackers above. */
  { name: 'default', ttl: 60_000, limit: 300, getTracker: byUserOrIp },
  /** Backstop per IP. Sign-in routes lower it to cap guessing across many accounts. */
  { name: 'ip', ttl: 60_000, limit: 3_000, getTracker: byIp },
];

/** Per-IP cap for the public sign-in routes, across all accounts. */
export const SIGN_IN_IP_LIMIT = { ip: { limit: 100, ttl: 60_000 } };
