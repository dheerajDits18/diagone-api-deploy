import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import { DataSource, In, IsNull, Not, type EntityManager } from 'typeorm';
import type {
  AppUser,
  ModulePermission,
  RoleMatrix,
  UserGroup,
  UserRole,
} from '../../contracts/domain';
import type { InvitationResult } from '../../contracts/auth';
import type { AuthUser } from '../../common/auth-user';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { companyOf } from '../../common/auth-user';
import { Paged } from '../../common/interceptors/response.interceptor';
import { newId } from '../../common/utils/ids';
import type { Env } from '../../config/env';
import { AuditService } from '../../core/audit.service';
import { EmailService } from '../../core/email.service';
import { invitationEmail } from '../../core/email-templates';
import {
  CompanyEntity,
  DiagoneLocationEntity,
  PasswordResetTokenEntity,
  PracticeEntity,
  ReferringProviderEntity,
  RefreshTokenEntity,
  RoleEntity,
  RoleMatrixEntity,
  UserEntity,
  UserGroupEntity,
  TechnicianEntity,
  UserGroupMemberEntity,
} from '../../database/entities';
import { AuthService } from '../auth/auth.service';
import { issueInvitation } from '../auth/invitation';
import { lockUser } from '../auth/user-lock';
import type {
  CreateUserDto,
  GroupDto,
  GroupPermissionDto,
  ListUsersQueryDto,
  UserFieldsDto,
} from './users.dto';

export type AppUserDto = Omit<AppUser, 'role'> & {
  role: UserRole | null;
  roleKey: string;
  roleLabel: string;
  practiceId?: string;
  referringProviderId?: string;
};

export function userDto(u: UserEntity): AppUserDto {
  return {
    id: u.id,
    firstName: u.firstName,
    lastName: u.lastName,
    email: u.email,
    phone: u.phone,
    officePhone: u.officePhone,
    officeExt: u.officeExt,
    role: u.staffRole,
    roleKey: u.role?.key ?? '',
    roleLabel: u.role?.label ?? '',
    title: u.title,
    groupIds: (u.groups ?? []).map((g) => g.groupId),
    state: u.state,
    city: u.city,
    locationIds: u.locationIds,
    ...(u.primaryLocationId ? { primaryLocationId: u.primaryLocationId } : {}),
    status: u.status,
    ...(u.technicianId ? { technicianId: u.technicianId } : {}),
    ...(u.practiceId ? { practiceId: u.practiceId } : {}),
    ...(u.referringProviderId
      ? { referringProviderId: u.referringProviderId }
      : {}),
  };
}

/** Users, user groups (data permissions) and the job-role module matrix. */
/** Permissions that administer the company itself. Only someone holding them gives them away. */
const ADMIN_PERMISSIONS = ['user:manage', 'role:manage', 'practice:admin'];

/**
 * A user manager cannot give a role with admin permissions they lack, or manage a user who has one.
 * So operations (user:manage, no role:manage) cannot make anyone a company owner, or change the owner (SA11).
 */
function assertCanManage(actor: AuthUser, role: RoleEntity): void {
  if (actor.isSuperAdmin) return;
  const missing = (role.permissions ?? [])
    .map((p) => p.permissionKey)
    .filter((k) => ADMIN_PERMISSIONS.includes(k) && !actor.permissions.has(k));
  if (missing.length)
    throw forbidden(
      `Only someone who holds ${missing.join(' and ')} can give the ${role.label} role or manage its users.`,
    );
}

/** The actor's company, or the platform (no company) for a Super Admin. */
const owner = (actor: AuthUser) => actor.companyId ?? IsNull();

