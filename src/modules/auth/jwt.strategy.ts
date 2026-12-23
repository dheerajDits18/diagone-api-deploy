import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AuthUser } from '../../common/auth-user';
import { clientIpOf, type ClientIpRequest } from '../../common/client-ip';
import { AppException } from '../../common/errors';
import type { Env } from '../../config/env';
import { AuthService } from './auth.service';

export interface AccessTokenPayload {
  sub: string;
  role: string;
  /** Super Admin id when this token impersonates another user. */
  imp?: string;
  /** Refresh-token family this access token belongs to. */
  sid?: string;
  typ: 'access';
  /** Issued at, in seconds (set by the JWT library). */
  iat?: number;
  /** Issued at, in milliseconds. Missing on tokens issued before it was added. */
  ims?: number;
}

const sessionExpired = () =>
  new AppException(
    'UNAUTHENTICATED',
    'Session expired. Sign in again.',
    HttpStatus.UNAUTHORIZED,
  );

/**
 * Whether a token was issued before the last password change. Milliseconds via `ims`; older
 * tokens without it fall back to whole seconds via `iat` (they expire within one token lifetime).
 * Every token issued now carries `ims`, so one without it predates the change: a token from the
 * same second as the change is refused, not trusted (R7).
 */
export function issuedBeforePasswordChange(
  payload: Pick<AccessTokenPayload, 'iat' | 'ims'>,
  passwordChangedAt: Date | null | undefined,
): boolean {
  if (!passwordChangedAt) return false;
  const changed = passwordChangedAt.getTime();
  if (typeof payload.ims === 'number') return payload.ims < changed;
  return (payload.iat ?? 0) <= Math.floor(changed / 1000);
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    config: ConfigService<Env, true>,
    private readonly auth: AuthService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get('JWT_ACCESS_SECRET', { infer: true }),
      ignoreExpiration: false,
      passReqToCallback: true,
      algorithms: ['HS256'],
      issuer: 'diagone-api',
      audience: 'diagone-web',
    });
  }

  /** Reloads the user and role on every request so permission changes apply at once. */
  async validate(
    req: ClientIpRequest & { requestId?: string },
    payload: AccessTokenPayload,
  ): Promise<AuthUser> {
    if (payload.typ !== 'access')
      throw new AppException(
        'UNAUTHENTICATED',
        'Invalid token.',
        HttpStatus.UNAUTHORIZED,
      );
    const user = await this.auth.loadAuthUser(payload.sub);
    if (!user)
      throw new AppException(
        'UNAUTHENTICATED',
        'Your account is not active.',
        HttpStatus.UNAUTHORIZED,
      );
    // A password change or reset ends every access token issued before it (R7).
    if (issuedBeforePasswordChange(payload, user.passwordChangedAt))
      throw sessionExpired();
    // A signed-out or ended session ends its access tokens too (R5). Tokens without `sid`
    // (impersonation, or issued before sessions had ids) have no session to check.
    if (payload.sid && !(await this.auth.sessionIsLive(user.id, payload.sid)))
      throw sessionExpired();
    if (payload.sid) user.sessionId = payload.sid;
    user.ip = clientIpOf(req);
    user.requestId = req.requestId;
    if (payload.imp) user.impersonatorId = payload.imp;
    return user;
  }
}
