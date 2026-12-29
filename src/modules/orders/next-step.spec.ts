import { VALUES } from '../../database/entities/columns';
import type { InsuranceResult, OrderStatus } from '../../contracts/domain';
import type { AuthUser } from '../../common/auth-user';
import { BUILT_IN_ROLES } from '../rbac/catalog';
import { nextStepOf, type StepContext, type StepOrder } from './next-step';

const TODAY = '2027-01-05';
const NOW = new Date('2027-01-05T15:00:00Z');
const LATER = new Date('2027-01-06T15:00:00Z');

/** A user holding exactly what the built-in role holds. */
const as = (key: string): AuthUser => {
  const role = BUILT_IN_ROLES.find((r) => r.key === key)!;
  return {
    permissions: new Set(role.permissions),
    practiceId: role.kind === 'practice' ? 'practice' : null,
  } as unknown as AuthUser;
};

const order = (status: OrderStatus, over: Partial<StepOrder> = {}) =>
  ({
    status,
    resultsSubmittedAt: null,
    patientCallConfirmed: false,
    tests: [{ insuranceResult: 'covered' }],
    appointment: { date: TODAY },
    hold: { status: 'active', decisionDeadline: LATER },
    report: null,
    ...over,
  }) as StepOrder;

/** `code | who | buttons`, as one role sees it. */
const seen = (
  o: StepOrder,
  role = 'operations',
  over: Partial<StepContext> = {},
) => {
  const s = nextStepOf(o, { user: as(role), now: NOW, today: TODAY, ...over });
  return [s.code, s.who ?? '-', s.actions.map((a) => a.key).join(' ')].join(
    ' | ',
  );
};
const tests = (...results: InsuranceResult[]) => ({
  tests: results.map((insuranceResult) => ({ insuranceResult })),
});
const report = (
  signerKind: 'referring_doctor' | 'lab_specialist',
  finalizedAt: Date | null = null,
) => ({ report: { signerKind, finalizedAt } });

