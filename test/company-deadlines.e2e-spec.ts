import request from 'supertest';
import { addBusinessDays, addDays } from '../src/common/utils/dates';
import { todayIn } from '../src/common/utils/time-zones';
import { seedId as S } from '../src/common/utils/ids';
import type { DeadlineSettings, TestProfile } from '../src/contracts/domain';
import { AuditEventEntity } from '../src/database/entities';
import { AuthService } from '../src/modules/auth/auth.service';
import { ok, Visits, type ApiOrder, type Who } from './visit';

const PROFILE: TestProfile = {
  questions: [],
  values: [],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: { heading: 'Findings', text: '', phrases: [], resultRequired: true },
};
const AT = '/company/deadlines';
const DEFAULTS = {
  verifyDays: 1,
  releaseDays: 1,
  reportDueDays: 2,
  reportWarningDays: 1,
};

/** Every seeded location is on Central time. */
const today = () => todayIn('America/Chicago');
/** As in the seed. */
const HOLIDAYS = new Set([
  '2026-12-25',
  '2027-01-01',
  '2027-05-31',
  '2027-07-05',
  '2027-09-06',
  '2027-11-25',
  '2027-12-24',
]);

describe('Company deadlines and closed days (e2e)', () => {
  let v: Visits;
  const read = async (who: Who = 'owner') =>
    ok<DeadlineSettings>(await v.as(who).get(AT));
  const save = (body: object, who: Who = 'owner') =>
    v.as(who).put(AT).send(body);
  const close = (body: object, who: Who = 'owner') =>
    v.as(who).post(`${AT}/closed-days`).send(body);

  beforeAll(async () => {
    v = await Visits.open(PROFILE);
  });
  afterAll(async () => {
    await v?.app.close();
  });

  it("starts every company with today's values", async () => {
    for (const who of ['owner', 'otherOwner'] as const)
      expect(await read(who)).toMatchObject({
        rules: DEFAULTS,
        defaults: DEFAULTS,
        decisionDays: 2,
        bookingNoticeDays: 3,
        version: 0,
        closedDays: [],
      });
  });

  it('only the owner role may open or change them, even with the same permission', async () => {
    for (const who of ['ops', 'clinic', 'doctor', 'tech'] as const) {
      expect((await v.as(who).get(AT)).status, who).toBe(403);
      expect((await v.as(who).get(`${AT}/history`)).status, who).toBe(403);
      expect((await save({ ...DEFAULTS, version: 0 }, who)).status, who).toBe(
        403,
      );
    }
    // A clone of the owner role holds every one of its permissions, and is still refused.
    ok(
      await v
        .as('owner')
        .post('/roles/company_owner/clone')
        .send({ key: 'second_owner', label: 'Second owner' }),
    );
    ok(
      await v
        .as('owner')
        .patch(`/users/${S('us_priya')}`)
        .send({ roleKey: 'second_owner' }),
    );
    const { accessToken } = await v.app
      .get(AuthService)
      .login('priya.natarajan@diagone.example', process.env.SEED_PASSWORD!, {});
    const call = (method: 'get' | 'put', path: string) =>
      request(v.app.getHttpServer())
        [method](`/api/v1${path}`)
        .set('Authorization', `Bearer ${accessToken}`);
    expect((await call('get', '/company')).status).toBe(200);
    expect((await call('get', AT)).status).toBe(403);
    expect(
      (await call('put', AT).send({ ...DEFAULTS, verifyDays: 2, version: 0 }))
        .status,
    ).toBe(403);
    expect((await read()).rules).toEqual(DEFAULTS);
  });

  it('refuses values outside the limits and changes nothing', async () => {
    for (const bad of [
      { verifyDays: 0 },
      { verifyDays: 4 },
      { releaseDays: 4 },
      { reportDueDays: 11 },
      { reportWarningDays: 2 },
      { reportDueDays: 1 },
      { verifyDays: '2' },
      { verifyDays: 1.5 },
      { bookingNoticeDays: 1 },
    ])
      expect(
        (await save({ ...DEFAULTS, ...bad, version: 0 })).status,
        JSON.stringify(bad),
      ).toBe(400);
    expect((await read()).version).toBe(0);
  });

  it('saves new values for one company only, with who changed what', async () => {
    const next = {
      verifyDays: 2,
      releaseDays: 2,
      reportDueDays: 5,
      reportWarningDays: 0,
    };
    const saved = ok<DeadlineSettings>(await save({ ...next, version: 0 }));
    expect(saved).toMatchObject({
      rules: next,
      decisionDays: 3,
      bookingNoticeDays: 5,
      version: 1,
    });
    expect(await read()).toEqual(saved);
    expect((await read('otherOwner')).rules).toEqual(DEFAULTS);

    // A stale screen is refused; saving the same values again records nothing.
    expect((await save({ ...DEFAULTS, version: 0 })).status).toBe(409);
    expect(
      ok<DeadlineSettings>(await save({ ...next, version: 1 })).version,
    ).toBe(1);

    const history = await v.as('owner').get(`${AT}/history`);
    expect(history.body.data).toHaveLength(1);
    expect(history.body.data[0]).toMatchObject({
      action: 'Deadlines changed',
      actorRole: 'Owner',
      detail:
        'Insurance verification: 1 to 2; Release of unconfirmed visits: 1 to 2; Report due: 2 to 5; Report warning: 1 to 0; Booking notice: 3 to 5 (business days).',
    });
    expect(history.body.data[0].actorName).toBeTruthy();
    expect((await v.as('otherOwner').get(`${AT}/history`)).body.data).toEqual(
      [],
    );
  });

  it('two saves at once: one wins, the other is told', async () => {
    const { version } = await read();
    const both = await Promise.all([
      save({ ...DEFAULTS, reportDueDays: 3, version }),
      save({ ...DEFAULTS, reportDueDays: 4, version }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('adds and removes closed days, for one company only', async () => {
    const date = addBusinessDays(today(), 40, HOLIDAYS);
    const saved = ok<DeadlineSettings>(
      await close({ date, reason: ' Staff training ' }),
    );
    expect(saved.closedDays).toEqual([
      { id: expect.any(String), date, reason: 'Staff training' },
    ]);
    expect((await read('otherOwner')).closedDays).toEqual([]);

    // Twice, in the past, too far ahead, on a weekend, not a date, without a reason.
    expect((await close({ date, reason: 'x' })).status).toBe(409);
    let saturday = today();
    while (new Date(`${saturday}T00:00:00Z`).getUTCDay() !== 6)
      saturday = addDays(saturday, 1);
    for (const bad of [
      { date: addDays(today(), -1), reason: 'x' },
      { date: addDays(today(), 731), reason: 'x' },
      { date: saturday, reason: 'x' },
      { date: '2027-02-30', reason: 'x' },
      { date: addBusinessDays(today(), 41, HOLIDAYS), reason: '  ' },
    ])
      expect((await close(bad)).status, JSON.stringify(bad)).toBe(400);

    const { id } = saved.closedDays[0];
    const at = `${AT}/closed-days/${id}`;
    expect((await v.as('otherOwner').delete(at)).status).toBe(404);
    expect((await v.as('clinic').delete(at)).status).toBe(403);
    expect(
      ok<DeadlineSettings>(await v.as('owner').delete(at)).closedDays,
    ).toEqual([]);
    expect((await v.as('owner').delete(at)).status).toBe(404);

    const history = (await v.as('owner').get(`${AT}/history`)).body.data;
    expect(
      history.slice(0, 2).map((e: { action: string }) => e.action),
    ).toEqual(['Closed day removed', 'Closed day added']);
    // The reason is free text, so it is not copied into the log.
    expect(JSON.stringify(history)).not.toContain('Staff training');
  });

  it('warns before closing a day with visits, then leaves them booked', async () => {
    const o: ApiOrder = await v.order();
    const date = o.appointment!.date;
    const refused = await close({ date, reason: 'Storm' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('CLOSED_DAY_HAS_VISITS');
    expect(refused.body.error.details.visits).toContainEqual({
      orderId: o.id,
      orderNumber: o.orderNumber,
    });
    expect((await read()).closedDays).toEqual([]);

    // Another company has no visits there, so it is neither warned nor told about these.
    ok(await close({ date, reason: 'Storm' }, 'otherOwner'));

    ok(await close({ date, reason: 'Storm', confirmVisits: true }));
    const after = await v.get(o, 'clinic');
    expect(after.appointment).toEqual({ ...o.appointment, onClosedDay: true });
    expect(after.hold).toEqual(o.hold);
    expect(after.version).toBe(o.version);
  });

  it('records a refused attempt', async () => {
    const events = await v.ds.getRepository(AuditEventEntity).find({
      where: { category: 'access_refused', companyId: S('co_default') },
    });
    expect(events.map((e) => e.detail)).toContain(
      "Refused the company's deadlines: only the built-in Company Owner role may use them.",
    );
  });
});
