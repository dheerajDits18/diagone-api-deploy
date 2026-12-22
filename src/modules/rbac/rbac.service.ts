import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, type EntityManager, type Repository } from 'typeorm';
import type { PermissionDefinition, RoleDefinition } from '../../contracts/rbac';
import type { AuthUser } from '../../common/auth-user';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import { AuditService } from '../../core/audit.service';
import { PermissionEntity, RoleEntity, RolePermissionEntity, UserEntity } from '../../database/entities';
import type { CreatePermissionDto, CreateRoleDto, UpdatePermissionDto, UpdateRoleDto } from './rbac.dto';
import { toPermissionDefinition, toRoleDefinition } from './role-mapper';

/**
 * The roles a caller works on: their own company's, or for a Super Admin (no company) the
 * templates, which new companies copy. The platform Super Admin role sits with the templates.
 */
const roleOwner = (actor: Pick<AuthUser, 'companyId'>) => actor.companyId ?? IsNull();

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

  async listRoles(actor: AuthUser): Promise<(RoleDefinition & { userCount: number })[]> {
    const [rows, keys, counts] = await Promise.all([
      this.roles.find({ where: { companyId: roleOwner(actor) }, relations: { permissions: true }, order: { builtIn: 'DESC', createdAt: 'ASC' } }),
      this.allPermissionKeys(),
      this.users.createQueryBuilder('u').select('u.roleId', 'roleId').addSelect('COUNT(*)::int', 'n').groupBy('u.roleId').getRawMany<{ roleId: string; n: number }>(),
    ]);
    const byRole = new Map(counts.map((c) => [c.roleId, c.n]));
    return rows.map((r) => ({ ...toRoleDefinition(r, keys), userCount: byRole.get(r.id) ?? 0 }));
  }

  async getRole(actor: AuthUser, key: string): Promise<RoleDefinition> {
    return toRoleDefinition(await this.findRole(actor, key), await this.allPermissionKeys());
  }

  async createRole(actor: AuthUser, dto: CreateRoleDto): Promise<RoleDefinition> {
    if (await this.roles.exists({ where: { key: dto.key, companyId: roleOwner(actor) } })) throw conflict('CONFLICT_UNIQUE', `A role with key "${dto.key}" already exists.`);
    await this.ds.transaction(async (m) => {
      await this.assertPermissionsExist(m, dto.permissions);
      this.assertCanGrant(actor, dto.permissions);
      const id = newId('role');
      await m.getRepository(RoleEntity).insert({
        id,
        companyId: actor.companyId,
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
    return this.getRole(actor, dto.key);
  }

  async updateRole(actor: AuthUser, key: string, dto: UpdateRoleDto): Promise<RoleDefinition> {
    const role = await this.findRole(actor, key);
    if (role.isSuperAdmin) throw forbidden('The Super Admin role cannot be changed.');
    await this.ds.transaction(async (m) => {
      const patch: Partial<RoleEntity> = {};
      for (const k of ['label', 'shortLabel', 'description', 'home', 'scope'] as const) if (dto[k] !== undefined) (patch as Record<string, unknown>)[k] = dto[k];
      if (Object.keys(patch).length) await m.getRepository(RoleEntity).update(role.id, { ...patch, version: role.version + 1 });
      if (dto.permissions) {
        await this.assertPermissionsExist(m, dto.permissions);
        this.assertCanGrant(actor, dto.permissions);
        this.assertNotLockingOut(actor, role, dto.permissions);
        await this.replacePermissions(m, role.id, dto.permissions);
      }
      await this.audit.log(actor, { category: 'admin', action: 'Role updated', detail: `${role.label} (${role.key})${dto.permissions ? `: ${dto.permissions.length} permission(s)` : ''}.`, entityId: role.id }, m);
    });
    return this.getRole(actor, key);
  }

  async setRolePermissions(actor: AuthUser, key: string, permissions: string[]): Promise<RoleDefinition> {
    return this.updateRole(actor, key, { permissions });
  }

  async deleteRole(actor: AuthUser, key: string): Promise<void> {
    const role = await this.findRole(actor, key);
    if (role.builtIn || role.isSuperAdmin) throw conflict('ROLE_PROTECTED', 'Built-in roles cannot be deleted.');
    const inUse = await this.users.count({ where: { roleId: role.id } });
    if (inUse > 0) throw conflict('IN_USE', `${inUse} user(s) still have this role. Move them to another role first.`, { userCount: inUse });
    await this.ds.transaction(async (m) => {
      await m.getRepository(RoleEntity).delete(role.id);
      await this.audit.log(actor, { category: 'admin', action: 'Role deleted', detail: `${role.label} (${role.key}).`, entityId: role.id }, m);
    });
  }

  async createPermission(actor: AuthUser, dto: CreatePermissionDto): Promise<PermissionDefinition> {
    if (await this.perms.exists({ where: { key: dto.key } })) throw conflict('CONFLICT_UNIQUE', `Permission "${dto.key}" already exists.`);
    await this.ds.transaction(async (m) => {
      await m.getRepository(PermissionEntity).insert({ key: dto.key, module: dto.module, label: dto.label, description: dto.description ?? '', builtIn: false });
      if (dto.grantToRoles?.length) {
        const roles = await m.getRepository(RoleEntity).find({ where: { key: In(dto.grantToRoles), companyId: roleOwner(actor) } });
        if (roles.length !== dto.grantToRoles.length) throw badRequest('VALIDATION_FAILED', 'One or more roles in grantToRoles do not exist.');
        const grantable = roles.filter((r) => !r.isSuperAdmin);
        if (grantable.length) await m.getRepository(RolePermissionEntity).insert(grantable.map((r) => ({ roleId: r.id, permissionKey: dto.key })));
      }
      await this.audit.log(actor, { category: 'admin', action: 'Permission created', detail: `${dto.key} (${dto.label}).`, entityId: dto.key }, m);
    });
    return toPermissionDefinition(await this.perms.findOneByOrFail({ key: dto.key }));
  }

  async updatePermission(actor: AuthUser, key: string, dto: UpdatePermissionDto): Promise<PermissionDefinition> {
    const p = await this.perms.findOne({ where: { key } });
    if (!p) throw notFound('Permission');
    await this.perms.update(key, { ...(dto.module ? { module: dto.module } : {}), ...(dto.label ? { label: dto.label } : {}), ...(dto.description !== undefined ? { description: dto.description } : {}) });
    await this.audit.log(actor, { category: 'admin', action: 'Permission updated', detail: key, entityId: key });
    return toPermissionDefinition(await this.perms.findOneByOrFail({ key }));
  }

  async deletePermission(actor: AuthUser, key: string): Promise<void> {
    const p = await this.perms.findOne({ where: { key } });
    if (!p) throw notFound('Permission');
    if (p.builtIn) throw conflict('PERMISSION_PROTECTED', 'Built-in permissions are enforced by the API and cannot be deleted.');
    await this.ds.transaction(async (m) => {
      await m.getRepository(PermissionEntity).delete(key);
      await this.audit.log(actor, { category: 'admin', action: 'Permission deleted', detail: key, entityId: key }, m);
    });
  }

  private async findRole(actor: AuthUser, key: string): Promise<RoleEntity> {
    const role = await this.roles.findOne({ where: { key, companyId: roleOwner(actor) }, relations: { permissions: true } });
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

  private async replacePermissions(m: EntityManager, roleId: string, keys: string[]): Promise<void> {
    await m.getRepository(RolePermissionEntity).delete({ roleId });
    const unique = [...new Set(keys)];
    if (unique.length) await m.getRepository(RolePermissionEntity).insert(unique.map((permissionKey) => ({ roleId, permissionKey })));
  }
}
