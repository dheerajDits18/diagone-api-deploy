/**
 * Role-based access control contract, shared with the Diagone web app.
 *
 * Roles and permissions live in the database. Six built-in roles are shared by every company:
 * a Super Admin edits them, and a change reaches every company at once. A company adds its own
 * custom roles (often a clone of a built-in) and edits only those. RoleKey and Permission are
 * plain strings because custom roles exist; the known keys are listed for type-safe checks.
 *
 *   superadmin     platform   Diagone staff: companies, the shared catalog, built-in roles
 *   company_owner  operator   runs one company: users, roles, practices, every order
 *   operations     operator   operator back office
 *   technician     operator   runs assigned sessions
 *   clinic         practice   clinic admin and front desk
 *   doctor         practice   referring doctor
 *   lab_specialist operator   the lab's own specialist: reads results and signs reports at their locations
 *
 * A role's kind says who holds it. A platform user has no company and only platform
 * permissions; everyone else belongs to one company and holds only company permissions.
 */
export type BuiltInRoleKey =
  | 'superadmin'
  | 'clinic'
  | 'doctor'
  | 'technician'
  | 'operations'
  | 'company_owner'
  | 'lab_specialist';
export type RoleKey = string;

/** Who holds a role: Diagone platform staff, the operator's staff, or a practice's staff. */
export type RoleKind = 'platform' | 'operator' | 'practice';
export const ROLE_KINDS: RoleKind[] = ['platform', 'operator', 'practice'];

export const BUILT_IN_PERMISSIONS = [
  'order:create',
  'order:view_own_practice',
  'order:view_all',
  'order:view_assigned',
  'order:cancel',
  'booking:confirm',
  'booking:direct_book',
  'insurance:view',
  'insurance:verify',
  'intake:manage',
  'schedule:view',
  'testing:perform',
  'results:view',
  'report:diagnose',
  'report:sign_lab',
  'report:view_final',
  'report:resend',
  'billing:manage',
  'audit:view',
  'phi:reveal',
  'phi:view_contact',
  'practice:manage',
  'practice:admin',
  'user:manage',
  'role:manage',
  'company:profile',
  'test:manage',
  'company:manage',
  'catalog:manage',
  'user:impersonate',
] as const;

/** Which roles may hold a permission: platform roles, company roles, or both. */
export type PermissionAppliesTo = 'platform' | 'company' | 'both';

/** Built-in permissions that are not company-only. Every other built-in key applies to company roles. */
export const PERMISSION_APPLIES_TO: Partial<
  Record<KnownPermission, PermissionAppliesTo>
> = {
  'company:manage': 'platform',
  'catalog:manage': 'platform',
  'user:impersonate': 'platform',
  'user:manage': 'both',
  'role:manage': 'both',
  'audit:view': 'both',
};

/** Whether a role of this kind may hold a permission that applies to `appliesTo`. */
export function kindMayHold(
  kind: RoleKind,
  appliesTo: PermissionAppliesTo,
): boolean {
  return (
    appliesTo === 'both' || (kind === 'platform') === (appliesTo === 'platform')
  );
}

export type KnownPermission = (typeof BUILT_IN_PERMISSIONS)[number];
/** A permission key. Every key is a KnownPermission; the catalog is defined in code (no custom keys). */
export type Permission = KnownPermission | (string & {});

/**
 * Which records a role can see.
 *   practice: the user's own practice (clinic staff, referring doctors)
 *   assigned: orders booked with the user's technician profile
 *   location: orders at the user's Diagone locations
 *   all:      everything in the company (operations, owner); a platform user sees no company records
 */
export type RoleScope = 'practice' | 'assigned' | 'location' | 'all';

export interface PermissionDefinition {
  key: Permission;
  module: string;
  label: string;
  description: string;
  /** Which roles may hold it. */
  appliesTo: PermissionAppliesTo;
}

export interface RoleDefinition {
  key: RoleKey;
  label: string;
  shortLabel: string;
  description: string;
  persona: {
    name: string;
    title: string;
    org: string;
    /** Practice id for clinic-side roles, location id for Diagone roles. */
    scopeId: string;
    referringProviderId?: string;
    technicianId?: string;
  };
  permissions: Permission[];
  home: string;
  scope: RoleScope;
  kind: RoleKind;
  /** The platform Super Admin role (kind "platform"). It cannot be edited or deleted. */
  isSuperAdmin: boolean;
  /** Shared by every company (no company of its own). Only a Super Admin edits it; a company clones it instead. */
  shared: boolean;
  /** Seeded role: nobody deletes it. */
  builtIn: boolean;
}

export interface SessionInfo {
  role: RoleKey;
  startedAt: number;
  expiresAt: number;
  mfa: boolean;
}
