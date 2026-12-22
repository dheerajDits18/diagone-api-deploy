import { IsNull, type EntityManager } from 'typeorm';
import { newId } from '../../common/utils/ids';
import { RoleEntity, RolePermissionEntity } from '../../database/entities';

/**
 * Gives a new company its own copy of every role template, with the template's permissions.
 * Later changes to a template do not reach companies that already exist. Returns role key -> id.
 */
export async function copyRoleTemplates(m: EntityManager, companyId: string): Promise<Map<string, string>> {
  const templates = await m.getRepository(RoleEntity).find({ where: { companyId: IsNull(), isSuperAdmin: false }, relations: { permissions: true }, order: { createdAt: 'ASC' } });
  const ids = new Map<string, string>();
  for (const t of templates) {
    const id = newId('role');
    await m.getRepository(RoleEntity).insert({
      id, companyId, key: t.key, label: t.label, shortLabel: t.shortLabel, description: t.description, home: t.home, scope: t.scope, isSuperAdmin: false, builtIn: t.builtIn,
    });
    if (t.permissions.length) await m.getRepository(RolePermissionEntity).insert(t.permissions.map((p) => ({ roleId: id, permissionKey: p.permissionKey })));
    ids.set(t.key, id);
  }
  return ids;
}
