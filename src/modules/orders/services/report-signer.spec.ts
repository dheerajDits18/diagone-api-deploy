import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../../../common/auth-user';
import type { SignerLicence } from '../../../contracts/domain';
import {
  assertMaySign,
  licenceOf,
  licenceProblem,
  ranTheTest,
  signerCheck,
} from './report-signer';

const user = (perms: string[], extra: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u_spec',
  email: 'spec@example.test',
  name: 'Spec',
  companyId: 'co_a',
  roleId: 'r',
  roleKey: 'lab_specialist',
  roleLabel: 'Lab Specialist',
  scope: 'location',
  isSuperAdmin: false,
  permissions: new Set(perms),
  practiceId: null,
  technicianId: null,
  referringProviderId: null,
  locationIds: ['dl_a'],
  ...extra,
});

const audiologist: SignerLicence = {
  profession: 'audiologist',
  number: 'AUD-1',
  state: 'TX',
  expiresOn: '2028-06-30',
};
const physician: SignerLicence = { ...audiologist, profession: 'physician' };
const TODAY = '2026-12-28';
const specialist = user(['report:sign_lab']);
const doctor = user(['report:diagnose'], { scope: 'practice' });

const code = (fn: () => void) => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? 'error';
  }
};

describe('licenceOf', () => {
  it('needs all four parts', () => {
    expect(
      licenceOf({
        licenceProfession: 'audiologist',
        licenceNumber: ' AUD-1 ',
        licenceState: 'tx',
        licenceExpiresOn: '2028-06-30',
      }),
    ).toEqual(audiologist);
    expect(
      licenceOf({
        licenceProfession: 'audiologist',
        licenceNumber: '  ',
        licenceState: 'TX',
        licenceExpiresOn: '2028-06-30',
      }),
    ).toBeNull();
  });
});

describe('licenceProblem', () => {
  it('is fine through the expiry day and refused after it', () => {
    expect(licenceProblem(audiologist, '2028-06-30')).toBeNull();
    expect(licenceProblem(audiologist, '2028-07-01')).toMatch(/expired/);
    expect(licenceProblem(null, TODAY)).toMatch(/missing/);
  });
});

describe('ranTheTest', () => {
  const order = {
    resultsSubmittedById: 'u_tech',
    appointment: { technicianId: 't_1' },
  };
  it('is the submitter or the booked technician', () => {
    expect(ranTheTest({ id: 'u_tech', technicianId: null }, order)).toBe(true);
    expect(ranTheTest({ id: 'u_x', technicianId: 't_1' }, order)).toBe(true);
    expect(ranTheTest({ id: 'u_x', technicianId: 't_2' }, order)).toBe(false);
    expect(ranTheTest({ id: 'u_x', technicianId: null }, order)).toBe(false);
  });
});

describe('assertMaySign', () => {
  const base = {
    signing: true,
    ranTest: false,
    licence: audiologist,
    today: TODAY,
  };

  it('keeps the referring doctor as the default signer', () => {
    expect(code(() => assertMaySign(doctor, 'referring_doctor', base))).toBe(
      'ok',
    );
    expect(
      code(() => assertMaySign(specialist, 'referring_doctor', base)),
    ).toBe('SIGNER_NOT_ALLOWED');
  });

  it("lets only the lab's specialist sign where the lab signs", () => {
    expect(code(() => assertMaySign(specialist, 'lab_specialist', base))).toBe(
      'ok',
    );
    expect(code(() => assertMaySign(doctor, 'lab_specialist', base))).toBe(
      'SIGNER_NOT_ALLOWED',
    );
  });

  it('needs a valid licence to sign, but not to save a draft', () => {
    const expired = { ...audiologist, expiresOn: '2026-12-27' };
    expect(
      code(() =>
        assertMaySign(specialist, 'lab_specialist', {
          ...base,
          licence: expired,
        }),
      ),
    ).toBe('LICENCE_INVALID');
    expect(
      code(() =>
        assertMaySign(specialist, 'lab_specialist', { ...base, licence: null }),
      ),
    ).toBe('LICENCE_INVALID');
    expect(
      code(() =>
        assertMaySign(specialist, 'lab_specialist', {
          ...base,
          licence: null,
          signing: false,
        }),
      ),
    ).toBe('ok');
  });

  it('refuses someone who ran the test, unless they are an audiologist', () => {
    expect(
      code(() =>
        assertMaySign(specialist, 'lab_specialist', {
          ...base,
          ranTest: true,
          licence: physician,
        }),
      ),
    ).toBe('SIGNER_NOT_ALLOWED');
    expect(
      code(() =>
        assertMaySign(specialist, 'lab_specialist', {
          ...base,
          ranTest: true,
          licence: null,
          signing: false,
        }),
      ),
    ).toBe('SIGNER_NOT_ALLOWED');
    expect(
      code(() =>
        assertMaySign(specialist, 'lab_specialist', { ...base, ranTest: true }),
      ),
    ).toBe('ok');
  });
});

describe('signerCheck (what the screen is told up front)', () => {
  it('is null when the specialist may sign', () => {
    expect(
      signerCheck(specialist, 'lab_specialist', {
        ranTest: false,
        licence: physician,
        today: TODAY,
      }),
    ).toBeNull();
  });

  it('says SIGNER_NOT_ALLOWED when they ran the test and are not an audiologist', () => {
    const c = signerCheck(specialist, 'lab_specialist', {
      ranTest: true,
      licence: physician,
      today: TODAY,
    });
    expect(c?.code).toBe('SIGNER_NOT_ALLOWED');
    expect(c?.message).toContain('You ran this test');
    expect(
      signerCheck(specialist, 'lab_specialist', {
        ranTest: true,
        licence: audiologist,
        today: TODAY,
      }),
    ).toBeNull();
  });

  it('says LICENCE_INVALID for a missing or expired licence', () => {
    expect(
      signerCheck(specialist, 'lab_specialist', {
        ranTest: false,
        licence: null,
        today: TODAY,
      })?.code,
    ).toBe('LICENCE_INVALID');
    expect(
      signerCheck(specialist, 'lab_specialist', {
        ranTest: false,
        licence: { ...audiologist, expiresOn: '2026-01-31' },
        today: TODAY,
      })?.message,
    ).toContain('expired on 01/31/2026');
  });
});
