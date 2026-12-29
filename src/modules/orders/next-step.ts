import type {
  NextStep,
  NextStepCode,
  ReportSigner,
  SignerCheck,
  StepAction,
} from '../../contracts/domain';
import type { Permission } from '../../contracts/rbac';
import { hasPermission, type AuthUser } from '../../common/auth-user';
import { usDate, type ISODate } from '../../common/utils/dates';
import { isInsuranceSettled } from './order-state';
import type {
  AppointmentEntity,
  BookingHoldEntity,
  OrderEntity,
  OrderTestEntity,
  ReportEntity,
} from '../../database/entities';

/**
 * The one next step of an order, who does it, and the buttons the caller may use (NS1 to NS5). Fixed
 * rules, worked out on each read by `OrderStore`, so every screen shows the same thing. Pure. It uses
 * only what a list loads too: `corrections`, for example, comes only with a single order.
 */

/** The parts of an order the rules read. */
export type StepOrder = Pick<OrderEntity, 'status' | 'resultsSubmittedAt'> & {
  patientCallConfirmed: boolean;
  tests: Pick<OrderTestEntity, 'insuranceResult'>[];
  appointment: Pick<AppointmentEntity, 'date'> | null;
  hold: Pick<BookingHoldEntity, 'status' | 'decisionDeadline'> | null;
  report: Pick<ReportEntity, 'signerKind' | 'finalizedAt'> | null;
};

export interface StepContext {
  user: AuthUser;
  now: Date;
  /** Today's date at the order's location. */
  today: ISODate;
  /** Why a lab specialist cannot write or sign this report, if anything (L3, L4). */
  signerCheck?: SignerCheck | null;
}

/** Each button, with the permissions its route asks for. Any one is enough. */
const ACTIONS: Record<StepAction, { label: string; needs: Permission[] }> = {
  edit_order: { label: 'Continue order', needs: ['order:create'] },
  verify_insurance: { label: 'Verify insurance', needs: ['insurance:verify'] },
  switch_to_self_pay: {
    label: 'Switch to self-pay',
    needs: ['insurance:verify'],
  },
  move_visit: { label: 'Move visit', needs: ['booking:confirm'] },
  move_to_today: { label: 'Move to today', needs: ['booking:confirm'] },
  upload_hearing_test: {
    label: 'Upload hearing test',
    needs: ['order:create', 'testing:perform'],
  },
  mark_preparation_given: { label: 'Mark as given', needs: ['order:create'] },
  cancel_order: {
    label: 'Cancel order',
    needs: ['order:cancel', 'order:create'],
  },
  record_call: { label: 'I called the patient', needs: ['booking:confirm'] },
  assign_technician: {
    label: 'Assign technician',
    needs: ['booking:confirm'],
  },
  start_visit: { label: 'Start visit', needs: ['testing:perform'] },
  record_no_show: { label: 'Record no-show', needs: ['testing:perform'] },
  record_results: { label: 'Continue testing', needs: ['testing:perform'] },
  correct_results: { label: 'Correct results', needs: ['testing:perform'] },
  // Who may write a report also depends on the report's signer: see `mayWriteReport`.
  write_report: {
    label: 'Write report',
    needs: ['report:diagnose', 'report:sign_lab'],
  },
  view_report: { label: 'View report', needs: ['report:view_final'] },
  add_diagnosis: {
    label: 'View report and add diagnosis',
    needs: ['report:diagnose'],
  },
};

const WHO = {
  clinic: 'Clinic staff',
  operations: 'Operations',
  technician: 'Technician',
  referring_doctor: 'Referring doctor',
  lab_specialist: 'Lab specialist',
} as const;

export function mayWriteReport(kind: ReportSigner, ctx: StepContext): boolean {
  if (kind === 'referring_doctor')
    return hasPermission(ctx.user, 'report:diagnose');
  // With an invalid licence a specialist may still write the draft (L3).
  return (
    hasPermission(ctx.user, 'report:sign_lab') &&
    ctx.signerCheck?.code !== 'SIGNER_NOT_ALLOWED'
  );
}

/** The buttons among these that the caller's permissions allow. */
export const offered = (user: AuthUser, actions: StepAction[]) =>
  actions
    .filter((a) => ACTIONS[a].needs.some((p) => hasPermission(user, p)))
    .map((key) => ({ key, label: ACTIONS[key].label }));

