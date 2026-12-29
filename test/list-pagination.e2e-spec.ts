import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { seedId as S } from '../src/common/utils/ids';
import { seed } from '../src/database/seed';
import { SECOND_COMPANY_USERS } from '../src/database/seed-data/second-company';
import { AuthService } from '../src/modules/auth/auth.service';
import { ensureDatabase } from './support';

const API = '/api/v1';
const ORDER = S('DG-24117');

/** Each list that takes `limit` and `offset` with a default of 200, and someone who may read it. */
const LISTS: [path: string, who: string][] = [
  ['/practices', 'ops'],
  ['/providers', 'ops'],
  ['/roles', 'owner'],
  [`/admin/companies/${S('co_second')}/roles`, 'super'],
  ['/company/tests', 'owner'],
  ['/slot-configs', 'ops'],
  [`/orders/${ORDER}/activity`, 'owner'],
];

describe('Paging of lists (e2e)', () => {
  let app: INestApplication;
  const tokens: Record<string, string> = {};
  const get = (who: string, path: string) =>
    request(app.getHttpServer())
      .get(`${API}${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`);
  const post = (who: string, path: string, body: object) =>
    request(app.getHttpServer())
      .post(`${API}${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);

  beforeAll(async () => {
    await ensureDatabase(process.env.DATABASE_URL!);
    await seed({ reset: true });
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication({ logger: ['error'] });
    configureApp(app);
    await app.init();
    const users: Record<string, string> = {
      super: 'superadmin@diagone.example',
      owner: 'owner@diagone.example',
      ops: 'priya.natarajan@diagone.example',
      clinic: 'ana.torres@lakeside-ent.example',
      nbOps: SECOND_COMPANY_USERS.ops,
      nbOwner: SECOND_COMPANY_USERS.owner,
    };
    for (const [who, email] of Object.entries(users))
      tokens[who] = (
        await app.get(AuthService).login(email, process.env.SEED_PASSWORD!, {})
      ).accessToken;

    for (const startDate of ['2027-03-01', '2027-03-02', '2027-03-03']) {
      const r = await post('ops', '/slot-configs', {
        locationId: S('dl_austin_s'),
        occurrence: 'Daily',
        startDate,
        endDate: startDate,
        windows: ['w1'],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    // The order's activity needs more than one event.
    for (const text of ['one', 'two', 'three']) {
      const r = await post('ops', `/orders/${ORDER}/notes`, {
        kind: 'operation',
        text,
      });
      expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each(LISTS)('%s gives every row once, page by page', async (path, who) => {
    const all = await get(who, path);
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    const total = all.body.data.length as number;
    expect(total).toBeGreaterThan(1);
    expect(all.body.meta).toEqual({ total, limit: 200, offset: 0 });

    const paged: unknown[] = [];
    for (let offset = 0; offset < total; offset += 2) {
      const page = await get(who, `${path}?limit=2&offset=${offset}`);
      expect(page.body.meta).toEqual({ total, limit: 2, offset });
      expect(page.body.data).toHaveLength(Math.min(2, total - offset));
      paged.push(...page.body.data);
    }
    expect(paged).toEqual(all.body.data);

    const past = await get(who, `${path}?offset=${total}`);
    expect(past.body.data).toEqual([]);
    expect(past.body.meta.total).toBe(total);
  });

  it.each(LISTS)('%s refuses a wrong limit or offset', async (path, who) => {
    for (const query of ['limit=0', 'limit=201', 'limit=x', 'offset=-1'])
      expect((await get(who, `${path}?${query}`)).status, query).toBe(400);
  });

  it('filters still work with paging', async () => {
    const practiceId = S('pr_lakeside');
    const providers = await get('ops', `/providers?practiceId=${practiceId}`);
    expect(providers.status).toBe(200);
    expect(
      providers.body.data.every(
        (p: { practiceId: string }) => p.practiceId === practiceId,
      ),
    ).toBe(true);
    expect(providers.body.meta.total).toBe(providers.body.data.length);
    expect(providers.body.data.length).toBeGreaterThan(0);

    const at = `/slot-configs?locationId=${S('dl_austin_s')}`;
    const configs = (await get('ops', at)).body.data as {
      locationId: string;
    }[];
    expect(configs.length).toBeGreaterThanOrEqual(3);
    expect(configs.every((c) => c.locationId === S('dl_austin_s'))).toBe(true);
    const first = await get('ops', `${at}&limit=1`);
    expect(first.body.data).toEqual([configs[0]]);
    expect(first.body.meta.total).toBe(configs.length);
  });

  it("the total never counts another company's or clinic's rows", async () => {
    for (const path of ['/practices', '/providers']) {
      const r = await get('nbOps', `${path}?limit=1`);
      expect(r.body.meta.total, path).toBe(1);
    }
    expect((await get('nbOps', '/slot-configs')).body.meta.total).toBe(0);
    expect((await get('clinic', '/practices')).body.meta.total).toBe(1);
    expect(
      (await get('nbOwner', `/orders/${ORDER}/activity?limit=1`)).status,
    ).toBe(404);
  });
});
