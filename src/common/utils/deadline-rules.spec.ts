import {
  DEFAULT_DEADLINE_RULES as D,
  bookingNoticeDays,
  deadlineProblem,
  decisionDays,
  describeDeadlineChange,
  reportDueStatus,
} from './deadline-rules';

describe('deadline rules', () => {
  it("defaults to today's values", () => {
    expect({
      verify: D.verifyDays,
      decide: decisionDays(D),
      release: D.releaseDays,
      notice: bookingNoticeDays(D),
      reportDue: D.reportDueDays,
    }).toEqual({ verify: 1, decide: 2, release: 1, notice: 3, reportDue: 2 });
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

  it('shows due soon from the warning date, and overdue only after the due date', () => {
    const o = {
      status: 'pending_result' as const,
      reportDueDate: '2027-01-06',
      reportWarningDate: '2027-01-05',
    };
    expect(reportDueStatus(o, '2027-01-04')).toBeNull();
    expect(reportDueStatus(o, '2027-01-05')).toBe('due_soon');
    expect(reportDueStatus(o, '2027-01-06')).toBe('due_soon');
    expect(reportDueStatus(o, '2027-01-07')).toBe('overdue');
    // No warning: only overdue. Signed: neither.
    // Sent back to the technician: the due date stays.
    expect(
      reportDueStatus({ ...o, status: 'test_in_progress' }, '2027-01-07'),
    ).toBe('overdue');
    const none = { ...o, reportWarningDate: null };
    expect(reportDueStatus(none, '2027-01-06')).toBeNull();
    expect(reportDueStatus(none, '2027-01-07')).toBe('overdue');
    expect(
      reportDueStatus({ ...o, status: 'result_finalized' }, '2027-01-07'),
    ).toBeNull();
  });
});
