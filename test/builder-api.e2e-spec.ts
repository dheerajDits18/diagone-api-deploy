import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { newId, seedId as S } from '../src/common/utils/ids';
import type {
  CompanyTest,
  CompanyTestSummary,
  HistoryQuestions,
  Order,
  TestContent,
} from '../src/contracts/domain';
import { AuditEventEntity, TechnicianEntity } from '../src/database/entities';
import { seed } from '../src/database/seed';
import { SECOND_COMPANY_USERS } from '../src/database/seed-data/second-company';
import { AuthService } from '../src/modules/auth/auth.service';
import { reportParts } from '../src/common/utils/report-parts';
import { ensureDatabase } from './support';
import { shownText } from './visit';

const API = '/api/v1';

describe('Test builder API (e2e, TB4)', () => {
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
  const ok = <T = CompanyTest>(r: request.Response): T => {
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    return r.body.data as T;
  };
  const problems = (r: request.Response): string[] => {
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    return (r.body.error.details.problems as { message: string }[]).map(
      (p) => p.message,
    );
  };

  const T = '/company/tests';
  const H = '/company/history-questions';
  const open = async (id: string, who = 'owner') =>
    ok(await as(who).get(`${T}/${id}`));
  const add = async (code: string, who = 'owner') =>
    ok(
      await as(who)
        .post(T)
        .send({ code, name: `${code} test` }),
    );
  /** The content of the draft, or of the version in use, ready to send back. */
  const contentOf = (t: CompanyTest): TestContent => {
    const { name, cpt, description, testingPrompt, profile } =
      t.draft ?? t.versions[0];
    return { name, cpt, description, testingPrompt, profile };
  };
  const save = (
    t: CompanyTest,
    over: Partial<TestContent> = {},
    profile: Partial<TestContent['profile']> = {},
  ) => {
    const c = contentOf(t);
    return as('owner')
      .put(`${T}/${t.id}/draft`)
      .send({
        ...c,
        ...over,
        profile: { ...c.profile, ...profile },
        savedAt: t.draft?.savedAt ?? null,
      });
  };
  const publish = (t: CompanyTest) =>
    as('owner')
      .post(`${T}/${t.id}/publish`)
      .send({ savedAt: t.draft?.savedAt ?? null });
  const catalogIds = async (who: string) =>
    (
      (await as(who).get('/reference')).body.data.testCatalog as {
        id: string;
        isActive: boolean;
      }[]
    )
      .filter((t) => t.isActive)
      .map((t) => t.id);
  const orderBody = (testId: string) => ({
    practiceLocationId: S('pl_lakeside_austin'),
    referringProviderId: S('rp_patel'),
    patientId: S('p_reyes'),
    diagoneLocationId: S('dl_austin_s'),
    testIds: [testId],
  });
  const limit = (fromAge: number, toAge: number | null) => ({
    fromAge,
    toAge,
    low: 0.8,
    high: 1.2,
    note: '',
  });
  const gain = (...limits: ReturnType<typeof limit>[]) => ({
    id: 'gain',
    label: 'Gain',
    unit: '',
    sides: 'left_right' as const,
    required: true,
    limits,
  });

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
      owner: 'owner@diagone.example',
      ops: 'priya.natarajan@diagone.example',
      clinic: 'ana.torres@lakeside-ent.example',
      ownerB: SECOND_COMPANY_USERS.owner,
    };
    for (const [who, email] of Object.entries(users))
      tokens[who] = (
        await app.get(AuthService).login(email, process.env.SEED_PASSWORD!, {})
      ).accessToken;
  });
  afterAll(async () => {
    await app?.close();
  });

  it("only 'Manage tests' opens these routes, and another company's test is not found", async () => {
    const own = await add('SCOPE');
    const draft = { ...contentOf(own), savedAt: null };
    const availability = { clinics: [], technicianIds: [] };
    const calls = (who: string) => [
      as(who).get(`${T}/${own.id}`),
      as(who).patch(`${T}/${own.id}`).send({ isOn: false }),
      as(who).put(`${T}/${own.id}/draft`).send(draft),
      as(who).post(`${T}/${own.id}/publish`).send({ savedAt: null }),
      as(who).put(`${T}/${own.id}/availability`).send(availability),
      as(who).post(`${T}/${own.id}/report-preview`).send(contentOf(own)),
    ];
    for (const call of calls('ownerB')) expect((await call).status).toBe(404);
    for (const who of ['ops', 'clinic', 'super'])
      for (const call of [
        ...calls(who),
        as(who).get(T),
        as(who).post(T).send({ code: 'X', name: 'X' }),
        as(who).get(H),
        as(who).put(`${H}/draft`).send({ questions: [], savedAt: null }),
        as(who).post(`${H}/publish`).send({ savedAt: null }),
        as(who).get('/company/report-settings'),
        as(who).patch('/company/report-settings').send({ cstSection: false }),
      ])
        expect((await call).status, who).toBe(403);
    const seen = ok<CompanyTestSummary[]>(await as('ownerB').get(T));
    expect(seen).toHaveLength(9);
    expect(seen.map((t) => t.id)).not.toContain(own.id);
    // Nothing changed.
    expect(await open(own.id)).toEqual(own);
  });

  it('the report preview is a PDF of what is on screen, and saves nothing', async () => {
    const own = await add('PREVIEW');
    const content = contentOf(own);
    const { profile } = content;
    const parts = reportParts(profile.report).filter((p) => p.kind !== 'notes');
    const text = { id: 'm', kind: 'text', title: 'Method', isOn: true };
    const at = `${T}/${own.id}/report-preview`;
    const report = {
      ...profile.report,
      heading: 'Head impulse findings',
      parts: [{ ...text, text: 'Goggles were used.' }, ...parts],
    };
    const r = await as('owner')
      .post(at)
      .send({
        ...content,
        // Unfinished on purpose: the limits clash, so it could not be published.
        profile: {
          ...profile,
          values: [gain(limit(0, 50), limit(40, null))],
          report,
        },
      })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    const shown = shownText(r.body as Buffer);
    for (const needle of [
      'Not a patient record',
      'Head impulse findings',
      'Goggles were used.',
      'Left: 1',
      '0.8 to 1.2',
      'Chosen by the doctor',
    ])
      expect(shown, needle).toContain(needle);
    expect(shown).not.toContain('Technician notes');
    expect(await open(own.id)).toEqual(own);

    const wrong = { ...parts[0], kind: 'chart' };
    const bad = { ...profile, report: { ...report, parts: [wrong] } };
    const refused = await as('owner')
      .post(at)
      .send({ ...content, profile: bad });
    expect(refused.status).toBe(400);
  });

  it('report images are checked, private to the company, and shown in the preview', async () => {
    const IMAGES = '/company/report-images';
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const send = (who: string, data = png, name = 'chart.png') =>
      as(who).post(IMAGES).attach('file', data, name);
    const { id } = ok<{ id: string }>(await send('owner'));
    const mine = await as('owner').get(`${IMAGES}/${id}`);
    expect(mine.status).toBe(200);
    expect(mine.headers['content-type']).toContain('image/png');
    expect((await as('ownerB').get(`${IMAGES}/${id}`)).status).toBe(404);
    for (const who of ['ops', 'clinic', 'super']) {
      expect((await send(who)).status, who).toBe(403);
      expect((await as(who).get(`${IMAGES}/${id}`)).status, who).toBe(403);
    }
    // Checked by content: a page named .png, a cut-off image, and one over 1 MB.
    const page = Buffer.from('<html></html>');
    expect((await send('owner', page)).status).toBe(415);
    expect((await send('owner', png.subarray(0, 40))).status).toBe(400);
    const large = Buffer.concat([png, Buffer.alloc(1024 * 1024)]);
    expect((await send('owner', large)).status).toBe(413);

    // Another company that names the image does not get it.
    const text = async (who: string) => {
      const t = await add('IMAGES', who);
      const c = contentOf(t);
      const part = { title: '', isOn: true };
      const parts = [
        { ...part, id: 'i', kind: 'image', text: '', imageId: id },
        { ...part, id: 'h', kind: 'html', text: `<img src="image:${id}">` },
        ...reportParts(c.profile.report),
      ];
      const report = { ...c.profile.report, parts };
      const r = await as(who)
        .post(`${T}/${t.id}/report-preview`)
        .send({ ...c, profile: { ...c.profile, report } })
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (x: Buffer) => chunks.push(x));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(r.status).toBe(200);
      return shownText(r.body as Buffer);
    };
    expect(await text('owner')).not.toContain('Image not available');
    expect((await text('ownerB')).split('Image not available')).toHaveLength(3);
  });

  it('a new test goes from draft to published to a chosen clinic', async () => {
    let t = await add('VHIT');
    expect(t).toMatchObject({
      isStandard: false,
      versionNo: null,
      hasDraft: true,
      clinicCount: 0,
      technicianCount: 0,
      versions: [],
    });
    // The draft is saved unfinished, and says what is missing.
    expect(t.draft!.problems.map((p) => p.field)).toEqual([
      'cpt',
      'historyQuestionIds',
    ]);
    expect(problems(await publish(t))).toHaveLength(2);

    t = ok(
      await save(
        t,
        { cpt: '92700' },
        {
          historyQuestionIds: ['q1'],
          values: [gain(limit(0, 59), limit(60, null))],
        },
      ),
    );
    expect(t.draft!.problems).toEqual([]);
    expect(await catalogIds('owner')).not.toContain(t.id);
    t = ok(await publish(t));
    expect(t).toMatchObject({ versionNo: 1, hasDraft: false, draft: null });
    expect(t.versions[0].profile.values[0].limits).toHaveLength(2);
    expect(await catalogIds('clinic')).toContain(t.id);

    // Published, but on no clinic's list yet.
    const order = () => as('clinic').post('/orders').send(orderBody(t.id));
    expect((await order()).status).toBe(400);
    t = ok(
      await as('owner')
        .put(`${T}/${t.id}/availability`)
        .send({
          clinics: [{ practiceId: S('pr_lakeside'), price: 12500 }],
          technicianIds: [S('t_jordan'), S('t_mei')],
        }),
    );
    expect([t.clinicCount, t.technicianCount]).toEqual([1, 2]);
    expect(t.availability.clinics.filter((c) => c.isListed)).toEqual([
      expect.objectContaining({ practiceId: S('pr_lakeside'), price: 12500 }),
    ]);
    const placed = ok<Order>(await order());
    expect(placed.tests[0].test.name).toBe('VHIT test');

    // Taking it away again: the skills of other tests stay, and the price is kept.
    const jordan = () =>
      ds.getRepository(TechnicianEntity).findOneByOrFail({ id: S('t_jordan') });
    const skills = (await jordan()).skills.filter((s) => s !== t.id);
    t = ok(
      await as('owner')
        .put(`${T}/${t.id}/availability`)
        .send({ clinics: [], technicianIds: [] }),
    );
    expect([t.clinicCount, t.technicianCount]).toEqual([0, 0]);
    expect((await jordan()).skills).toEqual(skills);
    expect(
      t.availability.clinics.find((c) => c.practiceId === S('pr_lakeside')),
    ).toMatchObject({ isListed: false, price: 12500 });
    expect((await order()).status).toBe(400);
  });

  it("another company's clinic or technician is not found, and nothing is saved", async () => {
    const before = await open(S('cal'));
    for (const body of [
      {
        clinics: [{ practiceId: S('pr_nb_riverside'), price: 1 }],
        technicianIds: [],
      },
      { clinics: [], technicianIds: [S('t_nb_ben')] },
    ])
      expect(
        (
          await as('owner')
            .put(`${T}/${S('cal')}/availability`)
            .send(body)
        ).status,
      ).toBe(404);
    expect(await open(S('cal'))).toEqual(before);
  });

  it("changing a standard test makes the company's own version, and only for it", async () => {
    const cal = await open(S('cal'));
    expect(cal).toMatchObject({ isStandard: true, versionNo: 1 });
    const saved = ok(await save(cal, { name: 'Our calorics' }));
    // A saved draft changes nothing yet.
    expect(saved.name).toBe('Calorics');
    const mine = ok(await publish(saved));
    expect(mine.name).toBe('Our calorics');
    expect(mine.versions.map((v) => [v.versionNo, v.isStandard])).toEqual([
      [2, false],
      [1, true],
    ]);
    const theirs = await open(S('cal'), 'ownerB');
    expect(theirs.name).toBe('Calorics');
    expect(theirs.versions).toHaveLength(1);
    // The log names the parts that changed, not what they say.
    const [event] = await ds.getRepository(AuditEventEntity).find({
      where: { action: 'Test published', entityId: S('cal') },
    });
    expect(event.detail).toBe('Calorics version 2: name.');
  });

  it('publishing refuses wrong limits and follow-ups, and keeps the draft', async () => {
    let t = await open(S('ovemp'));
    t = ok(
      await save(
        t,
        {},
        {
          values: [
            { ...gain(limit(0, 18), limit(18, null)), label: 'Amplitude' },
            {
              ...gain({ ...limit(0, 10), low: 3, high: 2 }),
              id: 'v2',
              label: 'Latency',
            },
          ],
          questions: [
            {
              id: 't1',
              prompt: 'Why?',
              type: 'yes_no',
              required: true,
              showIf: { questionId: 'gone', value: 'yes' },
            },
          ],
          historyQuestionIds: [],
        },
      ),
    );
    const found = problems(await publish(t));
    expect(found).toHaveLength(4);
    expect(found).toEqual(
      expect.arrayContaining([
        'Amplitude: two age ranges both include age 18.',
        'Latency: ages 0-10: the lowest limit is above the highest.',
        'Question 1: it follows a question that is not above it in the list.',
        'Choose at least one medical history question.',
      ]),
    );
    expect((await open(S('ovemp'))).versionNo).toBe(1);
  });

  it('a draft someone else changed is not overwritten or published', async () => {
    const seen = ok(await save(await add('RACE'), { description: 'mine' }));
    const newer = ok(await save(seen, { description: 'theirs' }));
    for (const r of [await save(seen), await publish(seen)]) {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('VERSION_CONFLICT');
    }
    expect((await open(seen.id)).draft).toEqual(newer.draft);
    // Two first saves at once: one wins.
    const oae = await open(S('oae'));
    const both = await Promise.all([save(oae), save(oae)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('a code is used once in a company, and not for a standard test', async () => {
    await add('Once');
    for (const code of ['ONCE', 'calorics'])
      expect((await as('owner').post(T).send({ code, name: 'x' })).status).toBe(
        409,
      );
    await add('Once', 'ownerB');
  });

  it('a request that is not the right shape gets 400', async () => {
    const t = await add('SHAPE');
    const body = { ...contentOf(t), savedAt: t.draft!.savedAt };
    const bad: object[] = [
      { profile: undefined },
      { profile: { ...body.profile, report: undefined } },
      { profile: { ...body.profile, values: [null] } },
      { profile: { ...body.profile, values: [{ ...gain(), limits: [{}] }] } },
      {
        profile: {
          ...body.profile,
          values: [gain({ ...limit(0, 5), fromAge: 1.5 })],
        },
      },
      {
        profile: {
          ...body.profile,
          questions: [
            { id: 'a', prompt: 'a', type: 'yes_no', required: true, showIf: 3 },
          ],
        },
      },
      { savedAt: undefined },
      { companyId: newId() },
    ];
    for (const over of bad) {
      const r = await as('owner')
        .put(`${T}/${t.id}/draft`)
        .send({ ...body, ...over });
      expect(r.status, JSON.stringify(over)).toBe(400);
    }
    expect(
      (
        await as('owner')
          .put(`${T}/${t.id}/availability`)
          .send({
            clinics: [{ practiceId: S('pr_lakeside'), price: -1 }],
            technicianIds: [],
          })
      ).status,
    ).toBe(400);
  });

  it('turning a test off reaches this company only', async () => {
    const t = ok(
      await as('owner')
        .patch(`${T}/${S('abr')}`)
        .send({ isOn: false }),
    );
    expect(t.isOn).toBe(false);
    expect(await catalogIds('clinic')).not.toContain(S('abr'));
    expect(await catalogIds('ownerB')).toContain(S('abr'));
    ok(
      await as('owner')
        .patch(`${T}/${S('abr')}`)
        .send({ isOn: true }),
    );
    expect(await catalogIds('clinic')).toContain(S('abr'));
  });

  it('a test Diagone retired cannot be turned on', async () => {
    await as('super')
      .patch(`/tests/${S('tymp')}`)
      .send({ isActive: false });
    expect((await open(S('tymp'))).isRetired).toBe(true);
    expect(
      (
        await as('owner')
          .patch(`${T}/${S('tymp')}`)
          .send({ isOn: true })
      ).status,
    ).toBe(409);
  });

  it('history questions: used ones stay, new ones can be ticked, other companies keep theirs', async () => {
    const h = ok<HistoryQuestions>(await as('owner').get(H));
    expect(h).toMatchObject({ isStandard: true, draft: null });
    expect(h.usedBy.q1).toContain('Our calorics');
    const put = async (questions: unknown[], savedAt: string | null) =>
      as('owner').put(`${H}/draft`).send({ questions, savedAt });
    const go = (savedAt?: string | null) =>
      as('owner')
        .post(`${H}/publish`)
        .send({ savedAt: savedAt ?? null });
    expect((await go()).status).toBe(409);

    const without = h.questions.filter((x) => x.id !== 'q14');
    let d = ok<HistoryQuestions>(await put(without, null));
    const [message] = problems(await go(d.draft!.savedAt));
    expect(message).toContain('cannot be removed');
    expect(message).toContain('Our calorics');

    const extra = { id: 'x1', prompt: 'New?', type: 'yes_no', required: true };
    expect((await put([...h.questions, extra], null)).status).toBe(409);
    d = ok<HistoryQuestions>(
      await put([...h.questions, extra], d.draft!.savedAt),
    );
    expect(ok<HistoryQuestions>(await as('ownerB').get(H)).draft).toBeNull();
    d = ok<HistoryQuestions>(await go(d.draft!.savedAt));
    expect(d).toMatchObject({
      isStandard: false,
      versionNo: h.versionNo + 1,
      draft: null,
    });
    // Nobody is asked it until a test ticks it.
    expect(d.usedBy.x1).toBeUndefined();
    let t = await open(S('cal'));
    t = ok(await save(t, {}, { historyQuestionIds: ['q1', 'x1'] }));
    ok(await publish(t));
    expect(ok<HistoryQuestions>(await as('owner').get(H)).usedBy.x1).toEqual([
      'Our calorics',
    ]);
    const other = ok<HistoryQuestions>(await as('ownerB').get(H));
    expect(other).toEqual({ ...h, usedBy: other.usedBy });
    expect(other.questions.map((x) => x.id)).not.toContain('x1');
  });

  it('the CST setting belongs to one company', async () => {
    const at = '/company/report-settings';
    expect(ok(await as('owner').get(at))).toEqual({ cstSection: true });
    expect(ok(await as('owner').patch(at).send({ cstSection: false }))).toEqual(
      { cstSection: false },
    );
    expect(ok(await as('owner').get(at))).toEqual({ cstSection: false });
    expect(ok(await as('ownerB').get(at))).toEqual({ cstSection: true });
  });
});
