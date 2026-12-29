import type {
  DeadlineLimits,
  DeadlineRules,
  OrderStatus,
  ReportDueStatus,
} from '../../contracts/domain';
import type { ISODate } from './dates';

/** What every company starts with. A company without a saved row uses these. All are business days. */
export const DEFAULT_DEADLINE_RULES: Readonly<DeadlineRules> = {
  verifyDays: 1,
  releaseDays: 1,
  reportDueDays: 2,
  reportWarningDays: 1,
};

/** The safe range of each value. The database checks the same ranges. */
export const DEADLINE_LIMITS: Readonly<DeadlineLimits> = {
  verifyDays: { min: 1, max: 3 },
  releaseDays: { min: 1, max: 3 },
  reportDueDays: { min: 1, max: 10 },
  reportWarningDays: { min: 0, max: 9 },
};

/** Staff decide one business day before an unconfirmed visit is released. */
export const decisionDays = (r: DeadlineRules): number => r.releaseDays + 1;

/**
 * How far ahead a clinic must book. The earliest visit leaves time to verify, then to decide, then to
 * release, in that order.
 */
export const bookingNoticeDays = (r: DeadlineRules): number =>
  r.verifyDays + decisionDays(r);

const LABELS: Record<keyof DeadlineRules, string> = {
  verifyDays: 'Insurance verification',
  releaseDays: 'Release of unconfirmed visits',
  reportDueDays: 'Report due',
  reportWarningDays: 'Report warning',
};
const KEYS = Object.keys(LABELS) as (keyof DeadlineRules)[];

/** Why these values cannot be saved, or null when they can. */
export function deadlineProblem(r: DeadlineRules): string | null {
  for (const key of KEYS) {
    const { min, max } = DEADLINE_LIMITS[key];
    if (!Number.isInteger(r[key]) || r[key] < min || r[key] > max)
      return `${LABELS[key]} must be from ${min} to ${max} business days.`;
  }
  if (r.reportWarningDays >= r.reportDueDays)
    return 'The report warning must be fewer days than the report has, or 0 for no warning.';
  return null;
}

/** The changed values, old and new, for the audit log. Empty when nothing changed. */
export function describeDeadlineChange(
  from: DeadlineRules,
  to: DeadlineRules,
): string {
  const parts = KEYS.filter((k) => from[k] !== to[k]).map(
    (k) => `${LABELS[k]}: ${from[k]} to ${to[k]}`,
  );
  if (!parts.length) return '';
  const notice = [bookingNoticeDays(from), bookingNoticeDays(to)];
  if (notice[0] !== notice[1])
    parts.push(`Booking notice: ${notice[0]} to ${notice[1]}`);
  return `${parts.join('; ')} (business days).`;
}

/** Whether a report waiting for its signature is nearly late or late. It is on time on its due date. */
export function reportDueStatus(
  o: {
    status: OrderStatus;
    reportDueDate: ISODate | null;
    reportWarningDate: ISODate | null;
  },
  today: ISODate,
): ReportDueStatus | null {
  if (o.status !== 'pending_result' && o.status !== 'report_in_progress')
    return null;
  if (o.reportDueDate && o.reportDueDate < today) return 'overdue';
  if (o.reportWarningDate && o.reportWarningDate <= today) return 'due_soon';
  return null;
}
