import type { OrderStatus, ReportDueStatus } from '../../contracts/domain';
import type { AuthUser } from '../../common/auth-user';
import { BUILT_IN_ROLES } from '../rbac/catalog';
import { warningsOf } from './warnings';

const TODAY = '2027-01-05';
type Input = Parameters<typeof warningsOf>[0];

const as = (key: string) =>
  ({
    permissions: new Set(
      BUILT_IN_ROLES.find((r) => r.key === key)!.permissions,
    ),
  }) as unknown as AuthUser;

const order = (status: OrderStatus, over: Partial<Input> = {}) =>
  ({
    status,
    resultsSubmittedAt: null,
    appointment: { date: TODAY },
    hold: null,
    tests: [],
    patientCallConfirmed: true,
    report: null,
    reportDueDate: null,
    reportDueStatus: null,
    hasInstructions: false,
    preparationGivenAt: null,
    needsHearingTest: false,
    documents: [],
    ...over,
  }) as Input;

/** `code: buttons` for each warning a role gets, or an empty list. */
const seen = (
  o: Input,
  role: string,
  over: Partial<Parameters<typeof warningsOf>[1]> = {},
) =>
  warningsOf(o, {
    user: as(role),
    now: new Date(`${TODAY}T15:00:00Z`),
    today: TODAY,
    isOpened: true,
    ...over,
  }).map((w) => `${w.code}: ${w.actions.map((a) => a.key).join(' ')}`);

const report = (
  status: OrderStatus,
  reportDueStatus: ReportDueStatus | null,
  signerKind: 'referring_doctor' | 'lab_specialist' = 'referring_doctor',
) =>
  order(status, {
    reportDueStatus,
    reportDueDate: '2027-01-04',
    report: { signerKind, finalizedAt: null },
  });

describe('order warnings (NS8 to NS10, NS13, NS14)', () => {
  it('sends a late report to its signer and to operations', () => {
    const late = report('pending_result', 'overdue');
    expect(seen(late, 'doctor')).toEqual(['report_late: write_report']);
    expect(seen(late, 'operations')).toEqual(['report_late: ']);
    for (const role of ['clinic', 'technician', 'lab_specialist'])
      expect(seen(late, role), role).toEqual([]);
    expect(seen(report('report_in_progress', 'due_soon'), 'doctor')).toEqual([
      'report_due_soon: write_report',
    ]);
    expect(seen(report('pending_result', null), 'doctor')).toEqual([]);
  });

  it('leaves out a lab specialist who may not write the report', () => {
    const late = report('pending_result', 'overdue', 'lab_specialist');
    expect(seen(late, 'lab_specialist')).toEqual(['report_late: write_report']);
    expect(seen(late, 'doctor')).toEqual([]);
    expect(
      seen(late, 'lab_specialist', {
        signerCheck: { code: 'SIGNER_NOT_ALLOWED', message: '' },
      }),
    ).toEqual([]);
  });

  it('sends a late report that was sent back to the technician', () => {
    const back = report('test_in_progress', 'overdue');
    expect(seen(back, 'technician')).toEqual(['report_late: correct_results']);
    expect(seen(back, 'operations')).toEqual(['report_late: ']);
    expect(seen(back, 'doctor')).toEqual([]);
    expect(seen(back, 'clinic')).toEqual([]);
  });

  it('warns about a visit whose day has passed', () => {
    const passed = order('scheduled', { appointment: { date: '2027-01-04' } });
    for (const isOpened of [true, false]) {
      expect(seen(passed, 'operations', { isOpened })).toEqual([
        'visit_not_today: move_visit move_to_today',
      ]);
      expect(seen(passed, 'technician', { isOpened })).toEqual([
        'visit_not_today: record_no_show',
      ]);
    }
    expect(seen(passed, 'clinic')).toEqual([]);
    expect(seen(passed, 'doctor')).toEqual([]);
    expect(seen({ ...passed, status: 'no_show' }, 'operations')).toEqual([]);
    expect(
      seen({ ...passed, status: 'test_in_progress' }, 'technician'),
    ).toEqual([]);
  });

  it('tells only a technician who opens a coming visit that it is not today', () => {
    const coming = order('scheduled', { appointment: { date: '2027-01-06' } });
    expect(seen(coming, 'technician')).toEqual(['visit_not_today: ']);
    expect(seen(coming, 'technician', { isOpened: false })).toEqual([]);
    expect(seen(coming, 'operations')).toEqual([]);
    expect(seen(order('scheduled'), 'technician')).toEqual([]);
  });

  it('asks clinic staff and operations for the instructions of a confirmed visit', () => {
    const waiting = { hasInstructions: true };
    const button = ['preparation_not_given: mark_preparation_given'];
    for (const isOpened of [true, false])
      for (const role of ['clinic', 'operations'])
        expect(
          seen(order('scheduled', waiting), role, { isOpened }),
          role,
        ).toEqual(button);
    for (const role of ['doctor', 'technician', 'lab_specialist'])
      expect(seen(order('scheduled', waiting), role), role).toEqual([]);
    for (const status of ['insurance_verified', 'no_show', 'test_in_progress'])
      expect(
        seen(order(status as OrderStatus, waiting), 'clinic'),
        status,
      ).toEqual([]);
    expect(seen(order('scheduled'), 'clinic')).toEqual([]);
    const given = { ...waiting, preparationGivenAt: new Date() };
    expect(seen(order('scheduled', given), 'clinic')).toEqual([]);
  });

  it('asks for a required hearing test until it is attached or the results are submitted', () => {
    const needed = { needsHearingTest: true };
    const button = ['hearing_test_missing: upload_hearing_test'];
    for (const status of ['new', 'scheduled', 'test_in_progress'] as const) {
      for (const role of ['clinic', 'operations', 'technician'])
        expect(seen(order(status, needed), role), role).toEqual(button);
      for (const role of ['doctor', 'lab_specialist'])
        expect(seen(order(status, needed), role), role).toEqual([]);
      expect(seen(order(status), 'clinic')).toEqual([]);
    }
    for (const status of ['draft', 'pending_result', 'cancelled'] as const)
      expect(seen(order(status, needed), 'clinic'), status).toEqual([]);
    const sentBack = { ...needed, resultsSubmittedAt: new Date() };
    expect(seen(order('test_in_progress', sentBack), 'technician')).toEqual([]);
    const has = (kind: 'hearing_test' | 'referral') =>
      seen(order('new', { ...needed, documents: [{ kind }] }), 'clinic');
    expect(has('hearing_test')).toEqual([]);
    expect(has('referral')).toEqual(button);
  });
});
