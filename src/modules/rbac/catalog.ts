import { IsNull, Not, In, type EntityManager } from 'typeorm';
import {
  BUILT_IN_PERMISSIONS,
  PERMISSION_APPLIES_TO,
  kindMayHold,
  type KnownPermission,
  type BuiltInRoleKey,
  type RoleKind,
  type RoleScope,
} from '../../contracts/rbac';
import { newId } from '../../common/utils/ids';
import {
  PermissionEntity,
  RoleEntity,
  RolePermissionEntity,
} from '../../database/entities';

/**
 * The permission catalog and the built-in roles, defined in code. `syncCatalog` writes them to the
 * database on every start (and in the seed): permissions are updated to match the code, and a
 * built-in role that is missing is created. Existing roles are never changed here, so a Super
 * Admin's edits to a built-in role stay.
 */

export const PERMISSION_INFO: Record<
  KnownPermission,
  [module: string, label: string, description: string]
> = {
  'order:create': [
    'Orders',
    'Create orders',
    'Place portal orders and add patients.',
  ],
  'order:view_own_practice': [
    'Orders',
    'View practice orders',
    "See every order of the user's own practice.",
  ],
  'order:view_all': [
    'Orders',
    'View all orders',
    'See orders across all practices.',
  ],
  'order:view_assigned': [
    'Orders',
    'View assigned sessions',
    'See orders booked with the user as technician.',
  ],
  'order:cancel': [
    'Orders',
    'Cancel orders',
    'Cancel or reject an order with a reason.',
  ],
  'booking:confirm': [
    'Booking',
    'Confirm bookings',
    'Confirm held windows, assign technicians and move windows.',
  ],
  'booking:direct_book': [
    'Booking',
    'Book directly',
    'Book fax/email/EMR orders without a hold and manage open slots.',
  ],
  'insurance:view': [
    'Insurance',
    'View insurance',
    'See per-test insurance results.',
  ],
  'insurance:verify': [
    'Insurance',
    'Verify insurance',
    'Record insurance results and self-pay decisions.',
  ],
  'intake:manage': [
    'Intake',
    'Manage intake',
    'Work the fax/email inbox and place orders from referrals.',
  ],
  'schedule:view': [
    'Schedule',
    'View schedule',
    'See technician calendars and open slots.',
  ],
  'testing:perform': [
    'Testing',
    'Perform testing',
    'Run sessions, record answers and signatures, upload results.',
  ],
  'results:view': ['Results', 'View results', 'See submitted test results.'],
  'report:diagnose': [
    'Reports',
    'Diagnose',
    "Write, attest and finalize the doctor's diagnosis.",
  ],
  'report:sign_lab': [
    'Reports',
    'Sign as the lab specialist',
    'Read results and sign test reports at locations where the lab signs, or send results back to the technician.',
  ],
  'report:view_final': [
    'Reports',
    'View final reports',
    'Open finalized reports.',
  ],
  'report:resend': [
    'Reports',
    'Resend reports',
    'Resend a final report by email or fax.',
  ],
  'billing:manage': [
    'Billing',
    'Manage billing',
    'Generate, issue and settle invoices.',
  ],
  'audit:view': [
    'Audit',
    'View audit log',
    'Read the full activity and PHI-access log.',
  ],
  'phi:reveal': [
    'PHI',
    'Reveal identifiers',
    'See full date of birth, MRN and member id.',
  ],
  'phi:view_contact': [
    'PHI',
    'View contact details',
    "See patients' phone, email and address.",
  ],
  'practice:manage': [
    'Practices',
    'Manage own practice',
    'Edit the practice profile, locations, contacts and providers.',
  ],
  'practice:admin': [
    'Practices',
    'Administer practices',
    'Create practices, set pricing, bundles, tests and settings.',
  ],
  'user:manage': [
    'Users',
    'Manage users',
    'Create and edit users, and send their invitations.',
  ],
  'role:manage': [
    'Roles',
    'Manage roles & permissions',
    'Create custom roles, clone built-in ones and choose their permissions.',
  ],
  'company:profile': [
    'Company',
    'Edit company profile',
    "Change the company's logo and contact details shown on its reports.",
  ],
  'test:manage': [
    'Tests',
    'Manage tests',
    "Turn tests on or off, add the company's own, and set their questions, limits, preparation and report wording.",
  ],
  'company:manage': [
    'Platform',
    'Manage companies',
    'Create, rename, suspend and reactivate companies, and invite their owners.',
  ],
  'catalog:manage': [
    'Platform',
    'Manage the shared catalog',
    'Edit the tests, question sets and settings every company uses.',
  ],
  'user:impersonate': [
    'Platform',
    'Act as another user',
    'Sign in as another platform account for 30 minutes. Every action is audited.',
  ],
};

export interface BuiltInRole {
  key: BuiltInRoleKey;
  label: string;
  shortLabel: string;
  description: string;
  scope: RoleScope;
  kind: RoleKind;
  permissions: string[];
}

