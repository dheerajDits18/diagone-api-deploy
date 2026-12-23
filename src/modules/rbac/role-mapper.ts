import type {
  Permission,
  PermissionDefinition,
  RoleDefinition,
} from '../../contracts/rbac';
import type { PermissionEntity, RoleEntity } from '../../database/entities';

export type Persona = RoleDefinition['persona'];

const EMPTY_PERSONA: Persona = { name: '', title: '', org: '', scopeId: '' };

/** RoleEntity -> the web app's RoleDefinition. Every role lists exactly the permissions it holds. */
export function toRoleDefinition(
  role: RoleEntity,
  persona: Persona = EMPTY_PERSONA,
): RoleDefinition {
  const permissions: Permission[] = (role.permissions ?? [])
    .map((p) => p.permissionKey)
    .sort();
  return {
    key: role.key,
    label: role.label,
    shortLabel: role.shortLabel,
    description: role.description,
    persona,
    permissions,
    home: role.home,
    scope: role.scope,
    kind: role.kind,
    isSuperAdmin: role.kind === 'platform',
    shared: role.companyId === null,
    builtIn: role.builtIn,
  };
}

export function toPermissionDefinition(
  p: PermissionEntity,
): PermissionDefinition {
  return {
    key: p.key,
    module: p.module,
    label: p.label,
    description: p.description,
    builtIn: p.builtIn,
    appliesTo: p.appliesTo,
  };
}
