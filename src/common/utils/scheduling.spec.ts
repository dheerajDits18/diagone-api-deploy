import { addBusinessDays, isBusinessDay } from './dates';
import { DEFAULT_DEADLINE_RULES } from './deadline-rules';
import { assertHoldLasts, computeHold, distanceMiles } from './scheduling';

const closed = new Set(['2026-12-25', '2027-01-01']);
const at = {
  rules: DEFAULT_DEADLINE_RULES,
  closed,
  timeZone: 'America/Chicago',
};

describe('business days and holds', () => {
  it('skips weekends, holidays and closed days', () => {
    expect(isBusinessDay('2026-12-19', closed)).toBe(false); // Saturday
    expect(isBusinessDay('2026-12-25', closed)).toBe(false); // holiday
    expect(addBusinessDays('2026-12-24', 1, closed)).toBe('2026-12-28');
    expect(addBusinessDays('2026-12-22', -2, closed)).toBe('2026-12-18');
    expect(
      addBusinessDays('2026-12-24', 1, new Set([...closed, '2026-12-28'])),
    ).toBe('2026-12-29');
  });

  it('by default verifies +1, decides -2 and releases -1 business days, at 5 PM at the location', () => {
    const hold = computeHold(
      '2026-12-22',
      at,
      new Date('2026-12-14T16:12:00Z'),
    );
    expect(hold.verifyBy.toISOString()).toBe('2026-12-15T23:00:00.000Z');
    expect(hold.decisionDeadline.toISOString()).toBe(
      '2026-12-18T23:00:00.000Z',
    );
    expect(hold.releaseAt.toISOString()).toBe('2026-12-21T23:00:00.000Z');
  });

  it("uses the company's own rules and counts from the location's date in the evening", () => {
    const rules = { ...DEFAULT_DEADLINE_RULES, verifyDays: 2, releaseDays: 3 };
    // 7 PM on Mon 14 Dec in Texas is already the 15th in UTC.
    const hold = computeHold(
      '2026-12-29',
      { ...at, rules },
      new Date('2026-12-15T01:00:00Z'),
    );
    expect(hold.verifyBy.toISOString()).toBe('2026-12-16T23:00:00.000Z');
    expect(hold.releaseAt.toISOString()).toBe('2026-12-23T23:00:00.000Z');
    expect(hold.decisionDeadline.toISOString()).toBe(
      '2026-12-22T23:00:00.000Z',
    );
  });

  it('at the shortest notice, verify, decide and release never come out of order', () => {
    for (const verifyDays of [1, 2, 3])
      for (const releaseDays of [1, 2, 3]) {
        const rules = { ...DEFAULT_DEADLINE_RULES, verifyDays, releaseDays };
        const visit = addBusinessDays(
          '2026-12-14',
          verifyDays + releaseDays + 1,
          closed,
        );
        const h = computeHold(
          visit,
          { ...at, rules },
          new Date('2026-12-14T16:00:00Z'),
        );
        expect(h.verifyBy.getTime()).toBeLessThanOrEqual(
          h.decisionDeadline.getTime(),
        );
        expect(h.decisionDeadline.getTime()).toBeLessThan(
          h.releaseAt.getTime(),
        );
      }
  });

  it('refuses a visit whose release time has passed', () => {
    const hold = (now: string) => computeHold('2026-12-22', at, new Date(now));
    expect(() => assertHoldLasts(hold('2026-12-21T22:59:00Z'))).not.toThrow();
    expect(() => assertHoldLasts(hold('2026-12-21T23:00:00Z'))).toThrow(
      /too soon/,
    );
  });

  it('measures straight-line miles', () => {
    const austinToHouston = distanceMiles(
      { lat: 30.27, lng: -97.74 },
      { lat: 29.76, lng: -95.37 },
    );
    expect(austinToHouston).toBeGreaterThan(140);
    expect(austinToHouston).toBeLessThan(150);
  });
});
