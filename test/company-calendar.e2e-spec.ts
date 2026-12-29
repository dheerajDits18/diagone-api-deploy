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

  it('the report due date uses the rules when results are submitted, and then stays', async () => {
    const o = await v.visit();
    ok(await v.outcome(o, v.test.id, { status: 'performed' }));
    ok(await v.outcome(o, S('cal'), { status: 'performed' }));
    ok(await v.upload(o));
    ok(await v.upload(o, S('cal')));
    ok(await v.sign(o));
    const off = await closed();
    const due = ok(await v.submit(o)).results!.dueDate;
    expect(due).toBe(addBusinessDays(todayIn(TEXAS), 5, off));
    await setRules({ reportDueDays: 2 });
    expect((await v.get(o, 'doctor')).results!.dueDate).toBe(due);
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
