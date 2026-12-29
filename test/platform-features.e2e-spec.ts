import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { seed } from '../src/database/seed';
import { SECOND_COMPANY_USERS } from '../src/database/seed-data/second-company';
import { AuthService } from '../src/modules/auth/auth.service';
import { ensureDatabase } from './support';

const API = '/api/v1';
const OFF = { fax: false, invoice: false };

describe('Fax and Invoice switches (SA14, e2e)', () => {
  let app: INestApplication;
  const tokens: Record<string, string> = {};
  const get = (who: string, path: string) =>
    request(app.getHttpServer())
      .get(`${API}${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`);
  const patch = (who: string, body: object) =>
    request(app.getHttpServer())
      .patch(`${API}/admin/features`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);
  const seenBy = async (who: string) =>
    (await get(who, '/auth/me')).body.data.features;
  const events = async () =>
    (
      (await get('super', '/admin/overview')).body.data.activity as {
        action: string;
      }[]
    )
      .map((e) => e.action)
      .filter((a) => a.includes('screens turned'));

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
      nbOwner: SECOND_COMPANY_USERS.owner,
    };
    for (const [who, email] of Object.entries(users))
      tokens[who] = (
        await app.get(AuthService).login(email, process.env.SEED_PASSWORD!, {})
      ).accessToken;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('both are off until a Super Admin turns them on', async () => {
    expect((await get('super', '/admin/features')).body.data).toEqual(OFF);
    for (const who of ['owner', 'clinic', 'nbOwner', 'super'])
      expect(await seenBy(who), who).toEqual(OFF);
  });

  it('only a Super Admin reads or changes them: everyone else gets 404', async () => {
    for (const who of ['owner', 'ops', 'clinic', 'nbOwner']) {
      expect((await get(who, '/admin/features')).status, who).toBe(404);
      expect((await patch(who, { fax: true })).status, who).toBe(404);
    }
    expect(await seenBy('ops')).toEqual(OFF);
  });

  it('refuses an unknown screen or a value that is not true or false', async () => {
    for (const body of [{ tasks: true }, { fax: 'true' }, { invoice: null }])
      expect((await patch('super', body)).status, JSON.stringify(body)).toBe(
        400,
      );
    expect(await seenBy('ops')).toEqual(OFF);
  });

  it('a change reaches every company, leaves the other switch alone and is recorded once', async () => {
    const on = await patch('super', { fax: true });
    expect(on.status).toBe(200);
    expect(on.body.data).toEqual({ fax: true, invoice: false });
    for (const who of ['ops', 'nbOwner'])
      expect(await seenBy(who), who).toEqual({ fax: true, invoice: false });
    // The same value again changes nothing, so nothing more is recorded.
    expect((await patch('super', { fax: true })).status).toBe(200);
    expect(await events()).toEqual(['Fax screens turned on']);

    expect((await patch('super', { fax: false })).body.data).toEqual(OFF);
    expect(await seenBy('ops')).toEqual(OFF);
    expect(await events()).toEqual([
      'Fax screens turned off',
      'Fax screens turned on',
    ]);
  });

  it('two changes at the same moment both hold', async () => {
    await Promise.all([
      patch('super', { fax: true }),
      patch('super', { invoice: true }),
    ]);
    expect((await get('super', '/admin/features')).body.data).toEqual({
      fax: true,
      invoice: true,
    });
  });

  it('switching the screens on does not open the closed modules (D4)', async () => {
    for (const path of ['/intake', '/invoices'])
      expect((await get('owner', path)).status, path).toBe(404);
  });
});
