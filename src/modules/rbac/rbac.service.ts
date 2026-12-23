import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  In,
  IsNull,
  Not,
  type EntityManager,
  type FindOptionsWhere,
  type Repository,
} from 'typeorm';
import {
  kindMayHold,
  type PermissionDefinition,
  type RoleDefinition,
  type RoleKind,
} from '../../contracts/rbac';
import { assertPlatformAdmin, type AuthUser } from '../../common/auth-user';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import { AuditService } from '../../core/audit.service';
import {
  CompanyEntity,
  PermissionEntity,
  RoleEntity,
  RolePermissionEntity,
  UserEntity,
} from '../../database/entities';
import type {
  CloneRoleDto,
  CreatePermissionDto,
  CreateRoleDto,
  UpdatePermissionDto,
  UpdateRoleDto,
} from './rbac.dto';
import { toPermissionDefinition, toRoleDefinition } from './role-mapper';

/**
 * Which roles a call works on. A company id: the shared built-in roles (read-only there) plus that
 * company's custom roles. Null: the platform view, where a Super Admin edits the built-in roles.
 * `/roles` works on the caller's own set; a Super Admin reaches a company's set through
 * /admin/companies/:id/roles.
 */
export type RoleSet = string | null;

/** Roles visible in a set: a company sees the built-ins (not the platform role) and its own roles. */
function visible(set: RoleSet): FindOptionsWhere<RoleEntity>[] {
  return set
    ? [
        { companyId: set },
        { companyId: IsNull(), kind: Not('platform' as RoleKind) },
      ]
    : [{ companyId: IsNull() }];
}

/** The owner role keeps these, so a company can always manage its users and roles (SA12). */
const OWNER_ROLE = 'company_owner';
const OWNER_KEEPS = ['user:manage', 'role:manage'];

const SHARED =
  'Built-in roles are shared by every company. Clone it to make your own version.';

/**
 * Roles and permissions are data. Built-in roles are shared by every company and edited only by a
 * Super Admin, so a change reaches every company at once (SA10). A company holding role:manage
 * creates, clones, edits and deletes its own custom roles. The Super Admin role is locked.
 */
