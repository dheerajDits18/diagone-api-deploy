import {
  US_TIME_ZONES,
  fivePmIn,
  timeZoneOfState,
  todayIn,
} from './time-zones';

describe('time zones', () => {
  it('gives 5 PM local, in winter, in summer and on the day the clocks change', () => {
    const at = (d: string, z: string) => fivePmIn(d, z).toISOString();
    expect(at('2027-01-15', 'America/Chicago')).toBe(
      '2027-01-15T23:00:00.000Z',
    );
    expect(at('2027-07-15', 'America/Chicago')).toBe(
      '2027-07-15T22:00:00.000Z',
    );
    expect(at('2027-03-14', 'America/New_York')).toBe(
      '2027-03-14T21:00:00.000Z',
    );
    expect(at('2027-11-07', 'America/New_York')).toBe(
      '2027-11-07T22:00:00.000Z',
    );
    expect(at('2027-07-15', 'America/Phoenix')).toBe(
      '2027-07-16T00:00:00.000Z',
    );
    expect(at('2027-01-15', 'Pacific/Honolulu')).toBe(
      '2027-01-16T03:00:00.000Z',
    );
  });

  it('takes today from the location, not from UTC', () => {
    const evening = new Date('2026-12-30T01:00:00Z'); // 7 PM on the 29th in Texas
    expect(todayIn('America/Chicago', evening)).toBe('2026-12-29');
    expect(todayIn('UTC', evening)).toBe('2026-12-30');
    expect(todayIn('America/Chicago', new Date('2026-12-30T06:00:00Z'))).toBe(
      '2026-12-30',
    );
  });

  it('suggests a zone from the state', () => {
    expect(timeZoneOfState('NY')).toBe('America/New_York');
    expect(timeZoneOfState('TX')).toBe('America/Chicago');
    expect(timeZoneOfState('AZ')).toBe('America/Phoenix');
    expect(timeZoneOfState('ZZ')).toBe('America/Chicago');
    for (const z of US_TIME_ZONES)
      expect(todayIn(z)).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});