describe('the next step of an order (NS1 to NS5)', () => {
  it('has one for every status', () => {
    for (const status of VALUES.orderStatus) {
      const s = nextStepOf(order(status), {
        user: as('operations'),
        now: NOW,
        today: TODAY,
      });
      expect(s.title, status).toBeTruthy();
      expect(s.who === null, status).toBe(s.code === 'none');
    }
  });

  it('drafts and missing information belong to the clinic', () => {
    const draft = 'submit_order | Clinic staff | edit_order';
    expect(seen(order('draft'), 'clinic')).toBe(draft);
    expect(seen(order('draft'), 'technician')).toBe(
      'submit_order | Clinic staff | ',
    );
    expect(seen(order('needs_information'), 'clinic')).toBe(
      'add_information | Clinic staff | ',
    );
  });

  it('goes from insurance to the call to the technician', () => {
    expect(seen(order('new', tests('covered', 'checking')))).toBe(
      'verify_insurance | Operations | verify_insurance',
    );
    expect(seen(order('insurance_verified'))).toBe(
      'call_patient | Operations | record_call',
    );
    expect(
      seen(order('insurance_verified', { patientCallConfirmed: true })),
    ).toBe('assign_technician | Operations | assign_technician');
  });

  it('asks for insurance again when a test was added after verification', () => {
    expect(
      seen(order('insurance_verified', tests('covered', 'checking'))),
    ).toBe('verify_insurance | Operations | verify_insurance');
  });

  it('asks for a decision when a test is denied or the deadline has passed', () => {
    const decide =
      'decide_insurance | Operations | switch_to_self_pay move_visit cancel_order';
    expect(seen(order('new', tests('denied')))).toBe(decide);
    expect(
      seen(
        order('new', {
          ...tests('checking'),
          hold: { status: 'active', decisionDeadline: NOW },
        }),
      ),
    ).toBe(decide);
  });

  it('asks for a new time first when the held one was released', () => {
    for (const status of ['new', 'insurance_verified'] as const)
      for (const hold of ['released', 'expired'] as const)
        expect(
          seen(
            order(status, {
              ...tests('checking'),
              hold: { status: hold, decisionDeadline: NOW },
            }),
          ),
        ).toBe('pick_new_time | Operations | move_visit cancel_order');
  });

  it('follows the visit date at the location', () => {
    const on = (date: string, role = 'technician') =>
      seen(order('scheduled', { appointment: { date } }), role);
    expect(on('2027-01-06')).toBe('wait_for_visit | Technician | ');
    expect(on('2027-01-06', 'operations')).toBe(
      'wait_for_visit | Technician | move_to_today',
    );
    expect(on(TODAY)).toBe(
      'start_visit | Technician | start_visit record_no_show',
    );
    expect(on(TODAY, 'operations')).toBe('start_visit | Technician | ');
    const passed = 'visit_day_passed | Operations or technician | ';
    expect(on('2027-01-04')).toBe(`${passed}record_no_show`);
    expect(on('2027-01-04', 'operations')).toBe(
      `${passed}move_visit move_to_today`,
    );
    expect(on('2027-01-04', 'clinic')).toBe(passed);
  });

  it('tells the technician about a correction, and never the clinic', () => {
    const first = order('test_in_progress');
    const back = order('test_in_progress', { resultsSubmittedAt: NOW });
    expect(seen(first, 'technician')).toBe(
      'submit_results | Technician | record_results',
    );
    expect(seen(back, 'technician')).toBe(
      'correct_results | Technician | correct_results',
    );
    expect(seen(back, 'doctor')).toBe('correct_results | Technician | ');
    const ctx = { user: as('clinic'), now: NOW, today: TODAY };
    expect(nextStepOf(back, ctx)).toEqual(nextStepOf(first, ctx));
  });

  it("gives the report to the location's signer only", () => {
    const doctors = order('pending_result', report('referring_doctor'));
    expect(seen(doctors, 'doctor')).toBe(
      'sign_report | Referring doctor | write_report',
    );
    expect(seen(doctors, 'lab_specialist')).toBe(
      'sign_report | Referring doctor | ',
    );
    const labs = order('report_in_progress', report('lab_specialist'));
    expect(seen(labs, 'doctor')).toBe('sign_report | Lab specialist | ');
    const may = 'sign_report | Lab specialist | write_report';
    expect(seen(labs, 'lab_specialist')).toBe(may);
    const check = (code: 'LICENCE_INVALID' | 'SIGNER_NOT_ALLOWED') =>
      seen(labs, 'lab_specialist', { signerCheck: { code, message: '' } });
    expect(check('LICENCE_INVALID')).toBe(may);
    expect(check('SIGNER_NOT_ALLOWED')).toBe('sign_report | Lab specialist | ');
  });

  it('has nothing left after signing, only the report to view', () => {
    const signed = report('referring_doctor', NOW);
    for (const status of ['result_finalized', 'delivered', 'closed'] as const) {
      expect(seen(order(status, signed), 'clinic')).toBe(
        'none | - | view_report',
      );
      expect(seen(order(status, signed), 'technician')).toBe('none | - | ');
    }
    const labs = order('result_finalized', report('lab_specialist', NOW));
    expect(seen(labs, 'doctor')).toBe('none | - | add_diagnosis');
    expect(seen(labs, 'clinic')).toBe('none | - | view_report');
    expect(seen(order('cancelled'))).toBe('none | - | ');
    expect(seen(order('delivery_failed', signed))).toBe(
      'resend_report | Operations | ',
    );
    expect(seen(order('no_show'))).toBe(
      'rebook_or_cancel | Operations | move_visit cancel_order',
    );
  });

  it("says whether it is the caller's turn", () => {
    const isYours = (o: StepOrder, role: string) =>
      nextStepOf(o, { user: as(role), now: NOW, today: TODAY }).isYours;
    expect(isYours(order('no_show'), 'operations')).toBe(true);
    expect(isYours(order('no_show'), 'clinic')).toBe(false);
    // Operations may move a coming visit to today, but do not have to.
    const coming = order('scheduled', { appointment: { date: '2027-01-06' } });
    expect(isYours(coming, 'operations')).toBe(false);
    // A signed report can be read, but nothing is left to do.
    const signed = order('closed', report('referring_doctor', NOW));
    expect(isYours(signed, 'doctor')).toBe(false);
  });
});
