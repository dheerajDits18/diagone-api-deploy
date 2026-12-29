import { vi } from 'vitest';
import { addDays } from '../src/common/utils/dates';
import { seedId as S } from '../src/common/utils/ids';
import { todayIn } from '../src/common/utils/time-zones';
import type {
  CalendarSession,
  CompanyPerformance,
  MoveToTodayOptions,
  OrderSummary,
  TestProfile,
} from '../src/contracts/domain';
import {
  AppointmentEntity,
  AuditEventEntity,
  OrderEntity,
} from '../src/database/entities';
import { ok, Visits, type ApiOrder, type Who } from './visit';

// The clock moves to a working day in this file, so the sessions must outlive it. Read when AppModule loads.
vi.hoisted(() => {
  process.env.JWT_ACCESS_TTL_SECONDS = String(60 * 86_400);
  process.env.REFRESH_TTL_HOURS = String(60 * 24);
});

const PROFILE: TestProfile = {
  questions: [],
  values: [],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: { heading: 'VHIT', text: '', phrases: [], resultRequired: true },
};

describe('Order warnings and the visit day (e2e, NS8 to NS11, NS13, NS14)', () => {
  let v: Visits;
  const today = () => todayIn('America/Chicago');

  const session = async (o: ApiOrder, who: Who) =>
    ok<CalendarSession[]>(
      await v.as(who).get('/scheduling/calendar?from=2020-01-01&to=2030-12-31'),
    ).find((s) => s.orderId === o.id);

  /** What a role is warned about: `code: buttons`. Lists say the same unless `listed` is given. */
  const warned = async (o: ApiOrder, who: Who, listed?: string[]) => {
    const text = (x: Pick<ApiOrder, 'warnings'>) =>
      x.warnings!.map(
        (w) => `${w.code}: ${w.actions.map((a) => a.key).join(' ')}`,
      );
    const one = text(await v.get(o, who));
    const list = ok<OrderSummary[]>(await v.as(who).get('/orders?limit=200'));
    const row = list.find((x) => x.id === o.id)!;
    expect(text(row)).toEqual(listed ?? one);
    // NS12: the schedule says the same as the list. Doctors have no schedule.
    if (who !== 'doctor')
      expect(await session(o, who)).toMatchObject({
        nextStep: row.nextStep,
        warnings: row.warnings,
      });
    return one;
  };
  // Only Jordan can do the company's own test, so its first open time is one when Jordan is free.
  const confirmed = async (testId = v.test.id) =>
    confirm(await v.order([testId]));
  const confirm = async (o: ApiOrder): Promise<ApiOrder> => {
    const at = `/orders/${o.id}`;
    ok(
      await v
        .as('ops')
        .put(`${at}/insurance`)
        .send({
          provider: 'Aetna',
          paymentType: 'insurance',
          testCode: '92537',
          amountOwed: 0,
          verifiedTestIds: o.tests.map((t) => t.id),
        }),
    );
    ok(await v.as('ops').put(`${at}/call-confirmed`).send({ value: true }));
    return ok(
      await v
        .as('ops')
        .post(`${at}/confirm`)
        .send({ technicianId: S('t_jordan') }),
    );
  };
  const toToday = (o: ApiOrder, body: object = {}, who: Who = 'ops') =>
    v.as(who).post(`/orders/${o.id}/move-to-today`).send(body);
  const refused = async (
    r: PromiseLike<{ status: number; body: { error: { code: string } } }>,
    code: string,
    status = 409,
  ) => {
    const { status: got, body } = await r;
    expect([got, body.error.code]).toEqual([status, code]);
  };

  beforeAll(async () => {
    v = await Visits.open(PROFILE);
    // 15:00 UTC on the next Wednesday, or today: a working day that is not a holiday.
    let day = new Date().toISOString().slice(0, 10);
    while (
      new Date(`${day}T15:00:00Z`).getUTCDay() !== 3 ||
      ['12-25', '01-01'].includes(day.slice(5))
    )
      day = addDays(day, 1);
    vi.setSystemTime(new Date(`${day}T15:00:00Z`));
  });
  afterAll(async () => {
    vi.useRealTimers();
    await v?.app.close();
  });

  it('a visit starts only on its own day (NS11)', async () => {
    const o = await confirmed();
    const at = `/orders/${o.id}`;
    expect(await warned(o, 'tech', [])).toEqual(['visit_not_today: ']);
    expect(await warned(o, 'ops')).toEqual([]);
    expect(await warned(o, 'clinic')).toEqual([]);

    await refused(v.as('tech').post(`${at}/start`), 'VISIT_NOT_TODAY');
    await refused(v.as('tech').post(`${at}/no-show`), 'VISIT_NOT_TODAY');
    // Nothing can be recorded before the visit starts.
    await refused(v.saveHistory(o), 'ORDER_INVALID_STATE');
    await refused(v.sign(o), 'ORDER_INVALID_STATE');
    await refused(
      v.outcome(o, v.test.id, { status: 'performed' }),
      'ORDER_INVALID_STATE',
    );

    const moved = ok(await toToday(o));
    expect(moved).toMatchObject({
      status: 'scheduled',
      patientCallConfirmed: true,
      hold: o.hold,
      appointment: {
        date: today(),
        windowId: o.appointment!.windowId,
        technicianId: S('t_jordan'),
        status: 'scheduled',
      },
    });
    expect(moved.appointmentHistory).toContainEqual(
      expect.objectContaining({ date: today(), status: 'rescheduled' }),
    );
    expect(await warned(o, 'tech')).toEqual([]);
    await refused(toToday(o), 'ORDER_INVALID_STATE');

    ok(await v.as('tech').post(`${at}/start`));
    // A session that runs past midnight can still be finished.
    await v.ds
      .getRepository(AppointmentEntity)
      .update({ orderId: o.id }, { date: addDays(today(), -1) });
    ok(await v.saveHistory(o));
    await refused(toToday(o), 'ORDER_INVALID_STATE');
  });

  it('moving to today asks for another technician only when the booked one is busy (NS11)', async () => {
    const windowId = 'w5';
    const first = await confirmed();
    ok(await toToday(first, { windowId }));
    const second = await confirmed(S('cal'));
    await refused(toToday(second, { windowId }), 'TECHNICIAN_NOT_ELIGIBLE');
    expect((await v.get(second, 'ops')).appointment).toEqual(
      second.appointment,
    );

    const options = ok<MoveToTodayOptions>(
      await v.as('ops').get(`/orders/${second.id}/move-to-today`),
    );
    expect(options).toMatchObject({
      date: today(),
      windowId: second.appointment!.windowId,
      technicianId: S('t_jordan'),
    });
    const free = options.windows.find((w) => w.windowId === windowId)!;
    const ids = free.technicians.map((t) => t.id);
    expect(ids).not.toContain(S('t_jordan'));
    expect(ids.length).toBeGreaterThan(0);
    const moved = ok(await toToday(second, { windowId, technicianId: ids[0] }));
    expect(moved.appointment).toMatchObject({
      date: today(),
      windowId,
      technicianId: ids[0],
    });
  });

  it('only operations of the same company may move a visit to today (NS11)', async () => {
    const o = await confirmed();
    const path = `/orders/${o.id}/move-to-today`;
    for (const who of ['clinic', 'doctor', 'tech'] as const) {
      expect((await v.as(who).get(path)).status, who).toBe(403);
      expect((await toToday(o, {}, who)).status, who).toBe(403);
    }
    expect((await v.as('otherOwner').get(path)).status).toBe(404);
    expect((await toToday(o, {}, 'otherOwner')).status).toBe(404);
    expect(await session(o, 'otherOwner')).toBeUndefined();
    expect((await v.get(o, 'ops')).appointment).toEqual(o.appointment);
  });

  it('refuses to move a visit to a closed day (NS11)', async () => {
    const o = await confirmed();
    const days = '/company/deadlines/closed-days';
    ok(
      await v
        .as('owner')
        .post(days)
        .send({ date: today(), reason: 'Storm', confirmVisits: true }),
    );
    await refused(toToday(o), 'ORDER_INVALID_STATE');
    await refused(
      v.as('ops').get(`/orders/${o.id}/move-to-today`),
      'ORDER_INVALID_STATE',
    );
    const { closedDays } = ok<{ closedDays: { id: string; date: string }[] }>(
      await v.as('owner').get('/company/deadlines'),
    );
    const closed = closedDays.find((d) => d.date === today())!;
    ok(await v.as('owner').delete(`${days}/${closed.id}`));
    ok(await toToday(o));
  });

  it('warns about a visit whose day has passed, until it is dealt with (NS10)', async () => {
    const o = await confirmed();
    await v.ds
      .getRepository(AppointmentEntity)
      .update({ orderId: o.id }, { date: addDays(today(), -1) });
    expect(await warned(o, 'ops')).toEqual([
      'visit_not_today: move_visit move_to_today',
    ]);
    expect(await warned(o, 'tech')).toEqual([
      'visit_not_today: record_no_show',
    ]);
    expect(await warned(o, 'clinic')).toEqual([]);
    expect(await warned(o, 'doctor')).toEqual([]);
    await refused(
      v.as('tech').post(`/orders/${o.id}/start`),
      'VISIT_NOT_TODAY',
    );
    ok(await v.as('tech').post(`/orders/${o.id}/no-show`));
    expect(await warned(o, 'ops')).toEqual([]);
  });

  it('a late report stays late until it is signed, also when it is sent back (NS9, OP4)', async () => {
    const figures = async (who: Who = 'owner') =>
      ok<CompanyPerformance>(
        await v.as(who).get('/company/performance?days=30'),
      ).reports;
    const isListed = async (who?: Who) =>
      (await figures(who)).overdueList.some((r) => r.orderId === o.id);
    const before = await figures();

    const o = await v.visit();
    expect((await figures()).waiting).toBe(before.waiting);
    for (const id of [v.test.id, S('cal')]) {
      ok(await v.outcome(o, id, { status: 'performed' }));
      ok(await v.upload(o, id));
    }
    ok(await v.sign(o));
    ok(await v.submit(o));
    expect(await warned(o, 'doctor')).toEqual([]);

    const due = (reportDueDate: string, reportWarningDate: string) =>
      v.ds
        .getRepository(OrderEntity)
        .update(o.id, { reportDueDate, reportWarningDate });
    await due(today(), addDays(today(), -1));
    expect(await warned(o, 'doctor')).toEqual([
      'report_due_soon: write_report',
    ]);
    await due(addDays(today(), -1), addDays(today(), -2));
    expect(await warned(o, 'doctor')).toEqual(['report_late: write_report']);
    expect(await warned(o, 'ops')).toEqual(['report_late: ']);
    expect(await warned(o, 'tech')).toEqual([]);
    expect(await warned(o, 'clinic')).toEqual([]);

    ok(
      await v
        .as('doctor')
        .post(`/orders/${o.id}/report/send-back`)
        .send({ orderTestIds: [v.testOf(o).id], reason: 'Wrong side' }),
    );
    expect(await warned(o, 'tech')).toEqual(['report_late: correct_results']);
    expect(await warned(o, 'ops')).toEqual(['report_late: ']);
    expect(await warned(o, 'doctor')).toEqual([]);
    expect(await warned(o, 'clinic')).toEqual([]);
    for (const who of ['clinic', 'doctor', 'ops'] as const)
      expect((await v.get(o, who)).results!.dueStatus, who).toBe('overdue');
    expect(await isListed()).toBe(true);
    expect((await figures()).waiting).toBe(before.waiting + 1);
    expect(await isListed('otherOwner')).toBe(false);

    // Correcting is not tied to the visit's day.
    ok(await v.sign(o, v.signatures().slice(1)));
    ok(await v.submit(o));
    const findings = o.tests.map((t) => ({
      orderTestId: t.id,
      result: 'normal',
      impression: '',
    }));
    ok(await v.finalize(o, { findings, correctionsSeen: 1 }));
    expect(await warned(o, 'ops')).toEqual([]);
    expect(await isListed()).toBe(false);
    expect(await figures()).toMatchObject({
      waiting: before.waiting,
      signedLate: before.signedLate + 1,
    });
  });

  describe('preparation instructions (NS13)', () => {
    const NOT_GIVEN = 'preparation_not_given: mark_preparation_given';
    const give = (o: ApiOrder, who: Who = 'clinic', how = 'phone') =>
      v.as(who).post(`/orders/${o.id}/preparation-given`).send({ how });

    /** Moves the visit to a time today when Jordan is free. */
    const isHere = async (o: ApiOrder) => {
      const { windows } = ok<MoveToTodayOptions>(
        await v.as('ops').get(`/orders/${o.id}/move-to-today`),
      );
      const { windowId } = windows.find((w) =>
        w.technicians.some((t) => t.id === S('t_jordan')),
      )!;
      return ok(await toToday(o, { windowId }));
    };

    beforeAll(() => v.publish({ ...PROFILE, preparation: 'Stop caffeine.' }));

    it('warns from the confirmed booking until staff mark them as given', async () => {
      const booked = await v.order([v.test.id]);
      expect(await warned(booked, 'clinic')).toEqual([]);
      const o = await confirm(booked);
      expect(await warned(o, 'clinic')).toEqual([NOT_GIVEN]);
      expect(await warned(o, 'ops')).toEqual([NOT_GIVEN]);
      expect(await warned(o, 'doctor')).toEqual([]);
      expect(await warned(o, 'tech', [])).toEqual(['visit_not_today: ']);

      expect((await give(o, 'tech')).status).toBe(403);
      expect((await give(o, 'otherOwner')).status).toBe(404);
      expect((await give(o, 'clinic', 'email')).status).toBe(400);
      expect((await v.get(o, 'ops')).preparationGiven).toBeUndefined();

      const given = ok(await give(o));
      expect(given.preparationGiven).toEqual({
        at: new Date().toISOString(),
        by: 'Ana Torres',
        how: 'phone',
      });
      expect(await warned(o, 'clinic')).toEqual([]);
      expect(await warned(o, 'ops')).toEqual([]);
      await refused(give(o, 'ops', 'printed'), 'ORDER_INVALID_STATE');
      const log = await v.ds
        .getRepository(AuditEventEntity)
        .findBy({ entityId: o.id, action: 'Preparation marked as given' });
      expect(log.map((e) => e.detail)).toEqual(['How: phone.']);

      // The patient is here now, so moving to today keeps the record. Another time does not.
      const today = await isHere(o);
      expect(today.preparationGiven).toEqual(given.preparationGiven);
      const { date, windowId } = o.appointment!;
      const moved = ok(
        await v.as('ops').post(`/orders/${o.id}/move`).send({ date, windowId }),
      );
      expect(moved.preparationGiven).toBeUndefined();
      expect(await warned(await confirm(moved), 'clinic')).toEqual([NOT_GIVEN]);
    });

    it('asks again when the patient or the location changes, and not when they stay the same', async () => {
      const o = await v.order([v.test.id]);
      const same = {
        patientId: o.patientId,
        diagoneLocationId: o.diagoneLocationId,
      };
      const change = async (body: object) =>
        ok(await v.as('ops').patch(`/orders/${o.id}`).send(body));
      const patients = ok<{ id: string; practiceId: string }[]>(
        await v.as('ops').get('/patients?limit=100'),
      );
      const other = patients.find(
        (p) => p.practiceId === o.practiceId && p.id !== o.patientId,
      )!;
      for (const [body, field] of [
        [{ patientId: other.id }, 'patientId'],
        [{ diagoneLocationId: S('dl_austin_n') }, 'diagoneLocationId'],
      ] as const) {
        const given = ok(await give(o)).preparationGiven;
        expect(given, field).toBeDefined();
        expect((await change(same)).preparationGiven, field).toEqual(given);
        const changed = await change(body);
        expect(changed).toMatchObject(body);
        expect(changed.preparationGiven, field).toBeUndefined();
        await change(same);
      }
    });

    it('asks again when the tests change, and not when they stay the same', async () => {
      const o = await v.order([v.test.id]);
      const given = ok(await give(o, 'clinic', 'printed')).preparationGiven;
      const change = async (body: object) =>
        ok(await v.as('ops').patch(`/orders/${o.id}`).send(body))
          .preparationGiven;
      expect(await change({ testIds: [v.test.id] })).toEqual(given);
      expect(await change({ clinicalNote: 'Uses a cane' })).toEqual(given);
      expect(await change({ testIds: [v.test.id, S('cal')] })).toBeUndefined();
      ok(await give(o, 'ops', 'other'));
      expect(await change({ testIds: [v.test.id] })).toBeUndefined();
    });

    it('is only for a visit still to come whose tests have instructions', async () => {
      const o = await confirmed();
      await isHere(o);
      expect(await warned(o, 'clinic')).toEqual([NOT_GIVEN]);
      ok(await v.as('tech').post(`/orders/${o.id}/start`));
      expect(await warned(o, 'clinic')).toEqual([]);
      await refused(give(o), 'ORDER_INVALID_STATE');

      await v.publish(PROFILE);
      const none = await confirmed();
      expect(await warned(none, 'clinic')).toEqual([]);
      await refused(give(none), 'ORDER_INVALID_STATE');
    });
  });

  describe('a required hearing test (NS14)', () => {
    const MISSING = 'hearing_test_missing: upload_hearing_test';
    const attach = (o: ApiOrder, who: Who, kind = 'hearing_test') =>
      v
        .as(who)
        .post(`/orders/${o.id}/documents`)
        .field('kind', kind)
        .attach('file', Buffer.from('%PDF-1.4\n%%EOF\n'), {
          filename: 'hearing.pdf',
          contentType: 'application/pdf',
        });

    it('warns on orders submitted after the company asks for it, until it is attached', async () => {
      await v.publish(PROFILE);
      const earlier = await v.order([v.test.id]);
      await v.publish({ ...PROFILE, needsHearingTest: true });
      await v.publish(PROFILE);
      await v.publish({ ...PROFILE, needsHearingTest: true });
      const log = await v.ds
        .getRepository(AuditEventEntity)
        .findBy({ entityId: v.test.id });
      // Ticked, cleared, ticked: each one is in the log.
      expect(
        log.filter(
          (e) =>
            e.action === 'Test published' &&
            e.detail.includes('needsHearingTest'),
        ),
      ).toHaveLength(3);
      expect(await warned(earlier, 'clinic')).toEqual([]);

      const o = await v.order([v.test.id]);
      expect(await warned(o, 'clinic')).toEqual([MISSING]);
      expect(await warned(o, 'ops')).toEqual([MISSING]);
      expect(await warned(o, 'doctor')).toEqual([]);
      await confirm(o);
      expect(await warned(o, 'tech', [MISSING])).toEqual([
        'visit_not_today: ',
        MISSING,
      ]);

      expect((await attach(o, 'otherOwner')).status).toBe(404);
      expect((await attach(o, 'otherTech')).status).toBe(404);
      ok(await attach(o, 'clinic', 'referral'));
      expect(await warned(o, 'clinic')).toEqual([MISSING]);

      const { documents } = ok(await attach(o, 'tech'));
      for (const who of ['clinic', 'ops'] as const)
        expect(await warned(o, who), who).toEqual([]);
      expect(await warned(o, 'tech', [])).toEqual(['visit_not_today: ']);
      const doc = documents.find((d) => d.kind === 'hearing_test')!;
      ok(await v.as('clinic').delete(`/orders/${o.id}/documents/${doc.id}`));
      expect(await warned(o, 'clinic')).toEqual([MISSING]);
    });

    it('blocks nothing, and ends when the results are submitted', async () => {
      const o = await v.visit();
      for (const id of [v.test.id, S('cal')]) {
        ok(await v.outcome(o, id, { status: 'performed' }));
        ok(await v.upload(o, id));
      }
      ok(await v.sign(o));
      expect(await warned(o, 'tech')).toEqual([MISSING]);
      ok(await v.submit(o));
      for (const who of ['clinic', 'ops'] as const)
        expect(await warned(o, who), who).toEqual([]);
    });

    it('takes only yes or no for the setting', async () => {
      const draft = {
        name: 'Head Impulse',
        cpt: '92700',
        description: '',
        testingPrompt: 'Head impulse done?',
        savedAt: null,
      };
      const save = (who: Who, needsHearingTest: unknown) =>
        v
          .as(who)
          .put(`/company/tests/${v.test.id}/draft`)
          .send({ ...draft, profile: { ...PROFILE, needsHearingTest } });
      expect((await save('owner', 'yes')).status).toBe(400);
      expect((await save('ops', true)).status).toBe(403);
      expect((await save('otherOwner', true)).status).toBe(404);
      const saved = ok<{ draft: { profile: TestProfile } }>(
        await save('owner', true),
      );
      expect(saved.draft.profile.needsHearingTest).toBe(true);
    });
  });
});
