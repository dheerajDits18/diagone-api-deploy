import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AuthUser } from '../../common/auth-user';
import { AppException } from '../../common/errors';
import type { Env } from '../../config/env';
import { AuthService } from './auth.service';

export interface AccessTokenPayload {
  sub: string;
  role: string;
  /** Super Admin id when this token impersonates another user. */
  imp?: string;
  typ: 'access';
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
  async validate(req: Request & { requestId?: string }, payload: AccessTokenPayload): Promise<AuthUser> {
    if (payload.typ !== 'access') throw new AppException('UNAUTHENTICATED', 'Invalid token.', HttpStatus.UNAUTHORIZED);
    const user = await this.auth.loadAuthUser(payload.sub);
    if (!user) throw new AppException('UNAUTHENTICATED', 'Your account is not active.', HttpStatus.UNAUTHORIZED);
    user.ip = req.ip;
    user.requestId = req.requestId;
    if (payload.imp) user.impersonatorId = payload.imp;
    return user;
  }
}
