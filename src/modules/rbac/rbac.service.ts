import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, type EntityManager, type Repository } from 'typeorm';
import type { PermissionDefinition, RoleDefinition } from '../../contracts/rbac';
import { assertPlatformAdmin, type AuthUser } from '../../common/auth-user';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import { AuditService } from '../../core/audit.service';
import { CompanyEntity, PermissionEntity, RoleEntity, RolePermissionEntity, UserEntity } from '../../database/entities';
import type { CreatePermissionDto, CreateRoleDto, UpdatePermissionDto, UpdateRoleDto } from './rbac.dto';
import { toPermissionDefinition, toRoleDefinition } from './role-mapper';

/**
 * Which set of roles a call works on: a company's (its id), or the templates (null), which new
 * companies copy. The platform Super Admin role sits with the templates. `/roles` works on the
 * caller's own set; a Super Admin reaches a company's set through /admin/companies/:id/roles.
 */
export type RoleSet = string | null;
const inSet = (set: RoleSet) => set ?? IsNull();

/** The owner role keeps these, so a company can always manage its users and roles (SA12). */
const OWNER_ROLE = 'company_owner';
const OWNER_KEEPS = ['user:manage', 'role:manage'];

/**
 * Roles and permissions are data. A Super Admin (or any role holding
 * role:manage) creates roles, picks their data scope and permissions, and adds
 * custom permission keys. The Super Admin role itself is locked: it always
 * holds every permission, including ones created later.
 */
