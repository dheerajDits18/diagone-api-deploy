/**
 * Role-based access control contract, shared with the Diagone web app.
 *
 * Roles and permissions live in the database. The five built-in roles below are
 * seeded and cannot be deleted; a Super Admin can create more roles, and more
 * permission keys, at runtime. That is why RoleKey and Permission are plain
 * strings: the known keys are listed for type-safe checks in code.
 *
 *   Super Admin                      -> superadmin  (every permission, including ones added later)
 *   Clinic Admin + Front-Desk Staff  -> clinic      (practice admin and front desk)
 *   Doctor                           -> doctor      (referring doctor)
 *   Equipment / Test Provider        -> technician  (Diagone technician)
 *   (provider back office)           -> operations  (Diagone operations and admin)
 *   Company owner                    -> company_owner (runs one company: users, roles, practices, orders)
 *
 * Super Admin is a platform role with no company. Every other role belongs to one company; a role
 * with no company and no Super Admin flag is a template, copied into each new company.
 */
export type BuiltInRoleKey = "superadmin" | "clinic" | "doctor" | "technician" | "operations" | "company_owner";
export type RoleKey = string;

export const BUILT_IN_PERMISSIONS = [
  "order:create",
  "order:view_own_practice",
  "order:view_all",
  "order:view_assigned",
  "order:cancel",
  "booking:confirm",
  "booking:direct_book",
  "insurance:view",
  "insurance:verify",
  "intake:manage",
  "schedule:view",
  "testing:perform",
  "results:view",
  "report:diagnose",
  "report:view_final",
  "report:resend",
  "billing:manage",
  "audit:view",
  "phi:reveal",
  "phi:view_contact",
  "practice:manage",
  "practice:admin",
  "user:manage",
  "role:manage",
] as const;

export type KnownPermission = (typeof BUILT_IN_PERMISSIONS)[number];
/** A permission key. Built-in keys are KnownPermission; custom keys are created by a Super Admin. */
export type Permission = KnownPermission | (string & {});

/**
 * Which records a role can see.
 *   practice: the user's own practice (clinic staff, referring doctors)
 *   assigned: orders booked with the user's technician profile
 *   location: orders at the user's Diagone locations
 *   all:      everything (operations, Super Admin)
 */
export type RoleScope = "practice" | "assigned" | "location" | "all";

export interface PermissionDefinition {
  key: Permission;
  module: string;
  label: string;
  description: string;
  /** Built-in permissions are enforced by the API and cannot be deleted. */
  builtIn: boolean;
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
  /** Holds every permission, including permissions created later. Cannot be edited or deleted. */
  isSuperAdmin: boolean;
  /** Seeded role: can be edited (except Super Admin) but not deleted. */
  builtIn: boolean;
}

export interface SessionInfo {
  role: RoleKey;
  startedAt: number;
  expiresAt: number;
  mfa: boolean;
}
