import type { Permission, RoleScope } from '../contracts/rbac';

/** The authenticated caller, resolved from the access token on every request. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  roleId: string;
  roleKey: string;
  roleLabel: string;
  scope: RoleScope;
  isSuperAdmin: boolean;
  permissions: Set<Permission>;
  practiceId: string | null;
  technicianId: string | null;
  referringProviderId: string | null;
  locationIds: string[];
  groupIds: string[];
  /** Refresh-token family of the signed-in session (the access token's `sid`). Absent for impersonation tokens. */
  sessionId?: string;
  /** Access tokens issued before this time are refused. */
  passwordChangedAt?: Date | null;
  /** Set when a Super Admin is acting as this user. */
  impersonatorId?: string;
  ip?: string;
  requestId?: string;
}

export function hasPermission(user: AuthUser, permission: Permission): boolean {
  return user.isSuperAdmin || user.permissions.has(permission);
}
