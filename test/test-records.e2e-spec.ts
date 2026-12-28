import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { seedId as S } from '../src/common/utils/ids';
import type { CompanyTest, Order, TestProfile } from '../src/contracts/domain';
import { PatientEntity, SignatureEntity } from '../src/database/entities';
import { seed } from '../src/database/seed';
import { AuthService } from '../src/modules/auth/auth.service';
import { ensureDatabase } from './support';

const API = '/api/v1';
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
type ApiOrder = Order & { version: number };

const limits = (low: number, high: number) => [
  { fromAge: 0, toAge: 59, low, high, note: 'Clinic study' },
  { fromAge: 60, toAge: null, low: 0, high, note: '' },
];
const profile = (low: number, high: number): TestProfile => ({
  questions: [
    { id: 'pain', prompt: 'Neck pain?', type: 'yes_no', required: true },
    {
      id: 'where',
      prompt: 'Which side?',
      type: 'single_choice',
      options: ['Left', 'Right'],
      required: true,
      showIf: { questionId: 'pain', value: 'yes' },
    },
  ],
  values: [
    {
      id: 'gain',
      label: 'Gain',
      unit: '',
      sides: 'left_right',
      required: true,
      limits: limits(low, high),
    },
    {
      id: 'noise',
      label: 'Noise',
      unit: 'dB',
      sides: 'single',
      required: false,
      limits: [],
    },
  ],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: { heading: 'VHIT', text: '', phrases: [], resultRequired: true },
});

