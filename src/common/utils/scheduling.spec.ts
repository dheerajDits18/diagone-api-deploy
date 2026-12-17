import { addBusinessDays, isBusinessDay, setHolidays } from './dates';
import { computeHold, distanceMiles } from './scheduling';

describe('business days and holds', () => {
  beforeAll(() => setHolidays(['2026-12-25', '2027-01-01']));

  it('skips weekends and holidays', () => {
    expect(isBusinessDay('2026-12-19')).toBe(false); // Saturday
    expect(isBusinessDay('2026-12-25')).toBe(false); // holiday
    expect(addBusinessDays('2026-12-24', 1)).toBe('2026-12-28');
    expect(addBusinessDays('2026-12-22', -2)).toBe('2026-12-18');
  });

  it('computes hold deadlines like the web app (verify +1, decide -2, release -1 business days)', () => {
    const hold = computeHold('2026-12-22', new Date('2026-12-14T10:12:00Z'));
    expect(hold.verifyBy.toISOString()).toBe('2026-12-15T17:00:00.000Z');
    expect(hold.decisionDeadline.toISOString()).toBe('2026-12-18T17:00:00.000Z');
    expect(hold.releaseAt.toISOString()).toBe('2026-12-21T17:00:00.000Z');
  });

  it('measures straight-line miles', () => {
    const austinToHouston = distanceMiles({ lat: 30.27, lng: -97.74 }, { lat: 29.76, lng: -95.37 });
    expect(austinToHouston).toBeGreaterThan(140);
    expect(austinToHouston).toBeLessThan(150);
  });
});
