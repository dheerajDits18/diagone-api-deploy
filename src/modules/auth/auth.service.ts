import {
  HttpStatus,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { IsNull, MoreThan, type EntityManager, type Repository } from 'typeorm';
import type { RoleDefinition } from '../../contracts/rbac';
import { hasPermission, type AuthUser } from '../../common/auth-user';
import { AppException, forbidden, notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import type { Env } from '../../config/env';
import type { PlatformFeatures } from '../../contracts/domain';
import { FeaturesService } from '../../core/features.service';
import { EmailService } from '../../core/email.service';
import { passwordResetEmail } from '../../core/email-templates';
import { AuditService } from '../../core/audit.service';
import {
  CompanyEntity,
  DiagoneLocationEntity,
  AuthTokenEntity,
  PracticeEntity,
  RefreshTokenEntity,
  UserEntity,
} from '../../database/entities';
import { toRoleDefinition, type Persona } from '../rbac/role-mapper';
import { userLocations } from '../users/user-locations';
import type { AccessTokenPayload } from './jwt.strategy';
import { lockUser } from './user-lock';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const RESET_TTL_MINUTES = 60;
const IMPERSONATION_TTL_SECONDS = 30 * 60;
/** A refresh token rotated this recently is a parallel request, not theft: refuse it without ending the session. */
export const REFRESH_GRACE_MS = 30_000;

let dummyHash: Promise<string> | undefined;
/**
 * A real cost-12 bcrypt hash of a random value. Sign-in compares unknown emails against it, so
 * they take as long as real accounts and the response time does not reveal which emails exist.
 */
export function timingDummyHash(): Promise<string> {
  return (dummyHash ??= bcrypt.hash(randomBytes(32).toString('base64url'), 12));
}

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
  /** The user's company; null for a Super Admin. */
  company: { id: string; name: string } | null;
  /** Which unfinished screens the Super Admin has switched on (SA14). */
  features: PlatformFeatures;
  impersonatedBy?: string;
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const linkInvalid = () =>
  new AppException(
    'LINK_INVALID',
    'This link has expired or was already used.',
    HttpStatus.BAD_REQUEST,
  );
const sessionExpired = () =>
  new AppException(
    'UNAUTHENTICATED',
    'Session expired. Sign in again.',
    HttpStatus.UNAUTHORIZED,
  );
type RefreshOutcome =
  | { ok: TokenPair }
  | { race: true }
  | { reused: { familyId: string; userId: string } }
  | { expired: true };
const companySuspended = () =>
  new AppException(
    'COMPANY_SUSPENDED',
    "Your company's access is suspended. Contact your administrator.",
    HttpStatus.FORBIDDEN,
  );
const genericLoginError = () =>
  new AppException(
    'INVALID_CREDENTIALS',
    'Email or password is incorrect.',
    HttpStatus.UNAUTHORIZED,
  );

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger('Auth');

  constructor(
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    @InjectRepository(RefreshTokenEntity)
    private readonly refreshTokens: Repository<RefreshTokenEntity>,
    @InjectRepository(AuthTokenEntity)
    private readonly resetTokens: Repository<AuthTokenEntity>,
    @InjectRepository(PracticeEntity)
    private readonly practices: Repository<PracticeEntity>,
    @InjectRepository(DiagoneLocationEntity)
    private readonly locations: Repository<DiagoneLocationEntity>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuditService,
    private readonly email: EmailService,
    private readonly features: FeaturesService,
  ) {}

  /** Computes the timing hash at start-up, so the first unknown email is not slower than the rest. */
  onModuleInit(): void {
    void timingDummyHash();
  }

  static hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, 12);
  }

  /** Loads an active user with role, permissions and locations. */
  async loadAuthUser(userId: string): Promise<AuthUser | null> {
    const u = await this.users.findOne({
      where: { id: userId },
      relations: {
        role: { permissions: true },
        locations: true,
        company: true,
      },
    });
    if (!u || u.status !== 'active') return null;
    // A suspended company's users are refused on every request, whatever token they hold (SA3).
    if (u.company && u.company.status !== 'active') return null;
    return {
      id: u.id,
      email: u.email,
      name: `${u.firstName} ${u.lastName}`,
      companyId: u.companyId,
      roleId: u.roleId,
      roleKey: u.role.key,
      roleLabel: u.role.shortLabel,
      scope: u.role.kind === 'platform' ? 'all' : u.role.scope,
      isSuperAdmin: u.role.kind === 'platform',
      permissions: new Set(u.role.permissions.map((p) => p.permissionKey)),
      practiceId: u.practiceId,
      technicianId: u.technicianId,
      referringProviderId: u.referringProviderId,
      locationIds: u.locations.map((l) => l.locationId),
      passwordChangedAt: u.passwordChangedAt,
    };
  }

  async login(
    email: string,
    password: string,
    meta: { ip?: string; userAgent?: string; requestId?: string },
  ): Promise<TokenPair & { profile: SessionProfile }> {
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .leftJoinAndSelect('u.role', 'r')
      .where('lower(u.email) = lower(:email)', { email })
      .getOne();
    if (!user) {
      // Same work as a wrong password for a real account (bcrypt plus a write), so timing reveals nothing.
      await bcrypt.compare(password, await timingDummyHash());
      await this.audit.log(
        { system: 'Auth' },
        {
          category: 'session',
          action: 'Sign-in failed',
          detail: 'Failed sign-in for an unknown account.',
        },
      );
      throw genericLoginError();
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    const locked = !!user.lockedUntil && user.lockedUntil > new Date();
    if (locked) {
      // Only someone with the right password learns about the lock, so it does not reveal that an account exists.
      if (ok)
        throw new AppException(
          'ACCOUNT_LOCKED',
          'Too many failed sign-in attempts. Try again in 15 minutes or reset your password.',
          HttpStatus.UNAUTHORIZED,
        );
      throw genericLoginError();
    }
    if (!ok) {
      // One statement, so parallel wrong attempts are all counted.
      await this.users
        .createQueryBuilder()
        .update(UserEntity)
        .set({
          failedLoginCount: () =>
            `CASE WHEN failed_login_count + 1 >= ${MAX_FAILED_LOGINS} THEN 0 ELSE failed_login_count + 1 END`,
          lockedUntil: () =>
            `CASE WHEN failed_login_count + 1 >= ${MAX_FAILED_LOGINS} THEN CAST(:lockUntil AS timestamptz) ELSE locked_until END`,
        })
        .where('id = :id', { id: user.id })
        .setParameter('lockUntil', new Date(Date.now() + LOCK_MINUTES * 60_000))
        .execute();
      await this.audit.log(
        { system: 'Auth' },
        {
          category: 'session',
          action: 'Sign-in failed',
          detail: `Failed sign-in for user ${user.id}.`,
          entityId: user.id,
        },
      );
      throw genericLoginError();
    }
    if (user.status !== 'active') throw genericLoginError();
    // After the password check, like the lock: only the account holder learns of the suspension.
    if (
      user.companyId &&
      !(await this.companyActive(this.users.manager, user.companyId))
    )
      throw companySuspended();

    // The lock was read before bcrypt ran, and parallel wrong guesses may have set it since (R4).
    // Claim the success with one conditional update: it waits for their updates and re-checks the
    // lock, the status and the password against the newest row, and keeps the row locked while
    // the session is created.
    const now = new Date();
    const signedIn = await this.users.manager.transaction(async (m) => {
      const claimed = await m
        .createQueryBuilder()
        .update(UserEntity)
        .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: now })
        .where(
          'id = :id AND status = :active AND password_hash = :hash AND (locked_until IS NULL OR locked_until <= :now)',
          {
            id: user.id,
            active: 'active',
            hash: user.passwordHash,
            now,
          },
        )
        .execute();
      if (claimed.affected !== 1) return null;
      return this.issueTokens(m, user.id, user.role.key, newId(), meta);
    });
    if (!signedIn) {
      const latest = await this.users.findOneBy({ id: user.id });
      if (latest?.lockedUntil && latest.lockedUntil > new Date()) {
        throw new AppException(
          'ACCOUNT_LOCKED',
          'Too many failed sign-in attempts. Try again in 15 minutes or reset your password.',
          HttpStatus.UNAUTHORIZED,
        );
      }
      // The password was changed or the account deactivated while this sign-in was checked.
      throw genericLoginError();
    }
    const { tokens } = signedIn;
    const authUser = (await this.loadAuthUser(user.id))!;
    await this.audit.log(
      { ...authUser, ip: meta.ip, requestId: meta.requestId },
      {
        category: 'session',
        action: 'Signed in',
        detail: `Signed in as ${user.role.label}.`,
      },
    );
    return { ...tokens, profile: await this.profile(authUser) };
  }

  /**
   * Rotates a refresh token. The old token is marked used with a conditional update inside a
   * transaction, so two parallel calls cannot both rotate it. The loser of such a race gets
   * REFRESH_RACE and the session lives on; a token reused after REFRESH_GRACE_MS ends the session.
   * The user's row is locked first (see lockUser), so a password change, reset or sign-out
   * running at the same time either sees the new token or makes this refresh fail.
   */
  async refresh(
    refreshToken: string,
    meta: { ip?: string; userAgent?: string },
  ): Promise<TokenPair> {
    const outcome = await this.refreshTokens.manager.transaction(
      async (m): Promise<RefreshOutcome> => {
        const repo = m.getRepository(RefreshTokenEntity);
        const found = await repo.findOne({
          where: { tokenHash: sha256(refreshToken) },
          select: { id: true, userId: true },
        });
        if (!found) return { expired: true };
        const user = await lockUser(m, found.userId);
        // Read again under the user's lock: a flow that held it may have revoked or rotated the token.
        const row = await repo.findOne({
          where: { id: found.id },
          relations: { user: { role: true } },
        });
        if (
          !user ||
          !row ||
          row.expiresAt < new Date() ||
          user.status !== 'active'
        )
          return { expired: true };
        if (user.companyId && !(await this.companyActive(m, user.companyId)))
          return { expired: true };
        // Second guard: a token older than the last password change never refreshes, revoked or not.
        if (user.passwordChangedAt && user.passwordChangedAt > row.createdAt)
          return { expired: true };
        if (!row.revokedAt) {
          const claimed = await repo
            .createQueryBuilder()
            .update()
            .set({ revokedAt: new Date() }) // App clock, like the grace check below.
            .where('id = :id AND revoked_at IS NULL', { id: row.id })
            .execute();
          if (claimed.affected === 1) {
            const { tokens, rowId } = await this.issueTokens(
              m,
              row.userId,
              row.user.role.key,
              row.familyId,
              meta,
            );
            await repo.update(row.id, { replacedBy: rowId });
            return { ok: tokens };
          }
          // Another request rotated it while we waited for the row; read what it wrote.
          const now = await repo.findOneByOrFail({ id: row.id });
          row.revokedAt = now.revokedAt;
          row.replacedBy = now.replacedBy;
        }
        // Revoked without a successor: signed out, password changed or account changed. Not theft.
        if (!row.replacedBy) return { expired: true };
        if (Date.now() - row.revokedAt!.getTime() < REFRESH_GRACE_MS) {
          const next = await repo.findOneBy({ id: row.replacedBy });
          if (next && !next.revokedAt) return { race: true };
        }
        return { reused: { familyId: row.familyId, userId: row.userId } };
      },
    );

    if ('ok' in outcome) return outcome.ok;
    if ('race' in outcome) {
      throw new AppException(
        'REFRESH_RACE',
        'This session was just refreshed by another request. Retry with the newer token.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if ('reused' in outcome) {
      // A rotated token was presented again after the grace window: treat the family as stolen.
      const { familyId, userId } = outcome.reused;
      await this.refreshTokens.manager.transaction(async (m) => {
        await lockUser(m, userId);
        await m
          .getRepository(RefreshTokenEntity)
          .update({ familyId, revokedAt: IsNull() }, { revokedAt: new Date() });
      });
      await this.audit.log(
        { system: 'Auth' },
        {
          category: 'session',
          action: 'Refresh token reuse',
          detail: `Token family revoked for user ${userId}.`,
          entityId: userId,
        },
      );
      throw new AppException(
        'TOKEN_REUSED',
        'Session expired. Sign in again.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    throw sessionExpired();
  }

  /**
   * Whether a session (refresh-token family) still has a live refresh token. Access tokens of a
   * session that was signed out, ended for theft or ended by an account change stop working at
   * once (R5). Rotation revokes and issues in one transaction, so a live session never looks ended.
   */
  async sessionIsLive(userId: string, familyId: string): Promise<boolean> {
    return this.refreshTokens.exists({
      where: {
        userId,
        familyId,
        revokedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
      },
    });
  }

  private async companyActive(
    m: EntityManager,
    companyId: string,
  ): Promise<boolean> {
    return m
      .getRepository(CompanyEntity)
      .exists({ where: { id: companyId, status: 'active' } });
  }

  /** Signs out one session: the refresh token's family, else the access token's. Other devices stay signed in. */
  async logout(user: AuthUser, refreshToken?: string): Promise<void> {
    let familyId = user.sessionId;
    if (refreshToken) {
      const row = await this.refreshTokens.findOne({
        where: { tokenHash: sha256(refreshToken), userId: user.id },
      });
      if (row) familyId = row.familyId;
    }
    // Under the user's lock, so a refresh of this session running now cannot leave a live token behind.
    await this.refreshTokens.manager.transaction(async (m) => {
      await lockUser(m, user.id);
      const tokens = m.getRepository(RefreshTokenEntity);
      if (familyId) {
        await tokens.update(
          { userId: user.id, familyId, revokedAt: IsNull() },
          { revokedAt: new Date() },
        );
      } else if (!user.impersonatorId) {
        // Access token issued before session ids existed (at most one access-token lifetime): end every session.
        await tokens.update(
          { userId: user.id, revokedAt: IsNull() },
          { revokedAt: new Date() },
        );
      }
    });
    await this.audit.log(user, {
      category: 'session',
      action: 'Signed out',
      detail: 'User signed out of one session.',
    });
  }

  /** Always succeeds so the endpoint cannot be used to discover accounts. */
  /**
   * Answers at once and does the lookup and link after the reply, so the response time is the same
   * whether or not the email has an account. Errors are logged by name only: never the email.
   */
  requestPasswordReset(email: string): void {
    setImmediate(() => {
      this.forgotPassword(email).catch((e: unknown) =>
        this.logger.error(
          `Password reset request failed: ${e instanceof Error ? e.name : 'unknown error'}`,
        ),
      );
    });
  }

  async forgotPassword(email: string): Promise<void> {
    const user = await this.users
      .createQueryBuilder('u')
      .where('lower(u.email) = lower(:email)', { email })
      .getOne();
    if (!user || user.status !== 'active') return;
    const token = randomBytes(32).toString('base64url');
    await this.resetTokens.insert({
      id: newId(),
      userId: user.id,
      purpose: 'reset',
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
      usedAt: null,
    });
    const link = `${this.config.get('APP_URL', { infer: true })}/reset-password?token=${token}`;
    await this.audit.log(
      { system: 'Auth' },
      {
        category: 'session',
        action: 'Password reset requested',
        detail: `Reset link issued for user ${user.id}.`,
        entityId: user.id,
      },
    );
    // The email holds a name and a link only, no patient data. Without email set up, outside production
    // the link goes to the log; in production an administrator gives the person a link with `npm run invite`.
    // Never log links in production.
    const delivered = await this.email.send(
      passwordResetEmail({
        to: user.email,
        firstName: user.firstName,
        link,
        minutes: RESET_TTL_MINUTES,
      }),
    );
    if (delivered)
      await this.audit.log(
        { system: 'Auth' },
        {
          category: 'session',
          action: 'Password reset emailed',
          detail: `Reset link emailed to user ${user.id}.`,
          entityId: user.id,
        },
      );
    else if (this.config.get('NODE_ENV', { infer: true }) !== 'production')
      this.logger.log(`Password reset link for ${user.id}: ${link}`);
  }

  /** Whether reset links are emailed at all. The same for every request, so it reveals nothing about accounts. */
  get resetEmailEnabled(): boolean {
    return this.email.enabled;
  }

  /**
   * Sets a password from a reset or invitation link. The link is claimed with a conditional update,
   * so it works once even under parallel requests. Every other unused link for the account stops
   * working, and every session is signed out.
   */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    // Cheap check first, so a junk or used link costs no bcrypt work. The transaction below re-checks atomically.
    const found = await this.resetTokens.findOne({
      where: { tokenHash: sha256(token) },
    });
    if (!found || found.usedAt || found.expiresAt < new Date())
      throw linkInvalid();
    const passwordHash = await AuthService.hashPassword(newPassword);
    const { userId, invite } = await this.resetTokens.manager.transaction(
      async (m) => {
        const links = m.getRepository(AuthTokenEntity);
        // The user first, then the links: two links for one account used together run one after
        // the other instead of deadlocking (R8), and the second finds its link already ended.
        const user = await lockUser(m, found.userId);
        if (!user || user.status !== 'active') throw linkInvalid();
        const row = await links.findOne({ where: { id: found.id } });
        if (!row || row.expiresAt < new Date()) throw linkInvalid();
        const claimed = await links
          .createQueryBuilder()
          .update()
          .set({ usedAt: new Date() })
          .where('id = :id AND used_at IS NULL', { id: row.id })
          .execute();
        if (claimed.affected !== 1) throw linkInvalid();
        await m.getRepository(UserEntity).update(row.userId, {
          passwordHash,
          passwordChangedAt: new Date(),
          failedLoginCount: 0,
          lockedUntil: null,
        });
        await links.update(
          { userId: row.userId, usedAt: IsNull() },
          { usedAt: new Date() },
        );
        await m
          .getRepository(RefreshTokenEntity)
          .update(
            { userId: row.userId, revokedAt: IsNull() },
            { revokedAt: new Date() },
          );
        return { userId: row.userId, invite: row.purpose === 'invite' };
      },
    );
    await this.audit.log(
      { system: 'Auth' },
      invite
        ? {
            category: 'session',
            action: 'Invitation accepted',
            detail: `Password set from an invitation for user ${userId}.`,
            entityId: userId,
          }
        : {
            category: 'session',
            action: 'Password reset',
            detail: `Password reset for user ${userId}; all sessions signed out.`,
            entityId: userId,
          },
    );
  }

  /**
   * Changes the password, signs out every other session and rotates this one. Returns the new
   * tokens for this session (null for an impersonation token), because the old access token is
   * refused from now on.
   */
  async changePassword(
    user: AuthUser,
    current: string,
    next: string,
    meta: { ip?: string; userAgent?: string } = {},
  ): Promise<TokenPair | null> {
    const row = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .leftJoinAndSelect('u.role', 'r')
      .where('u.id = :id', { id: user.id })
      .getOneOrFail();
    if (!(await bcrypt.compare(current, row.passwordHash)))
      throw new AppException(
        'INVALID_CREDENTIALS',
        'Current password is incorrect.',
        HttpStatus.BAD_REQUEST,
      );
    const passwordHash = await AuthService.hashPassword(next);
    const tokens = await this.users.manager.transaction(async (m) => {
      const repo = m.getRepository(RefreshTokenEntity);
      // Under the user's lock, so a refresh running now cannot keep a session alive (R3). If the
      // password changed while bcrypt ran (a reset, say), the current password is no longer it.
      const locked = await lockUser(m, user.id);
      if (!locked || locked.passwordHash !== row.passwordHash)
        throw new AppException(
          'INVALID_CREDENTIALS',
          'Current password is incorrect.',
          HttpStatus.BAD_REQUEST,
        );
      // Access tokens carry their issue time in milliseconds (`ims`), so no rounding is needed (R7).
      await m
        .getRepository(UserEntity)
        .update(user.id, { passwordHash, passwordChangedAt: new Date() });
      // Every refresh token ends, this session's too, without a successor: an old token presented
      // later is a plain sign-out (UNAUTHENTICATED), not theft (R6). This session then continues
      // with the new tokens issued below in the same family.
      await repo.update(
        { userId: user.id, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      const keep =
        user.sessionId && !user.impersonatorId ? user.sessionId : undefined;
      if (!keep) return null;
      return (await this.issueTokens(m, user.id, row.role.key, keep, meta))
        .tokens;
    });
    await this.audit.log(user, {
      category: 'session',
      action: 'Password changed',
      detail: 'Password changed; other sessions signed out.',
    });
    return tokens;
  }

  /** Super Admin acts as another user (30-minute access token, no refresh). Audited on both sides. */
  async impersonate(
    admin: AuthUser,
    userId: string,
  ): Promise<{
    accessToken: string;
    accessTokenExpiresAt: string;
    profile: SessionProfile;
  }> {
    if (!admin.isSuperAdmin || !hasPermission(admin, 'user:impersonate'))
      throw forbidden('Only a Super Admin can act as another user.');
    if (admin.impersonatorId)
      throw forbidden('Stop the current impersonation first.');
    const target = await this.loadAuthUser(userId);
    if (!target) throw notFound('User');
    if (target.isSuperAdmin)
      throw forbidden('A Super Admin cannot be impersonated.');
    // A Super Admin never sees a company's patients or orders (D2), so never acts as a company user.
    if (target.companyId)
      throw forbidden('A Super Admin cannot act as a company user.');
    const payload: AccessTokenPayload = {
      sub: target.id,
      role: target.roleKey,
      imp: admin.id,
      typ: 'access',
      ims: Date.now(),
    };
    const accessToken = await this.jwt.signAsync(payload, {
      expiresIn: IMPERSONATION_TTL_SECONDS,
    });
    await this.audit.log(admin, {
      category: 'admin',
      action: 'Impersonation started',
      detail: `Acting as user ${target.id} (${target.roleLabel}).`,
      entityId: target.id,
      sensitive: true,
    });
    return {
      accessToken,
      accessTokenExpiresAt: new Date(
        Date.now() + IMPERSONATION_TTL_SECONDS * 1000,
      ).toISOString(),
      profile: { ...(await this.profile(target)), impersonatedBy: admin.id },
    };
  }

  async profile(user: AuthUser): Promise<SessionProfile> {
    const u = await this.users.findOneOrFail({
      where: { id: user.id },
      relations: {
        role: { permissions: true },
        company: true,
        locations: true,
      },
    });
    const { locationIds, primaryLocationId } = userLocations(u.locations);
    let org = u.company?.name ?? 'Diagone platform';
    let scopeId = primaryLocationId ?? '';
    if (u.practiceId) {
      const p = await this.practices.findOne({
        where: { id: u.practiceId },
        withDeleted: true,
      });
      org = p?.name ?? org;
      scopeId = u.practiceId;
    } else if (primaryLocationId) {
      org =
        (await this.locations.findOne({ where: { id: primaryLocationId } }))
          ?.name ?? org;
    }
    const persona: Persona = {
      name: `${u.firstName} ${u.lastName}`,
      title: u.title,
      org,
      scopeId,
      ...(u.referringProviderId
        ? { referringProviderId: u.referringProviderId }
        : {}),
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
        locationIds,
        mfaRequired: u.mfaRequired,
      },
      role: toRoleDefinition(u.role, persona),
      company: u.company ? { id: u.company.id, name: u.company.name } : null,
      features: await this.features.get(),
      ...(user.impersonatorId ? { impersonatedBy: user.impersonatorId } : {}),
    };
  }

  private async issueTokens(
    m: EntityManager,
    userId: string,
    roleKey: string,
    familyId: string,
    meta: { ip?: string; userAgent?: string },
  ): Promise<{ tokens: TokenPair; rowId: string }> {
    const ttl = this.config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
    const payload: AccessTokenPayload = {
      sub: userId,
      role: roleKey,
      sid: familyId,
      typ: 'access',
      ims: Date.now(),
    };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: ttl });
    const refreshToken = randomBytes(48).toString('base64url');
    const refreshExpires = new Date(
      Date.now() +
        this.config.get('REFRESH_TTL_HOURS', { infer: true }) * 3_600_000,
    );
    const rowId = newId();
    await m.getRepository(RefreshTokenEntity).insert({
      id: rowId,
      userId,
      familyId,
      tokenHash: sha256(refreshToken),
      expiresAt: refreshExpires,
      revokedAt: null,
      replacedBy: null,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      ip: meta.ip ?? null,
      // App clock, like passwordChangedAt, which refresh compares it with.
      createdAt: new Date(),
    });
    return {
      rowId,
      tokens: {
        accessToken,
        accessTokenExpiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
        refreshToken,
        refreshTokenExpiresAt: refreshExpires.toISOString(),
        tokenType: 'Bearer',
      },
    };
  }
}
