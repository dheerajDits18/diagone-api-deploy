import {
  DEFAULT_DEADLINE_RULES as D,
  bookingNoticeDays,
  deadlineProblem,
  decisionDays,
  describeDeadlineChange,
} from './deadline-rules';
import { HOLD_RULES } from './scheduling';

describe('deadline rules', () => {
  it("defaults to today's values", () => {
    expect({
      verifyWithinBusinessDays: D.verifyDays,
      decisionDeadlineBusinessDaysBefore: decisionDays(D),
      releaseBusinessDaysBefore: D.releaseDays,
      portalMinLeadBusinessDays: bookingNoticeDays(D),
      reportDueBusinessDays: D.reportDueDays,
    }).toEqual(HOLD_RULES);
    expect(deadlineProblem(D)).toBeNull();
  });

  it('moves the decision deadline and the booking notice with the other values', () => {
    const r = { ...D, verifyDays: 2, releaseDays: 3 };
    expect(decisionDays(r)).toBe(4);
    expect(bookingNoticeDays(r)).toBe(6);
  });

  it.each([
    { verifyDays: 0 },
    { verifyDays: 4 },
    { releaseDays: 0 },
    { releaseDays: 4 },
    { reportDueDays: 0 },
    { reportDueDays: 11 },
    { reportWarningDays: -1 },
    { reportWarningDays: 2 },
    { verifyDays: 1.5 },
  ])('refuses %o', (change) => {
    expect(deadlineProblem({ ...D, ...change })).toEqual(expect.any(String));
  });

  it('accepts the largest values, and no warning', () => {
    expect(
      deadlineProblem({
        verifyDays: 3,
        releaseDays: 3,
        reportDueDays: 10,
        reportWarningDays: 9,
      }),
    ).toBeNull();
    expect(
      deadlineProblem({ ...D, reportDueDays: 1, reportWarningDays: 0 }),
    ).toBeNull();
  });

  it('describes only what changed', () => {
    expect(describeDeadlineChange(D, { ...D })).toBe('');
    expect(describeDeadlineChange(D, { ...D, reportDueDays: 5 })).toBe(
      'Report due: 2 to 5 (business days).',
    );
    expect(describeDeadlineChange(D, { ...D, verifyDays: 2 })).toBe(
      'Insurance verification: 1 to 2; Booking notice: 3 to 4 (business days).',
    );
  });
});
