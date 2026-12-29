import request from 'supertest';
import { vi } from 'vitest';
import { addDays } from '../src/common/utils/dates';
import { seedId as S } from '../src/common/utils/ids';
import { todayIn } from '../src/common/utils/time-zones';
import type { CompanyPerformance, TestProfile } from '../src/contracts/domain';
import {
  AuditEventEntity,
  OrderEntity,
  PatientEntity,
} from '../src/database/entities';
import { AuthService } from '../src/modules/auth/auth.service';
import { ok, Visits, type ApiOrder, type Who } from './visit';

// The clock moves by days in this file, so the sessions must outlive it. Read when AppModule loads.
vi.hoisted(() => {
  process.env.JWT_ACCESS_TTL_SECONDS = String(60 * 86_400);
  process.env.REFRESH_TTL_HOURS = String(60 * 24);
});

const PROFILE: TestProfile = {
  questions: [],
  values: [],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: { heading: 'Findings', text: '', phrases: [], resultRequired: true },
};
const AT = '/company/performance';
const MINUTE = 60_000;
const CHICAGO = 'America/Chicago';

describe('Owner performance (e2e, OP1 to OP7)', () => {
  let v: Visits;
  const read = async (days = 7, who: Who = 'owner') =>
    ok<CompanyPerformance>(await v.as(who).get(`${AT}?days=${days}`));
  /** Moves the app's clock. Only `Date` is replaced: timers and the database run as usual. */
  const setClock = (at: Date | number) => vi.setSystemTime(at);
  const wait = (minutes: number) => setClock(Date.now() + minutes * MINUTE);

  /** An order whose results wait for the doctor. */
  const waiting = async (placed?: ApiOrder): Promise<ApiOrder> => {
    const o = await v.visit(placed);
    for (const id of [v.test.id, S('cal')]) {
      ok(await v.outcome(o, id, { status: 'performed' }));
      ok(await v.upload(o, id));
    }
    ok(await v.sign(o));
    return ok(await v.submit(o));
  };
  const signReport = async (o: ApiOrder) =>
    ok(
      await v.finalize(o, {
        findings: o.tests.map((t) => ({
          orderTestId: t.id,
          result: 'normal',
          impression: '',
        })),
      }),
    );
  const setDue = (o: ApiOrder, reportDueDate: string) =>
    v.ds.getRepository(OrderEntity).update(o.id, { reportDueDate });
  const setZone = async (timeZone: string) =>
    ok(
      await v
        .as('owner')
        .put(`/company/deadlines/locations/${S('dl_austin_s')}/time-zone`)
        .send({ timeZone }),
    );
  const login = async (email: string) => {
    const { accessToken } = await v.app
      .get(AuthService)
      .login(email, process.env.SEED_PASSWORD!, {});
    return () =>
      request(v.app.getHttpServer())
        .get(`/api/v1${AT}`)
        .set('Authorization', `Bearer ${accessToken}`);
  };

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    v = await Visits.open(PROFILE);
  });
  afterAll(async () => {
    await v?.app.close();
    vi.useRealTimers();
  });

  it('returns null times, not 0, when nothing was signed (OP2)', async () => {
    expect(await read(7, 'otherOwner')).toMatchObject({
      days: 7,
      orderToSigned: { count: 0, averageMinutes: null, medianMinutes: null },
      latestSigned: [],
      reports: { signedLate: 0 },
    });
  });

  it('uses 30 days by default and refuses any other period (OP1)', async () => {
    expect(ok<CompanyPerformance>(await v.as('owner').get(AT)).days).toBe(30);
    for (const days of [7, 30, 90]) expect((await read(days)).days).toBe(days);
    for (const bad of ['', '0', '8', '-7', '7.5', '365', 'week', '7&days=30'])
      expect((await v.as('owner').get(`${AT}?days=${bad}`)).status, bad).toBe(
        400,
      );
    // The company comes from the token: naming one in the request is refused.
    expect(
      (await v.as('owner').get(`${AT}?companyId=${S('co_second')}`)).status,
    ).toBe(400);
  });

  it('lists ten orders from submit to signed, matching the activity records (OP2, OP3)', async () => {
    const before = await read();
    const placed: ApiOrder[] = [];
    const minutes: number[] = [];
    for (let i = 0; i < 10; i++) {
      const o = await v.order();
      // 11, 58, 105 ... minutes, and one long wait, so the average is not the median.
      minutes.push(i === 9 ? 1500 : 11 + i * 47);
      wait(minutes[i]);
      await signReport(await waiting(o));
      placed.push(o);
    }
    const after = await read();
    expect(after.latestSigned.map((r) => r.orderId)).toEqual(
      placed.map((o) => o.id).reverse(),
    );
    for (const [i, o] of placed.entries()) {
      const row = after.latestSigned.find((r) => r.orderId === o.id)!;
      expect(row).toMatchObject({
        orderNumber: o.orderNumber,
        clinic: expect.stringContaining('Lakeside'),
      });
      const events = await v.ds
        .getRepository(AuditEventEntity)
        .findBy({ entityId: o.id });
      const at = (action: string) => {
        const found = events.filter((e) => e.action === action);
        expect(found, action).toHaveLength(1);
        return found[0].at.getTime();
      };
      const recorded =
        (at('Report finalized') - at('Order submitted')) / MINUTE;
      expect(Math.abs(row.elapsedMinutes - recorded)).toBeLessThanOrEqual(1);
      // The clock really moved, so this is not 0 compared with 0.
      expect(Math.abs(row.elapsedMinutes - minutes[i])).toBeLessThanOrEqual(1);
    }
    // Every seeded report was signed long before this week.
    expect(before.orderToSigned.count).toBe(0);
    expect(after.orderToSigned.count).toBe(10);
    expect(
      ordersOf(after, 'pr_lakeside') - ordersOf(before, 'pr_lakeside'),
    ).toBe(10);
    const mean = minutes.reduce((a, b) => a + b, 0) / 10;
    const median = (minutes[4] + minutes[5]) / 2;
    const { averageMinutes, medianMinutes } = after.orderToSigned;
    expect(Math.abs(averageMinutes! - mean)).toBeLessThanOrEqual(1);
    expect(Math.abs(medianMinutes! - median)).toBeLessThanOrEqual(1);
  });

  const ordersOf = (p: CompanyPerformance, practice: string) =>
    p.ordersByClinic.find((c) => c.clinicId === S(practice))?.orders ?? 0;

  it('leaves an order with no submitted time out of the times (OP2)', async () => {
    const before = await read();
    const id = before.latestSigned[0].orderId;
    const repo = v.ds.getRepository(OrderEntity);
    const { submittedAt } = await repo.findOneByOrFail({ id });
    await repo.update(id, { submittedAt: null });
    const after = await read();
    await repo.update(id, { submittedAt });
    expect(after.orderToSigned.count).toBe(before.orderToSigned.count - 1);
    expect(after.latestSigned.map((r) => r.orderId)).not.toContain(id);
  });

  it('counts a report overdue only after its due date, by the date at the location (OP4)', async () => {
    const before = await read();
    const o = await waiting();
    const isOverdue = async (days = 7) =>
      (await read(days)).reports.overdueList.some((r) => r.orderId === o.id);

    await setDue(o, todayIn(CHICAGO));
    let now = await read();
    expect(now.reports.waiting).toBe(before.reports.waiting + 1);
    expect(now.reports.overdue).toBe(before.reports.overdue);
    expect(await isOverdue()).toBe(false);

    const due = addDays(todayIn(CHICAGO), -1);
    await setDue(o, due);
    now = await read();
    expect(now.reports.overdue).toBe(before.reports.overdue + 1);
    expect(now.reports.overdue).toBe(now.reports.overdueList.length);
    expect(now.reports.overdueList).toContainEqual({
      orderId: o.id,
      orderNumber: o.orderNumber,
      clinic: expect.stringContaining('Lakeside'),
      dueDate: due,
    });
    // The orders list agrees, and the period makes no difference.
    expect((await v.get(o, 'owner')).results?.dueStatus).toBe('overdue');
    expect(await isOverdue(90)).toBe(true);

    // 08:00 UTC: already the next day in Chicago, still the evening before in Honolulu.
    const night = new Date(`${addDays(todayIn(CHICAGO), 1)}T08:00:00Z`);
    setClock(night);
    await setDue(o, addDays(todayIn(CHICAGO), -1));
    expect(await isOverdue()).toBe(true);
    await setZone('Pacific/Honolulu');
    expect(await isOverdue()).toBe(false);

    // Signed at that moment: on time in Honolulu, late in Chicago.
    const unsigned = await read();
    await signReport(o);
    const signed = await read();
    expect(signed.reports.waiting).toBe(unsigned.reports.waiting - 1);
    expect(signed.reports.signedLate).toBe(unsigned.reports.signedLate);
    await setZone(CHICAGO);
    expect((await read()).reports.signedLate).toBe(
      unsigned.reports.signedLate + 1,
    );
  });

  it('counts a report signed on its due date as on time, and the day after as late (OP4)', async () => {
    const before = await read();
    const onTime = await waiting();
    await setDue(onTime, todayIn(CHICAGO));
    await signReport(onTime);
    expect((await read()).reports.signedLate).toBe(before.reports.signedLate);
    const late = await waiting();
    await setDue(late, addDays(todayIn(CHICAGO), -1));
    await signReport(late);
    expect((await read()).reports.signedLate).toBe(
      before.reports.signedLate + 1,
    );
  });

  it('counts submitted orders by clinic, cancelled ones too, and no drafts (OP5)', async () => {
    const before = ordersOf(await read(), 'pr_lakeside');
    const o = await v.order();
    ok(
      await v
        .as('ops')
        .post(`/orders/${o.id}/cancel`)
        .send({ reason: 'Asked by the clinic' }),
    );
    expect(ordersOf(await read(), 'pr_lakeside')).toBe(before + 1);
    ok(
      await v
        .as('clinic')
        .post('/orders')
        .send({
          practiceLocationId: S('pl_lakeside_austin'),
          referringProviderId: S('rp_patel'),
          patientId: S('p_reyes'),
          diagoneLocationId: S('dl_austin_s'),
          testIds: [S('cal')],
        }),
    );
    const all = await read(90);
    expect(ordersOf(await read(), 'pr_lakeside')).toBe(before + 1);
    const counts = all.ordersByClinic.map((c) => c.orders);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
  });

  it('drops what is older than the period (OP1)', async () => {
    const back = Date.now();
    setClock(back + 10 * 86_400_000);
    const week = await read(7);
    const month = await read(30);
    setClock(back);
    expect(week.latestSigned).toEqual([]);
    expect(week.orderToSigned.averageMinutes).toBeNull();
    expect(week.ordersByClinic).toEqual([]);
    expect(month.latestSigned).toHaveLength(10);
  });

  it('returns these fields only, and nothing about a patient (OP6)', async () => {
    const o = await waiting();
    await setDue(o, addDays(todayIn(CHICAGO), -1));
    const body = await read(90);
    expect(Object.keys(body).sort()).toEqual([
      'days',
      'latestSigned',
      'orderToSigned',
      'ordersByClinic',
      'reports',
    ]);
    expect(Object.keys(body.latestSigned[0]).sort()).toEqual([
      'clinic',
      'elapsedMinutes',
      'orderId',
      'orderNumber',
      'signedAt',
      'submittedAt',
    ]);
    expect(Object.keys(body.reports.overdueList[0]).sort()).toEqual([
      'clinic',
      'dueDate',
      'orderId',
      'orderNumber',
    ]);
    expect(Object.keys(body.ordersByClinic[0]).sort()).toEqual([
      'clinic',
      'clinicId',
      'orders',
    ]);
    // Clinic names are allowed, and one contains a patient's surname (Hill).
    let text = JSON.stringify(body);
    for (const { clinic } of body.ordersByClinic)
      text = text.replaceAll(clinic, '');
    for (const p of await v.ds.getRepository(PatientEntity).find())
      for (const secret of [p.id, p.mrn, p.dob, p.lastName])
        expect(text.includes(secret), secret).toBe(false);
    expect(text).not.toContain('H81.11');
  });

  it("shows a second company's owner none of these orders (OP7)", async () => {
    const mine = JSON.stringify(await read(90));
    const other = await read(90, 'otherOwner');
    expect(other.latestSigned).toEqual([]);
    expect(other.orderToSigned.count).toBe(0);
    for (const r of other.reports.overdueList)
      expect(mine).not.toContain(r.orderId);
    for (const c of other.ordersByClinic)
      expect(mine).not.toContain(c.clinicId);
    expect(other.ordersByClinic.map((c) => c.clinicId)).not.toContain(
      S('pr_lakeside'),
    );
  });

  it('refuses every other role, even with the permission, and records it (OP7)', async () => {
    const refusals = () =>
      v.ds
        .getRepository(AuditEventEntity)
        .countBy({ category: 'access_refused' });
    for (const who of ['ops', 'clinic', 'doctor', 'tech'] as const) {
      const before = await refusals();
      expect((await v.as(who).get(AT)).status, who).toBe(403);
      expect(await refusals(), who).toBe(before + 1);
    }
    // A clone of the owner role holds company:profile, and is still refused.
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
    for (const email of [
      'rachel.stein@diagone.example',
      'superadmin@diagone.example',
      'priya.natarajan@diagone.example',
    ]) {
      const call = await login(email);
      const before = await refusals();
      expect((await call()).status, email).toBe(403);
      expect(await refusals(), email).toBe(before + 1);
    }
  });
});
