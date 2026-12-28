/**
 * Business-day arithmetic used by holds, deadlines and report due dates.
 * Dates are `YYYY-MM-DD` strings, local to the Diagone location (the LLD's
 * convention). Holidays come from the `holidays` app setting.
 */
export type ISODate = string;

let holidays: ISODate[] = ['2026-12-25', '2027-01-01'];

export function setHolidays(list: ISODate[]): void {
  holidays = [...list];
}
export function getHolidays(): ISODate[] {
  return [...holidays];
}

function toUTC(date: ISODate): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function fromUTC(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function addDays(date: ISODate, n: number): ISODate {
  const d = toUTC(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUTC(d);
}

export function isBusinessDay(date: ISODate): boolean {
  const day = toUTC(date).getUTCDay();
  return day !== 0 && day !== 6 && !holidays.includes(date);
}

export function addBusinessDays(date: ISODate, n: number): ISODate {
  let cur = date;
  let remaining = Math.abs(n);
  const step = n >= 0 ? 1 : -1;
  while (remaining > 0) {
    cur = addDays(cur, step);
    if (isBusinessDay(cur)) remaining--;
  }
  return cur;
}

export function businessDaysBetween(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let cur = from; cur <= to; cur = addDays(cur, 1))
    if (isBusinessDay(cur)) out.push(cur);
  return out;
}

export function todayISO(now = new Date()): ISODate {
  return now.toISOString().slice(0, 10);
}

/** A `YYYY-MM-DD` date as the web app shows it, for a message a person reads: MM/DD/YYYY. */
export function usDate(date: ISODate): string {
  const [y, m, d] = date.split('-');
  return `${m}/${d}/${y}`;
}

/** ISO-8601 string or undefined (the web app's optional ISODateTime fields). */
export function iso(d: Date | null | undefined): string | undefined {
  return d ? d.toISOString() : undefined;
}

/** Parse a web-app timestamp. Values without a zone are treated as UTC. */
export function parseDateTime(value: string): Date {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
