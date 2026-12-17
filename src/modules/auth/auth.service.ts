import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { IsNull, type Repository } from 'typeorm';
import type { RoleDefinition } from '../../contracts/rbac';
import type { AuthUser } from '../../common/auth-user';
import { AppException, forbidden, notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import type { Env } from '../../config/env';
import { AuditService } from '../../core/audit.service';
import {
  DiagoneLocationEntity,
  PasswordResetTokenEntity,
  PermissionEntity,
  PracticeEntity,
  RefreshTokenEntity,
  UserEntity,
} from '../../database/entities';
import { toRoleDefinition, type Persona } from '../rbac/role-mapper';
import type { AccessTokenPayload } from './jwt.strategy';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const RESET_TTL_MINUTES = 60;
const IMPERSONATION_TTL_SECONDS = 30 * 60;

export interface TokenPair {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  tokenType: 'Bearer';
}

export interface SessionProfile {
  user: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    title: string;
    practiceId: string | null;
    technicianId: string | null;
    referringProviderId: string | null;
    locationIds: string[];
    mfaRequired: boolean;
  };
  role: RoleDefinition;
  impersonatedBy?: string;
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const genericLoginError = () => new AppException('INVALID_CREDENTIALS', 'Email or password is incorrect.', HttpStatus.UNAUTHORIZED);

@Injectable()
export class AuthService {
  private readonly logger = new Logger('Auth');

  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(RefreshTokenEntity) private readonly refreshTokens: Repository<RefreshTokenEntity>,
    @InjectRepository(PasswordResetTokenEntity) private readonly resetTokens: Repository<PasswordResetTokenEntity>,
    @InjectRepository(PermissionEntity) private readonly permissions: Repository<PermissionEntity>,
    @InjectRepository(PracticeEntity) private readonly practices: Repository<PracticeEntity>,
    @InjectRepository(DiagoneLocationEntity) private readonly locations: Repository<DiagoneLocationEntity>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuditService,
  ) {}

  static hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, 12);
  }

  /** Loads an active user with role, permissions and groups. */
  async loadAuthUser(userId: string): Promise<AuthUser | null> {
    const u = await this.users.findOne({ where: { id: userId }, relations: { role: { permissions: true }, groups: true } });
    if (!u || u.status !== 'active') return null;
    return {
      id: u.id,
      email: u.email,
      name: `${u.firstName} ${u.lastName}`,
      roleId: u.roleId,
      roleKey: u.role.key,
      roleLabel: u.role.shortLabel,
      scope: u.role.isSuperAdmin ? 'all' : u.role.scope,
      isSuperAdmin: u.role.isSuperAdmin,
      permissions: new Set(u.role.permissions.map((p) => p.permissionKey)),
      practiceId: u.practiceId,
      technicianId: u.technicianId,
      referringProviderId: u.referringProviderId,
      locationIds: u.locationIds,
      groupIds: u.groups.map((g) => g.groupId),
    };
  }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string; requestId?: string }): Promise<TokenPair & { profile: SessionProfile }> {
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .leftJoinAndSelect('u.role', 'r')
      .where('lower(u.email) = lower(:email)', { email })
      .getOne();
    if (!user) {
      await bcrypt.compare(password, '$2a$12$abcdefghijklmnopqrstuuJ0QJkCjV2kH6r5Q4z6pY9M8q1i0bNa'); // equalise timing
      throw genericLoginError();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppException('ACCOUNT_LOCKED', 'Too many failed sign-in attempts. Try again later or reset your password.', HttpStatus.UNAUTHORIZED);
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      await this.users.update(user.id, {
        failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed,
        lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
      });
      await this.audit.log({ system: 'Auth' }, { category: 'session', action: 'Sign-in failed', detail: `Failed sign-in for user ${user.id}.`, entityId: user.id });
      throw genericLoginError();
    }
    if (user.status !== 'active') throw genericLoginError();

    await this.users.update(user.id, { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() });
    const tokens = await this.issueTokens(user.id, user.role.key, newId('fam'), meta);
    const authUser = (await this.loadAuthUser(user.id))!;
    await this.audit.log({ ...authUser, ip: meta.ip, requestId: meta.requestId }, { category: 'session', action: 'Signed in', detail: `Signed in as ${user.role.label}.` });
    return { ...tokens, profile: await this.profile(authUser) };
  }

  async refresh(refreshToken: string, meta: { ip?: string; userAgent?: string }): Promise<TokenPair> {
    const row = await this.refreshTokens.findOne({ where: { tokenHash: sha256(refreshToken) }, relations: { user: { role: true } } });
    if (!row) throw new AppException('UNAUTHENTICATED', 'Session expired. Sign in again.', HttpStatus.UNAUTHORIZED);
    if (row.revokedAt) {
      // A rotated token was presented again: treat the family as stolen.
      await this.refreshTokens.update({ familyId: row.familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
      await this.audit.log({ system: 'Auth' }, { category: 'session', action: 'Refresh token reuse', detail: `Token family revoked for user ${row.userId}.`, entityId: row.userId });
      throw new AppException('TOKEN_REUSED', 'Session expired. Sign in again.', HttpStatus.UNAUTHORIZED);
    }
    if (row.expiresAt < new Date() || row.user.status !== 'active') {
      throw new AppException('UNAUTHENTICATED', 'Session expired. Sign in again.', HttpStatus.UNAUTHORIZED);
    }
    const tokens = await this.issueTokens(row.userId, row.user.role.key, row.familyId, meta);
    const next = await this.refreshTokens.findOneByOrFail({ tokenHash: sha256(tokens.refreshToken) });
    await this.refreshTokens.update(row.id, { revokedAt: new Date(), replacedBy: next.id });
    return tokens;
  }

  async logout(user: AuthUser, refreshToken?: string): Promise<void> {
    if (refreshToken) {
      const row = await this.refreshTokens.findOne({ where: { tokenHash: sha256(refreshToken), userId: user.id } });
      if (row) await this.refreshTokens.update({ familyId: row.familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
    } else {
      await this.refreshTokens.update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: new Date() });
    }
    await this.audit.log(user, { category: 'session', action: 'Signed out', detail: 'User signed out.' });
  }

  /** Always succeeds so the endpoint cannot be used to discover accounts. */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.users.createQueryBuilder('u').where('lower(u.email) = lower(:email)', { email }).getOne();
    if (!user || user.status !== 'active') return;
    const token = randomBytes(32).toString('base64url');
    await this.resetTokens.insert({ id: newId('prt'), userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000), usedAt: null });
    const link = `${this.config.get('APP_URL', { infer: true })}/reset-password?token=${token}`;
    // Email gateway port: replace with SES (BAA) in production. Never log links in production.
    if (this.config.get('NODE_ENV', { infer: true }) !== 'production') this.logger.log(`Password reset link for ${user.id}: ${link}`);
    await this.audit.log({ system: 'Auth' }, { category: 'session', action: 'Password reset requested', detail: `Reset link issued for user ${user.id}.`, entityId: user.id });
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const row = await this.resetTokens.findOne({ where: { tokenHash: sha256(token) } });
    if (!row || row.usedAt || row.expiresAt < new Date()) {
      throw new AppException('UNAUTHENTICATED', 'This reset link is invalid or has expired.', HttpStatus.BAD_REQUEST);
    }
    await this.users.update(row.userId, { passwordHash: await AuthService.hashPassword(newPassword), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null });
    await this.resetTokens.update(row.id, { usedAt: new Date() });
    await this.refreshTokens.update({ userId: row.userId, revokedAt: IsNull() }, { revokedAt: new Date() });
    await this.audit.log({ system: 'Auth' }, { category: 'session', action: 'Password reset', detail: `Password reset for user ${row.userId}; all sessions signed out.`, entityId: row.userId });
  }

  async changePassword(user: AuthUser, current: string, next: string): Promise<void> {
    const row = await this.users.createQueryBuilder('u').addSelect('u.passwordHash').where('u.id = :id', { id: user.id }).getOneOrFail();
    if (!(await bcrypt.compare(current, row.passwordHash))) throw new AppException('INVALID_CREDENTIALS', 'Current password is incorrect.', HttpStatus.BAD_REQUEST);
    await this.users.update(user.id, { passwordHash: await AuthService.hashPassword(next), passwordChangedAt: new Date() });
    await this.refreshTokens.update({ userId: user.id, revokedAt: IsNull() }, { revokedAt: new Date() });
    await this.audit.log(user, { category: 'session', action: 'Password changed', detail: 'Password changed; other sessions signed out.' });
  }

  /** Super Admin acts as another user (30-minute access token, no refresh). Audited on both sides. */
  async impersonate(admin: AuthUser, userId: string): Promise<{ accessToken: string; accessTokenExpiresAt: string; profile: SessionProfile }> {
    if (!admin.isSuperAdmin) throw forbidden('Only a Super Admin can act as another user.');
    if (admin.impersonatorId) throw forbidden('Stop the current impersonation first.');
    const target = await this.loadAuthUser(userId);
    if (!target) throw notFound('User');
    if (target.isSuperAdmin) throw forbidden('A Super Admin cannot be impersonated.');
    const payload: AccessTokenPayload = { sub: target.id, role: target.roleKey, imp: admin.id, typ: 'access' };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: IMPERSONATION_TTL_SECONDS });
    await this.audit.log(admin, { category: 'admin', action: 'Impersonation started', detail: `Acting as ${target.name} (${target.roleLabel}).`, entityId: target.id, sensitive: true });
    return {
      accessToken,
      accessTokenExpiresAt: new Date(Date.now() + IMPERSONATION_TTL_SECONDS * 1000).toISOString(),
      profile: { ...(await this.profile(target)), impersonatedBy: admin.id },
    };
  }

  async profile(user: AuthUser): Promise<SessionProfile> {
    const u = await this.users.findOneOrFail({ where: { id: user.id }, relations: { role: { permissions: true } } });
    const allKeys = (await this.permissions.find({ select: { key: true }, order: { key: 'ASC' } })).map((p) => p.key);
    let org = 'Diagone';
    let scopeId = u.primaryLocationId ?? '';
    if (u.practiceId) {
      const p = await this.practices.findOne({ where: { id: u.practiceId }, withDeleted: true });
      org = p?.name ?? org;
      scopeId = u.practiceId;
    } else if (u.primaryLocationId) {
      org = (await this.locations.findOne({ where: { id: u.primaryLocationId } }))?.name ?? org;
    }
    const persona: Persona = {
      name: `${u.firstName} ${u.lastName}`,
      title: u.title,
      org,
      scopeId,
      ...(u.referringProviderId ? { referringProviderId: u.referringProviderId } : {}),
      ...(u.technicianId ? { technicianId: u.technicianId } : {}),
    };
    return {
      user: {
        id: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        email: u.email,
        title: u.title,
        practiceId: u.practiceId,
        technicianId: u.technicianId,
        referringProviderId: u.referringProviderId,
        locationIds: u.locationIds,
        mfaRequired: u.mfaRequired,
      },
      role: toRoleDefinition(u.role, allKeys, persona),
      ...(user.impersonatorId ? { impersonatedBy: user.impersonatorId } : {}),
    };
  }

  private async issueTokens(userId: string, roleKey: string, familyId: string, meta: { ip?: string; userAgent?: string }): Promise<TokenPair> {
    const ttl = this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
    const payload: AccessTokenPayload = { sub: userId, role: roleKey, typ: 'access' };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: ttl });
    const refreshToken = randomBytes(48).toString('base64url');
    const refreshExpires = new Date(Date.now() + this.config.get('REFRESH_TTL_HOURS', { infer: true }) * 3_600_000);
    await this.refreshTokens.insert({
      id: newId('rt'),
      userId,
      familyId,
      tokenHash: sha256(refreshToken),
      expiresAt: refreshExpires,
      revokedAt: null,
      replacedBy: null,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      ip: meta.ip ?? null,
    });
    return {
      accessToken,
      accessTokenExpiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshExpires.toISOString(),
      tokenType: 'Bearer',
    };
  }
}