export function nextStepOf(o: StepOrder, ctx: StepContext): NextStep {
  const step = (
    code: NextStepCode,
    title: string,
    who: string | null,
    ...actions: StepAction[]
  ): NextStep => {
    const allowed = offered(ctx.user, actions);
    return {
      code,
      title,
      who,
      // Moving a coming visit to today is possible, but nobody has to. Cancelling is a way out, not the
      // step: clinic staff may cancel an order that waits for operations.
      isYours:
        !!who &&
        code !== 'wait_for_visit' &&
        allowed.some((a) => a.key !== 'cancel_order'),
      actions: allowed,
    };
  };

  switch (o.status) {
    case 'draft':
      return step(
        'submit_order',
        'Finish and submit the order',
        WHO.clinic,
        'edit_order',
      );
    // Only intake makes these two, and it is closed (D4), so no screen can finish them: no button.
    case 'received':
      return step(
        'submit_order',
        'Check the order and submit it',
        WHO.operations,
      );
    case 'needs_information':
      return step('add_information', 'Add the missing information', WHO.clinic);
    case 'new':
    case 'insurance_verified':
      return beforeConfirm(o, ctx, step);
    case 'scheduled':
      return scheduled(o, ctx, step);
    case 'no_show':
      return step(
        'rebook_or_cancel',
        'Move the visit or cancel the order',
        WHO.operations,
        'move_visit',
        'cancel_order',
      );
    case 'test_in_progress':
    case 'test_performed':
      return testing(o, ctx, step);
    case 'pending_result':
    case 'report_in_progress': {
      const kind = o.report?.signerKind ?? 'referring_doctor';
      return step(
        'sign_report',
        o.status === 'pending_result'
          ? 'Write and sign the report'
          : 'Finish and sign the report',
        WHO[kind],
        ...(mayWriteReport(kind, ctx) ? (['write_report'] as const) : []),
      );
    }
    // No button: delivery is only a stand-in, and nothing may say a report was sent when it was not (B10).
    case 'delivery_failed':
      return step('resend_report', 'Send the report again', WHO.operations);
    case 'result_finalized':
    case 'delivered':
    case 'closed':
    case 'cancelled':
      return step('none', 'Nothing left to do', null, ...signedReport(o, ctx));
  }
}

/** L6: once the lab's specialist has signed, the referring doctor may add their own diagnosis. */
function signedReport(o: StepOrder, ctx: StepContext): StepAction[] {
  if (!o.report?.finalizedAt) return [];
  return o.report.signerKind === 'lab_specialist' &&
    hasPermission(ctx.user, 'report:diagnose')
    ? ['add_diagnosis']
    : ['view_report'];
}

type Step = (
  code: NextStepCode,
  title: string,
  who: string | null,
  ...actions: StepAction[]
) => NextStep;

/** From submit until the booking is confirmed. The order matters: without a time nothing else helps. */
function beforeConfirm(o: StepOrder, ctx: StepContext, step: Step): NextStep {
  if (!o.appointment || ['released', 'expired'].includes(o.hold?.status ?? ''))
    return step(
      'pick_new_time',
      'Pick a new time: the held time was released',
      WHO.operations,
      'move_visit',
      'cancel_order',
    );
  // Asked of the tests, not the status: a test added after verification has not been checked yet.
  if (!o.tests.every(isInsuranceSettled)) {
    const isPastDecision =
      o.hold?.status === 'active' && o.hold.decisionDeadline <= ctx.now;
    if (isPastDecision || o.tests.some((t) => t.insuranceResult === 'denied'))
      return step(
        'decide_insurance',
        'Choose self-pay, move the visit or cancel',
        WHO.operations,
        'switch_to_self_pay',
        'move_visit',
        'cancel_order',
      );
    return step(
      'verify_insurance',
      'Verify insurance',
      WHO.operations,
      'verify_insurance',
    );
  }
  if (!o.patientCallConfirmed)
    return step(
      'call_patient',
      'Call the patient to confirm the visit',
      WHO.operations,
      'record_call',
    );
  return step(
    'assign_technician',
    'Assign a technician and confirm',
    WHO.operations,
    'assign_technician',
  );
}

function scheduled(o: StepOrder, ctx: StepContext, step: Step): NextStep {
  const date = o.appointment?.date ?? ctx.today;
  if (date > ctx.today)
    return step(
      'wait_for_visit',
      `Wait for the visit on ${usDate(date)}`,
      WHO.technician,
      // For a patient who comes early: the visit can start only on its own day (NS11).
      'move_to_today',
    );
  if (date < ctx.today)
    return step(
      'visit_day_passed',
      'Move the visit or record a no-show: its day has passed',
      `${WHO.operations} or technician`,
      'move_visit',
      'move_to_today',
      'record_no_show',
    );
  return step(
    'start_visit',
    'Start the visit',
    WHO.technician,
    'start_visit',
    'record_no_show',
  );
}

function testing(o: StepOrder, ctx: StepContext, step: Step): NextStep {
  // A6: clinic staff are not told that the doctor sent results back, so both cases read the same.
  if (ctx.user.practiceId && !hasPermission(ctx.user, 'report:diagnose'))
    return step(
      'submit_results',
      'The technician is finishing the results',
      WHO.technician,
    );
  // Results submitted once and testing open again: they were sent back.
  if (o.resultsSubmittedAt)
    return step(
      'correct_results',
      'Correct the results and submit them again',
      WHO.technician,
      'correct_results',
    );
  return step(
    'submit_results',
    'Record and submit the results',
    WHO.technician,
    'record_results',
  );
}
