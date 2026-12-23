import { notFound } from './errors';
import type { Permission, RoleScope } from '../contracts/rbac';

/** The authenticated caller, resolved from the access token on every request. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  /** The user's company. Null only for Super Admins, who belong to the platform. */
  companyId: string | null;
  roleId: string;
  roleKey: string;
  roleLabel: string;
  scope: RoleScope;
  /** A platform user (role kind "platform"): no company, only platform routes. */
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

/**
 * The caller's company, for records created inside it. A Super Admin belongs to no company and
 * works only on platform routes, so company routes answer 404 for them (they do not exist there).
 */
export function companyOf(user: Pick<AuthUser, 'companyId'>): string {
  if (!user.companyId) throw notFound();
  return user.companyId;
}

/** Platform actions (the shared catalog, companies, role templates): Super Admins only; others get 404. */
export function assertPlatformAdmin(
  user: Pick<AuthUser, 'isSuperAdmin'>,
): void {
  if (!user.isSuperAdmin) throw notFound();
}

/** Every role, the Super Admin's included, holds exactly the permissions granted to it. */
export function hasPermission(user: AuthUser, permission: Permission): boolean {
  return user.permissions.has(permission);
}
