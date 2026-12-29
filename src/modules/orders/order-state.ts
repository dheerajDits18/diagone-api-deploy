import type { OrderStatus } from '../../contracts/domain';
import { conflict } from '../../common/errors';
import type {
  OrderEntity,
  OrderTestEntity,
  ResultRevisionEntity,
} from '../../database/entities';

/** Allowed order status transitions (LLD §5.6), checked centrally. */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  draft: ['new', 'cancelled'],
  received: ['needs_information', 'new', 'scheduled', 'cancelled'],
  needs_information: ['received', 'new', 'scheduled', 'cancelled'],
  new: ['new', 'insurance_verified', 'scheduled', 'cancelled'],
  insurance_verified: ['new', 'insurance_verified', 'scheduled', 'cancelled'],
  scheduled: [
    'new',
    'insurance_verified',
    'scheduled',
    'no_show',
    'test_in_progress',
    'cancelled',
  ],
  no_show: ['scheduled', 'new', 'insurance_verified', 'cancelled'],
  test_in_progress: ['test_performed', 'pending_result'],
  test_performed: ['pending_result'],
  // Back to test_in_progress: the doctor sent results back to be corrected.
  pending_result: [
    'report_in_progress',
    'result_finalized',
    'test_in_progress',
  ],
  report_in_progress: [
    'report_in_progress',
    'result_finalized',
    'test_in_progress',
  ],
  result_finalized: ['delivered', 'delivery_failed'],
  delivery_failed: ['delivered', 'delivery_failed'],
  delivered: ['closed'],
  closed: [],
  cancelled: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) {
    throw conflict(
      'ORDER_INVALID_STATE',
      `An order that is ${from.replace(/_/g, ' ')} cannot move to ${to.replace(/_/g, ' ')}.`,
      { from, to },
    );
  }
}

/** Covered or self-pay. A booking is confirmed only when every test is (F1). */
export const isInsuranceSettled = (
  t: Pick<OrderTestEntity, 'insuranceResult'>,
): boolean =>
  t.insuranceResult === 'covered' || t.insuranceResult === 'self_pay';

/** The "Send back" the technician is correcting now, if any. A first visit has none. */
export function openCorrection(
  o: Pick<OrderEntity, 'status' | 'corrections'>,
): ResultRevisionEntity | undefined {
  return o.status === 'test_in_progress' ? o.corrections.at(-1) : undefined;
}

/**
 * Whether the order has a preparation sheet: a visit still to come, and instructions for a test. Only for
 * an order loaded on its own, because a list does not load what each version of a test says.
 */
export function hasPreparation(
  o: Pick<OrderEntity, 'status' | 'tests'>,
): boolean {
  return (
    ['new', 'insurance_verified', 'scheduled'].includes(o.status) &&
    o.tests.some(
      (t) => t.testVersionId && t.testVersion?.profile?.preparation.trim(),
    )
  );
}

/** Orders that still occupy a technician session or hold. */
export const OPEN_BOOKING_STATUSES: OrderStatus[] = [
  'new',
  'insurance_verified',
  'scheduled',
  'test_in_progress',
];
export const CANCELLABLE: OrderStatus[] = [
  'draft',
  'received',
  'needs_information',
  'new',
  'insurance_verified',
  'scheduled',
  'no_show',
];
