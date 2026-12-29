import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { expect } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { seedId as S } from '../src/common/utils/ids';
import type { CompanyTest, Order, TestProfile } from '../src/contracts/domain';
import { seed } from '../src/database/seed';
import { AuthService } from '../src/modules/auth/auth.service';
import { ensureDatabase, onItsDay } from './support';

const API = '/api/v1';
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const USERS = {
  owner: 'owner@diagone.example',
  ops: 'priya.natarajan@diagone.example',
  clinic: 'ana.torres@lakeside-ent.example',
  doctor: 'maya.patel@diagone.example',
  tech: 'jordan.lee@diagone.example',
  otherTech: 'sam.rivera@diagone.example',
  otherCompany: 'tech@northwind-balance.example',
  otherOwner: 'owner@northwind-balance.example',
};
export type Who = keyof typeof USERS;
export type ApiOrder = Order & { version: number };

export function ok<T = ApiOrder>(r: request.Response): T {
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body.data as T;
}

/** An app on a fresh test database, with a test of the company's own, and the steps of a visit. */
export class Visits {
  test!: CompanyTest;

  private constructor(
    readonly app: INestApplication,
    readonly ds: DataSource,
    private readonly tokens: Record<Who, string>,
  ) {}

  static async open(
    profile: TestProfile,
    change: (app: TestingModuleBuilder) => TestingModuleBuilder = (app) => app,
  ): Promise<Visits> {
    await ensureDatabase(process.env.DATABASE_URL!);
    await seed({ reset: true });
    const mod = await change(
      Test.createTestingModule({ imports: [AppModule] }),
    ).compile();
    const app = mod.createNestApplication({ logger: ['error'] });
    configureApp(app);
    await app.init();
    const tokens = {} as Record<Who, string>;
    for (const [who, email] of Object.entries(USERS))
      tokens[who as Who] = (
        await app.get(AuthService).login(email, process.env.SEED_PASSWORD!, {})
      ).accessToken;
    const v = new Visits(app, app.get(DataSource), tokens);
    v.test = ok<CompanyTest>(
      await v
        .as('owner')
        .post('/company/tests')
        .send({ code: 'VHIT', name: 'Head Impulse' }),
    );
    await v.publish(profile);
    ok(
      await v
        .as('owner')
        .put(`/company/tests/${v.test.id}/availability`)
        .send({
          clinics: [{ practiceId: S('pr_lakeside'), price: 10000 }],
          technicianIds: [S('t_jordan')],
        }),
    );
    return v;
  }

