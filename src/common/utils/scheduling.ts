import type {
  BookingHold,
  DeadlineRules,
  GeoPoint,
  TimeWindow,
} from '../../contracts/domain';
import { badRequest } from '../errors';
import { addBusinessDays, type ISODate } from './dates';
import { decisionDays } from './deadline-rules';
import { fivePmIn, todayIn } from './time-zones';

/** Default daily template: five 90-minute sessions. */
export const TIME_WINDOWS: TimeWindow[] = [
  { id: 'w1', start: '08:00', end: '09:30' },
  { id: 'w2', start: '10:00', end: '11:30' },
  { id: 'w3', start: '13:00', end: '14:30' },
  { id: 'w4', start: '14:30', end: '16:00' },
  { id: 'w5', start: '16:00', end: '17:30' },
];
export const WINDOW_IDS = TIME_WINDOWS.map((w) => w.id);

/** Straight-line distance in miles (haversine). */
export function distanceMiles(a: GeoPoint, b: GeoPoint): number {
  const R = 3958.8;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface HoldTimes {
  placedAt: Date;
  verifyBy: Date;
  decisionDeadline: Date;
  releaseAt: Date;
}

/**
 * The three deadlines of a hold, each at 5 PM at the location: verify after the order, then decide and
 * release before the visit. They are saved with the hold, so a later change of the rules never moves them.
 */
export function computeHold(
  visitDate: ISODate,
  at: {
    rules: DeadlineRules;
    closed: ReadonlySet<ISODate>;
    timeZone: string;
  },
  placedAt = new Date(),
): HoldTimes {
  const { rules, closed, timeZone } = at;
  const on = (from: ISODate, days: number) =>
    fivePmIn(addBusinessDays(from, days, closed), timeZone);
  return {
    placedAt,
    verifyBy: on(todayIn(timeZone, placedAt), rules.verifyDays),
    decisionDeadline: on(visitDate, -decisionDays(rules)),
    releaseAt: on(visitDate, -rules.releaseDays),
  };
}

/** An unconfirmed visit is released at `releaseAt`. When that has passed, the visit would be released at once. */
export function assertHoldLasts(hold: HoldTimes): void {
  if (hold.releaseAt <= hold.placedAt)
    throw badRequest(
      'WINDOW_TOO_SOON',
      'That visit is too soon: an unconfirmed visit on that day would already have been released. Pick a later day.',
      { releaseAt: hold.releaseAt.toISOString() },
    );
}

export type { BookingHold };
