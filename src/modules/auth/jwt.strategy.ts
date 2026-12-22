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
  async validate(req: ClientIpRequest & { requestId?: string }, payload: AccessTokenPayload): Promise<AuthUser> {
    if (payload.typ !== 'access') throw new AppException('UNAUTHENTICATED', 'Invalid token.', HttpStatus.UNAUTHORIZED);
    const user = await this.auth.loadAuthUser(payload.sub);
    if (!user) throw new AppException('UNAUTHENTICATED', 'Your account is not active.', HttpStatus.UNAUTHORIZED);
    // A password change or reset ends every access token issued before it (whole seconds, as in `iat`).
    if (user.passwordChangedAt && (payload.iat ?? 0) < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      throw new AppException('UNAUTHENTICATED', 'Session expired. Sign in again.', HttpStatus.UNAUTHORIZED);
    }
    if (payload.sid) user.sessionId = payload.sid;
    user.ip = clientIpOf(req);
    user.requestId = req.requestId;
    if (payload.imp) user.impersonatorId = payload.imp;
    return user;
  }
}
