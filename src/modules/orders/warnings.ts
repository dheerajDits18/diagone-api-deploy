import type {
  OrderStatus,
  OrderWarning,
  StepAction,
} from '../../contracts/domain';
import { hasPermission } from '../../common/auth-user';
import { usDate } from '../../common/utils/dates';
import type { DocumentEntity, OrderEntity } from '../../database/entities';
import { hasPreparation } from './order-state';
import {
  mayWriteReport,
  offered,
  type StepContext,
  type StepOrder,
} from './next-step';

/**
 * What is wrong with an order now, for the caller (NS8 to NS10, NS13, NS14). Fixed rules, worked out on each read by
 * `OrderStore`, beside the next step. Pure. A warning goes to the people who can fix it, and to
 * operations. It blocks nothing by itself.
 */

export type WarningOrder = StepOrder &
  Pick<
    OrderEntity,
    | 'reportDueStatus'
    | 'reportDueDate'
    | 'hasInstructions'
    | 'preparationGivenAt'
    | 'needsHearingTest'
  > & { documents: Pick<DocumentEntity, 'kind'>[] };

export interface WarningContext extends StepContext {
  /** The order was opened on its own. A list never warns about visits that are only still to come. */
  isOpened: boolean;
}

export function warningsOf(
  o: WarningOrder,
  ctx: WarningContext,
): OrderWarning[] {
  return [
    reportWarning(o, ctx),
    visitWarning(o, ctx),
    hearingTestWarning(o, ctx),
    preparationWarning(o, ctx),
  ].filter((w) => !!w);
}

const isOperations = (ctx: StepContext) =>
  hasPermission(ctx.user, 'booking:confirm');

/** Doctors may order tests as clinic staff do, but the paperwork of an order is not their work. */
const isClinicStaff = (ctx: StepContext) =>
  hasPermission(ctx.user, 'order:create') &&
  !hasPermission(ctx.user, 'report:diagnose');

/** From the saved warning date until the report is signed, also while the technician corrects results. */
function reportWarning(
  o: WarningOrder,
  ctx: WarningContext,
): OrderWarning | null {
  if (!o.reportDueStatus || !o.reportDueDate) return null;
  const isSentBack =
    o.status === 'test_in_progress' || o.status === 'test_performed';
  let action: StepAction[] = [];
  if (isSentBack) action = ['correct_results'];
  else if (mayWriteReport(o.report?.signerKind ?? 'referring_doctor', ctx))
    action = ['write_report'];
  const actions = offered(ctx.user, action);
  if (!actions.length && !isOperations(ctx)) return null;
  const day = usDate(o.reportDueDate);
  return o.reportDueStatus === 'overdue'
    ? {
        code: 'report_late',
        title: `The report is late: it was due on ${day}`,
        actions,
      }
    : {
        code: 'report_due_soon',
        title:
          o.reportDueDate === ctx.today
            ? 'The report is due today'
            : `The report is due soon, on ${day}`,
        actions,
      };
}

function visitWarning(
  o: WarningOrder,
  ctx: WarningContext,
): OrderWarning | null {
  const date = o.appointment?.date;
  if (o.status !== 'scheduled' || !date || date === ctx.today) return null;
  const isTechnician = hasPermission(ctx.user, 'testing:perform');
  if (date < ctx.today)
    return isTechnician || isOperations(ctx)
      ? {
          code: 'visit_not_today',
          title: `The visit was booked for ${usDate(date)}, and that day has passed`,
          actions: offered(ctx.user, [
            'move_visit',
            'move_to_today',
            'record_no_show',
          ]),
        }
      : null;
  // Only operations can move it, and their next step already offers that on every coming visit.
  return ctx.isOpened && isTechnician && !isOperations(ctx)
    ? {
        code: 'visit_not_today',
        title: `This visit is booked for ${usDate(date)}, not today. If the patient is here, ask operations to move it to today`,
        actions: [],
      }
    : null;
}

/**
 * From the confirmed booking until staff record that the patient got the instructions, or the visit starts.
 */
function preparationWarning(
  o: WarningOrder,
  ctx: WarningContext,
): OrderWarning | null {
  if (o.status !== 'scheduled' || !hasPreparation(o) || o.preparationGivenAt)
    return null;
  if (!isClinicStaff(ctx) && !isOperations(ctx)) return null;
  return {
    code: 'preparation_not_given',
    title: 'Preparation instructions are not marked as given to the patient',
    actions: offered(ctx.user, ['mark_preparation_given']),
  };
}

/** Results sent back were submitted once already, so they do not bring it back. */
const BEFORE_RESULTS: OrderStatus[] = [
  'new',
  'insurance_verified',
  'scheduled',
  'no_show',
  'test_in_progress',
  'test_performed',
];

/** From submit until a hearing test is attached or the results are submitted, if the company asks for one. */
function hearingTestWarning(
  o: WarningOrder,
  ctx: WarningContext,
): OrderWarning | null {
  if (
    !o.needsHearingTest ||
    !BEFORE_RESULTS.includes(o.status) ||
    o.resultsSubmittedAt ||
    o.documents.some((d) => d.kind === 'hearing_test')
  )
    return null;
  const isTechnician = hasPermission(ctx.user, 'testing:perform');
  if (!isClinicStaff(ctx) && !isTechnician && !isOperations(ctx)) return null;
  return {
    code: 'hearing_test_missing',
    title: 'The required hearing test is missing',
    actions: offered(ctx.user, ['upload_hearing_test']),
  };
}
