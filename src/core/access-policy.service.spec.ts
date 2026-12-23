import type { Patient } from '../contracts/domain';
import type { AuthUser } from '../common/auth-user';
import { AccessPolicyService } from './access-policy.service';

const patient: Patient = {
  id: 'p1',
  practiceId: 'pr_a',
  mrn: 'LKE-100482',
  firstName: 'Daniel',
  lastName: 'Reyes',
  dob: '1971-04-09',
  sex: 'M',
  phone: '(512) 555-2231',
  email: 'd.reyes@mail.example',
  language: 'English',
  address: {
    line1: '8812 Brodie Ln',
    city: 'Austin',
    state: 'TX',
    zip: '78748',
  },
  insurance: {
    payer: 'BCBS',
    memberId: 'XQH448210977',
    groupNumber: 'G-1',
    subscriber: 'Self',
  },
};
const user = (perms: string[], extra: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u',
  email: 'u@x',
  name: 'U',
  companyId: 'co_a',
  roleId: 'r',
  roleKey: 'k',
  roleLabel: 'K',
  scope: 'practice',
  isSuperAdmin: false,
  permissions: new Set(perms),
  practiceId: 'pr_a',
  technicianId: null,
  referringProviderId: null,
  locationIds: [],
  groupIds: [],
  ...extra,
});

describe('AccessPolicyService', () => {
  const policy = new AccessPolicyService();

  it('masks contact details without phi:view_contact', () => {
    const out = policy.maskPatient(user(['phi:reveal']), patient);
    expect(out.phone.endsWith('2231')).toBe(true);
    expect(out.phone).not.toContain('555');
    expect(out.address.line1).toBe('•••');
    expect(out.dob).toBe('1971-04-09');
  });

  it('masks identifiers without phi:reveal', () => {
    const out = policy.maskPatient(user(['phi:view_contact']), patient);
    expect(out.dob).toBe('1971-••-••');
    expect(out.insurance?.memberId.endsWith('0977')).toBe(true);
    expect(out.insurance?.memberId.startsWith('XQH')).toBe(false);
  });

  it('masks for a Super Admin too: the role holds no PHI permission (U3, D2)', () => {
    const out = policy.maskPatient(
      user(['user:manage', 'company:manage'], {
        isSuperAdmin: true,
        companyId: null,
      }),
      patient,
    );
    expect(out.dob).toBe('1971-••-••');
    expect(out.address.line1).toBe('•••');
    expect(
      policy.maskPatient(user(['phi:reveal', 'phi:view_contact']), patient),
    ).toEqual(patient);
  });

  it('scopes orders by practice, assignment and location', () => {
    const order = {
      companyId: 'co_a',
      practiceId: 'pr_a',
      diagoneLocationId: 'dl_1',
      appointment: { technicianId: 't1' },
    };
    expect(policy.canSeeOrder(user([]), order)).toBe(true);
    expect(policy.canSeeOrder(user([], { practiceId: 'pr_b' }), order)).toBe(
      false,
    );
    expect(
      policy.canSeeOrder(
        user([], { scope: 'assigned', technicianId: 't1' }),
        order,
      ),
    ).toBe(true);
    expect(
      policy.canSeeOrder(
        user([], { scope: 'assigned', technicianId: 't2' }),
        order,
      ),
    ).toBe(false);
    expect(
      policy.canSeeOrder(
        user([], { scope: 'location', locationIds: ['dl_1'] }),
        order,
      ),
    ).toBe(true);
    expect(
      policy.canSeeOrder(user([], { scope: 'all', practiceId: null }), order),
    ).toBe(true);
  });

  it("never shows another company's records, whatever the scope (SA4)", () => {
    const order = {
      companyId: 'co_b',
      practiceId: 'pr_a',
      diagoneLocationId: 'dl_1',
      appointment: { technicianId: 't1' },
    };
    expect(
      policy.canSeeOrder(user([], { scope: 'all', practiceId: null }), order),
    ).toBe(false);
    expect(policy.canSeeOrder(user([]), order)).toBe(false);
    expect(
      policy.canSeePractice(user([], { scope: 'all' }), {
        id: 'pr_a',
        companyId: 'co_b',
      }),
    ).toBe(false);
    expect(
      policy.canSeePractice(user([], { scope: 'all' }), {
        id: 'pr_a',
        companyId: 'co_a',
      }),
    ).toBe(true);
  });

  it('shows a Super Admin no company records (D2)', () => {
    const admin = user([], {
      isSuperAdmin: true,
      scope: 'all',
      companyId: null,
    });
    expect(
      policy.canSeeOrder(admin, {
        companyId: 'co_a',
        practiceId: 'pr_a',
        diagoneLocationId: 'dl_1',
      }),
    ).toBe(false);
    expect(
      policy.canSeePractice(admin, { id: 'pr_a', companyId: 'co_a' }),
    ).toBe(false);
  });
});