@Injectable()
export class RbacService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(RoleEntity)
    private readonly roles: Repository<RoleEntity>,
    @InjectRepository(PermissionEntity)
    private readonly perms: Repository<PermissionEntity>,
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
    private readonly audit: AuditService,
  ) {}

  async listPermissions(): Promise<PermissionDefinition[]> {
    const rows = await this.perms.find({
      order: { module: 'ASC', key: 'ASC' },
    });
    return rows.map(toPermissionDefinition);
  }

  /** A company's roles exist only for a company that exists: anything else is not found. */
  async companySet(companyId: string): Promise<RoleSet> {
    if (
      !(await this.ds
        .getRepository(CompanyEntity)
        .exists({ where: { id: companyId } }))
    )
      throw notFound('Company');
    return companyId;
  }

  /** In a company, user counts are that company's users; in the platform view, every user of each role. */
  async listRoles(
    set: RoleSet,
  ): Promise<(RoleDefinition & { userCount: number })[]> {
    const counts = this.users
      .createQueryBuilder('u')
      .select('u.roleId', 'roleId')
      .addSelect('COUNT(*)::int', 'n');
    if (set) counts.where('u.companyId = :set', { set });
    const [rows, n] = await Promise.all([
      this.roles.find({
        where: visible(set),
        relations: { permissions: true },
        order: { builtIn: 'DESC', createdAt: 'ASC' },
      }),
      counts.groupBy('u.roleId').getRawMany<{ roleId: string; n: number }>(),
    ]);
    const byRole = new Map(n.map((c) => [c.roleId, c.n]));
    return rows.map((r) => ({
      ...toRoleDefinition(r),
      userCount: byRole.get(r.id) ?? 0,
    }));
  }

  async getRole(set: RoleSet, key: string): Promise<RoleDefinition> {
    return toRoleDefinition(await this.findRole(set, key));
  }

  /**
   * In a company, a new custom role; in the platform view, a new built-in role shared by every
   * company. A new role is never a platform role (SA11), and a custom key never repeats a built-in key.
   */
  async createRole(
    actor: AuthUser,
    set: RoleSet,
    dto: CreateRoleDto,
  ): Promise<RoleDefinition> {
    const kind: RoleKind =
      dto.kind ?? (dto.scope === 'practice' ? 'practice' : 'operator');
    await this.ds.transaction(async (m) => {
      await this.assertKeyFree(m, set, dto.key);
      await this.assertGrantable(m, actor, kind, dto.permissions);
      const id = newId('role');
      await m.getRepository(RoleEntity).insert({
        id,
        companyId: set,
        key: dto.key,
        label: dto.label,
        shortLabel: dto.shortLabel ?? dto.label,
        description: dto.description ?? '',
        home: dto.home ?? 'dashboard',
        scope: dto.scope,
        kind,
        builtIn: false,
      });
      await this.replacePermissions(m, id, dto.permissions);
      await this.audit.log(
        actor,
        {
          category: 'admin',
          action: 'Role created',
          detail: `${dto.label} (${dto.key}), scope ${dto.scope}, ${dto.permissions.length} permission(s).`,
          entityId: id,
        },
        m,
      );
    });
    return this.getRole(set, dto.key);
  }

  /** A copy of any role the caller can see, as a new role of this set: the way a company changes a built-in role (U2). */
  async cloneRole(
    actor: AuthUser,
    set: RoleSet,
    key: string,
    dto: CloneRoleDto,
  ): Promise<RoleDefinition> {
    const source = await this.findRole(set, key);
    if (source.kind === 'platform')
      throw forbidden('The Super Admin role cannot be cloned.');
    return this.createRole(actor, set, {
      key: dto.key,
      label: dto.label ?? `${source.label} (copy)`,
      shortLabel: source.shortLabel,
      description: source.description,
      home: source.home,
      scope: source.scope,
      kind: source.kind,
      permissions: (source.permissions ?? []).map((p) => p.permissionKey),
    });
  }

  async updateRole(
    actor: AuthUser,
    set: RoleSet,
    key: string,
    dto: UpdateRoleDto,
  ): Promise<RoleDefinition> {
    const role = await this.findRole(set, key);
    this.assertEditable(set, role);
    await this.ds.transaction(async (m) => {
      const patch: Partial<RoleEntity> = {};
      for (const k of [
        'label',
        'shortLabel',
        'description',
        'home',
        'scope',
      ] as const)
        if (dto[k] !== undefined)
          (patch as Record<string, unknown>)[k] = dto[k];
      if (Object.keys(patch).length)
        await m
          .getRepository(RoleEntity)
          .update(role.id, { ...patch, version: role.version + 1 });
      if (dto.permissions) {
        await this.assertGrantable(m, actor, role.kind, dto.permissions);
        this.assertNotLockingOut(actor, role, dto.permissions);
        this.assertOwnerKeeps(role, dto.permissions);
        await this.replacePermissions(m, role.id, dto.permissions);
      }
      await this.audit.log(
        actor,
        {
          category: 'admin',
          action: 'Role updated',
          detail: `${role.label} (${role.key})${dto.permissions ? `: ${dto.permissions.length} permission(s)` : ''}.`,
          entityId: role.id,
        },
        m,
      );
    });
    return this.getRole(set, key);
  }

  async setRolePermissions(
    actor: AuthUser,
    set: RoleSet,
    key: string,
    permissions: string[],
  ): Promise<RoleDefinition> {
    return this.updateRole(actor, set, key, { permissions });
  }

  async deleteRole(actor: AuthUser, set: RoleSet, key: string): Promise<void> {
    const role = await this.findRole(set, key);
    if (role.builtIn || role.kind === 'platform')
      throw conflict('ROLE_PROTECTED', 'Built-in roles cannot be deleted.');
    this.assertEditable(set, role);
    const inUse = await this.users.count({ where: { roleId: role.id } });
    if (inUse > 0)
      throw conflict(
        'IN_USE',
        `${inUse} user(s) still have this role. Move them to another role first.`,
        { userCount: inUse },
      );
    await this.ds.transaction(async (m) => {
      await m.getRepository(RoleEntity).delete(role.id);
      await this.audit.log(
        actor,
        {
          category: 'admin',
          action: 'Role deleted',
          detail: `${role.label} (${role.key}).`,
          entityId: role.id,
        },
        m,
      );
    });
  }

  /** Permission keys are one platform catalog: Super Admins only (D3). grantToRoles names built-in roles. */
  async createPermission(
    actor: AuthUser,
    dto: CreatePermissionDto,
  ): Promise<PermissionDefinition> {
    assertPlatformAdmin(actor);
    if (await this.perms.exists({ where: { key: dto.key } }))
      throw conflict(
        'CONFLICT_UNIQUE',
        `Permission "${dto.key}" already exists.`,
      );
    await this.ds.transaction(async (m) => {
      await m
        .getRepository(PermissionEntity)
        .insert({
          key: dto.key,
          module: dto.module,
          label: dto.label,
          description: dto.description ?? '',
          builtIn: false,
          appliesTo: 'company',
        });
      if (dto.grantToRoles?.length) {
        const roles = await m
          .getRepository(RoleEntity)
          .find({ where: { key: In(dto.grantToRoles), companyId: IsNull() } });
        if (roles.length !== dto.grantToRoles.length)
          throw badRequest(
            'VALIDATION_FAILED',
            'One or more roles in grantToRoles do not exist.',
          );
        const grantable = roles.filter((r) => r.kind !== 'platform');
        if (grantable.length)
          await m
            .getRepository(RolePermissionEntity)
            .insert(
              grantable.map((r) => ({ roleId: r.id, permissionKey: dto.key })),
            );
      }
      await this.audit.log(
        actor,
        {
          category: 'admin',
          action: 'Permission created',
          detail: `${dto.key} (${dto.label}).`,
          entityId: dto.key,
        },
        m,
      );
    });
    return toPermissionDefinition(
      await this.perms.findOneByOrFail({ key: dto.key }),
    );
  }

  async updatePermission(
    actor: AuthUser,
    key: string,
    dto: UpdatePermissionDto,
  ): Promise<PermissionDefinition> {
    assertPlatformAdmin(actor);
    const p = await this.perms.findOne({ where: { key } });
    if (!p) throw notFound('Permission');
    await this.perms.update(key, {
      ...(dto.module ? { module: dto.module } : {}),
      ...(dto.label ? { label: dto.label } : {}),
      ...(dto.description !== undefined
        ? { description: dto.description }
        : {}),
    });
    await this.audit.log(actor, {
      category: 'admin',
      action: 'Permission updated',
      detail: key,
      entityId: key,
    });
    return toPermissionDefinition(await this.perms.findOneByOrFail({ key }));
  }

  async deletePermission(actor: AuthUser, key: string): Promise<void> {
    assertPlatformAdmin(actor);
    const p = await this.perms.findOne({ where: { key } });
    if (!p) throw notFound('Permission');
    if (p.builtIn)
      throw conflict(
        'PERMISSION_PROTECTED',
        'Built-in permissions are enforced by the API and cannot be deleted.',
      );
    await this.ds.transaction(async (m) => {
      await m.getRepository(PermissionEntity).delete(key);
      await this.audit.log(
        actor,
        {
          category: 'admin',
          action: 'Permission deleted',
          detail: key,
          entityId: key,
        },
        m,
      );
    });
  }

  private async findRole(set: RoleSet, key: string): Promise<RoleEntity> {
    const role = await this.roles.findOne({
      where: visible(set).map((w) => ({ ...w, key })),
      relations: { permissions: true },
    });
    if (!role) throw notFound('Role');
    return role;
  }

  /** The Super Admin role is locked; in a company, only the company's own roles change. */
  private assertEditable(set: RoleSet, role: RoleEntity): void {
    if (role.kind === 'platform')
      throw forbidden('The Super Admin role cannot be changed.');
    if (set !== null && role.companyId === null) throw forbidden(SHARED);
  }

  /** Built-in keys are reserved everywhere; a custom key is unique within its company. */
  private async assertKeyFree(
    m: EntityManager,
    set: RoleSet,
    key: string,
  ): Promise<void> {
    const taken = await m
      .getRepository(RoleEntity)
      .exists({
        where: [
          { key, companyId: IsNull() },
          ...(set
            ? [{ key, companyId: set }]
            : [{ key, companyId: Not(IsNull()) }]),
        ],
      });
    if (taken)
      throw conflict(
        'CONFLICT_UNIQUE',
        `A role with key "${key}" already exists.`,
      );
  }

  /** The permissions exist, suit the role's kind, and (for anyone but a Super Admin) are held by the actor. */
  private async assertGrantable(
    m: EntityManager,
    actor: AuthUser,
    kind: RoleKind,
    keys: string[],
  ): Promise<void> {
    const unique = [...new Set(keys)];
    if (!unique.length) return;
    const found = await m
      .getRepository(PermissionEntity)
      .find({ where: { key: In(unique) } });
    if (found.length !== unique.length) {
      const known = new Set(found.map((p) => p.key));
      throw badRequest('VALIDATION_FAILED', 'Some permissions do not exist.', {
        unknown: unique.filter((k) => !known.has(k)),
      });
    }
    const unfit = found
      .filter((p) => !kindMayHold(kind, p.appliesTo))
      .map((p) => p.key);
    if (unfit.length)
      throw badRequest(
        'VALIDATION_FAILED',
        `These permissions do not apply to ${kind} roles: ${unfit.join(', ')}.`,
        { unknown: unfit },
      );
    // No privilege escalation: a non-Super-Admin manager can only grant permissions they hold.
    if (actor.isSuperAdmin) return;
    const missing = unique.filter((k) => !actor.permissions.has(k));
    if (missing.length)
      throw forbidden(
        `You can only grant permissions you hold yourself. Missing: ${missing.join(', ')}.`,
      );
  }

  /** Stops a manager from removing role:manage from their own role. */
  private assertNotLockingOut(
    actor: AuthUser,
    role: RoleEntity,
    keys: string[],
  ): void {
    if (
      !actor.isSuperAdmin &&
      actor.roleId === role.id &&
      !keys.includes('role:manage')
    ) {
      throw conflict(
        'ROLE_PROTECTED',
        'You cannot remove role:manage from your own role.',
      );
    }
  }

  /** Nobody, a Super Admin included, takes user:manage or role:manage out of the owner role. */
  private assertOwnerKeeps(role: RoleEntity, keys: string[]): void {
    if (role.key !== OWNER_ROLE) return;
    const lost = OWNER_KEEPS.filter((k) => !keys.includes(k));
    if (lost.length)
      throw conflict(
        'ROLE_PROTECTED',
        `The owner role always keeps ${OWNER_KEEPS.join(' and ')}. Missing: ${lost.join(', ')}.`,
      );
  }

  private async replacePermissions(
    m: EntityManager,
    roleId: string,
    keys: string[],
  ): Promise<void> {
    await m.getRepository(RolePermissionEntity).delete({ roleId });
    const unique = [...new Set(keys)];
    if (unique.length)
      await m
        .getRepository(RolePermissionEntity)
        .insert(unique.map((permissionKey) => ({ roleId, permissionKey })));
  }
}
