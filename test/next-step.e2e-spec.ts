import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner.js';
import { vi } from 'vitest';
import { seedId as S } from '../src/common/utils/ids';
import { addDays } from '../src/common/utils/dates';
import { todayIn } from '../src/common/utils/time-zones';
import type { OrderSummary, TestProfile } from '../src/contracts/domain';
import {
  AppointmentEntity,
  BookingHoldEntity,
  DiagoneLocationEntity,
  OrderEntity,
} from '../src/database/entities';
import { ok, Visits, type ApiOrder, type Who } from './visit';

const PROFILE: TestProfile = {
  questions: [],
  values: [],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: { heading: 'VHIT', text: '', phrases: [], resultRequired: true },
};

describe('The next step of an order (e2e, NS1 to NS5)', () => {
  let v: Visits;
  const cal = S('cal');

  /** What a role is told, the same on the order and in the list. */
  const step = async (o: ApiOrder, who: Who) => {
    const one = (await v.get(o, who)).nextStep!;
    const list = ok<OrderSummary[]>(await v.as(who).get('/orders?limit=200'));
    expect(list.find((x) => x.id === o.id)!.nextStep).toEqual(one);
    return [one.code, one.who, ...one.actions.map((a) => a.key)];
  };
  const verify = (
    o: ApiOrder,
    verified = o.tests,
    denied: ApiOrder['tests'] = [],
  ) =>
    v
      .as('ops')
      .put(`/orders/${o.id}/insurance`)
      .send({
        provider: 'Aetna',
        paymentType: 'insurance',
        testCode: '92537',
        amountOwed: 0,
        verifiedTestIds: verified.map((t) => t.id),
        deniedTestIds: denied.map((t) => t.id),
      });
  const submitted = async (o: ApiOrder) => {
    for (const t of [v.test.id, cal]) {
      ok(await v.outcome(o, t, { status: 'performed' }));
      ok(await v.upload(o, t));
    }
    ok(await v.sign(o));
    return ok(await v.submit(o));
  };

  beforeAll(async () => {
    v = await Visits.open(PROFILE);
  });
  afterAll(async () => {
    await v?.app.close();
  });

  it('follows one order from submit to the signed report, for each role', async () => {
    const o = await v.order();
    expect(o.nextStep!.code).toBe('verify_insurance');
    expect(await step(o, 'ops')).toEqual([
      'verify_insurance',
      'Operations',
      'verify_insurance',
    ]);
    // The clinic sees the same step, without a button.
    expect(await step(o, 'clinic')).toEqual(['verify_insurance', 'Operations']);

    // The reply to a change already has the new step.
    expect(ok(await verify(o)).nextStep!.code).toBe('call_patient');
    const at = `/orders/${o.id}`;
    const called = ok(
      await v.as('ops').put(`${at}/call-confirmed`).send({ value: true }),
    );
    expect(called.nextStep!.code).toBe('assign_technician');
    const booked = ok(
      await v
        .as('ops')
        .post(`${at}/confirm`)
        .send({ technicianId: S('t_jordan') }),
    );
    expect(booked.nextStep!.code).toBe('wait_for_visit');

    const { timeZone } = await v.ds
      .getRepository(DiagoneLocationEntity)
      .findOneByOrFail({ id: S('dl_austin_s') });
    const move = (date: string) =>
      v.ds.getRepository(AppointmentEntity).update({ orderId: o.id }, { date });
    await move(addDays(todayIn(timeZone), -1));
    expect(await step(o, 'ops')).toEqual([
      'visit_day_passed',
      'Operations or technician',
      'move_visit',
      'move_to_today',
    ]);
    await move(todayIn(timeZone));
    expect(await step(o, 'tech')).toEqual([
      'start_visit',
      'Technician',
      'start_visit',
      'record_no_show',
    ]);

    ok(await v.as('tech').post(`${at}/start`));
    ok(await v.saveHistory(o));
    expect(await step(o, 'tech')).toEqual([
      'submit_results',
      'Technician',
      'record_results',
    ]);
    const clinicBefore = (await v.get(o, 'clinic')).nextStep;
    await submitted(o);
    expect(await step(o, 'doctor')).toEqual([
      'sign_report',
      'Referring doctor',
      'write_report',
    ]);
    expect(await step(o, 'ops')).toEqual(['sign_report', 'Referring doctor']);

    ok(
      await v
        .as('doctor')
        .post(`${at}/report/send-back`)
        .send({ orderTestIds: [v.testOf(o).id], reason: 'Wrong side' }),
    );
    expect(await step(o, 'tech')).toEqual([
      'correct_results',
      'Technician',
      'correct_results',
    ]);
    // A6: the clinic cannot tell that results were sent back.
    expect((await v.get(o, 'clinic')).nextStep).toEqual(clinicBefore);

    ok(await v.sign(o, v.signatures().slice(1)));
    ok(await v.submit(o));
    const signed = ok(
      await v.finalize(o, {
        findings: o.tests.map((t) => ({
          orderTestId: t.id,
          result: 'normal',
          impression: '',
        })),
      }),
    );
    expect(signed.nextStep).toMatchObject({ code: 'none', who: null });
    expect(await step(o, 'clinic')).toEqual(['none', null, 'view_report']);
  });

  it('asks operations to decide or to pick a new time', async () => {
    const o = await v.order();
    ok(await verify(o, [], [o.tests[0]]));
    expect((await step(o, 'ops'))[0]).toBe('decide_insurance');
    await v.ds
      .getRepository(BookingHoldEntity)
      .update({ orderId: o.id }, { status: 'expired' });
    expect(await step(o, 'ops')).toEqual([
      'pick_new_time',
      'Operations',
      'move_visit',
      'cancel_order',
    ]);
  });

  it('F1: a test added after verification must be checked before the booking is confirmed', async () => {
    const o = await v.order([v.test.id]);
    const at = `/orders/${o.id}`;
    const setTests = async (testIds: string[]) =>
      ok(await v.as('ops').patch(at).send({ testIds }));
    const confirm = () =>
      v
        .as('ops')
        .post(`${at}/confirm`)
        .send({ technicianId: S('t_jordan') });
    ok(await verify(o));
    ok(await v.as('ops').put(`${at}/call-confirmed`).send({ value: true }));

    const more = await setTests([v.test.id, cal]);
    expect(more.status).toBe('new');
    expect(more.nextStep!.code).toBe('verify_insurance');
    // Also when an order already has the wrong status, as before this fix.
    for (const status of ['new', 'insurance_verified'] as const) {
      await v.ds.getRepository(OrderEntity).update(o.id, { status });
      const refused = await confirm();
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('INSURANCE_NOT_VERIFIED');
    }
    // Taking the unchecked test off settles the order again.
    expect((await setTests([v.test.id])).status).toBe('insurance_verified');

    ok(await verify(await setTests([v.test.id, cal])));
    expect(ok(await confirm()).status).toBe('scheduled');
  });

  it('is not shown to another company', async () => {
    const o = await v.order();
    expect((await v.as('otherOwner').get(`/orders/${o.id}`)).status).toBe(404);
    const list = await v.as('otherOwner').get('/orders?limit=200');
    expect(JSON.stringify(list.body)).not.toContain(o.id);
  });

  it('a list holds only what it shows, and hides the same things as the order (NS7)', async () => {
    const listed = async (o: ApiOrder, who: Who) =>
      ok<OrderSummary[]>(await v.as(who).get('/orders?limit=200')).find(
        (x) => x.id === o.id,
      )!;
    // Every value in the list is the one the order has.
    const same = async (o: ApiOrder, who: Who) => {
      const row = await listed(o, who);
      expect(await v.get(o, who)).toMatchObject(row);
      return row;
    };
    const o = await submitted(await v.visit());
    const row = await same(o, 'doctor');
    expect(Object.keys(row).sort()).toEqual(
      [
        'appointment',
        'createdAt',
        'diagoneLocationId',
        'documents',
        'id',
        'nextStep',
        'orderNumber',
        'patientId',
        'practiceId',
        'report',
        'reportSigner',
        'results',
        'status',
        'tests',
        'warnings',
      ].sort(),
    );
    const text = JSON.stringify(row);
    for (const heavy of [
      'data:image',
      'signature',
      'medicalHistory',
      'answers',
    ])
      expect(text).not.toContain(heavy);

    // B8: a draft report is only for who writes it. O3: clinic staff never see the technician.
    expect(row.report).toMatchObject({ attested: false });
    const clinic = await same(o, 'clinic');
    expect(clinic.report).toBeUndefined();
    expect(clinic.appointment!.technicianId).toBeUndefined();
    expect((await same(o, 'tech')).report).toBeUndefined();
    expect((await same(o, 'ops')).appointment!.technicianId).toBe(
      S('t_jordan'),
    );

    const findings = o.tests.map((t) => ({
      orderTestId: t.id,
      result: 'normal',
      impression: '',
    }));
    ok(await v.finalize(o, { findings }));
    const signed = await same(o, 'clinic');
    expect(signed.report!.finalizedAt).toBeTruthy();
    expect(signed.documents.map((d) => d.kind)).toContain('final_report');
  });

  it('a longer list takes no more queries (NS7)', async () => {
    const queries = async () => {
      const spy = vi.spyOn(PostgresQueryRunner.prototype, 'query');
      const rows = ok<OrderSummary[]>(
        await v.as('ops').get('/orders?limit=200'),
      );
      const sent = spy.mock.calls.length;
      spy.mockRestore();
      expect(sent).toBeGreaterThan(0);
      return { sent, rows: rows.length };
    };
    const before = await queries();
    await v.order();
    await v.order();
    expect(await queries()).toEqual({
      sent: before.sent,
      rows: before.rows + 2,
    });
  });
});
