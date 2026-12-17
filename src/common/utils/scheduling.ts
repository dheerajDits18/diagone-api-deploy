import type { BookingHold, GeoPoint, TimeWindow } from '../../contracts/domain';
import { addBusinessDays, todayISO, type ISODate } from './dates';

/** Default daily template: five 90-minute sessions. */
export const TIME_WINDOWS: TimeWindow[] = [
  { id: 'w1', start: '08:00', end: '09:30' },
  { id: 'w2', start: '10:00', end: '11:30' },
  { id: 'w3', start: '13:00', end: '14:30' },
  { id: 'w4', start: '14:30', end: '16:00' },
  { id: 'w5', start: '16:00', end: '17:30' },
];
export const WINDOW_IDS = TIME_WINDOWS.map((w) => w.id);

export const HOLD_RULES = {
  verifyWithinBusinessDays: 1,
  decisionDeadlineBusinessDaysBefore: 2,
  releaseBusinessDaysBefore: 1,
  portalMinLeadBusinessDays: 3,
  reportDueBusinessDays: 2,
};

/** Straight-line distance in miles (haversine). */
export function distanceMiles(a: GeoPoint, b: GeoPoint): number {
  const R = 3958.8;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export interface HoldTimes {
  placedAt: Date;
  verifyBy: Date;
  decisionDeadline: Date;
  releaseAt: Date;
}

const at17 = (d: ISODate) => new Date(`${d}T17:00:00Z`);

/** Hold deadlines: verify within 1 business day, decide 2 business days before, release 1 business day before. */
export function computeHold(visitDate: ISODate, placedAt = new Date()): HoldTimes {
  const placedDate = todayISO(placedAt);
  return {
    placedAt,
    verifyBy: at17(addBusinessDays(placedDate, HOLD_RULES.verifyWithinBusinessDays)),
    decisionDeadline: at17(addBusinessDays(visitDate, -HOLD_RULES.decisionDeadlineBusinessDaysBefore)),
    releaseAt: at17(addBusinessDays(visitDate, -HOLD_RULES.releaseBusinessDaysBefore)),
  };
}

export type { BookingHold };