export const BUILT_IN_ROLES: BuiltInRole[] = [
  {
    key: 'superadmin',
    label: 'Super Admin',
    shortLabel: 'Super Admin',
    description:
      'Runs the platform: companies, the shared catalog and the built-in roles. Sees no company records.',
    scope: 'all',
    kind: 'platform',
    permissions: BUILT_IN_PERMISSIONS.filter((k) =>
      kindMayHold('platform', PERMISSION_APPLIES_TO[k] ?? 'company'),
    ),
  },
  {
    key: 'clinic',
    label: 'Clinic Admin / Front Desk',
    shortLabel: 'Clinic staff',
    description:
      'Creates orders, uploads documents, tracks bookings and receives final reports.',
    scope: 'practice',
    kind: 'practice',
    permissions: [
      'order:create',
      'order:view_own_practice',
      'order:cancel',
      'insurance:view',
      'report:view_final',
      'phi:reveal',
      'phi:view_contact',
      'practice:manage',
      'schedule:view',
    ],
  },
  {
    key: 'doctor',
    label: 'Referring Doctor',
    shortLabel: 'Doctor',
    description:
      'Orders tests, reviews Diagone results and signs the diagnosis.',
    scope: 'practice',
    kind: 'practice',
    permissions: [
      'order:create',
      'order:view_own_practice',
      'results:view',
      'report:diagnose',
      'report:view_final',
      'phi:reveal',
    ],
  },
  {
    key: 'lab_specialist',
    label: 'Lab Specialist',
    shortLabel: 'Specialist',
    description:
      'Reads test results and signs the test reports at their locations, where the lab signs.',
    scope: 'location',
    kind: 'operator',
    permissions: [
      'order:view_assigned',
      'results:view',
      'report:sign_lab',
      'report:view_final',
      'phi:reveal',
    ],
  },
  {
    key: 'technician',
    label: 'Diagone Technician',
    shortLabel: 'Technician',
    description:
      'Runs assigned sessions, records answers and signatures, uploads results.',
    scope: 'assigned',
    kind: 'operator',
    permissions: [
      'order:view_assigned',
      'schedule:view',
      'testing:perform',
      'phi:reveal',
    ],
  },
  {
    key: 'operations',
    label: 'Diagone Operations',
    shortLabel: 'Operations',
    description:
      'Runs intake, insurance checks, booking, technician assignment, delivery and invoicing.',
    scope: 'all',
    kind: 'operator',
    permissions: [
      'order:view_all',
      'order:cancel',
      'booking:confirm',
      'booking:direct_book',
      'insurance:view',
      'insurance:verify',
      'intake:manage',
      'schedule:view',
      'results:view',
      'report:view_final',
      'report:resend',
      'billing:manage',
      'audit:view',
      'phi:reveal',
      'phi:view_contact',
      'practice:admin',
      'order:create',
      'user:manage',
    ],
  },
];
// The owner holds everything operations holds, plus user, role and practice administration.
BUILT_IN_ROLES.push({
  key: 'company_owner',
  label: 'Company Owner',
  shortLabel: 'Owner',
  description: 'Runs the company: its users, roles, practices and every order.',
  scope: 'all',
  kind: 'operator',
  permissions: [
    ...new Set([
      ...BUILT_IN_ROLES.find((r) => r.key === 'operations')!.permissions,
      'user:manage',
      'role:manage',
      'practice:admin',
      'company:profile',
      'test:manage',
    ]),
  ],
});

/**
 * Brings the database in line with the code. Safe to run on every start: it takes an advisory lock,
 * so two instances starting together run it one after the other. `roleId` picks the id of a newly
 * created built-in role (the seed passes fixed ids); by default a new UUID.
 */
export async function syncCatalog(
  m: EntityManager,
  roleId: (key: BuiltInRoleKey) => string = () => newId(),
): Promise<void> {
  await m.query(`SELECT pg_advisory_xact_lock(hashtext('rbac_catalog'))`);
  await m.getRepository(PermissionEntity).upsert(
    BUILT_IN_PERMISSIONS.map((key) => ({
      key,
      module: PERMISSION_INFO[key][0],
      label: PERMISSION_INFO[key][1],
      description: PERMISSION_INFO[key][2],
      appliesTo: PERMISSION_APPLIES_TO[key] ?? 'company',
    })),
    ['key'],
  );
  // A key removed from the code goes, with its grants (role_permission cascades).
  await m
    .getRepository(PermissionEntity)
    .delete({ key: Not(In([...BUILT_IN_PERMISSIONS])) });
  for (const r of BUILT_IN_ROLES) {
    const exists = await m
      .getRepository(RoleEntity)
      .exists({ where: { key: r.key, companyId: IsNull() } });
    if (exists) continue;
    const id = roleId(r.key);
    await m.getRepository(RoleEntity).insert({
      id,
      companyId: null,
      key: r.key,
      label: r.label,
      shortLabel: r.shortLabel,
      description: r.description,
      home: 'dashboard',
      scope: r.scope,
      kind: r.kind,
      builtIn: true,
    });
    await m
      .getRepository(RolePermissionEntity)
      .insert(
        r.permissions.map((permissionKey) => ({ roleId: id, permissionKey })),
      );
  }
}
