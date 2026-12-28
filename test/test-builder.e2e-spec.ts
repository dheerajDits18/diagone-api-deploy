import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import { DataSource, IsNull, Not } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { newId, seedId as S } from '../src/common/utils/ids';
import { emptyProfile } from '../src/core/test-catalog.service';
import {
  BundleRuleEntity,
  CompanyTestEntity,
  OrderEntity,
  OrderTestEntity,
  PanelEntryEntity,
  TestTypeEntity,
  TestVersionEntity,
} from '../src/database/entities';
import { seed } from '../src/database/seed';
import { SECOND_COMPANY_USERS } from '../src/database/seed-data/second-company';
import { AuthService } from '../src/modules/auth/auth.service';

const API = '/api/v1';
const A = S('co_default');
const B = S('co_second');

interface CatalogRow {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

async function ensureDatabase(url: string): Promise<void> {
  const u = new URL(url);
  const name = u.pathname.slice(1).replace(/"/g, '');
  u.pathname = '/postgres';
  const c = new Client({ connectionString: u.toString() });
  await c.connect();
  try {
    const r = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      name,
    ]);
    if (!r.rowCount) await c.query(`CREATE DATABASE "${name}"`);
  } finally {
    await c.end();
  }
}

describe('Test builder (e2e)', () => {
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
      delete: (p: string) => auth(http.delete(`${API}${p}`)),
    };
  };
  const catalog = async (who: string): Promise<CatalogRow[]> =>
    (await as(who).get('/reference')).body.data.testCatalog;

  /** A company's own test with a published version. */
  const addOwnTest = async (companyId: string, code: string) => {
    const id = newId();
    await ds.getRepository(TestTypeEntity).insert({
      id,
      companyId,
      code,
      name: code,
      cpt: '92540',
      description: '',
      testingPrompt: code,
      isActive: true,
    });
    await addVersion(id, companyId, 1, `${code} v1`);
    return id;
  };
  const addVersion = (
    testId: string,
    companyId: string | null,
    versionNo: number,
    name: string,
  ) =>
    ds.getRepository(TestVersionEntity).insert({
      id: newId(),
      testId,
      companyId,
      versionNo,
      status: 'published',
      name,
      cpt: '92540',
      description: '',
      testingPrompt: name,
      profile: emptyProfile(name, ['q1']) as never,
      publishedAt: new Date(),
      publishedBy: 'Test',
    });
  /** An order the second company's clinic could place, with these tests. */
  const orderB = (testIds: string[]) => ({
    practiceLocationId: S('pl_nb_riverside'),
    referringProviderId: S('rp_nb_cho'),
    patientId: S('p_nb_quinn'),
    diagoneLocationId: S('dl_nb_tulsa'),
    testIds,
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
      ownerA: 'owner@diagone.example',
      opsA: 'priya.natarajan@diagone.example',
      ownerB: SECOND_COMPANY_USERS.owner,
      opsB: SECOND_COMPANY_USERS.ops,
      clinicB: SECOND_COMPANY_USERS.clinic,
    };
    for (const [who, email] of Object.entries(users))
      tokens[who] = (
        await app.get(AuthService).login(email, process.env.SEED_PASSWORD!, {})
      ).accessToken;
  });
  afterAll(async () => {
    await app?.close();
  });

  describe('versions and company separation', () => {
    it('every company starts with the nine standard tests, all on', async () => {
      const [a, b] = [await catalog('ownerA'), await catalog('ownerB')];
      expect(a).toHaveLength(9);
      expect(a.every((t) => t.isActive)).toBe(true);
      expect(b).toEqual(a);
    });

    it('submitted orders are tied to version 1 and their questions; drafts are not', async () => {
      const orders = await ds
        .getRepository(OrderEntity)
        .find({ relations: { tests: true } });
      for (const o of orders) {
        const submitted = o.status !== 'draft';
        expect(!!o.historyForm, o.status).toBe(submitted);
        expect(o.reportFormat).toBe('fixed');
        for (const t of o.tests) expect(!!t.testVersionId).toBe(submitted);
      }
      expect(orders.some((o) => o.status === 'draft')).toBe(true);
      expect(orders.length).toBeGreaterThan(5);
    });

    it("only the owner holds 'Manage tests' by default", async () => {
      const permissions = async (who: string): Promise<string[]> =>
        (await as(who).get('/auth/me')).body.data.role.permissions;
      expect(await permissions('ownerA')).toContain('test:manage');
      for (const who of ['opsA', 'clinicB', 'super'])
        expect(await permissions(who), who).not.toContain('test:manage');
    });

    it("a company's own test is seen, ordered, priced and assigned only inside that company", async () => {
      const own = await addOwnTest(A, 'OWN-A');
      expect((await catalog('opsA')).map((t) => t.id)).toContain(own);
      expect((await catalog('opsB')).map((t) => t.id)).not.toContain(own);
      expect((await catalog('super')).map((t) => t.id)).not.toContain(own);

      const refused = await as('clinicB')
        .post('/orders')
        .send(orderB([own]));
      const missing = await as('clinicB')
        .post('/orders')
        .send(orderB([newId()]));
      expect(refused.status).toBe(400);
      // The answer is the same as for a test that does not exist.
      expect(refused.body.message).toBe(missing.body.message);

      const panel = (who: string, practice: string) =>
        as(who)
          .patch(`/practices/${S(practice)}/panel/${own}`)
          .send({ price: 5000 });
      expect((await panel('opsB', 'pr_nb_riverside')).status).toBe(404);
      expect((await panel('opsA', 'pr_lakeside')).status).toBe(200);
      const skills = (who: string, tech: string) =>
        as(who)
          .put(`/technicians/${S(tech)}/skills`)
          .send({ skills: [own] });
      expect((await skills('opsB', 't_nb_ben')).status).toBe(400);
      expect((await skills('opsA', 't_jordan')).status).toBe(200);
      expect(
        (await as('super').patch(`/tests/${own}`).send({ name: 'x' })).status,
      ).toBe(404);
    });

    it('a new clinic starts with the standard tests that are on, never with an own test', async () => {
      const own = await addOwnTest(A, 'OWN-A2');
      await ds
        .getRepository(CompanyTestEntity)
        .insert({ id: newId(), companyId: A, testId: S('oae'), isOn: false });
      const r = await as('opsA').post('/practices').send({
        name: 'New Clinic',
        specialty: 'ENT',
        phone: '(512) 555-0188',
        fax: '(512) 555-0189',
        reportEmail: 'reports@new-clinic.example',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const ids = (r.body.data.customPanel as { testId: string }[]).map(
        (e) => e.testId,
      );
      expect(ids).toHaveLength(8);
      expect(ids).not.toContain(own);
      expect(ids).not.toContain(S('oae'));
    });

    it('turning a test off affects one company only', async () => {
      const off = (rows: CatalogRow[]) =>
        rows.filter((t) => !t.isActive).map((t) => t.id);
      await ds
        .getRepository(CompanyTestEntity)
        .insert({ id: newId(), companyId: B, testId: S('abr'), isOn: false });
      expect(off(await catalog('ownerB'))).toEqual([S('abr')]);
      expect(off(await catalog('ownerA'))).not.toContain(S('abr'));
      expect(
        (
          await as('clinicB')
            .post('/orders')
            .send(orderB([S('abr')]))
        ).status,
      ).toBe(400);
      expect(
        (
          await as('clinicB')
            .post('/orders')
            .send(orderB([S('cal')]))
        ).status,
      ).toBe(201);
    });

    it("a standard test changes for companies without their own version, and a company's version wins", async () => {
      await addVersion(S('cal'), B, 1, 'Calorics at Northwind');
      const r = await as('super')
        .patch(`/tests/${S('cal')}`)
        .send({ name: 'Calorics (renamed)' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const name = async (who: string) =>
        (await catalog(who)).find((t) => t.id === S('cal'))!.name;
      expect(await name('ownerA')).toBe('Calorics (renamed)');
      expect(await name('ownerB')).toBe('Calorics at Northwind');
      const versions = await ds.getRepository(TestVersionEntity).find({
        where: { testId: S('cal') },
        order: { versionNo: 'ASC' },
      });
      expect(
        versions.filter((v) => !v.companyId).map((v) => [v.versionNo, v.name]),
      ).toEqual([
        [1, 'Calorics'],
        [2, 'Calorics (renamed)'],
      ]);
      for (const who of ['ownerA', 'opsB'])
        expect(
          (
            await as(who)
              .patch(`/tests/${S('cal')}`)
              .send({ name: 'x' })
          ).status,
        ).toBe(404);
    });

    it('two companies may use the same code; one company may not use it twice', async () => {
      await addOwnTest(A, 'SAME');
      await addOwnTest(B, 'SAME');
      await expect(addOwnTest(B, 'SAME')).rejects.toThrow(
        'UQ_test_company_code',
      );
    });

    it("the database refuses changes to a published version and another company's test", async () => {
      const versions = ds.getRepository(TestVersionEntity);
      const v1 = { testId: S('abr'), versionNo: 1 };
      await expect(versions.update(v1, { name: 'x' })).rejects.toThrow(
        'cannot be changed',
      );
      await expect(versions.delete(v1)).rejects.toThrow('cannot be changed');
      const own = await addOwnTest(A, 'LOCK-A');
      await expect(addVersion(own, B, 1, 'x')).rejects.toThrow(
        'another company',
      );
      await expect(
        ds.getRepository(PanelEntryEntity).insert({
          id: newId(),
          practiceId: S('pr_nb_riverside'),
          testId: own,
          price: 0,
          inPanel: true,
          defaultSelected: false,
        }),
      ).rejects.toThrow('another company');
      const orderTest = await ds.getRepository(OrderTestEntity).findOneOrFail({
        where: { testId: Not(S('oae')), testVersionId: Not(IsNull()) },
      });
      await expect(
        ds
          .getRepository(OrderTestEntity)
          .update(orderTest.id, { testVersionId: S('tv_oae_1') }),
      ).rejects.toThrow('not one of this test');
    });

    it("another company's price edit is refused and saves nothing", async () => {
      const where = { practiceId: S('pr_lakeside'), testId: S('ovemp') };
      const price = async () =>
        (await ds.getRepository(PanelEntryEntity).findOneByOrFail(where)).price;
      const before = await price();
      const r = await as('opsB')
        .patch(`/practices/${where.practiceId}/panel/${where.testId}`)
        .send({ price: before + 777 });
      expect(r.status).toBe(404);
      expect(await price()).toBe(before);
    });

    it("another company cannot remove a clinic's billing bundle", async () => {
      const bundles = ds.getRepository(BundleRuleEntity);
      const b = await bundles.findOneByOrFail({
        practiceId: S('pr_lakeside'),
        isActive: true,
      });
      const r = await as('opsB').delete(
        `/practices/${b.practiceId}/bundles/${b.id}`,
      );
      expect(r.status).toBe(404);
      expect((await bundles.findOneByOrFail({ id: b.id })).isActive).toBe(true);
    });

    it('a standard test change with an empty field is refused, not a server error', async () => {
      const r = await as('super')
        .patch(`/tests/${S('tymp')}`)
        .send({ name: null });
      expect(r.status, JSON.stringify(r.body)).toBe(400);
    });

    it("a shared question set cannot point at a company's own test", async () => {
      const own = await addOwnTest(A, 'QS-A');
      const r = await as('super').post('/question-sets').send({
        name: 'Probe',
        scope: 'test',
        testId: own,
        questions: [],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(404);
    });

    it('two changes to a standard test at once make two versions', async () => {
      const rename = (name: string) =>
        as('super')
          .patch(`/tests/${S('ecochg')}`)
          .send({ name });
      const r = await Promise.all([rename('E1'), rename('E2')]);
      expect(r.map((x) => x.status)).toEqual([200, 200]);
      expect(
        await ds
          .getRepository(TestVersionEntity)
          .count({ where: { testId: S('ecochg') } }),
      ).toBe(3);
    });
  });
});