@Injectable()
export class RbacService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(RoleEntity) private readonly roles: Repository<RoleEntity>,
    @InjectRepository(PermissionEntity) private readonly perms: Repository<PermissionEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly audit: AuditService,
  ) {}

  async listPermissions(): Promise<PermissionDefinition[]> {
    const rows = await this.perms.find({ order: { module: 'ASC', key: 'ASC' } });
    return rows.map(toPermissionDefinition);
  }

  /** A company's roles exist only for a company that exists: anything else is not found. */
  async companySet(companyId: string): Promise<RoleSet> {
    if (!(await this.ds.getRepository(CompanyEntity).exists({ where: { id: companyId } }))) throw notFound('Company');
    return companyId;
  }

  async listRoles(set: RoleSet): Promise<(RoleDefinition & { userCount: number })[]> {
    const counts = this.users.createQueryBuilder('u').select('u.roleId', 'roleId').addSelect('COUNT(*)::int', 'n');
    if (set) counts.where('u.companyId = :set', { set });
    else counts.where('u.companyId IS NULL');
    const [rows, keys, n] = await Promise.all([
      this.roles.find({ where: { companyId: inSet(set) }, relations: { permissions: true }, order: { builtIn: 'DESC', createdAt: 'ASC' } }),
      this.allPermissionKeys(),
      counts.groupBy('u.roleId').getRawMany<{ roleId: string; n: number }>(),
    ]);
    const byRole = new Map(n.map((c) => [c.roleId, c.n]));
    return rows.map((r) => ({ ...toRoleDefinition(r, keys), userCount: byRole.get(r.id) ?? 0 }));
  }

  async getRole(set: RoleSet, key: string): Promise<RoleDefinition> {
    return toRoleDefinition(await this.findRole(set, key), await this.allPermissionKeys());
  }

  /** A new role is never a Super Admin role, whichever set it joins (SA11). */
  async createRole(actor: AuthUser, set: RoleSet, dto: CreateRoleDto): Promise<RoleDefinition> {
    if (await this.roles.exists({ where: { key: dto.key, companyId: inSet(set) } })) throw conflict('CONFLICT_UNIQUE', `A role with key "${dto.key}" already exists.`);
    await this.ds.transaction(async (m) => {
      await this.assertPermissionsExist(m, dto.permissions);
      this.assertCanGrant(actor, dto.permissions);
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
        isSuperAdmin: false,
        builtIn: false,
      });
      await this.replacePermissions(m, id, dto.permissions);
      await this.audit.log(actor, { category: 'admin', action: 'Role created', detail: `${dto.label} (${dto.key}), scope ${dto.scope}, ${dto.permissions.length} permission(s).`, entityId: id }, m);
    });
    return this.getRole(set, dto.key);
  }

  async updateRole(actor: AuthUser, set: RoleSet, key: string, dto: UpdateRoleDto): Promise<RoleDefinition> {
    const role = await this.findRole(set, key);
    if (role.isSuperAdmin) throw forbidden('The Super Admin role cannot be changed.');
    await this.ds.transaction(async (m) => {
      const patch: Partial<RoleEntity> = {};
      for (const k of ['label', 'shortLabel', 'description', 'home', 'scope'] as const) if (dto[k] !== undefined) (patch as Record<string, unknown>)[k] = dto[k];
      if (Object.keys(patch).length) await m.getRepository(RoleEntity).update(role.id, { ...patch, version: role.version + 1 });
      if (dto.permissions) {
        await this.assertPermissionsExist(m, dto.permissions);
        this.assertCanGrant(actor, dto.permissions);
        this.assertNotLockingOut(actor, role, dto.permissions);
        this.assertOwnerKeeps(role, dto.permissions);
        await this.replacePermissions(m, role.id, dto.permissions);
      }
      await this.audit.log(actor, { category: 'admin', action: 'Role updated', detail: `${role.label} (${role.key})${dto.permissions ? `: ${dto.permissions.length} permission(s)` : ''}.`, entityId: role.id }, m);
    });
    return this.getRole(set, key);
  }

  async setRolePermissions(actor: AuthUser, set: RoleSet, key: string, permissions: string[]): Promise<RoleDefinition> {
    return this.updateRole(actor, set, key, { permissions });
  }

  async deleteRole(actor: AuthUser, set: RoleSet, key: string): Promise<void> {
    const role = await this.findRole(set, key);
    if (role.builtIn || role.isSuperAdmin) throw conflict('ROLE_PROTECTED', 'Built-in roles cannot be deleted.');
    const inUse = await this.users.count({ where: { roleId: role.id } });
    if (inUse > 0) throw conflict('IN_USE', `${inUse} user(s) still have this role. Move them to another role first.`, { userCount: inUse });
    await this.ds.transaction(async (m) => {
      await m.getRepository(RoleEntity).delete(role.id);
      await this.audit.log(actor, { category: 'admin', action: 'Role deleted', detail: `${role.label} (${role.key}).`, entityId: role.id }, m);
    });
  }

  /** Permission keys are one platform catalog: Super Admins only (D3). grantToRoles names templates. */
  async createPermission(actor: AuthUser, dto: CreatePermissionDto): Promise<PermissionDefinition> {
    assertPlatformAdmin(actor);
    if (await this.perms.exists({ where: { key: dto.key } })) throw conflict('CONFLICT_UNIQUE', `Permission "${dto.key}" already exists.`);
    await this.ds.transaction(async (m) => {
      await m.getRepository(PermissionEntity).insert({ key: dto.key, module: dto.module, label: dto.label, description: dto.description ?? '', builtIn: false });
      if (dto.grantToRoles?.length) {
        const roles = await m.getRepository(RoleEntity).find({ where: { key: In(dto.grantToRoles), companyId: IsNull() } });
        if (roles.length !== dto.grantToRoles.length) throw badRequest('VALIDATION_FAILED', 'One or more roles in grantToRoles do not exist.');
        const grantable = roles.filter((r) => !r.isSuperAdmin);
        if (grantable.length) await m.getRepository(RolePermissionEntity).insert(grantable.map((r) => ({ roleId: r.id, permissionKey: dto.key })));
      }
      await this.audit.log(actor, { category: 'admin', action: 'Permission created', detail: `${dto.key} (${dto.label}).`, entityId: dto.key }, m);
    });
    return toPermissionDefinition(await this.perms.findOneByOrFail({ key: dto.key }));
  }

  async updatePermission(actor: AuthUser, key: string, dto: UpdatePermissionDto): Promise<PermissionDefinition> {
    assertPlatformAdmin(actor);
    const p = await this.perms.findOne({ where: { key } });
    if (!p) throw notFound('Permission');
    await this.perms.update(key, { ...(dto.module ? { module: dto.module } : {}), ...(dto.label ? { label: dto.label } : {}), ...(dto.description !== undefined ? { description: dto.description } : {}) });
    await this.audit.log(actor, { category: 'admin', action: 'Permission updated', detail: key, entityId: key });
    return toPermissionDefinition(await this.perms.findOneByOrFail({ key }));
  }

  async deletePermission(actor: AuthUser, key: string): Promise<void> {
    assertPlatformAdmin(actor);
    const p = await this.perms.findOne({ where: { key } });
    if (!p) throw notFound('Permission');
    if (p.builtIn) throw conflict('PERMISSION_PROTECTED', 'Built-in permissions are enforced by the API and cannot be deleted.');
    await this.ds.transaction(async (m) => {
      await m.getRepository(PermissionEntity).delete(key);
      await this.audit.log(actor, { category: 'admin', action: 'Permission deleted', detail: key, entityId: key }, m);
    });
  }

  private async findRole(set: RoleSet, key: string): Promise<RoleEntity> {
    const role = await this.roles.findOne({ where: { key, companyId: inSet(set) }, relations: { permissions: true } });
    if (!role) throw notFound('Role');
    return role;
  }

  private async allPermissionKeys(): Promise<string[]> {
    return (await this.perms.find({ select: { key: true }, order: { key: 'ASC' } })).map((p) => p.key);
  }

  private async assertPermissionsExist(m: EntityManager, keys: string[]): Promise<void> {
    const unique = [...new Set(keys)];
    if (!unique.length) return;
    const found = await m.getRepository(PermissionEntity).count({ where: { key: In(unique) } });
    if (found !== unique.length) {
      const known = new Set((await m.getRepository(PermissionEntity).find({ where: { key: In(unique) } })).map((p) => p.key));
      throw badRequest('VALIDATION_FAILED', 'Some permissions do not exist.', { unknown: unique.filter((k) => !known.has(k)) });
    }
  }

  /** No privilege escalation: a non-Super-Admin manager can only grant permissions they hold. */
  private assertCanGrant(actor: AuthUser, keys: string[]): void {
    if (actor.isSuperAdmin) return;
    const missing = keys.filter((k) => !actor.permissions.has(k));
    if (missing.length) throw forbidden(`You can only grant permissions you hold yourself. Missing: ${missing.join(', ')}.`);
  }

  /** Stops a manager from removing role:manage from their own role. */
  private assertNotLockingOut(actor: AuthUser, role: RoleEntity, keys: string[]): void {
    if (!actor.isSuperAdmin && actor.roleId === role.id && !keys.includes('role:manage')) {
      throw conflict('ROLE_PROTECTED', 'You cannot remove role:manage from your own role.');
    }
  }

  /** Nobody, a Super Admin included, takes user:manage or role:manage out of an owner role or its template. */
  private assertOwnerKeeps(role: RoleEntity, keys: string[]): void {
    if (role.key !== OWNER_ROLE) return;
    const lost = OWNER_KEEPS.filter((k) => !keys.includes(k));
    if (lost.length) throw conflict('ROLE_PROTECTED', `The owner role always keeps ${OWNER_KEEPS.join(' and ')}. Missing: ${lost.join(', ')}.`);
  }

  private async replacePermissions(m: EntityManager, roleId: string, keys: string[]): Promise<void> {
    await m.getRepository(RolePermissionEntity).delete({ roleId });
    const unique = [...new Set(keys)];
    if (unique.length) await m.getRepository(RolePermissionEntity).insert(unique.map((permissionKey) => ({ roleId, permissionKey })));
  }
}
