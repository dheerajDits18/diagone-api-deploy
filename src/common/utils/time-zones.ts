import type { ISODate } from './dates';

export const DEFAULT_TIME_ZONE = 'America/Chicago';

/** The zones an owner can pick for a location. */
export const US_TIME_ZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'America/Puerto_Rico',
] as const;
type UsTimeZone = (typeof US_TIME_ZONES)[number];

const STATES: [UsTimeZone, string][] = [
  [
    'America/New_York',
    'CT DC DE FL GA IN KY MA MD ME MI NC NH NJ NY OH PA RI SC VA VT WV',
  ],
  ['America/Chicago', 'AL AR IA IL KS LA MN MO MS ND NE OK SD TN TX WI'],
  ['America/Denver', 'CO ID MT NM UT WY'],
  ['America/Phoenix', 'AZ'],
  ['America/Los_Angeles', 'CA NV OR WA'],
  ['America/Anchorage', 'AK'],
  ['Pacific/Honolulu', 'HI'],
  ['America/Puerto_Rico', 'PR VI'],
];

/** Where most of the state is. A state can have two zones, so the owner can correct it. */
export function timeZoneOfState(state: string): string {
  return (
    STATES.find(([, states]) => states.split(' ').includes(state))?.[0] ??
    DEFAULT_TIME_ZONE
  );
}

const formats = new Map<string, Intl.DateTimeFormat>();
/** The wall clock in a zone, as if it were UTC. */
function wallClock(at: Date, timeZone: string): Date {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formats.set(timeZone, f);
  }
  const p = Object.fromEntries(
    f.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
  );
  return new Date(
    Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second),
  );
}

/** The calendar date in a zone at this moment. */
export const todayIn = (timeZone: string, now = new Date()): ISODate =>
  wallClock(now, timeZone).toISOString().slice(0, 10);

/** 5 PM on a date in a zone. Clocks change in the early morning, so 5 PM always exists once. */
export function fivePmIn(date: ISODate, timeZone: string): Date {
  const guess = new Date(`${date}T17:00:00Z`);
  const offset = wallClock(guess, timeZone).getTime() - guess.getTime();
  return new Date(guess.getTime() - offset);
}