  as(who: Who) {
    const http = request(this.app.getHttpServer());
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${this.tokens[who]}`);
    return {
      get: (p: string) => auth(http.get(`${API}${p}`)),
      post: (p: string) => auth(http.post(`${API}${p}`)),
      put: (p: string) => auth(http.put(`${API}${p}`)),
      patch: (p: string) => auth(http.patch(`${API}${p}`)),
      delete: (p: string) => auth(http.delete(`${API}${p}`)),
    };
  }

  async publish(profile: TestProfile): Promise<void> {
    const at = `/company/tests/${this.test.id}`;
    const saved = ok<CompanyTest>(
      await this.as('owner')
        .put(`${at}/draft`)
        .send({
          name: 'Head Impulse',
          cpt: '92700',
          description: '',
          testingPrompt: 'Head impulse done?',
          profile,
          savedAt: this.test.draft?.savedAt ?? null,
        }),
    );
    this.test = ok<CompanyTest>(
      await this.as('owner')
        .post(`${at}/publish`)
        .send({ savedAt: saved.draft!.savedAt }),
    );
  }

  /** A submitted order for the company's own test and calorics. */
  async order(testIds = [this.test.id, S('cal')]): Promise<ApiOrder> {
    const days = ok<
      {
        date: string;
        tooSoon: boolean;
        windows: { windowId: string; available: boolean }[];
      }[]
    >(
      await this.as('clinic').get(
        `/scheduling/availability?locationId=${S('dl_austin_s')}&testIds=${testIds.join(',')}&days=15`,
      ),
    );
    const day = days.find(
      (d) => !d.tooSoon && d.windows.some((w) => w.available),
    )!;
    const draft = ok(
      await this.as('clinic')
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
    expect(draft.reportForm).toBeUndefined();
    return ok(await this.as('clinic').post(`/orders/${draft.id}/submit`));
  }

  /** The order with its session open and the medical history saved. */
  async visit(order?: ApiOrder): Promise<ApiOrder> {
    const o = order ?? (await this.order());
    const at = `/orders/${o.id}`;
    ok(
      await this.as('ops')
        .put(`${at}/insurance`)
        .send({
          provider: 'Aetna',
          paymentType: 'insurance',
          testCode: '92537',
          amountOwed: 0,
          verifiedTestIds: o.tests.map((t) => t.id),
        }),
    );
    ok(await this.as('ops').put(`${at}/call-confirmed`).send({ value: true }));
    ok(
      await this.as('ops')
        .post(`${at}/confirm`)
        .send({ technicianId: S('t_jordan') }),
    );
    ok(
      await onItsDay(this.ds, o.id, () => this.as('tech').post(`${at}/start`)),
    );
    return ok(await this.saveHistory(o));
  }

  saveHistory(o: ApiOrder) {
    const form = o.historyForm!;
    return this.as('tech')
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
        signatures: this.signatures(),
      });
  }

  signatures() {
    return [
      { signerName: 'E. Reyes', signerRole: 'patient', image: PNG },
      { signerName: 'x', signerRole: 'technician', image: PNG },
    ];
  }

  testOf(o: ApiOrder, testId = this.test.id) {
    return o.tests.find((t) => t.testId === testId)!;
  }

  outcome(o: ApiOrder, testId: string, body: object, who: Who = 'tech') {
    return this.as(who)
      .post(`/orders/${o.id}/tests/${this.testOf(o, testId).id}/outcome`)
      .send(body);
  }

  upload(o: ApiOrder, testId = this.test.id, filename = 'result.pdf') {
    return this.as('tech')
      .post(`/orders/${o.id}/tests/${this.testOf(o, testId).id}/result-files`)
      .attach('file', PDF, { filename, contentType: 'application/pdf' });
  }

  sign(o: ApiOrder, signatures = this.signatures()) {
    return this.as('tech')
      .put(`/orders/${o.id}/testing-signatures`)
      .send({ signatures });
  }

  submit(o: ApiOrder) {
    return this.as('tech').post(`/orders/${o.id}/submit-results`).send({});
  }

  async get(o: ApiOrder, who: Who): Promise<ApiOrder> {
    return ok(await this.as(who).get(`/orders/${o.id}`));
  }

  finalize(o: ApiOrder, body: object) {
    return this.as('doctor')
      .post(`/orders/${o.id}/report/finalize`)
      .send({
        attested: true,
        medicalHistory: 'Vertigo',
        cstResult: 'normal',
        answer: 'Left vestibular loss.',
        recommendation: 'Rest',
        signature: { signerName: 'x', signerRole: 'doctor', image: null },
        ...body,
      });
  }

  /** The signed report as the clinic downloads it. */
  async reportFile(o: ApiOrder): Promise<Buffer> {
    const doc = o.documents.find((d) => d.kind === 'final_report')!;
    return this.file(`/orders/${o.id}/documents/${doc.id}/download`);
  }

  async file(path: string, who: Who = 'clinic'): Promise<Buffer> {
    const pdf = await this.as(who)
      .get(path)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    return pdf.body as Buffer;
  }

  /** Its words. */
  async reportText(o: ApiOrder): Promise<string> {
    return shownText(await this.reportFile(o));
  }
}

/** pdfkit writes shown text as hex strings inside TJ arrays. */
export const shownText = (pdf: Buffer) =>
  [...pdf.toString('latin1').matchAll(/\[([^\]]*)\]\s*TJ/g)]
    .map((m) =>
      [...m[1].matchAll(/<([0-9a-f]+)>/gi)]
        .map((h) => Buffer.from(h[1], 'hex').toString('latin1'))
        .join(''),
    )
    .join(' ');