describe('What the technician records for a test (e2e, TB5, TB6)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let vhit: CompanyTest;
  const tokens: Record<string, string> = {};
  const as = (who: string) => {
    const http = request(app.getHttpServer());
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${tokens[who]}`);
    return {
      get: (p: string) => auth(http.get(`${API}${p}`)),
      post: (p: string) => auth(http.post(`${API}${p}`)),
      put: (p: string) => auth(http.put(`${API}${p}`)),
    };
  };
  const ok = <T = ApiOrder>(r: request.Response): T => {
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    return r.body.data as T;
  };

  const publish = async (p: TestProfile) => {
    const saved = ok<CompanyTest>(
      await as('owner')
        .put(`/company/tests/${vhit.id}/draft`)
        .send({
          name: 'Head Impulse',
          cpt: '92700',
          description: '',
          testingPrompt: 'Head impulse done?',
          profile: p,
          savedAt: vhit.draft?.savedAt ?? null,
        }),
    );
    vhit = ok<CompanyTest>(
      await as('owner')
        .post(`/company/tests/${vhit.id}/publish`)
        .send({ savedAt: saved.draft!.savedAt }),
    );
  };

  /** An order for the new test and calorics, with its session open and the medical history saved. */
  const visit = async (): Promise<ApiOrder> => {
    const testIds = [vhit.id, S('cal')];
    const days = ok<
      {
        date: string;
        tooSoon: boolean;
        windows: { windowId: string; available: boolean }[];
      }[]
    >(
      await as('clinic').get(
        `/scheduling/availability?locationId=${S('dl_austin_s')}&testIds=${testIds.join(',')}&days=15`,
      ),
    );
    const day = days.find(
      (d) => !d.tooSoon && d.windows.some((w) => w.available),
    )!;
    const draft = ok(
      await as('clinic')
        .post('/orders')
        .send({
          practiceLocationId: S('pl_lakeside_austin'),
          referringProviderId: S('rp_patel'),
          patientId: S('p_reyes'),
          diagoneLocationId: S('dl_austin_s'),
          testIds,
          diagnosisCodes: [{ code: 'H81.11', description: 'Vertigo' }],
          appointment: {
            date: day.date,
            windowId: day.windows.find((w) => w.available)!.windowId,
          },
        }),
    );
    expect(draft.tests.every((t) => !t.record)).toBe(true);
    const o = ok(await as('clinic').post(`/orders/${draft.id}/submit`));
    ok(
      await as('ops')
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
      await as('ops')
        .put(`/orders/${o.id}/call-confirmed`)
        .send({ value: true }),
    );
    ok(
      await as('ops')
        .post(`/orders/${o.id}/confirm`)
        .send({ technicianId: S('t_jordan') }),
    );
    ok(await as('tech').post(`/orders/${o.id}/start`));
    const form = o.historyForm!;
    return ok(
      await as('tech')
        .put(`/orders/${o.id}/medical-history`)
        .send({
          response: {
            questionSetId: form.questionSetId,
            questionSetVersion: form.questionSetVersion,
            answers: form.questions
              .filter((q) => !q.showIf)
              .map((q) => ({
                questionId: q.id,
                value: q.type === 'yes_no' ? 'no' : (q.options?.[0] ?? 'x'),
              })),
          },
          signatures: signatures(),
        }),
    );
  };
  const signatures = () => [
    { signerName: 'E. Reyes', signerRole: 'patient', image: PNG },
    { signerName: 'x', signerRole: 'technician', image: PNG },
  ];
  const testOf = (o: ApiOrder, testId: string) =>
    o.tests.find((t) => t.testId === testId)!;
  const recordOf = (o: ApiOrder) => testOf(o, vhit.id).record!;
  const outcome = (o: ApiOrder, testId: string, body: object, who = 'tech') =>
    as(who)
      .post(`/orders/${o.id}/tests/${testOf(o, testId).id}/outcome`)
      .send(body);
  const gain = (left: number, right: number) => [
    { valueId: 'gain', side: 'left', value: left },
    { valueId: 'gain', side: 'right', value: right },
  ];
  const noPain = [{ questionId: 'pain', value: 'no' }];
  const upload = async (o: ApiOrder, testId: string) =>
    ok(
      await as('tech')
        .post(`/orders/${o.id}/tests/${testOf(o, testId).id}/result-files`)
        .attach('file', PDF, {
          filename: 'result.pdf',
          contentType: 'application/pdf',
        }),
    );
  const sign = (o: ApiOrder) =>
    as('tech')
      .put(`/orders/${o.id}/testing-signatures`)
      .send({ signatures: signatures() });
  const submit = (o: ApiOrder) =>
    as('tech').post(`/orders/${o.id}/submit-results`).send({});
  const get = async (o: ApiOrder, who: string) =>
    ok(await as(who).get(`/orders/${o.id}`));

  beforeAll(async () => {
    await ensureDatabase(process.env.DATABASE_URL!);
    await seed({ reset: true });
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication({ logger: ['error'] });
    configureApp(app);
    await app.init();
    ds = app.get(DataSource);
    const users: Record<string, string> = {
      owner: 'owner@diagone.example',
      ops: 'priya.natarajan@diagone.example',
      clinic: 'ana.torres@lakeside-ent.example',
      doctor: 'maya.patel@diagone.example',
      tech: 'jordan.lee@diagone.example',
      otherTech: 'sam.rivera@diagone.example',
      otherCompany: 'tech@northwind-balance.example',
    };
    for (const [who, email] of Object.entries(users))
      tokens[who] = (
        await app.get(AuthService).login(email, process.env.SEED_PASSWORD!, {})
      ).accessToken;
    vhit = ok<CompanyTest>(
      await as('owner')
        .post('/company/tests')
        .send({ code: 'VHIT', name: 'Head Impulse' }),
    );
    await publish(profile(0.8, 1.2));
    ok(
      await as('owner')
        .put(`/company/tests/${vhit.id}/availability`)
        .send({
          clinics: [{ practiceId: S('pr_lakeside'), price: 10000 }],
          technicianIds: [S('t_jordan')],
        }),
    );
  });
  afterAll(async () => {
    await app?.close();
  });

  it('from the visit to the signed report', async () => {
    const o = await visit();
    expect(recordOf(o)).toMatchObject({ answers: [], values: [] });
    // The technician is not sent the limits before entering a number.
    expect(JSON.stringify(recordOf(o).valueFields)).not.toContain('limits');
    ok(await outcome(o, S('cal'), { status: 'performed' }));

    // Saved unfinished, but not submitted unfinished.
    ok(
      await outcome(o, vhit.id, {
        status: 'performed',
        answers: [{ questionId: 'pain', value: 'yes' }],
        values: gain(1, 1),
      }),
    );
    await upload(o, S('cal'));
    await upload(o, vhit.id);
    ok(await sign(o));
    const left = async () => {
      const r = await submit(o);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.message).toContain('Head Impulse');
      expect(r.body.error.details.orderTestIds).toEqual([
        testOf(o, vhit.id).id,
      ]);
    };
    await left();
    ok(
      await outcome(o, vhit.id, {
        status: 'performed',
        answers: noPain,
        values: gain(1, 1).slice(0, 1),
      }),
    );
    await left();

    // Far outside the limits: stored as entered beside the limits for the age, with no verdict.
    const saved = ok(
      await outcome(o, vhit.id, {
        status: 'performed',
        answers: noPain,
        values: gain(-500, 0),
      }),
    );
    const limit = limits(0.8, 1.2)[0];
    const values = [
      { valueId: 'gain', side: 'left', value: -500, limit },
      { valueId: 'gain', side: 'right', value: 0, limit },
    ];
    expect(recordOf(saved)).toMatchObject({ answers: noPain, values });
    expect(Object.keys(recordOf(saved).values[0]).sort()).toEqual(
      ['limit', 'side', 'value', 'valueId'].sort(),
    );

    // New limits are for new orders.
    await publish(profile(5, 9));
    ok(await sign(o));
    const done = ok(await submit(o));
    expect(recordOf(done).values).toEqual(values);
    expect(done.report).toBeUndefined();

    // The doctor sees them at once. Clinic staff see them once the report is signed (A6).
    expect(recordOf(await get(o, 'doctor')).values).toEqual(values);
    expect((await get(o, 'clinic')).tests.every((t) => !t.record)).toBe(true);
    const list = ok<ApiOrder[]>(await as('doctor').get('/orders?limit=100'));
    expect(list.every((x) => x.tests.every((t) => !t.record))).toBe(true);
    ok(
      await as('doctor')
        .post(`/orders/${o.id}/report/finalize`)
        .send({
          attested: true,
          medicalHistory: 'Vertigo',
          cstResult: 'normal',
          recommendation: 'Rest',
          signature: { signerName: 'x', signerRole: 'doctor', image: null },
        }),
    );
    expect(recordOf(await get(o, 'clinic')).values).toEqual(values);
    expect((await outcome(o, vhit.id, { status: 'performed' })).status).toBe(
      409,
    );
  });

  it('a declined test needs no answers or values, and keeps none', async () => {
    const o = await visit();
    ok(
      await outcome(o, vhit.id, {
        status: 'performed',
        answers: noPain,
        values: gain(1, 1),
      }),
    );
    const declined = ok(
      await outcome(o, vhit.id, {
        status: 'declined',
        declination: {
          reason: 'Patient refused',
          explanation: 'Dizzy',
          signature: signatures()[0],
        },
      }),
    );
    expect(recordOf(declined)).toMatchObject({ answers: [], values: [] });
    ok(await outcome(o, S('cal'), { status: 'performed' }));
    await upload(o, S('cal'));
    ok(await sign(o));
    ok(await submit(o));
  });

  it('refuses anything that is not a question or value of this test', async () => {
    const o = await visit();
    const refused = async (body: object, testId = vhit.id) => {
      const r = await outcome(o, testId, { status: 'performed', ...body });
      expect(r.status, JSON.stringify(r.body)).toBe(400);
    };
    await refused({ answers: [{ questionId: 'q1', value: 'yes' }] });
    await refused({ answers: [{ questionId: 'pain', value: 'maybe' }] });
    await refused({ answers: [...noPain, ...noPain] });
    await refused({ values: [{ valueId: 'x', side: null, value: 1 }] });
    await refused({ values: [{ valueId: 'gain', side: null, value: 1 }] });
    await refused({ values: [{ valueId: 'gain', value: 1 }] });
    await refused({ values: [{ valueId: 'gain', side: 'left', value: '1' }] });
    await refused({ values: [{ valueId: 'gain', side: 'left', value: 1e12 }] });
    await refused({ values: [...gain(1, 1), ...gain(1, 1)] });
    // Calorics has none of its own.
    await refused({ values: gain(1, 1) }, S('cal'));
    expect(recordOf(await get(o, 'tech'))).toMatchObject({
      answers: [],
      values: [],
    });
  });

  it('is refused to others', async () => {
    const o = await visit();
    const body = { status: 'performed', values: gain(1, 1) };
    const status = async (who: string) =>
      (await outcome(o, vhit.id, body, who)).status;
    expect(await status('clinic')).toBe(403);
    expect(await status('doctor')).toBe(403);
    expect(await status('otherCompany')).toBe(404);
    expect([403, 404]).toContain(await status('otherTech'));
  });

  it('a change after signing needs new signatures; saving the same again does not', async () => {
    const o = await visit();
    const same = { status: 'performed', answers: noPain, values: gain(1, 1) };
    ok(await outcome(o, vhit.id, same));
    ok(await outcome(o, S('cal'), { status: 'performed' }));
    await upload(o, S('cal'));
    await upload(o, vhit.id);
    ok(await sign(o));
    const hash = async () =>
      (
        await ds
          .getRepository(SignatureEntity)
          .findOneByOrFail({ orderId: o.id, purpose: 'testing_information' })
      ).contentHash;
    const first = await hash();
    expect(ok(await outcome(o, vhit.id, same)).testingSignatures).toHaveLength(
      2,
    );

    const changed = ok(
      await outcome(o, vhit.id, { ...same, values: gain(1, 1.1) }),
    );
    expect(changed.testingSignatures).toBeUndefined();
    const r = await submit(o);
    expect(r.body.error.code).toBe('SIGNATURES_MISSING');
    ok(await sign(o));
    expect(await hash()).not.toBe(first);
    ok(await submit(o));
  });

  it('uses the age on the day of the visit, also after the date of birth is corrected', async () => {
    const o = await visit();
    const patients = ds.getRepository(PatientEntity);
    const { dob } = await patients.findOneByOrFail({ id: S('p_reyes') });
    const [year, ...day] = o.appointment!.date.split('-');
    const born = (age: number) =>
      patients.update(S('p_reyes'), {
        dob: [Number(year) - age, ...day].join('-'),
      });
    const save = async () =>
      recordOf(
        ok(
          await outcome(o, vhit.id, {
            status: 'performed',
            answers: noPain,
            values: gain(1, 1),
          }),
        ),
      ).values[0].limit?.fromAge;
    // The visit is on the 60th birthday.
    await born(60);
    expect(await save()).toBe(60);
    await born(59);
    expect(await save()).toBe(0);

    ok(await outcome(o, S('cal'), { status: 'performed' }));
    await upload(o, S('cal'));
    await upload(o, vhit.id);
    ok(await sign(o));
    await born(75);
    expect(recordOf(ok(await submit(o))).values[0].limit?.fromAge).toBe(60);
    await patients.update(S('p_reyes'), { dob });
  });
});