@Injectable()
export class UsersService {
  private readonly logger = new Logger('Users');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
    private readonly email: EmailService,
  ) {}

  async list(
    actor: AuthUser,
    q: ListUsersQueryDto,
  ): Promise<Paged<AppUserDto>> {
    const qb = this.ds
      .getRepository(UserEntity)
      .createQueryBuilder('u')
      .leftJoinAndSelect('u.role', 'r')
      .leftJoinAndSelect('u.groups', 'g')
      .where(
        actor.companyId ? 'u.companyId = :company' : 'u.companyId IS NULL',
        { company: actor.companyId },
      );
    if (q.roleKey) qb.andWhere('r.key = :rk', { rk: q.roleKey });
    if (q.status) qb.andWhere('u.status = :st', { st: q.status });
    if (q.staffOnly === 'true') qb.andWhere('u.staffRole IS NOT NULL');
    if (q.q)
      qb.andWhere(
        "(u.firstName ILIKE :q OR u.lastName ILIKE :q OR u.email ILIKE :q OR (u.firstName || ' ' || u.lastName) ILIKE :q)",
        { q: `%${q.q}%` },
      );
    const [rows, total] = await qb
      .orderBy('u.lastName')
      .addOrderBy('u.firstName')
      .skip(q.offset)
      .take(q.limit)
      .getManyAndCount();
    return new Paged(rows.map(userDto), total, q.limit, q.offset);
  }

  /** Users of the actor's company only; a Super Admin sees the platform accounts. Anyone else is not found. */
  async get(actor: AuthUser, id: string): Promise<AppUserDto> {
    const u = await this.ds
      .getRepository(UserEntity)
      .findOne({
        where: { id, companyId: owner(actor) },
        relations: { role: true, groups: true },
      });
    if (!u) throw notFound('User');
    return userDto(u);
  }

  /** Creates the account and sends an invitation (set-password link, 72 h). */
  async create(
    actor: AuthUser,
    dto: CreateUserDto,
  ): Promise<{ user: AppUserDto; invitation: InvitationResult }> {
    const id = newId('us');
    await this.ds.transaction(async (m) => {
      if (
        await m
          .getRepository(UserEntity)
          .createQueryBuilder('u')
          .where('lower(u.email) = lower(:e)', { e: dto.email })
          .getExists()
      ) {
        throw conflict(
          'CONFLICT_UNIQUE',
          'A user with this email already exists.',
        );
      }
      const role = await this.resolveRole(m, actor, dto.roleKey);
      this.assertScopeLinks(role, dto);
      await this.assertLinksInCompany(m, companyOf(actor), dto);
      const unusable = await AuthService.hashPassword(
        randomBytes(32).toString('base64url'),
      );
      await m.getRepository(UserEntity).insert({
        id,
        companyId: companyOf(actor),
        email: dto.email.toLowerCase(),
        passwordHash: unusable,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone ?? '',
        officePhone: dto.officePhone ?? '',
        officeExt: dto.officeExt ?? '',
        roleId: role.id,
        staffRole: (dto.role as UserRole | null | undefined) ?? null,
        title: dto.title ?? '',
        state: dto.state ?? '',
        city: dto.city ?? '',
        status: dto.status ?? 'active',
        practiceId: dto.practiceId ?? null,
        referringProviderId: dto.referringProviderId ?? null,
        technicianId: dto.technicianId ?? null,
        locationIds: dto.locationIds ?? [],
        primaryLocationId:
          dto.primaryLocationId ?? dto.locationIds?.[0] ?? null,
        mfaRequired: role.scope !== 'practice' || role.kind === 'platform',
      });
      await this.setGroups(m, companyOf(actor), id, dto.groupIds ?? []);
      await this.audit.log(
        actor,
        {
          category: 'admin',
          action: 'User added',
          detail: `User ${id} added with role ${role.label}.`,
          entityId: id,
        },
        m,
      );
    });
    const invitation = await this.sendInvitation(actor, id);
    return { user: await this.get(actor, id), invitation };
  }

  async update(
    actor: AuthUser,
    id: string,
    dto: UserFieldsDto,
  ): Promise<AppUserDto> {
    await this.ds.transaction(async (m) => {
      // Lock the user first, as every sign-in flow does, so a refresh running now cannot keep a
      // session alive past a deactivation or role change (R3).
      if (!(await lockUser(m, id))) throw notFound('User');
      const u = await m
        .getRepository(UserEntity)
        .findOne({
          where: { id, companyId: owner(actor) },
          relations: { role: { permissions: true } },
        });
      if (!u) throw notFound('User');
      if (u.role.kind === 'platform' && !actor.isSuperAdmin)
        throw forbidden('Only a Super Admin can change a Super Admin.');
      assertCanManage(actor, u.role);
      await this.assertLinksInCompany(m, u.companyId, dto);
      if (u.id === actor.id && dto.status === 'inactive')
        throw conflict(
          'ROLE_PROTECTED',
          'You cannot deactivate your own account.',
        );
      const patch: Partial<UserEntity> = {};
      if (dto.roleKey && dto.roleKey !== u.role.key) {
        const role = await this.resolveRole(m, actor, dto.roleKey);
        if (u.role.kind === 'platform' && role.kind !== 'platform')
          await this.assertNotLastSuperAdmin(m, u.id);
        patch.roleId = role.id;
        this.assertScopeLinks(role, { ...u, ...dto } as UserFieldsDto);
      }
      if (dto.email && dto.email.toLowerCase() !== u.email) {
        if (
          await m
            .getRepository(UserEntity)
            .exists({ where: { email: dto.email.toLowerCase(), id: Not(id) } })
        )
          throw conflict(
            'CONFLICT_UNIQUE',
            'A user with this email already exists.',
          );
        patch.email = dto.email.toLowerCase();
      }
      for (const k of [
        'firstName',
        'lastName',
        'phone',
        'officePhone',
        'officeExt',
        'title',
        'state',
        'city',
        'locationIds',
        'primaryLocationId',
        'status',
        'technicianId',
        'practiceId',
        'referringProviderId',
      ] as const) {
        if (dto[k] !== undefined)
          (patch as Record<string, unknown>)[k] = dto[k];
      }
      if (dto.role !== undefined) patch.staffRole = dto.role as UserRole | null;
      if (dto.status === 'inactive' && u.role.kind === 'platform')
        await this.assertNotLastSuperAdmin(m, u.id);
      if (Object.keys(patch).length)
        await m
          .getRepository(UserEntity)
          .update(id, { ...patch, version: u.version + 1 });
      if (dto.groupIds)
        await this.setGroups(m, companyOf(actor), id, dto.groupIds);
      // A deactivated user or a role change ends existing sessions.
      if (dto.status === 'inactive' || patch.roleId)
        await m
          .getRepository(RefreshTokenEntity)
          .update(
            { userId: id, revokedAt: IsNull() },
            { revokedAt: new Date() },
          );
      await this.audit.log(
        actor,
        {
          category: 'admin',
          action: 'User updated',
          detail: `User ${id} changed: ${[...Object.keys(patch), ...(dto.groupIds ? ['groups'] : [])].join(', ')}.`,
          entityId: id,
        },
        m,
      );
    });
    return this.get(actor, id);
  }

  /** Creates a set-password link and emails it when email is set up. `delivered` says whether it was emailed. */
  async sendInvitation(actor: AuthUser, id: string): Promise<InvitationResult> {
    const u = await this.ds
      .getRepository(UserEntity)
      .findOne({
        where: { id, companyId: owner(actor) },
        relations: { role: { permissions: true } },
      });
    if (!u) throw notFound('User');
    assertCanManage(actor, u.role);
    // Same rule as update: a set-password link takes over the account.
    if (u.role.kind === 'platform' && !actor.isSuperAdmin)
      throw forbidden('Only a Super Admin can invite a Super Admin.');
    const { link, expiresAt } = await issueInvitation(
      this.ds.getRepository(PasswordResetTokenEntity),
      id,
      this.config.get('APP_URL', { infer: true }),
    );
    await this.audit.log(actor, {
      category: 'admin',
      action: 'Invitation link created',
      detail: `Set-password link created for user ${id}.`,
      entityId: id,
    });
    const company = u.companyId
      ? await this.ds
          .getRepository(CompanyEntity)
          .findOne({ where: { id: u.companyId } })
      : null;
    const delivered = await this.email.send(
      invitationEmail({
        to: u.email,
        firstName: u.firstName,
        company: company?.name ?? null,
        link,
        expiresAt,
      }),
    );
    if (delivered)
      await this.audit.log(actor, {
        category: 'admin',
        action: 'Invitation emailed',
        detail: `Set-password link emailed to user ${id}.`,
        entityId: id,
      });
    else if (this.config.get('NODE_ENV', { infer: true }) !== 'production')
      this.logger.log(`Invitation link for ${id}: ${link}`);
    return { delivered, expiresAt: expiresAt.toISOString() };
  }

  /* ---------------------------- groups ---------------------------- */

  async listGroups(actor: AuthUser): Promise<UserGroup[]> {
    const rows = await this.ds
      .getRepository(UserGroupEntity)
      .find({ where: { companyId: owner(actor) }, order: { name: 'ASC' } });
    return rows.map((g) => ({
      id: g.id,
      name: g.name,
      permissions: g.permissions,
    }));
  }

  async upsertGroup(
    actor: AuthUser,
    id: string | null,
    dto: GroupDto,
  ): Promise<UserGroup> {
    const gid = id ?? newId('gr');
    const repo = this.ds.getRepository(UserGroupEntity);
    const existing = id
      ? await repo.findOne({ where: { id, companyId: owner(actor) } })
      : null;
    if (id && !existing) throw notFound('Group');
    await repo.save({
      id: gid,
      companyId: existing?.companyId ?? companyOf(actor),
      name: dto.name,
      permissions: dto.permissions ?? existing?.permissions ?? [],
    });
    await this.audit.log(actor, {
      category: 'admin',
      action: existing ? 'Group updated' : 'Group added',
      detail: dto.name,
      entityId: gid,
    });
    const g = await repo.findOneByOrFail({ id: gid });
    return { id: g.id, name: g.name, permissions: g.permissions };
  }

  async setGroupPermission(
    actor: AuthUser,
    id: string,
    perm: GroupPermissionDto,
  ): Promise<UserGroup> {
    const repo = this.ds.getRepository(UserGroupEntity);
    const g = await repo.findOne({ where: { id, companyId: owner(actor) } });
    if (!g) throw notFound('Group');
    const perms = g.permissions.filter((p) => p.category !== perm.category);
    perms.push({
      category: perm.category,
      type: perm.type,
      options: perm.options,
    });
    await repo.update(id, { permissions: perms });
    await this.audit.log(actor, {
      category: 'admin',
      action: 'Data permission changed',
      detail: `${g.name}: ${perm.category} ${perm.type} ${perm.options.join(', ')}`,
      entityId: id,
    });
    return { id, name: g.name, permissions: perms };
  }

  async deleteGroup(actor: AuthUser, id: string): Promise<void> {
    const g = await this.ds
      .getRepository(UserGroupEntity)
      .findOne({ where: { id, companyId: owner(actor) } });
    if (!g) throw notFound('Group');
    await this.ds.getRepository(UserGroupEntity).delete(id);
    await this.audit.log(actor, {
      category: 'admin',
      action: 'Group deleted',
      detail: g.name,
      entityId: id,
    });
  }

  /* ------------------------- role matrix ------------------------- */

  async roleMatrix(actor: AuthUser): Promise<RoleMatrix> {
    const rows = await this.ds
      .getRepository(RoleMatrixEntity)
      .find({ where: { companyId: owner(actor) } });
    return Object.fromEntries(rows.map((r) => [r.roleName, r.modules]));
  }

  async setRoleMatrix(
    actor: AuthUser,
    roleName: string,
    modules: ModulePermission[],
  ): Promise<RoleMatrix> {
    await this.ds
      .getRepository(RoleMatrixEntity)
      .save({ companyId: companyOf(actor), roleName, modules });
    await this.audit.log(actor, {
      category: 'admin',
      action: 'Role permissions saved',
      detail: roleName,
    });
    return this.roleMatrix(actor);
  }

  /* --------------------------- helpers --------------------------- */

  private async resolveRole(
    m: EntityManager,
    actor: AuthUser,
    key: string,
  ): Promise<RoleEntity> {
    // A built-in role or one of the actor's own company's roles. A Super Admin works on platform routes instead.
    const company = companyOf(actor);
    const role = await m.getRepository(RoleEntity).findOne({
      where: [
        { key, companyId: company },
        { key, companyId: IsNull() },
      ],
      relations: { permissions: true },
    });
    if (!role)
      throw badRequest('VALIDATION_FAILED', `Role "${key}" does not exist.`);
    if (role.kind === 'platform')
      throw forbidden('Only a Super Admin can grant the Super Admin role.');
    assertCanManage(actor, role);
    return role;
  }

  /** A user's practice, provider, technician and locations must be their own company's. */
  private async assertLinksInCompany(
    m: EntityManager,
    companyId: string | null,
    dto: UserFieldsDto,
  ): Promise<void> {
    const locations = [
      ...new Set([
        ...(dto.locationIds ?? []),
        ...(dto.primaryLocationId ? [dto.primaryLocationId] : []),
      ]),
    ];
    const linked = !!(
      dto.practiceId ||
      dto.technicianId ||
      dto.referringProviderId ||
      locations.length
    );
    if (!linked) return;
    const company = companyId ?? '__no_company__';
    const missing: string[] = [];
    if (
      dto.practiceId &&
      !(await m
        .getRepository(PracticeEntity)
        .exists({ where: { id: dto.practiceId, companyId: company } }))
    )
      missing.push('practiceId');
    if (
      dto.technicianId &&
      !(await m
        .getRepository(TechnicianEntity)
        .exists({ where: { id: dto.technicianId, companyId: company } }))
    )
      missing.push('technicianId');
    if (
      dto.referringProviderId &&
      !(await m
        .getRepository(ReferringProviderEntity)
        .exists({ where: { id: dto.referringProviderId, companyId: company } }))
    )
      missing.push('referringProviderId');
    if (
      locations.length &&
      (await m
        .getRepository(DiagoneLocationEntity)
        .count({ where: { id: In(locations), companyId: company } })) !==
        locations.length
    )
      missing.push('locationIds');
    if (missing.length)
      throw badRequest(
        'VALIDATION_FAILED',
        'Some linked records were not found in this company.',
        { fields: missing },
      );
  }

  /** Practice-scoped roles need a practice; technician-scoped roles need a technician profile. */
  private assertScopeLinks(role: RoleEntity, dto: UserFieldsDto): void {
    if (role.kind === 'platform') return;
    if (role.scope === 'practice' && !dto.practiceId)
      throw badRequest(
        'VALIDATION_FAILED',
        `${role.label} users must belong to a practice (practiceId).`,
      );
    if (role.scope === 'assigned' && !dto.technicianId)
      throw badRequest(
        'VALIDATION_FAILED',
        `${role.label} users need a technician profile (technicianId).`,
      );
    if (role.scope === 'location' && !dto.locationIds?.length)
      throw badRequest(
        'VALIDATION_FAILED',
        `${role.label} users need at least one Diagone location.`,
      );
  }

  private async assertNotLastSuperAdmin(
    m: EntityManager,
    userId: string,
  ): Promise<void> {
    const n = await m
      .getRepository(UserEntity)
      .count({
        where: {
          role: { kind: 'platform' },
          status: 'active',
          id: Not(userId),
        },
      });
    if (n === 0)
      throw conflict(
        'ROLE_PROTECTED',
        'At least one active Super Admin must remain.',
      );
  }

  private async setGroups(
    m: EntityManager,
    companyId: string,
    userId: string,
    groupIds: string[],
  ): Promise<void> {
    const unique = [...new Set(groupIds)];
    if (
      unique.length &&
      (await m
        .getRepository(UserGroupEntity)
        .count({ where: { id: In(unique), companyId } })) !== unique.length
    )
      throw badRequest('VALIDATION_FAILED', 'One or more groups do not exist.');
    await m.getRepository(UserGroupMemberEntity).delete({ userId });
    if (unique.length)
      await m
        .getRepository(UserGroupMemberEntity)
        .insert(unique.map((groupId) => ({ groupId, userId })));
  }
}
