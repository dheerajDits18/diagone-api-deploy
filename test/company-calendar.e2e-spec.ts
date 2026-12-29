import { addBusinessDays, addDays } from '../src/common/utils/dates';
import { seedId as S } from '../src/common/utils/ids';
import { fivePmIn, todayIn } from '../src/common/utils/time-zones';
import type { DeadlineSettings, TestProfile } from '../src/contracts/domain';
import { HoldSweeper } from '../src/modules/orders/hold-sweeper.service';
import { ok, Visits, type ApiOrder, type Who } from './visit';

const PROFILE: TestProfile = {
  questions: [],
  values: [],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: { heading: 'Findings', text: '', phrases: [], resultRequired: true },
};
const AT = '/company/deadlines';
const TEXAS = 'America/Chicago';
const PACIFIC = 'America/Los_Angeles';
interface Day {
  date: string;
  tooSoon: boolean;
  windows: { windowId: string; available: boolean }[];
}

/** Orders follow the company's own deadlines, closed days and location time zones. */
describe('Orders use the company calendar (e2e)', () => {
  let v: Visits;
  const settings = async (who: Who = 'owner') =>
    ok<DeadlineSettings>(await v.as(who).get(AT));
  /** Weekends aside, every day the company is closed. */
  const closed = async () => {
    const s = await settings();
    return new Set([...s.holidays, ...s.closedDays.map((d) => d.date)]);
  };
  const setRules = async (rules: object) => {
    const s = await settings();
    ok(
      await v
        .as('owner')
        .put(AT)
        .send({ ...s.rules, ...rules, version: s.version }),
    );
  };
  const days = async (extra = '') =>
    ok<Day[]>(
      await v
        .as('clinic')
        .get(
          `/scheduling/availability?locationId=${S('dl_austin_s')}&testIds=${v.test.id},${S('cal')}&days=20${extra}`,
        ),
    );
  const dayOrder = (date: string) => ({
    practiceLocationId: S('pl_lakeside_austin'),
    referringProviderId: S('rp_patel'),
    patientId: S('p_reyes'),
    diagoneLocationId: S('dl_austin_s'),
    testIds: [v.test.id, S('cal')],
    diagnosisCodes: [{ code: 'H81.11', description: 'Vertigo' }],
    appointment: { date, windowId: 'w1' },
  });
  const draft = async (date: string) =>
    ok(await v.as('clinic').post('/orders').send(dayOrder(date)));
  const expectHold = async (o: ApiOrder, zone: string) => {
    const { rules, decisionDays } = await settings();
    const off = await closed();
    const visit = o.appointment!.date;
    const at = (from: string, n: number) =>
      fivePmIn(addBusinessDays(from, n, off), zone).toISOString();
    expect(o.hold).toMatchObject({
      verifyBy: at(todayIn(zone, new Date(o.hold!.placedAt)), rules.verifyDays),
      decisionDeadline: at(visit, -decisionDays),
      releaseAt: at(visit, -rules.releaseDays),
    });
  };

  beforeAll(async () => {
    v = await Visits.open(PROFILE);
  });
  afterAll(async () => {
    await v?.app.close();
  });

  it("holds a visit with today's values, at 5 PM at the location", async () => {
    const o = await v.order();
    await expectHold(o, TEXAS);
    for (const at of [o.hold!.verifyBy, o.hold!.releaseAt])
      expect(
        new Date(at).toLocaleTimeString('en-US', { timeZone: TEXAS }),
      ).toBe('5:00:00 PM');
  });

  it('a change of rules applies to new orders and moves no date already set', async () => {
    const before = await v.order();
    await setRules({ verifyDays: 2, releaseDays: 2, reportDueDays: 5 });
    expect((await v.get(before, 'clinic')).hold).toEqual(before.hold);

    // Booking notice is now 2 + 2 + 1 = 5 business days, on screen and when submitting.
    const off = await closed();
    const today = todayIn(TEXAS);
    const earliest = addBusinessDays(today, 5, off);
    expect((await days()).find((d) => !d.tooSoon)!.date).toBe(earliest);
    const early = await draft(addBusinessDays(today, 4, off));
    const refused = await v.as('clinic').post(`/orders/${early.id}/submit`);
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('WINDOW_TOO_SOON');
    expect(refused.body.error.details.earliest).toBe(earliest);

    await expectHold(await v.order(), TEXAS);

    // The app's reference data shows this company its own rules, and the other company the defaults.
    const rules = async (who: Who) =>
      ok<{ holdRules: object }>(await v.as(who).get('/reference')).holdRules;
    expect(await rules('clinic')).toMatchObject({
      portalMinLeadBusinessDays: 5,
      reportDueBusinessDays: 5,
    });
    expect(await rules('otherOwner')).toMatchObject({
      portalMinLeadBusinessDays: 3,
      reportDueBusinessDays: 2,
    });
  });

  it('a closed day takes no bookings, and only in that company', async () => {
    const o = await v.order();
    const date = addBusinessDays(o.appointment!.date, 3, await closed());
    expect((await days()).map((d) => d.date)).toContain(date);
    ok(
      await v
        .as('owner')
        .post(`${AT}/closed-days`)
        .send({ date, reason: 'Training' }),
    );
    expect((await days()).map((d) => d.date)).not.toContain(date);
    const move = await v
      .as('ops')
      .post(`/orders/${o.id}/move`)
      .send({ date, windowId: 'w1' });
    expect(move.status).toBe(409);
    expect(move.body.error.code).toBe('SLOT_UNAVAILABLE');
    const d = await draft(date);
    expect(
      (await v.as('clinic').post(`/orders/${d.id}/submit`)).body.error.code,
    ).toBe('SLOT_UNAVAILABLE');
    expect(
      ok<{ holidays: string[] }>(await v.as('otherOwner').get('/reference'))
        .holidays,
    ).not.toContain(date);
    // Business days are counted around it.
    const next = addBusinessDays(date, 1, await closed());
    const moved = ok(
      await v
        .as('ops')
        .post(`/orders/${o.id}/move`)
        .send({ date: next, windowId: 'w2' }),
    );
    await expectHold(moved, TEXAS);
  });

  it('closing a day while someone books it never hides the visit from the owner', async () => {
    const free = (await days()).filter(
      (d) => !d.tooSoon && d.windows.some((w) => w.available),
    );
    for (const { date } of free.slice(-3)) {
      const d = await draft(date);
      const [booked, close] = await Promise.all([
        v.as('clinic').post(`/orders/${d.id}/submit`),
        v.as('owner').post(`${AT}/closed-days`).send({ date, reason: 'Race' }),
      ]);
      // One of them was told: the owner about the visit, or the clinic that the day is closed.
      expect(
        [booked.status < 300, close.status < 300].filter(Boolean),
        `${booked.status} ${close.status}`,
      ).toHaveLength(1);
    }
  });

  it('refuses a move to a day whose release time has passed', async () => {
    const o = await v.order();
    for (const date of [todayIn(TEXAS), addDays(todayIn(TEXAS), -7)]) {
      const r = await v
        .as('ops')
        .post(`/orders/${o.id}/move`)
        .send({ date, windowId: 'w5' });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('WINDOW_TOO_SOON');
    }
    expect((await v.get(o, 'ops')).hold).toEqual(o.hold);
  });

  it("the owner sets a location's time zone, for new deadlines only", async () => {
    const id = S('dl_austin_s');
    const set = (who: Who, timeZone: string, location = id) =>
      v.as(who).put(`${AT}/locations/${location}/time-zone`).send({ timeZone });
    expect((await set('ops', PACIFIC)).status).toBe(403);
    expect((await set('otherOwner', PACIFIC)).status).toBe(404);
    expect((await set('owner', 'Mars/Olympus')).status).toBe(400);

    const before = await v.order();
    const saved = ok<DeadlineSettings>(await set('owner', PACIFIC));
    expect(saved.locations.find((l) => l.id === id)!.timeZone).toBe(PACIFIC);
    expect((await v.get(before, 'clinic')).hold).toEqual(before.hold);
    await expectHold(await v.order(), PACIFIC);
    const history = (await v.as('owner').get(`${AT}/history`)).body.data;
    expect(history[0]).toMatchObject({
      action: 'Time zone changed',
      detail: expect.stringContaining(`${TEXAS} to ${PACIFIC}`),
    });
    ok(await set('owner', TEXAS));
  });

  it('a new location starts with the zone of its state', async () => {
    const made = ok<{ id: string; timeZone: string }>(
      await v.as('owner').post('/diagone-locations').send({
        name: 'New York Lab',
        line1: '1 Broadway',
        city: 'New York',
        state: 'NY',
        zip: '10004',
        lat: 40.7,
        lng: -74,
        phone: '(212) 555-0100',
      }),
    );
    expect(made.timeZone).toBe('America/New_York');
  });

  /** A visit whose results are submitted, so its report waits for the doctor. */
  const submitted = async () => {
    const o = await v.visit();
    for (const t of [v.test.id, S('cal')]) {
      ok(await v.outcome(o, t, { status: 'performed' }));
      ok(await v.upload(o, t));
    }
    ok(await v.sign(o));
    return ok(await v.submit(o));
  };

  it('saves the due and warning dates when results are submitted, and then keeps them', async () => {
    const off = await closed();
    const o = await submitted();
    const due = addBusinessDays(todayIn(TEXAS), 5, off);
    const dates = {
      dueDate: due,
      warningDate: addBusinessDays(due, -1, off),
    };
    expect(o.results).toMatchObject(dates);
    expect(o.results!.dueStatus).toBeUndefined();

    await setRules({ reportDueDays: 2, reportWarningDays: 0 });
    expect((await v.get(o, 'doctor')).results).toMatchObject(dates);
    // With the warning off, a new report has no warning date.
    const quiet = await submitted();
    expect(quiet.results!.dueDate).toBe(
      addBusinessDays(todayIn(TEXAS), 2, off),
    );
    expect(quiet.results!.warningDate).toBeUndefined();
    await setRules({ reportWarningDays: 1 });
    expect((await v.get(quiet, 'doctor')).results!.warningDate).toBeUndefined();
  });

  it('shows due soon, then overdue, in the list and on the order', async () => {
    const o = await submitted();
    const today = todayIn(TEXAS);
    const seen = async (warning: string, due: string) => {
      await v.ds.query(
        'UPDATE "patient_order" SET "report_warning_date" = $2, "report_due_date" = $3 WHERE "id" = $1',
        [o.id, warning, due],
      );
      const list = ok<ApiOrder[]>(
        await v.as('ops').get('/orders?limit=200'),
      ).find((x) => x.id === o.id)!;
      const one = await v.get(o, 'doctor');
      expect(list.results!.dueStatus).toBe(one.results!.dueStatus);
      return one.results!.dueStatus;
    };
    expect(await seen(addDays(today, 1), addDays(today, 2))).toBeUndefined();
    expect(await seen(today, addDays(today, 1))).toBe('due_soon');
    expect(await seen(addDays(today, -1), today)).toBe('due_soon');
    expect(await seen(addDays(today, -2), addDays(today, -1))).toBe('overdue');
  });

  it('marks a visit whose day was closed, and keeps that day on the schedule', async () => {
    const o = await v.order();
    const { date, windowId } = o.appointment!;
    expect(o.appointment!.onClosedDay).toBeUndefined();
    type Capacity = {
      date: string;
      closed: boolean;
      locations: {
        locationId: string;
        windows: { windowId: string; booked: number; free: number }[];
      }[];
    };
    const capacity = async (who: Who = 'ops') =>
      ok<Capacity[]>(
        await v.as(who).get(`/scheduling/capacity?from=${date}&to=${date}`),
      );
    const windows = (c: Capacity[]) =>
      c[0].locations.find((l) => l.locationId === S('dl_austin_s'))!.windows;
    const open = await capacity();
    expect(open[0].closed).toBe(false);

    const { closedDays } = ok<DeadlineSettings>(
      await v
        .as('owner')
        .post(`${AT}/closed-days`)
        .send({ date, reason: 'Storm', confirmVisits: true }),
    );
    expect((await v.get(o, 'ops')).appointment!.onClosedDay).toBe(true);
    const list = ok<ApiOrder[]>(await v.as('ops').get('/orders?limit=200'));
    for (const x of list)
      if (x.appointment?.onClosedDay) expect(x.appointment.date).toBe(date);
    expect(list.find((x) => x.id === o.id)!.appointment!.onClosedDay).toBe(
      true,
    );
    const shut = await capacity();
    expect(shut[0].closed).toBe(true);
    expect(windows(shut).every((w) => w.free === 0)).toBe(true);
    expect(windows(shut).map((w) => w.booked)).toEqual(
      windows(open).map((w) => w.booked),
    );
    expect(
      windows(shut).find((w) => w.windowId === windowId)!.booked,
    ).toBeGreaterThan(0);

    // Staff can still confirm and run it, or move it, which clears the mark.
    ok(
      await v
        .as('ops')
        .put(`/orders/${o.id}/insurance`)
        .send({
          provider: 'Aetna',
          paymentType: 'insurance',
          testCode: '92537',
          amountOwed: 0,
          verifiedTestIds: o.tests.map((t) => t.id),
        }),
    );
    ok(
      await v
        .as('ops')
        .put(`/orders/${o.id}/call-confirmed`)
        .send({ value: true }),
    );
    const confirmed = ok(
      await v
        .as('ops')
        .post(`/orders/${o.id}/confirm`)
        .send({ technicianId: S('t_jordan') }),
    );
    expect(confirmed.appointment).toMatchObject({
      status: 'scheduled',
      onClosedDay: true,
    });
    const next = (await days()).find(
      (d) => !d.tooSoon && d.date > date && d.windows.some((w) => w.available),
    )!;
    const moved = ok(
      await v
        .as('ops')
        .post(`/orders/${o.id}/move`)
        .send({
          date: next.date,
          windowId: next.windows.find((w) => w.available)!.windowId,
        }),
    );
    expect(moved.appointment!.onClosedDay).toBeUndefined();

    ok(
      await v
        .as('owner')
        .delete(
          `${AT}/closed-days/${closedDays.find((d) => d.date === date)!.id}`,
        ),
    );
    expect((await capacity())[0].closed).toBe(false);
  });

  it('releases an unconfirmed visit after its saved time, not before', async () => {
    const o = await v.order();
    const at = new Date(o.hold!.releaseAt).getTime();
    const sweeper = v.app.get(HoldSweeper);
    expect(await sweeper.releaseExpired(new Date(at - 1000))).not.toContain(
      o.id,
    );
    expect(await sweeper.releaseExpired(new Date(at + 1000))).toContain(o.id);
  });
});
