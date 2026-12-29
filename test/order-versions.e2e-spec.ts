import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { newId, seedId as S } from '../src/common/utils/ids';
import type { Order, Question } from '../src/contracts/domain';
import { emptyProfile } from '../src/core/test-catalog.service';
import {
  CompanyEntity,
  CompanyTestEntity,
  OrderEntity,
  PanelEntryEntity,
  TestVersionEntity,
} from '../src/database/entities';
import { seed } from '../src/database/seed';
import { AuthService } from '../src/modules/auth/auth.service';
import { ensureDatabase, onItsDay } from './support';

const API = '/api/v1';
const A = S('co_default');
const SIGNATURE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
type ApiOrder = Order & { version: number };

describe('Orders keep their versions (e2e, TB3)', () => {
  let app: INestApplication;
  let ds: DataSource;
  const tokens: Record<string, string> = {};
  const as = (who: string) => {
    const http = request(app.getHttpServer());
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${tokens[who]}`);
    return {
      get: (p: string) => auth(http.get(`${API}${p}`)),
      post: (p: string) => auth(http.post(`${API}${p}`)),
      put: (p: string) => auth(http.put(`${API}${p}`)),
      patch: (p: string) => auth(http.patch(`${API}${p}`)),
    };
  };
  const ok = (r: request.Response): ApiOrder => {
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    return r.body.data;
  };
  const refused = (r: request.Response, text: string) => {
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(r.body.message).toContain(text);
  };

  /** Publishes the company's own next version of a standard test. */
  const publish = async (
    test: string,
    name: string,
    historyQuestionIds: string[],
  ) => {
    const repo = ds.getRepository(TestVersionEntity);
    const testId = S(test);
    const count = await repo.count({ where: { testId, companyId: A } });
    await repo.insert({
      id: newId(),
      testId,
      companyId: A,
      versionNo: count + 1,
      status: 'published',
      name,
      cpt: '92540',
      description: '',
      testingPrompt: `${name}?`,
      profile: emptyProfile(name, historyQuestionIds) as never,
      publishedAt: new Date(),
      publishedBy: 'Test',
    });
  };
  const turn = (test: string, isOn: boolean) =>
    ds
      .getRepository(CompanyTestEntity)
      .upsert({ id: newId(), companyId: A, testId: S(test), isOn }, [
        'companyId',
        'testId',
      ]);

  const draft = async (...tests: string[]): Promise<ApiOrder> => {
    const testIds = tests.map((t) => S(t));
    const days = (
      await as('clinic').get(
        `/scheduling/availability?locationId=${S('dl_austin_s')}&testIds=${testIds.join(',')}&days=15`,
      )
    ).body.data as {
      date: string;
      tooSoon: boolean;
      windows: { windowId: string; available: boolean }[];
    }[];
    const day = days.find(
      (d) => !d.tooSoon && d.windows.some((w) => w.available),
    )!;
    return ok(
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
  };
  const submit = async (o: ApiOrder) =>
    ok(await as('clinic').post(`/orders/${o.id}/submit`));
  const get = async (o: ApiOrder, who = 'ops') =>
    ok(await as(who).get(`/orders/${o.id}`));
  const setTests = (o: ApiOrder, ...tests: string[]) =>
    as('ops')
      .patch(`/orders/${o.id}`)
      .send({ testIds: tests.map((t) => S(t)) });
  const names = (o: ApiOrder) => o.tests.map((t) => t.test.name);
  const asked = (o: ApiOrder) => o.historyForm?.questions.map((q) => q.id);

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
      super: 'superadmin@diagone.example',
      ops: 'priya.natarajan@diagone.example',
      clinic: 'ana.torres@lakeside-ent.example',
      doctor: 'maya.patel@diagone.example',
      tech: 'jordan.lee@diagone.example',
    };
    for (const [who, email] of Object.entries(users))
      tokens[who] = (
        await app.get(AuthService).login(email, process.env.SEED_PASSWORD!, {})
      ).accessToken;
  });
  afterAll(async () => {
    await app?.close();
  });

  it('a draft follows the latest version; a submitted order keeps its own', async () => {
    const open = await submit(await draft('cal'));
    const waiting = await draft('cal');
    expect(names(open)).toEqual(['Calorics']);
    await publish('cal', 'Calorics B', ['q1', 'q8']);

    const after = await get(open);
    expect(after.tests[0].test).toEqual(open.tests[0].test);
    expect(after.historyForm).toEqual(open.historyForm);
    expect(names(await get(waiting, 'clinic'))).toEqual(['Calorics B']);

    const later = await submit(waiting);
    expect(later.tests[0].test).toMatchObject({
      name: 'Calorics B',
      testingPrompt: 'Calorics B?',
      versionNo: 1,
    });
    // q8b is the follow-up of q8, so it comes with it.
    expect(asked(later)).toEqual(['q1', 'q8', 'q8b']);

    // The list shows each order's own names too, without the questions.
    const list = (await as('clinic').get('/orders?limit=100')).body
      .data as ApiOrder[];
    const row = (o: ApiOrder) => list.find((x) => x.id === o.id)!;
    expect(names(row(open))).toEqual(['Calorics']);
    expect(names(row(later))).toEqual(['Calorics B']);
    expect(list.every((o) => !o.historyForm)).toBe(true);
  });

  it('a question two tests need is asked once', async () => {
    await publish('aht', 'Rotation', ['q1', 'q3']);
    const o = await submit(await draft('cal', 'aht'));
    expect(asked(o)).toEqual(['q1', 'q3', 'q8', 'q8b']);
  });

  it('a test that is turned off must leave a draft before it is submitted', async () => {
    const o = await draft('cal', 'aht');
    await turn('aht', false);
    refused(await as('clinic').post(`/orders/${o.id}/submit`), 'Rotation');
    const still = await get(o, 'clinic');
    expect(still.status).toBe('draft');
    expect(still.hold).toBeUndefined();
    // The draft can be saved with it, and submitted without it.
    ok(
      await as('clinic')
        .patch(`/orders/${o.id}`)
        .send({ testIds: [S('cal'), S('aht')], clinicalNote: 'Kept' }),
    );
    ok(
      await as('clinic')
        .patch(`/orders/${o.id}`)
        .send({ testIds: [S('cal')] }),
    );
    expect((await submit(o)).status).toBe('new');
    await turn('aht', true);
  });

  it('an open order can change after one of its tests is turned off', async () => {
    const o = await submit(await draft('cal', 'aht'));
    await turn('aht', false);
    await publish('cal', 'Calorics C', ['q1', 'q5']);
    await publish('cvemp', 'Cervical', ['q1', 'q9']);

    const more = ok(await setTests(o, 'cal', 'aht', 'cvemp'));
    expect(names(more)).toEqual(['Calorics B', 'Rotation', 'Cervical']);
    expect(asked(more)).toEqual(['q1', 'q3', 'q8', 'q8b', 'q9']);

    // Without calorics nothing needs q8 any more. The turned-off test may stay, but not come back.
    const less = ok(await setTests(o, 'aht', 'cvemp'));
    expect(asked(less)).toEqual(['q1', 'q3', 'q9']);
    ok(await setTests(o, 'cvemp'));
    refused(await setTests(o, 'aht', 'cvemp'), 'no longer offered');
    await turn('aht', true);
  });

  it("a test that is not on the clinic's list is refused, on a new order and on submit", async () => {
    const body = await draft('cal', 'cvemp');
    const entry = { practiceId: S('pr_lakeside'), testId: S('cvemp') };
    await ds.getRepository(PanelEntryEntity).update(entry, { inPanel: false });
    refused(
      await as('clinic').post(`/orders/${body.id}/submit`),
      "not on this clinic's list",
    );
    refused(
      await as('clinic')
        .post('/orders')
        .send({
          practiceLocationId: S('pl_lakeside_austin'),
          referringProviderId: S('rp_patel'),
          patientId: S('p_reyes'),
          diagoneLocationId: S('dl_austin_s'),
          testIds: [S('cvemp')],
        }),
      "not on this clinic's list",
    );
    await ds.getRepository(PanelEntryEntity).update(entry, { inPanel: true });
  });

  it('the CST setting is fixed on submit', async () => {
    const companies = ds.getRepository(CompanyEntity);
    const cst = async (o: ApiOrder) =>
      (await ds.getRepository(OrderEntity).findOneByOrFail({ id: o.id }))
        .cstSection;
    const before = await submit(await draft('cal'));
    await companies.update(A, { cstSection: false });
    const after = await submit(await draft('cal'));
    await companies.update(A, { cstSection: true });
    expect([await cst(before), await cst(after)]).toEqual([true, false]);
  });

  it('a new standard question is asked on new orders only', async () => {
    // The company has no version of its own of oVEMP, so it uses the standard one.
    const open = await submit(await draft('ovemp'));
    const set = (await as('super').get('/reference')).body.data
      .medicalHistorySet as { id: string; questions: Question[] };
    const r = await as('super')
      .post('/question-sets')
      .send({
        name: 'Medical History Information',
        scope: 'medical_history',
        basedOn: set.id,
        questions: [
          ...set.questions,
          { id: 'q99', prompt: 'New?', type: 'yes_no', required: true },
        ],
      });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(asked(await get(open))).not.toContain('q99');
    expect(asked(await submit(await draft('ovemp')))).toContain('q99');
    // The company's own version decides its own questions.
    expect(asked(await submit(await draft('cal')))).toEqual(['q1', 'q5']);
  });

  it("a test's code cannot change, because orders and the report form use it", async () => {
    const r = await as('super')
      .patch(`/tests/${S('oae')}`)
      .send({ code: 'NEW' });
    expect(r.status).toBe(400);
  });

  it("from visit to signed report, only the order's own questions and names are used", async () => {
    const o = await submit(await draft('cal', 'aht'));
    const form = o.historyForm!;
    expect(asked(o)).toEqual(['q1', 'q3', 'q5']);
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
    // Changes made after the order was submitted.
    await publish('cal', 'Calorics D', ['q2']);
    await turn('aht', false);

    ok(
      await onItsDay(app.get(DataSource), o.id, () =>
        as('tech').post(`/orders/${o.id}/start`),
      ),
    );
    const signatures = [
      { signerName: 'E. Reyes', signerRole: 'patient', image: SIGNATURE_PNG },
      { signerName: 'x', signerRole: 'technician', image: SIGNATURE_PNG },
    ];
    const save = (over: object, ...ids: string[]) =>
      as('tech')
        .put(`/orders/${o.id}/medical-history`)
        .send({
          response: {
            questionSetId: form.questionSetId,
            questionSetVersion: form.questionSetVersion,
            answers: ids.map((questionId) => ({ questionId, value: 'no' })),
            ...over,
          },
          signatures,
        });
    const latest = (await as('tech').get('/reference')).body.data
      .medicalHistorySet as { id: string; version: number };
    const wrong = "not this order's medical history questions";
    refused(await save({ questionSetId: newId() }, 'q1'), wrong);
    refused(
      await save({ questionSetVersion: latest.version + 1 }, 'q1'),
      wrong,
    );
    refused(await save({}, 'q1', 'q2'), wrong);
    refused(await save({}, 'q1', 'q1'), wrong);

    ok(await save({}, 'q1', 'q3'));
    for (const t of o.tests) {
      ok(
        await as('tech')
          .post(`/orders/${o.id}/tests/${t.id}/outcome`)
          .send({ status: 'performed' }),
      );
      ok(
        await as('tech')
          .post(`/orders/${o.id}/tests/${t.id}/result-files`)
          .attach('file', PDF, {
            filename: 'result.pdf',
            contentType: 'application/pdf',
          }),
      );
    }
    ok(
      await as('tech')
        .put(`/orders/${o.id}/testing-signatures`)
        .send({ signatures }),
    );
    const early = await as('tech')
      .post(`/orders/${o.id}/submit-results`)
      .send({});
    expect(early.status).toBe(400);
    expect(early.body.error.details.questionIds).toEqual(['q5']);
    ok(await save({}, 'q1', 'q3', 'q5'));
    ok(await as('tech').post(`/orders/${o.id}/submit-results`).send({}));

    const signed = ok(
      await as('doctor')
        .post(`/orders/${o.id}/report/finalize`)
        .send({
          attested: true,
          medicalHistory: 'Vertigo',
          cstResult: 'normal',
          answer: 'No loss.',
          recommendation: 'Rest',
          findings: o.tests.map((t) => ({
            orderTestId: t.id,
            result: 'normal',
            impression: '',
          })),
          signature: { signerName: 'x', signerRole: 'doctor', image: null },
        }),
    );
    expect(names(signed)).toEqual(['Calorics C', 'Rotation']);
    const doc = signed.documents.find((d) => d.kind === 'final_report')!;
    const pdf = await as('clinic')
      .get(`/orders/${o.id}/documents/${doc.id}/download`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const text = [
      ...(pdf.body as Buffer).toString('latin1').matchAll(/\[([^\]]*)\]\s*TJ/g),
    ]
      .map((m) =>
        [...m[1].matchAll(/<([0-9a-f]+)>/gi)]
          .map((h) => Buffer.from(h[1], 'hex').toString('latin1'))
          .join(''),
      )
      .join(' ');
    expect(text).toContain('Calorics C');
    expect(text).toContain('Rotation');
    expect(text).not.toContain('Calorics D');
    expect(text).toContain('Can you make your symptoms happen?');
  });
});
