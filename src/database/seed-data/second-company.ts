import type { EntityManager } from 'typeorm';
import { seedId } from '../../common/utils/ids';
import * as E from '../entities';

/**
 * A small second company (synthetic). It exists so that tests and demos can show that one
 * company never sees another's records. Its ids start with `nb_` or contain `_nb_`.
 */
export const SECOND_COMPANY = { id: 'co_second', name: 'Northwind Balance' };
const CO = SECOND_COMPANY.id;

export const SECOND_COMPANY_USERS = {
  owner: 'owner@northwind-balance.example',
  ops: 'ops@northwind-balance.example',
  clinic: 'frontdesk@riverside-ear.example',
  tech: 'tech@northwind-balance.example',
};

const ALL_TESTS = [
  'aht',
  'abr',
  'cal',
  'cvemp',
  'ovemp',
  'ecochg',
  'oae',
  'tymp',
  'ctsib',
];

export async function seedSecondCompany(
  m: EntityManager,
  roles: Map<string, string>,
  passwordHash: string,
): Promise<void> {
  await m.getRepository(E.DiagoneLocationEntity).insert({
    id: 'dl_nb_tulsa',
    companyId: CO,
    name: 'Northwind Tulsa',
    addressLine1: '6100 S Yale Ave, Suite 800',
    city: 'Tulsa',
    state: 'OK',
    postalCode: '74136',
    region: 'Oklahoma',
    lat: 36.07,
    lng: -95.92,
    phone: '(918) 555-0130',
  });
  await m.getRepository(E.TechnicianEntity).insert([
    {
      id: 't_nb_ada',
      companyId: CO,
      name: 'Ada Brooks',
      locationId: 'dl_nb_tulsa',
      skills: ALL_TESTS,
    },
    {
      id: 't_nb_ben',
      companyId: CO,
      name: 'Ben Ortiz',
      locationId: 'dl_nb_tulsa',
      skills: ['cal', 'aht', 'tymp'],
    },
  ]);
  await m.getRepository(E.PracticeEntity).insert({
    id: 'pr_nb_riverside',
    companyId: CO,
    name: 'Riverside Ear Clinic',
    specialty: 'Otolaryngology',
    phone: '(918) 555-0101',
    fax: '(918) 555-0102',
    reportEmail: 'reports@riverside-ear.example',
    website: null,
    ptan: null,
    taxId: null,
    billingAddress: null,
    color: '#0d9488',
    transactionId: null,
    status: 'active',
    billingType: 'by_test',
    requiresTwoFactor: false,
    workingHours: {
      start: '08:00',
      end: '17:00',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    },
  });
  await m.getRepository(E.PracticeLocationEntity).insert({
    id: 'pl_nb_riverside',
    practiceId: 'pr_nb_riverside',
    name: 'Riverside Ear Clinic - Midtown',
    addressLine1: '1500 S Utica Ave',
    city: 'Tulsa',
    state: 'OK',
    postalCode: '74104',
    lat: 36.14,
    lng: -95.97,
  });
  await m
    .getRepository(E.PanelEntryEntity)
    .insert(
      ALL_TESTS.map((testId, i) => ({
        id: `pe_nb_${testId}`,
        practiceId: 'pr_nb_riverside',
        testId,
        price: 10000 + i * 1000,
        inPanel: true,
        defaultSelected: i < 2,
      })),
    );
  await m
    .getRepository(E.ReferringProviderEntity)
    .insert({
      id: 'rp_nb_cho',
      companyId: CO,
      practiceId: 'pr_nb_riverside',
      name: 'Dr. Lena Cho',
      npi: '1902837465',
      title: 'Otolaryngologist',
      email: null,
      phone: null,
      providerType: null,
    });
  await m.getRepository(E.PatientEntity).insert({
    id: 'p_nb_quinn',
    companyId: CO,
    practiceId: 'pr_nb_riverside',
    mrn: 'RIV-100500',
    firstName: 'Taylor',
    lastName: 'Quinn',
    dob: '1975-03-12',
    sex: 'F',
    phone: '(918) 555-2210',
    email: 'tquinn@mail.example',
    language: 'English',
    address: { line1: '22 E 5th St', city: 'Tulsa', state: 'OK', zip: '74103' },
    insurance: {
      payer: 'Example Health Plan',
      memberId: 'EHP10293847',
      groupNumber: 'G-1000',
      subscriber: 'Self',
    },
  });
  await m
    .getRepository(E.CounterEntity)
    .insert({ key: `mrn:${seedId('pr_nb_riverside')}`, value: 100600 });

  const user = (
    id: string,
    email: string,
    first: string,
    last: string,
    role: string,
    extra: Partial<E.UserEntity> = {},
  ) => ({
    id,
    companyId: CO,
    email,
    passwordHash,
    firstName: first,
    lastName: last,
    phone: '',
    officePhone: '',
    officeExt: '',
    roleId: roles.get(role)!,
    title: '',
    state: 'OK',
    city: 'Tulsa',
    status: 'active' as const,
    practiceId: null,
    referringProviderId: null,
    technicianId: null,
    mfaRequired: false,
    ...extra,
  });
  await m
    .getRepository(E.UserEntity)
    .insert([
      user(
        'us_nb_owner',
        SECOND_COMPANY_USERS.owner,
        'Avery',
        'Cho',
        'company_owner',
      ),
      user(
        'us_nb_ops',
        SECOND_COMPANY_USERS.ops,
        'Riley',
        'Grant',
        'operations',
      ),
      user(
        'us_nb_clinic',
        SECOND_COMPANY_USERS.clinic,
        'Jo',
        'Harlan',
        'clinic',
        { practiceId: 'pr_nb_riverside' },
      ),
      user(
        'us_nb_tech',
        SECOND_COMPANY_USERS.tech,
        'Ada',
        'Brooks',
        'technician',
        { technicianId: 't_nb_ada' },
      ),
    ]);
  await m
    .getRepository(E.UserLocationEntity)
    .insert(
      ['us_nb_owner', 'us_nb_ops', 'us_nb_tech'].map((userId) => ({
        userId,
        locationId: 'dl_nb_tulsa',
        companyId: CO,
        isPrimary: true,
      })),
    );
}
