import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { onItsDay } from './support';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  AuditEventEntity,
  CompanyEntity,
  StoredFileEntity,
  AuthTokenEntity,
  RefreshTokenEntity,
  UserEntity,
} from '../src/database/entities';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from '../src/modules/auth/auth.service';
import { seed } from '../src/database/seed';
import { issueInvitation } from '../src/modules/auth/invitation';
import { SECOND_COMPANY_USERS } from '../src/database/seed-data/second-company';
import { AuditService } from '../src/core/audit.service';
import { seedId as S } from '../src/common/utils/ids';

/** Local test database only: set in vitest.config.e2e.ts. */
const DEMO_PASSWORD = process.env.SEED_PASSWORD!;

const API = '/api/v1';

/** Action endpoints answer 200, creates answer 201; both mean success. */
function expectOk(r: { status: number; body: unknown }): void {
  expect([200, 201], JSON.stringify(r.body)).toContain(r.status);
}
const SIGNATURE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const LOGO_PNG = Buffer.from(SIGNATURE_PNG.split(',')[1], 'base64');

async function ensureDatabase(url: string): Promise<void> {
  const u = new URL(url);
  const name = u.pathname.slice(1);
  u.pathname = '/postgres';
  const c = new Client({ connectionString: u.toString() });
  await c.connect();
  try {
    const r = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      name,
    ]);
    if (!r.rowCount)
      await c.query(`CREATE DATABASE "${name.replace(/"/g, '')}"`);
  } finally {
    await c.end();
  }
}

describe('Diagone API (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  const tokens: Record<string, string> = {};

  const login = async (email: string, password = DEMO_PASSWORD) =>
    http.post(`${API}/auth/login`).send({ email, password });
  const as = (who: string) => ({
    get: (p: string) =>
      http.get(`${API}${p}`).set('Authorization', `Bearer ${tokens[who]}`),
    post: (p: string) =>
      http.post(`${API}${p}`).set('Authorization', `Bearer ${tokens[who]}`),
    put: (p: string) =>
      http.put(`${API}${p}`).set('Authorization', `Bearer ${tokens[who]}`),
    patch: (p: string) =>
      http.patch(`${API}${p}`).set('Authorization', `Bearer ${tokens[who]}`),
    delete: (p: string) =>
      http.delete(`${API}${p}`).set('Authorization', `Bearer ${tokens[who]}`),
  });

  /** Signs in without HTTP, so these tests do not use up the sign-in rate limit. */
  const session = (email: string, password = DEMO_PASSWORD) =>
    app.get(AuthService).login(email, password, {});
  /** Moves a rotated token's rotation time into the past, to step outside the grace window. */
  const backdateRotation = async (refreshToken: string, ms: number) => {
    const hash = createHash('sha256').update(refreshToken).digest('hex');
    await app
      .get(DataSource)
      .getRepository(RefreshTokenEntity)
      .update({ tokenHash: hash }, { revokedAt: new Date(Date.now() - ms) });
  };

  beforeAll(async () => {
    await ensureDatabase(process.env.DATABASE_URL!);
    await seed({ reset: true });
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication({ logger: ['error'] });
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());

    const users: Record<string, string> = {
      super: 'superadmin@diagone.example',
      owner: 'owner@diagone.example',
      ops: 'priya.natarajan@diagone.example',
      clinic: 'ana.torres@lakeside-ent.example',
      doctor: 'maya.patel@diagone.example',
      tech: 'jordan.lee@diagone.example',
    };
    for (const [k, email] of Object.entries(users)) {
      const r = await login(email);
      expect(r.status, `${k} login`).toBe(200);
      tokens[k] = r.body.data.accessToken;
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('basics', () => {
    it('health is public and wrapped', async () => {
      const r = await http.get('/health');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ success: true, data: { status: 'ok' } });
    });

    it('does not expose deferred training endpoints in the MVP', async () => {
      const r = await as('super').get('/courses');
      expect(r.status).toBe(404);
    });

    it('answers 404 for a record id that is not a UUID (an old order number)', async () => {
      const r = await as('ops').get('/orders/DG-24117');
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe('NOT_FOUND');
      const ok = await as('ops').get(`/orders/${S('DG-24117')}`);
      expect(ok.status).toBe(200);
      expect(ok.body.data.orderNumber).toBe('DG-24117');
    });

    it('rejects anonymous requests with the error envelope', async () => {
      const r = await http.get(`${API}/orders`);
      expect(r.status).toBe(401);
      expect(r.body.success).toBe(false);
      expect(r.body.error.code).toBeDefined();
    });

    it('returns 400 with field details on bad input', async () => {
      const r = await http
        .post(`${API}/auth/login`)
        .send({ email: 'not-an-email', password: 'x', extra: 1 });
      expect(r.status).toBe(400);
      expect(r.body.success).toBe(false);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    });

    it('rejects a wrong password', async () => {
      const r = await login(
        'ana.torres@lakeside-ent.example',
        'wrong-password-1',
      );
      expect(r.status).toBe(401);
    });
  });

  describe('auth', () => {
    it('/auth/me names the company; a Super Admin has none (SA1)', async () => {
      const owner = await as('owner').get('/auth/me');
      expect(owner.body.data.company).toEqual({
        id: S('co_default'),
        name: 'Demo operator',
      });
      expect(owner.body.data.role.key).toBe('company_owner');
      expect((await as('super').get('/auth/me')).body.data.company).toBeNull();
    });

    it('/auth/me returns the profile and permissions', async () => {
      const r = await as('clinic').get('/auth/me');
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body.data)).toContain(
        'ana.torres@lakeside-ent.example',
      );
    });

    it('the Super Admin holds the platform permissions and no company permission (U3)', async () => {
      const [me, perms] = await Promise.all([
        as('super').get('/auth/me'),
        as('super').get('/permissions'),
      ]);
      const mine = me.body.data.role.permissions as string[];
      const catalog = perms.body.data as { key: string; appliesTo: string }[];
      expect(me.body.data.role).toMatchObject({
        kind: 'platform',
        isSuperAdmin: true,
        shared: true,
      });
      expect(mine.sort()).toEqual(
        catalog
          .filter((p) => p.appliesTo !== 'company')
          .map((p) => p.key)
          .sort(),
      );
      expect(mine).toEqual(
        expect.arrayContaining([
          'company:manage',
          'catalog:manage',
          'user:impersonate',
          'user:manage',
          'role:manage',
          'audit:view',
        ]),
      );
      expect(mine).not.toContain('phi:reveal');
    });

    it('rotates refresh tokens and revokes the family on reuse after the grace window', async () => {
      const first = await login('maya.patel@diagone.example');
      const rt1 = first.body.data.refreshToken;
      const second = await http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: rt1 });
      expect(second.status).toBe(200);
      const rt2 = second.body.data.refreshToken;
      expect(rt2).not.toBe(rt1);
      const me = (accessToken: string) =>
        http
          .get(`${API}/auth/me`)
          .set('Authorization', `Bearer ${accessToken}`);
      // Rotation keeps the session, so the previous access token still works until it expires.
      expect((await me(first.body.data.accessToken)).status).toBe(200);
      await backdateRotation(rt1, 60_000);
      const reuse = await http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: rt1 });
      expect(reuse.status).toBe(401);
      expect(reuse.body.error.code).toBe('TOKEN_REUSED');
      const afterReuse = await http
        .post(`${API}/auth/refresh`)
        .send({ refreshToken: rt2 });
      expect(afterReuse.status).toBe(401);
      // Ending the family for theft ends its access tokens at once (R5).
      expect((await me(first.body.data.accessToken)).status).toBe(401);
      expect((await me(second.body.data.accessToken)).status).toBe(401);
    });
  });

  describe('sessions (W2)', () => {
    const email = 'ebrandt@hillcountry-ear.example';
    const refresh = (refreshToken: string) =>
      http.post(`${API}/auth/refresh`).send({ refreshToken });
    const me = (accessToken: string) =>
      http.get(`${API}/auth/me`).set('Authorization', `Bearer ${accessToken}`);

    it('two parallel refreshes with one token: one rotates, the other gets REFRESH_RACE, the session lives', async () => {
      const s = await session(email);
      const [a, b] = await Promise.all([
        refresh(s.refreshToken),
        refresh(s.refreshToken),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 401]);
      const loser = a.status === 401 ? a : b;
      const winner = a.status === 200 ? a : b;
      expect(loser.body.error.code).toBe('REFRESH_RACE');
      expect((await refresh(winner.body.data.refreshToken)).status).toBe(200);
    });

    it('logout with a refresh token ends that session only', async () => {
      const a = await session(email);
      const b = await session(email);
      const out = await http
        .post(`${API}/auth/logout`)
        .set('Authorization', `Bearer ${a.accessToken}`)
        .send({ refreshToken: a.refreshToken });
      expectOk(out);
      expect((await refresh(a.refreshToken)).status).toBe(401);
      // The signed-out session's access token stops at once (R5); the other session's keeps working.
      const after = await me(a.accessToken);
      expect(after.status).toBe(401);
      expect(after.body.error.code).toBe('UNAUTHENTICATED');
      expect((await me(b.accessToken)).status).toBe(200);
      expect((await refresh(b.refreshToken)).status).toBe(200);
    });

    it("logout without a body ends the access token's session only", async () => {
      const a = await session(email);
      const b = await session(email);
      expectOk(
        await http
          .post(`${API}/auth/logout`)
          .set('Authorization', `Bearer ${a.accessToken}`)
          .send({}),
      );
      const after = await refresh(a.refreshToken);
      expect(after.status).toBe(401);
      expect(after.body.error.code).toBe('UNAUTHENTICATED');
      expect((await refresh(b.refreshToken)).status).toBe(200);
    });

    it('rejects unknown logout fields', async () => {
      const a = await session(email);
      const r = await http
        .post(`${API}/auth/logout`)
        .set('Authorization', `Bearer ${a.accessToken}`)
        .send({ everywhere: true });
      expect(r.status).toBe(400);
    });

    it('changing the password keeps this session, ends the others and refuses old access tokens', async () => {
      const a = await session(email);
      const b = await session(email);
      // No pause: tokens issued in the same second as the change must stop too (R7).
      const changed = await http
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${a.accessToken}`)
        .send({
          currentPassword: DEMO_PASSWORD,
          newPassword: 'Changed-Password-42',
        });
      expectOk(changed);
      const fresh = changed.body.data as {
        accessToken: string;
        refreshToken: string;
      };
      expect(fresh.accessToken).toBeTruthy();
      expect((await me(fresh.accessToken)).status).toBe(200);
      expect((await refresh(fresh.refreshToken)).status).toBe(200);
      expect((await me(a.accessToken)).status).toBe(401);
      expect((await me(b.accessToken)).status).toBe(401);
      const other = await refresh(b.refreshToken);
      expect(other.status).toBe(401);
      expect(other.body.error.code).toBe('UNAUTHENTICATED');
      // The caller's own old refresh token is a plain sign-out, not theft, now and after the grace window (R6).
      const own = await refresh(a.refreshToken);
      expect(own.body.error.code).toBe('UNAUTHENTICATED');
      await backdateRotation(a.refreshToken, 60_000);
      const ownLater = await refresh(a.refreshToken);
      expect(ownLater.status).toBe(401);
      expect(ownLater.body.error.code).toBe('UNAUTHENTICATED');
      // ...and the kept session still works with its new tokens.
      expect((await me(fresh.accessToken)).status).toBe(200);
    });

    it('tokens issued before this release (no sid, no ims) still work until they expire', async () => {
      const jwt = app.get(JwtService);
      const legacy = await jwt.signAsync({
        sub: S('us_dee'),
        role: 'clinic',
        typ: 'access',
      });
      expect((await me(legacy)).status).toBe(200);
      const live = await session('dee@hillcountry-ear.example');
      const sid = (jwt.decode(live.accessToken) as { sid: string }).sid;
      const noIms = await jwt.signAsync({
        sub: S('us_dee'),
        role: 'clinic',
        typ: 'access',
        sid,
      });
      expect((await me(noIms)).status).toBe(200);
      expectOk(
        await http
          .post(`${API}/auth/logout`)
          .set('Authorization', `Bearer ${live.accessToken}`)
          .send({ refreshToken: live.refreshToken }),
      );
      expect((await me(noIms)).status).toBe(401); // its session ended
    });

    it('refuses a password change with the wrong current password', async () => {
      const s = await session(email, 'Changed-Password-42'); // set by the test above
      const r = await http
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${s.accessToken}`)
        .send({
          currentPassword: 'not-it',
          newPassword: 'Another-Password-42',
        });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    });
  });

  describe('rate limits (A-4, R2)', () => {
    const SECRET = process.env.PROXY_SHARED_SECRET!;
    const wrong = (email: string) =>
      http
        .post(`${API}/auth/login`)
        .send({ email, password: 'Wrong-Password-1' });
    const viaFrontend = (email: string, clientIp: string, secret = SECRET) =>
      wrong(email)
        .set('X-Diagone-Proxy-Secret', secret)
        .set('X-Diagone-Client-IP', clientIp);
    const express = () =>
      app.getHttpAdapter().getInstance() as {
        set(key: string, value: unknown): void;
      };

    it('behind one proxy hop, limits sign-in per account and ignores a spoofed X-Forwarded-For', async () => {
      express().set('trust proxy', 1); // as on Render: the last X-Forwarded-For entry is the real client
      try {
        const attempt = (email: string, spoofed: string) =>
          wrong(email).set('X-Forwarded-For', `${spoofed}, 198.51.100.50`);
        const statuses: number[] = [];
        for (let i = 0; i < 10; i++)
          statuses.push(
            (await attempt('nobody.limit@example.com', `203.0.113.${i}`))
              .status,
          );
        expect(statuses.every((st) => st === 401)).toBe(true);
        const limited = await attempt(
          'nobody.limit@example.com',
          '203.0.113.200',
        );
        expect(limited.status).toBe(429);
        expect(limited.body.error.code).toBe('RATE_LIMITED');
        expect(
          (await attempt('nobody.other@example.com', '203.0.113.1')).status,
        ).toBe(401);
      } finally {
        express().set('trust proxy', false);
      }
    });

    it('ignores X-Diagone-Client-IP without the right proxy secret', async () => {
      for (let i = 0; i < 5; i++)
        expect(
          (
            await viaFrontend(
              'nobody.wrongsecret@example.com',
              `203.0.113.${i}`,
              'w'.repeat(48),
            )
          ).status,
        ).toBe(401);
      for (let i = 5; i < 10; i++)
        expect(
          (
            await wrong('nobody.wrongsecret@example.com').set(
              'X-Diagone-Client-IP',
              `203.0.113.${i}`,
            )
          ).status,
        ).toBe(401);
      expect(
        (
          await viaFrontend(
            'nobody.wrongsecret@example.com',
            '203.0.113.99',
            'w'.repeat(48),
          )
        ).status,
      ).toBe(429);
    });

    it('with the right proxy secret, keeps each client IP in its own bucket', async () => {
      for (let i = 0; i < 10; i++)
        expect(
          (await viaFrontend('nobody.proxied@example.com', '192.0.2.10'))
            .status,
        ).toBe(401);
      expect(
        (await viaFrontend('nobody.proxied@example.com', '192.0.2.10')).status,
      ).toBe(429);
      expect(
        (await viaFrontend('nobody.proxied@example.com', '192.0.2.11')).status,
      ).toBe(401);
    });

    it('records the client IP the frontend reports in the session and audit', async () => {
      const requestId = 'e2e-proxy-client-ip-1';
      const r = await http
        .post(`${API}/auth/login`)
        .set('X-Diagone-Proxy-Secret', SECRET)
        .set('X-Diagone-Client-IP', '192.0.2.77')
        .set('X-Request-Id', requestId)
        .send({
          email: 'ana.torres@lakeside-ent.example',
          password: DEMO_PASSWORD,
        });
      expect(r.status).toBe(200);
      const ds = app.get(DataSource);
      const hash = createHash('sha256')
        .update(r.body.data.refreshToken)
        .digest('hex');
      expect(
        (
          await ds
            .getRepository(RefreshTokenEntity)
            .findOneByOrFail({ tokenHash: hash })
        ).ip,
      ).toBe('192.0.2.77');
      const audit = await ds
        .getRepository(AuditEventEntity)
        .findOneByOrFail({ requestId, action: 'Signed in' });
      expect(audit.ipAddress).toBe('192.0.2.77');

      const spoofed = await http
        .get(`${API}/auth/me`)
        .set('Authorization', `Bearer ${r.body.data.accessToken}`)
        .set('X-Diagone-Client-IP', '192.0.2.78');
      expect(spoofed.status).toBe(200);
    });

    it('300 junk refresh tokens do not block a real refresh', async () => {
      const s = await session(
        'ebrandt@hillcountry-ear.example',
        'Changed-Password-42',
      ); // set in sessions (W2)
      for (let batch = 0; batch < 6; batch++) {
        const junk = await Promise.all(
          Array.from({ length: 50 }, () =>
            http
              .post(`${API}/auth/refresh`)
              .send({ refreshToken: randomBytes(48).toString('base64url') }),
          ),
        );
        expect(junk.every((j) => j.status === 401)).toBe(true);
      }
      expect(
        (
          await http
            .post(`${API}/auth/refresh`)
            .send({ refreshToken: s.refreshToken })
        ).status,
      ).toBe(200);
    });
  });

  describe('invitations (A1, B11)', () => {
    const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
    const invite = async (userId: string) =>
      tokenOf(
        (
          await issueInvitation(
            app.get(DataSource).getRepository(AuthTokenEntity),
            userId,
            'http://localhost:3000',
          )
        ).link,
      );

    it('an invitation link sets the password once, and the new password signs in', async () => {
      const token = await invite(S('us_dee'));
      const set = await http
        .post(`${API}/auth/reset-password`)
        .send({ token, newPassword: 'Invited-Person-42' });
      expectOk(set);
      expect(
        (await login('dee@hillcountry-ear.example', 'Invited-Person-42'))
          .status,
      ).toBe(200);
      const again = await http
        .post(`${API}/auth/reset-password`)
        .send({ token, newPassword: 'Another-Person-42' });
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe('LINK_INVALID');
      expect(
        (await login('dee@hillcountry-ear.example', 'Another-Person-42'))
          .status,
      ).toBe(401);
    });

    it('a link used by two requests at once sets the password once', async () => {
      const token = await invite(S('us_marcus'));
      const [a, b] = await Promise.all([
        http
          .post(`${API}/auth/reset-password`)
          .send({ token, newPassword: 'Parallel-First-42' }),
        http
          .post(`${API}/auth/reset-password`)
          .send({ token, newPassword: 'Parallel-Second-42' }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 400]);
      const winner =
        a.status === 200 ? 'Parallel-First-42' : 'Parallel-Second-42';
      expect(
        (await session('marcus.webb@diagone.example', winner)).accessToken,
      ).toBeTruthy();
    });

    it('using a link ends every other unused link for the account', async () => {
      const older = await invite(S('us_helena'));
      const newer = await invite(S('us_helena'));
      expectOk(
        await http
          .post(`${API}/auth/reset-password`)
          .send({ token: newer, newPassword: 'Helena-Newer-42' }),
      );
      const r = await http
        .post(`${API}/auth/reset-password`)
        .send({ token: older, newPassword: 'Helena-Older-42' });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('LINK_INVALID');
    });

    it('refuses an expired link and a link for an inactive account', async () => {
      const expired = await invite(S('us_sam'));
      await app
        .get(DataSource)
        .getRepository(AuthTokenEntity)
        .update(
          { tokenHash: createHash('sha256').update(expired).digest('hex') },
          { expiresAt: new Date(Date.now() - 1000) },
        );
      const r1 = await http
        .post(`${API}/auth/reset-password`)
        .send({ token: expired, newPassword: 'Expired-Link-42' });
      expect(r1.body.error?.code).toBe('LINK_INVALID');
      const inactive = await invite(S('us_grace'));
      const r2 = await http
        .post(`${API}/auth/reset-password`)
        .send({ token: inactive, newPassword: 'Inactive-User-42' });
      expect(r2.status).toBe(400);
      expect(r2.body.error.code).toBe('LINK_INVALID');
    });

    it('resending an invitation says no email was delivered', async () => {
      const r = await as('owner').post(
        `/users/${S('us_mei')}/resend-invitation`,
      );
      expect(r.status).toBe(200);
      expect(r.body.data.delivered).toBe(false);
      expect(r.body.message).toMatch(/No email was sent/);
    });

    it('forgot-password does not claim an email was sent', async () => {
      const r = await http
        .post(`${API}/auth/forgot-password`)
        .send({ email: 'nobody.forgot@example.com' });
      expectOk(r);
      expect(r.body.message).toMatch(/no email was sent/i);
    });

    it('refuses an invitation link whose token is not exact', async () => {
      const token = await invite(S('us_brandt'));
      const r = await http
        .post(`${API}/auth/reset-password`)
        .send({ token: `${token}x`, newPassword: 'Invited-Person-42' });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('LINK_INVALID');
    });
  });

  describe('timing (R1)', () => {
    const timed = async (email: string) => {
      const started = Date.now();
      const r = await login(email, 'Wrong-Password-1');
      return {
        status: r.status,
        code: r.body.error?.code as string,
        ms: Date.now() - started,
      };
    };

    it('an unknown email takes as long as a wrong password for a real account', async () => {
      const unknown = await timed('nobody.timing@example.com');
      const known = await timed('mei.chen@diagone.example');
      expect([unknown.status, known.status]).toEqual([401, 401]);
      expect([unknown.code, known.code]).toEqual([
        'INVALID_CREDENTIALS',
        'INVALID_CREDENTIALS',
      ]);
      // Both pay for a cost-12 bcrypt compare; the old broken dummy hash answered in about 1 ms.
      expect(unknown.ms).toBeGreaterThan(known.ms / 3);
    });

    it('forgot-password answers before its work and still creates the link', async () => {
      const links = app.get(DataSource).getRepository(AuthTokenEntity);
      const before = await links.count({ where: { userId: S('us_luis') } });
      expectOk(
        await http
          .post(`${API}/auth/forgot-password`)
          .send({ email: 'luis.ortega@diagone.example' }),
      );
      let after = before;
      for (let i = 0; i < 20 && after === before; i++) {
        await new Promise((r) => setTimeout(r, 50));
        after = await links.count({ where: { userId: S('us_luis') } });
      }
      expect(after).toBe(before + 1);
    });

    it('refuses a junk reset link before any password hashing', async () => {
      const r = await http
        .post(`${API}/auth/reset-password`)
        .send({ token: 'x'.repeat(43), newPassword: 'Junk-Link-Password-1' });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('LINK_INVALID');
    });
  });

  describe('account lock (A-9)', () => {
    const email = 'nora.haddad@diagone.example';

    it('counts parallel wrong attempts, and only the right password learns about the lock', async () => {
      const wrong = await Promise.all(
        Array.from({ length: 5 }, () => login(email, 'Wrong-Password-1')),
      );
      expect(
        wrong.every(
          (r) =>
            r.status === 401 && r.body.error.code === 'INVALID_CREDENTIALS',
        ),
      ).toBe(true);
      const stillWrong = await login(email, 'Wrong-Password-1');
      expect(stillWrong.status).toBe(401);
      expect(stillWrong.body.error.code).toBe('INVALID_CREDENTIALS');
      const right = await login(email);
      expect(right.status).toBe(401);
      expect(right.body.error.code).toBe('ACCOUNT_LOCKED');
    });
  });

  describe('lock order (R3, R4, R8)', () => {
    const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
    const invite = async (userId: string) =>
      tokenOf(
        (
          await issueInvitation(
            app.get(DataSource).getRepository(AuthTokenEntity),
            userId,
            'http://localhost:3000',
          )
        ).link,
      );
    const refresh = (refreshToken: string) =>
      http.post(`${API}/auth/refresh`).send({ refreshToken });

    /** A second connection that holds a user's row lock, standing in for another flow mid-transaction. */
    const holdUserLock = async (userId: string) => {
      const c = new Client({ connectionString: process.env.DATABASE_URL });
      await c.connect();
      await c.query('BEGIN');
      await c.query('SELECT id FROM app_user WHERE id = $1 FOR UPDATE', [
        userId,
      ]);
      return c;
    };
    /** Waits until some other connection is blocked on a lock. */
    const someoneWaits = async (c: Client) => {
      for (let i = 0; i < 100; i++) {
        const r = await c.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()",
        );
        if (r.rows[0].n > 0) return true;
        await new Promise((res) => setTimeout(res, 50));
      }
      return false;
    };

    it("a refresh waits for the user's lock before rotating, so a revocation in progress ends it (R3)", async () => {
      const s = await session('marco.silva@diagone.example');
      const hash = createHash('sha256').update(s.refreshToken).digest('hex');
      const c = await holdUserLock(S('us_marco'));
      try {
        const pending = refresh(s.refreshToken).then((r) => r);
        expect(await someoneWaits(c)).toBe(true);
        const row = await c.query(
          'SELECT revoked_at FROM refresh_token WHERE token_hash = $1',
          [hash],
        );
        expect(row.rows[0].revoked_at).toBeNull(); // not rotated while the lock is held
        // What a reset does while it holds the lock: end every session.
        await c.query(
          'UPDATE refresh_token SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
          [S('us_marco')],
        );
        await c.query('COMMIT');
        const r = await pending;
        expect(r.status).toBe(401);
        expect(r.body.error.code).toBe('UNAUTHENTICATED');
      } finally {
        await c.end();
      }
    });

    it('refuses to refresh a token older than the last password change, even if it was not revoked (R3)', async () => {
      const s = await session('marco.silva@diagone.example');
      await app
        .get(DataSource)
        .query(
          "UPDATE app_user SET password_changed_at = now() + interval '1 second' WHERE id = $1",
          [S('us_marco')],
        );
      const r = await refresh(s.refreshToken);
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('UNAUTHENTICATED');
      await app
        .get(DataSource)
        .query('UPDATE app_user SET password_changed_at = NULL WHERE id = $1', [
          S('us_marco'),
        ]);
    });

    it('refreshes and resets run together: no refreshed token outlives the reset (R3)', async () => {
      for (let round = 0; round < 3; round++) {
        const s = await session(
          'dana.brooks@diagone.example',
          round === 0 ? DEMO_PASSWORD : `Reset-Password-${round}`,
        );
        const link = await invite(S('us_dana'));
        const [ref, reset] = await Promise.all([
          refresh(s.refreshToken),
          http
            .post(`${API}/auth/reset-password`)
            .send({ token: link, newPassword: `Reset-Password-${round + 1}` }),
        ]);
        expectOk(reset);
        if (ref.status === 200)
          expect((await refresh(ref.body.data.refreshToken)).status).toBe(401);
        else expect(ref.status).toBe(401);
      }
    });

    it('a correct password that arrives while a lock is being set is refused (R4)', async () => {
      const email = 'reza.karimi@diagone.example';
      const c = await holdUserLock(S('us_reza'));
      try {
        const pending = login(email).then((r) => r);
        expect(await someoneWaits(c)).toBe(true); // checked the password, now waiting to claim the sign-in
        // What the fifth parallel wrong guess does: set the lock.
        await c.query(
          "UPDATE app_user SET locked_until = now() + interval '15 minutes', failed_login_count = 0 WHERE id = $1",
          [S('us_reza')],
        );
        await c.query('COMMIT');
        const r = await pending;
        expect(r.status).toBe(401);
        expect(r.body.error.code).toBe('ACCOUNT_LOCKED');
      } finally {
        await c.end();
      }
      await app
        .get(DataSource)
        .query('UPDATE app_user SET locked_until = NULL WHERE id = $1', [
          S('us_reza'),
        ]);
    });

    it('ten parallel guesses, the right one last: it never signs in once the lock is set (R4)', async () => {
      const email = 'sam.rivera@diagone.example';
      const wrong = Array.from({ length: 9 }, () =>
        login(email, 'Wrong-Password-1'),
      );
      await new Promise((res) => setTimeout(res, 20));
      const results = await Promise.all([...wrong, login(email)]);
      expect(results.slice(0, 9).every((r) => r.status === 401)).toBe(true);
      // Which wins depends on timing: signed in before the fifth wrong guess counted, or refused as locked.
      const last = results[9];
      if (last.status !== 200)
        expect(last.body.error.code).toBe('ACCOUNT_LOCKED');
      // Nine wrong guesses always set the lock (a success in between only restarts the count), and it holds.
      // Through the service: an 11th HTTP attempt would hit the per-account rate limit instead.
      await expect(session(email)).rejects.toMatchObject({
        code: 'ACCOUNT_LOCKED',
      });
      await app
        .get(DataSource)
        .query(
          'UPDATE app_user SET locked_until = NULL, failed_login_count = 0 WHERE id = $1',
          [S('us_sam')],
        );
    });

    it('two links for one account used together: one works, the other is LINK_INVALID, never a 500 (R8)', async () => {
      for (let round = 0; round < 3; round++) {
        const [a, b] = [await invite(S('us_tara')), await invite(S('us_tara'))];
        const results = await Promise.all(
          [a, b].map((token, i) =>
            http
              .post(`${API}/auth/reset-password`)
              .send({ token, newPassword: `Tara-Password-${round}-${i}` }),
          ),
        );
        const statuses = results.map((r) => r.status).sort();
        expect(statuses, JSON.stringify(results.map((r) => r.body))).toEqual([
          200, 400,
        ]);
        expect(results.find((r) => r.status === 400)!.body.error.code).toBe(
          'LINK_INVALID',
        );
      }
    });
  });

  describe('session ends and audit text (R10, R11, R12)', () => {
    const refresh = (refreshToken: string) =>
      http.post(`${API}/auth/refresh`).send({ refreshToken });
    const me = (accessToken: string) =>
      http.get(`${API}/auth/me`).set('Authorization', `Bearer ${accessToken}`);
    const linkFor = async (userId: string) =>
      new URL(
        (
          await issueInvitation(
            app.get(DataSource).getRepository(AuthTokenEntity),
            userId,
            'http://localhost:3000',
          )
        ).link,
      ).searchParams.get('token')!;
    /** Gives an account a known password, so these tests do not depend on what earlier ones set. */
    /**
     * Sets the password, then records that change 5 s in the past: the account's password was set
     * earlier. A legacy token (whole-second `iat`) minted next is then clearly after the change,
     * and one minted in the change's own second would be refused (R7).
     */
    const setPassword = async (userId: string, password: string) => {
      await app.get(AuthService).resetPassword(await linkFor(userId), password);
      await app
        .get(DataSource)
        .getRepository(UserEntity)
        .update(userId, { passwordChangedAt: new Date(Date.now() - 5_000) });
    };
    /** An access token as issued before sessions had ids or millisecond times. */
    const legacyToken = (sub: string, role: string) =>
      app.get(JwtService).signAsync({ sub, role, typ: 'access' });
    const latestAudit = (action: string, entityId: string) =>
      app
        .get(DataSource)
        .getRepository(AuditEventEntity)
        .findOneOrFail({ where: { action, entityId }, order: { at: 'DESC' } });

    it('a password reset ends every session and its access tokens', async () => {
      await setPassword(S('us_tara'), 'Tara-Before-Reset-1');
      const a = await session(
        'tara.wells@diagone.example',
        'Tara-Before-Reset-1',
      );
      const b = await session(
        'tara.wells@diagone.example',
        'Tara-Before-Reset-1',
      );
      expectOk(
        await http.post(`${API}/auth/reset-password`).send({
          token: await linkFor(S('us_tara')),
          newPassword: 'Tara-After-Reset-1',
        }),
      );
      for (const s of [a, b]) {
        expect((await me(s.accessToken)).status).toBe(401);
        const r = await refresh(s.refreshToken);
        expect(r.status).toBe(401);
        expect(r.body.error.code).toBe('UNAUTHENTICATED');
      }
      await expect(
        session('tara.wells@diagone.example', 'Tara-Before-Reset-1'),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      expect(
        (await session('tara.wells@diagone.example', 'Tara-After-Reset-1'))
          .accessToken,
      ).toBeTruthy();
    });

    it('sign-out with a token from before session ids ends every session of that account', async () => {
      await setPassword(S('us_luis'), 'Luis-Password-1');
      const a = await session('luis.ortega@diagone.example', 'Luis-Password-1');
      const b = await session('luis.ortega@diagone.example', 'Luis-Password-1');
      expectOk(
        await http
          .post(`${API}/auth/logout`)
          .set(
            'Authorization',
            `Bearer ${await legacyToken(S('us_luis'), 'technician')}`,
          )
          .send({}),
      );
      expect((await refresh(a.refreshToken)).status).toBe(401);
      expect((await refresh(b.refreshToken)).status).toBe(401);
    });

    it('a password change with a token from before session ids ends every session and returns no tokens', async () => {
      await setPassword(S('us_marco'), 'Marco-Password-1');
      const a = await session(
        'marco.silva@diagone.example',
        'Marco-Password-1',
      );
      const legacy = await legacyToken(S('us_marco'), 'technician');
      const r = await http
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${legacy}`)
        .send({
          currentPassword: 'Marco-Password-1',
          newPassword: 'Marco-Password-2',
        });
      expectOk(r);
      expect(r.body.data).toBeNull();
      expect((await refresh(a.refreshToken)).body.error.code).toBe(
        'UNAUTHENTICATED',
      );
      expect((await me(a.accessToken)).status).toBe(401);
      expect((await me(legacy)).status).toBe(401);
    });

    it("a password change while impersonating ends the account's sessions and the impersonation token, and gives no tokens", async () => {
      await setPassword(S('us_sam'), 'Sam-Password-1');
      const own = await session('sam.rivera@diagone.example', 'Sam-Password-1');
      // The route refuses company users (D2), so the impersonation token is signed here, as the API would.
      const actingToken = await app.get(JwtService).signAsync({
        sub: S('us_sam'),
        role: 'technician',
        imp: S('us_super'),
        typ: 'access',
        ims: Date.now(),
      });
      const r = await http
        .post(`${API}/auth/change-password`)
        .set('Authorization', `Bearer ${actingToken}`)
        .send({
          currentPassword: 'Sam-Password-1',
          newPassword: 'Sam-Password-2',
        });
      expectOk(r);
      expect(r.body.data).toBeNull();
      expect((await refresh(own.refreshToken)).status).toBe(401);
      expect((await me(actingToken)).status).toBe(401);
      // The admin's own session is not touched.
      expect((await as('super').get('/auth/me')).status).toBe(200);
    });

    it('a Super Admin cannot act as a company user (D2)', async () => {
      for (const id of [S('us_sam'), S('us_owner'), S('us_nb_ops')]) {
        const r = await as('super').post(`/auth/impersonate/${id}`);
        expect(r.status, id).toBe(403);
      }
      expect(
        (await as('ops').post(`/auth/impersonate/${S('us_sam')}`)).status,
      ).toBe(403);
    });

    it('only a Super Admin can create an invitation link for a Super Admin (R11a)', async () => {
      // A Super Admin belongs to no company, so a company's user admin cannot even find one (SA5).
      const refused = await as('ops').post(
        `/users/${S('us_super')}/resend-invitation`,
      );
      expect(refused.status).toBe(404);
      expect(
        (await as('super').post(`/users/${S('us_super')}/resend-invitation`))
          .status,
      ).toBe(200);
      // Other accounts still work for operations.
      expect(
        (await as('ops').post(`/users/${S('us_luis')}/resend-invitation`))
          .status,
      ).toBe(200);
    });

    it('audit text names user ids, not people (R10)', async () => {
      expectOk(
        await as('ops').post(`/users/${S('us_luis')}/resend-invitation`),
      );
      expect(
        (await latestAudit('Invitation link created', S('us_luis'))).detail,
      ).toBe(`Set-password link created for user ${S('us_luis')}.`);
      expectOk(
        await as('ops')
          .patch(`/users/${S('us_luis')}`)
          .send({ title: 'Senior practice user' }),
      );
      const updated = await latestAudit('User updated', S('us_luis'));
      expect(updated.detail).toBe(`User ${S('us_luis')} changed: title.`);
      expect(updated.detail).not.toMatch(/Luis|Ortega/);
    });
  });

  describe('dynamic roles and permissions', () => {
    it('non super admins cannot manage roles', async () => {
      const r = await as('clinic').post('/roles').send({
        key: 'x_role',
        label: 'X role',
        scope: 'practice',
        permissions: [],
      });
      expect(r.status).toBe(403);
    });

    it('the company owner creates a role and a user who gets exactly that access (SA10, SA11, D3)', async () => {
      tokens.nbOwner = (
        await login(SECOND_COMPANY_USERS.owner)
      ).body.data.accessToken;
      // There are no custom permission keys: the catalog is defined in code (U7).
      for (const who of ['owner', 'super']) {
        expect(
          (
            await as(who)
              .post('/permissions')
              .send({ key: 'reports:export', module: 'Reports', label: 'X' })
          ).status,
        ).toBe(404);
        expect((await as(who).delete('/permissions/order:create')).status).toBe(
          404,
        );
      }
      const unknown = await as('owner')
        .post('/roles')
        .send({
          key: 'exporter',
          label: 'Exporter',
          scope: 'all',
          permissions: ['reports:export'],
        });
      expect(unknown.status).toBe(400);

      // Nobody grants a permission they do not hold.
      const clerk = {
        key: 'billing_clerk',
        label: 'Billing clerk',
        scope: 'all',
        home: 'billing',
        permissions: ['billing:manage', 'testing:perform'],
      };
      const refused = await as('owner').post('/roles').send(clerk);
      expect(refused.status).toBe(403);
      // The Super Admin gives the built-in owner role the key, for every company at once (U1).
      const ownerRole = (await as('super').get('/roles/company_owner')).body
        .data;
      expectOk(
        await as('super')
          .put('/roles/company_owner/permissions')
          .send({ permissions: [...ownerRole.permissions, 'testing:perform'] }),
      );
      expect(
        (await as('nbOwner').get('/auth/me')).body.data.role.permissions,
      ).toContain('testing:perform');

      const role = await as('owner').post('/roles').send(clerk);
      expect(role.status).toBe(201);
      expect(role.body.data.permissions).toEqual(
        expect.arrayContaining(['billing:manage', 'testing:perform']),
      );
      expectOk(
        await as('super')
          .put('/roles/company_owner/permissions')
          .send({ permissions: ownerRole.permissions }),
      );

      const roles = await as('owner').get('/roles');
      expect(
        (roles.body.data as { key: string }[]).map((r) => r.key),
      ).toContain('billing_clerk');

      const user = await as('owner').post('/users').send({
        firstName: 'Bill',
        lastName: 'Clerk',
        email: 'bill.clerk@diagone.example',
        roleKey: 'billing_clerk',
      });
      expect(user.status).toBe(201);
      const userId = user.body.data.id;

      const clerkToken = new URL(
        (
          await issueInvitation(
            app.get(DataSource).getRepository(AuthTokenEntity),
            userId,
            'http://localhost:3000',
          )
        ).link,
      ).searchParams.get('token')!;
      expectOk(
        await http
          .post(`${API}/auth/reset-password`)
          .send({ token: clerkToken, newPassword: 'Bill-Clerk-Pass-1' }),
      );
      tokens.clerk = (
        await login('bill.clerk@diagone.example', 'Bill-Clerk-Pass-1')
      ).body.data.accessToken;

      expect((await as('clerk').get('/orders')).status).toBe(403);

      // Grant at runtime: the next request sees it without a new token.
      const put = await as('owner')
        .put('/roles/billing_clerk/permissions')
        .send({
          permissions: ['billing:manage', 'order:view_all'],
        });
      expect(put.status).toBe(200);
      expect((await as('clerk').get('/orders')).status).toBe(200);

      const del = await as('owner').delete('/roles/billing_clerk');
      expect(del.status).toBe(409);
      expect(del.body.error.code).toBe('IN_USE');
    });

    it('custom roles belong to a company: another company cannot see or use them (SA1, SA10)', async () => {
      const mine = await as('nbOwner').get('/roles');
      expect(mine.status).toBe(200);
      const keys = (mine.body.data as { key: string }[]).map((r) => r.key);
      expect(keys).toEqual(
        expect.arrayContaining(['company_owner', 'operations', 'clinic']),
      );
      expect(keys).not.toContain('billing_clerk');
      expect(keys).not.toContain('superadmin');
      expect((await as('nbOwner').get('/roles/billing_clerk')).status).toBe(
        404,
      );
      const r = await as('nbOwner').post('/users').send({
        firstName: 'Not',
        lastName: 'Allowed',
        email: 'not.allowed@northwind-balance.example',
        roleKey: 'billing_clerk',
      });
      expect(r.status).toBe(400);
    });

    it('the owner role keeps user:manage and role:manage and cannot be deleted (SA12)', async () => {
      const own = (await as('owner').get('/roles/company_owner')).body.data
        .permissions as string[];
      const without = (key: string) => ({
        permissions: own.filter((k) => k !== key),
      });
      // A company never edits a built-in role, through either route (U2).
      expect(
        (
          await as('owner')
            .put('/roles/company_owner/permissions')
            .send({ permissions: own })
        ).status,
      ).toBe(403);
      expect(
        (
          await as('super')
            .put(
              `/admin/companies/${S('co_default')}/roles/company_owner/permissions`,
            )
            .send({ permissions: own })
        ).status,
      ).toBe(403);
      // Not even the Super Admin takes the two admin permissions out of the shared owner role.
      expect(
        (
          await as('super')
            .put('/roles/company_owner/permissions')
            .send(without('role:manage'))
        ).body.error.code,
      ).toBe('ROLE_PROTECTED');
      expect(
        (
          await as('super')
            .put('/roles/company_owner/permissions')
            .send(without('user:manage'))
        ).body.error.code,
      ).toBe('ROLE_PROTECTED');
      expect(
        (await as('owner').delete('/roles/company_owner')).body.error.code,
      ).toBe('ROLE_PROTECTED');
      expect(
        (await as('super').delete('/roles/company_owner')).body.error.code,
      ).toBe('ROLE_PROTECTED');
      expect(
        (
          await as('super').delete(
            `/admin/companies/${S('co_default')}/roles/company_owner`,
          )
        ).status,
      ).toBe(409);
    });

    it('built-in roles are shared: a Super Admin change reaches every company at once (SA10, U1)', async () => {
      for (const who of ['ops', 'owner', 'nbOwner'])
        expect(
          (await as(who).get(`/admin/companies/${S('co_second')}/roles`))
            .status,
        ).toBe(404);
      expect(
        (await as('super').get(`/admin/companies/${S('co_missing')}/roles`))
          .status,
      ).toBe(404);
      const second = (
        await as('super').get(`/admin/companies/${S('co_second')}/roles`)
      ).body.data as {
        key: string;
        userCount: number;
        isSuperAdmin: boolean;
      }[];
      expect(second.map((r) => r.key)).toEqual(
        expect.arrayContaining([
          'company_owner',
          'operations',
          'clinic',
          'technician',
        ]),
      );
      expect(second.some((r) => r.key === 'superadmin' || r.isSuperAdmin)).toBe(
        false,
      );
      expect(second.reduce((n, r) => n + r.userCount, 0)).toBe(
        Object.keys(SECOND_COMPANY_USERS).length,
      );

      const before = (await as('nbOwner').get('/roles/clinic')).body.data.label;
      expect(
        (await as('nbOwner').patch('/roles/clinic').send({ label: 'Ours' }))
          .status,
      ).toBe(403);
      expectOk(
        await as('super')
          .patch('/roles/clinic')
          .send({ label: 'Clinic (shared)' }),
      );
      for (const who of ['super', 'owner', 'nbOwner'])
        expect((await as(who).get('/roles/clinic')).body.data.label).toBe(
          'Clinic (shared)',
        );
      expect((await as('owner').get('/roles/clinic')).body.data).toMatchObject({
        shared: true,
        builtIn: true,
        kind: 'practice',
      });
      expectOk(
        await as('super').patch('/roles/clinic').send({ label: before }),
      );

      const made = await as('super')
        .post(`/admin/companies/${S('co_second')}/roles`)
        .send({
          key: 'front_desk',
          label: 'Front desk',
          scope: 'practice',
          permissions: ['order:create'],
        });
      expect(made.status).toBe(201);
      expect(made.body.data.isSuperAdmin).toBe(false);
      expect((await as('nbOwner').get('/roles/front_desk')).status).toBe(200);
      expect((await as('owner').get('/roles/front_desk')).status).toBe(404);
      expect((await as('super').get('/roles/front_desk')).status).toBe(404);
      expect(
        (
          await as('super')
            .patch(`/admin/companies/${S('co_default')}/roles/front_desk`)
            .send({ label: 'Front office' })
        ).status,
      ).toBe(404);
      expectOk(
        await as('super').delete(
          `/admin/companies/${S('co_second')}/roles/front_desk`,
        ),
      );
    });

    it('a user manager cannot give admin permissions they lack, or manage a user who has them (SA11)', async () => {
      // Operations has user:manage but not role:manage, so it cannot make anyone a company owner.
      const made = await as('ops').post('/users').send({
        firstName: 'Ola',
        lastName: 'Up',
        email: 'ola.up@diagone.example',
        roleKey: 'company_owner',
      });
      expect(made.status).toBe(403);
      expect(
        (
          await as('ops')
            .patch(`/users/${S('us_priya')}`)
            .send({ roleKey: 'company_owner' })
        ).status,
      ).toBe(403);
      expect(
        (
          await as('ops')
            .patch(`/users/${S('us_owner')}`)
            .send({ status: 'inactive' })
        ).status,
      ).toBe(403);
      expect(
        (await as('ops').post(`/users/${S('us_owner')}/resend-invitation`))
          .status,
      ).toBe(403);
      // The owner holds everything operations holds, so it manages operations users.
      expectOk(
        await as('owner')
          .patch(`/users/${S('us_priya')}`)
          .send({ title: 'Operations lead' }),
      );
      expectOk(
        await as('ops')
          .patch(`/users/${S('us_priya')}`)
          .send({ title: 'Operations lead' }),
      );
    });

    it("a user is linked only to their own company's practice, technician, provider and locations (SA4)", async () => {
      const base = { firstName: 'Lin', lastName: 'Ked', roleKey: 'clinic' };
      const other = await as('ops')
        .post('/users')
        .send({
          ...base,
          email: 'lin.ked@diagone.example',
          practiceId: S('pr_nb_riverside'),
        });
      expect(other.status).toBe(400);
      expect(other.body.error.details.fields).toEqual(['practiceId']);
      expect(
        (
          await as('ops')
            .patch(`/users/${S('us_luis')}`)
            .send({ technicianId: S('t_nb_ada') })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('ops')
            .patch(`/users/${S('us_luis')}`)
            .send({ locationIds: [S('dl_austin_s'), S('dl_nb_tulsa')] })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('nbOwner')
            .patch(`/users/${S('us_nb_clinic')}`)
            .send({ referringProviderId: S('rp_patel') })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('ops')
            .post('/users')
            .send({
              ...base,
              email: 'lin.ked@diagone.example',
              practiceId: S('pr_lakeside'),
            })
        ).status,
      ).toBe(201);
    });

    it('a clinic and a user cannot miss a required field, or lose it later', async () => {
      const cases = [
        {
          path: '/practices',
          id: S('pr_lakeside'),
          body: {
            name: 'Half Clinic',
            specialty: 'ENT',
            phone: '(512) 555-0190',
            fax: '(512) 555-0191',
            reportEmail: 'reports@half-clinic.example',
          },
          messages: {
            name: 'Enter the clinic name.',
            specialty: 'Enter the specialty.',
            phone: 'Enter the phone number.',
            fax: 'Enter the fax number.',
            reportEmail: 'Enter the email for reports.',
          },
        },
        {
          path: '/users',
          id: S('us_priya'),
          body: {
            firstName: 'Half',
            lastName: 'User',
            email: 'half.user@diagone.example',
            roleKey: 'operations',
          },
          messages: {
            firstName: 'Enter the first name.',
            lastName: 'Enter the last name.',
            email: 'Enter the email.',
            roleKey: 'Choose a role.',
          },
        },
      ];
      for (const { path, id, body, messages } of cases) {
        const saved = async () => {
          const one = await as('owner').get(`${path}/${id}`);
          const all = await as('owner').get(`${path}?limit=100`);
          expectOk(one);
          return [one.body.data, all.body.data.length];
        };
        const before = await saved();
        for (const [field, message] of Object.entries(messages)) {
          const refused = (r: request.Response) => {
            expect([field, r.status, r.body.error.code]).toEqual([
              field,
              400,
              'VALIDATION_FAILED',
            ]);
            expect(JSON.stringify(r.body)).toContain(message);
          };
          for (const value of [undefined, null, ''])
            refused(
              await as('owner')
                .post(path)
                .send({ ...body, [field]: value }),
            );
          for (const value of [null, ''])
            refused(
              await as('owner')
                .patch(`${path}/${id}`)
                .send({ [field]: value }),
            );
        }
        expect(await saved()).toEqual(before);
      }
    });

    it('a company clones a built-in role and edits only its copy (U2)', async () => {
      const ops = (await as('owner').get('/roles/operations')).body.data
        .permissions as string[];
      expect(
        (await as('owner').patch('/roles/operations').send({ label: 'Ours' }))
          .status,
      ).toBe(403);
      const made = await as('owner')
        .post('/roles/operations/clone')
        .send({ key: 'senior_ops', label: 'Senior operations' });
      expect(made.status).toBe(201);
      expect(made.body.data).toMatchObject({
        key: 'senior_ops',
        label: 'Senior operations',
        shared: false,
        builtIn: false,
        kind: 'operator',
        scope: 'all',
      });
      expect(made.body.data.permissions).toEqual([...ops].sort());
      expectOk(
        await as('owner')
          .put('/roles/senior_ops/permissions')
          .send({ permissions: ops.filter((k) => k !== 'billing:manage') }),
      );
      expect(
        (await as('owner').get('/roles/operations')).body.data.permissions,
      ).toEqual(ops);
      expect((await as('nbOwner').get('/roles/senior_ops')).status).toBe(404);
      expect(
        (
          await as('nbOwner')
            .post('/roles/senior_ops/clone')
            .send({ key: 'x_copy' })
        ).status,
      ).toBe(404);
      // Built-in keys are reserved, and the platform role is neither visible nor cloneable.
      expect(
        (
          await as('owner')
            .post('/roles/clinic/clone')
            .send({ key: 'operations' })
        ).status,
      ).toBe(409);
      expect(
        (
          await as('owner')
            .post('/roles/superadmin/clone')
            .send({ key: 'root' })
        ).status,
      ).toBe(404);
      // A company role never holds a platform permission.
      const platform = await as('owner')
        .post('/roles')
        .send({
          key: 'company_maker',
          label: 'Company maker',
          scope: 'all',
          permissions: ['company:manage'],
        });
      expect(platform.status).toBe(400);
      expect(platform.body.error.details.unknown).toEqual(['company:manage']);
      expectOk(await as('owner').delete('/roles/senior_ops'));
      // A Super Admin clones into a chosen company the same way.
      expect(
        (
          await as('super')
            .post(`/admin/companies/${S('co_second')}/roles/technician/clone`)
            .send({ key: 'lead_tech' })
        ).status,
      ).toBe(201);
      expect(
        (await as('nbOwner').get('/roles/lead_tech')).body.data.label,
      ).toBe('Diagone Technician (copy)');
      expectOk(
        await as('super').delete(
          `/admin/companies/${S('co_second')}/roles/lead_tech`,
        ),
      );
    });

    it('the database refuses a user or grant that does not fit the role kind (U3)', async () => {
      const ds = app.get(DataSource);
      await expect(
        ds.query(
          `UPDATE app_user SET role_id = '${S('role_superadmin')}' WHERE id = '${S('us_priya')}'`,
        ),
      ).rejects.toThrow(/platform role/);
      await expect(
        ds.query(
          `UPDATE app_user SET company_id = NULL WHERE id = '${S('us_priya')}'`,
        ),
      ).rejects.toThrow(/platform role/);
      await expect(
        ds.query(
          `INSERT INTO role_permission (role_id, permission_key) VALUES ('${S('rt_operations')}', 'company:manage')`,
        ),
      ).rejects.toThrow(/does not apply/);
      await expect(
        ds.query(
          `INSERT INTO role_permission (role_id, permission_key) VALUES ('${S('role_superadmin')}', 'phi:reveal')`,
        ),
      ).rejects.toThrow(/does not apply/);
    });

    it('the super admin role cannot be edited or deleted', async () => {
      expect(
        (await as('super').patch('/roles/superadmin').send({ label: 'Root' }))
          .status,
      ).toBe(403);
      const del = await as('super').delete('/roles/superadmin');
      expect(del.status).toBe(409);
      expect(del.body.error.code).toBe('ROLE_PROTECTED');
    });
  });

  describe('data scope and PHI', () => {
    it('clinic users only see their own practice', async () => {
      const list = await as('clinic').get('/orders?limit=100');
      expect(list.status).toBe(200);
      const practices = new Set(
        (list.body.data as { practiceId: string }[]).map((o) => o.practiceId),
      );
      expect([...practices]).toEqual([S('pr_lakeside')]);
      expect((await as('clinic').get(`/orders/${S('DG-24052')}`)).status).toBe(
        404,
      );
    });

    it('orders are found by order number or patient name', async () => {
      const find = async (q: string) => {
        const r = await as('ops').get(`/orders?q=${q}`);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        return (r.body.data as { orderNumber: string }[]).map(
          (o) => o.orderNumber,
        );
      };
      expect(await find('24117')).toEqual(['DG-24117']);
      expect((await find('Reyes')).length).toBeGreaterThan(0);
      expect(await find('no-such-order')).toEqual([]);
    });

    it('a technician cannot open a patient they have no visit with (A2)', async () => {
      const all = (await as('ops').get('/patients?limit=100')).body.data;
      const mine = (await as('tech').get('/patients?limit=100')).body.data;
      const ids = new Set((mine as { id: string }[]).map((p) => p.id));
      const other = (all as { id: string }[]).find((p) => !ids.has(p.id))!;
      expect(ids.size).toBeGreaterThan(0);
      expect((await as('tech').get(`/patients/${[...ids][0]}`)).status).toBe(
        200,
      );
      expect((await as('tech').get(`/patients/${other.id}`)).status).toBe(404);
    });

    it('technicians only see their assigned sessions', async () => {
      const list = await as('tech').get('/orders?limit=100');
      expect(list.status).toBe(200);
      for (const o of list.body.data as {
        appointment?: { technicianId?: string };
      }[])
        expect(o.appointment?.technicianId).toBe(S('t_jordan'));
      expect((await as('tech').get(`/orders/${S('DG-24079')}`)).status).toBe(
        404,
      );
    });

    it('the schedule calendar is scoped like the order list (A2)', async () => {
      type Row = { orderId: string; technicianId: string | null };
      const range = '/scheduling/calendar?from=2020-01-01&to=2030-12-31';
      const ids = (rows: Row[]) => rows.map((r) => r.orderId).sort();
      const all = (await as('ops').get(range)).body.data as Row[];
      const orders = (await as('ops').get('/orders?limit=100')).body.data as {
        id: string;
        practiceId: string;
      }[];
      const practiceOf = new Map(orders.map((o) => [o.id, o.practiceId]));
      const lakeside = all.filter(
        (r) => practiceOf.get(r.orderId) === S('pr_lakeside'),
      );
      const jordan = all.filter((r) => r.technicianId === S('t_jordan'));
      // The seed must hold sessions on both sides of each line, or the checks below prove nothing.
      expect(lakeside.length).toBeGreaterThan(0);
      expect(lakeside.length).toBeLessThan(all.length);
      expect(jordan.length).toBeGreaterThan(0);
      expect(jordan.length).toBeLessThan(all.length);

      const clinic = await as('clinic').get(range);
      expect(clinic.status).toBe(200);
      expect(ids(clinic.body.data)).toEqual(ids(lakeside));

      const tech = await as('tech').get(range);
      expect(tech.status).toBe(200);
      expect(ids(tech.body.data)).toEqual(ids(jordan));

      // Naming another technician does not widen a technician's own scope.
      const other = all.find((r) => r.technicianId !== S('t_jordan'))!;
      expect(
        (await as('tech').get(`${range}&technicianId=${other.technicianId}`))
          .body.data,
      ).toEqual([]);
    });

    it('calendar rows carry the order number, patient, practice and test count the schedule shows', async () => {
      const rows = (
        await as('clinic').get(
          '/scheduling/calendar?from=2020-01-01&to=2030-12-31',
        )
      ).body.data as {
        orderId: string;
        orderNumber: string;
        patientId: string;
        patientName: string;
        practiceId: string;
        practiceName: string;
        patientCallConfirmed: boolean;
        testCount: number;
      }[];
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        const o = (await as('clinic').get(`/orders/${r.orderId}`)).body.data;
        const p = (await as('clinic').get(`/patients/${r.patientId}`)).body
          .data;
        expect(r.orderNumber).toBe(o.orderNumber);
        expect(r.patientName).toBe(`${p.firstName} ${p.lastName}`);
        expect(r.practiceId).toBe(S('pr_lakeside'));
        expect(r.practiceName).toEqual(expect.any(String));
        expect(r.patientCallConfirmed).toBe(o.patientCallConfirmed);
        expect(r.testCount).toBe(o.tests.length);
      }
    });

    it('capacity counts working technicians, sessions and holds per window', async () => {
      type Win = {
        windowId: string;
        capacity: number;
        booked: number;
        free: number;
      };
      type Day = {
        date: string;
        locations: { locationId: string; windows: Win[] }[];
      };
      const cap = async (from: string, to: string, loc = '') =>
        as('ops').get(
          `/scheduling/capacity?from=${from}&to=${to}${loc && `&locationId=${loc}`}`,
        );
      const dec = await cap('2026-12-01', '2026-12-31');
      expect(dec.status).toBe(200);
      const days = dec.body.data as Day[];
      expect(days.length).toBeGreaterThan(15);
      expect(days.map((d) => d.date)).not.toContain('2026-12-25'); // a holiday
      for (const d of days) {
        expect([1, 2, 3, 4, 5]).toContain(
          new Date(`${d.date}T12:00:00Z`).getUTCDay(),
        );
        for (const l of d.locations) {
          expect(l.windows.map((w) => w.windowId)).toEqual([
            'w1',
            'w2',
            'w3',
            'w4',
            'w5',
          ]);
          for (const w of l.windows) {
            expect(w.booked + w.free).toBe(w.capacity);
            expect(w.free).toBeGreaterThanOrEqual(0);
          }
        }
      }
      expect(
        days.some((d) =>
          d.locations.some((l) => l.windows.some((w) => w.booked > 0)),
        ),
      ).toBe(true);

      // A day of leave takes one technician out of every window at their location, and back.
      const jordan = (
        (await as('ops').get('/reference')).body.data.technicians as {
          id: string;
          locationId: string;
        }[]
      ).find((t) => t.id === S('t_jordan'))!;
      const ahead = (n: number) =>
        new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
      const date = (
        (await cap(ahead(40), ahead(50), jordan.locationId)).body.data as Day[]
      )[0].date; // a business day the API itself counts
      const windows = async () =>
        ((await cap(date, date, jordan.locationId)).body.data as Day[])[0]
          .locations[0].windows;
      const before = await windows();
      expectOk(
        await as('ops')
          .post(`/technicians/${jordan.id}/leave`)
          .send({ date, reason: 'Capacity test' }),
      );
      expect((await windows()).map((w) => w.capacity)).toEqual(
        before.map((w) => w.capacity - 1),
      );
      expectOk(
        await as('ops').delete(`/technicians/${jordan.id}/leave/${date}`),
      );
      expect(await windows()).toEqual(before);

      // Refused: no booking permission, a range over 62 days, an end before the start.
      expect(
        (await as('clinic').get(`/scheduling/capacity?from=${date}&to=${date}`))
          .status,
      ).toBe(403);
      expect((await cap('2026-01-01', '2026-03-04')).status).toBe(400);
      expect((await cap('2026-12-10', '2026-12-09')).status).toBe(400);
    });

    it('masks contact details for roles without phi:view_contact', async () => {
      const r = await as('doctor').get(`/patients/${S('p_reyes')}`);
      expect(r.status).toBe(200);
      expect(r.body.data.phone).toContain('•');
      const full = await as('clinic').get(`/patients/${S('p_reyes')}`);
      expect(full.body.data.phone).not.toContain('•');
    });
  });

  describe('order lifecycle', () => {
    let orderId = '';
    let date = '';
    let windowId = '';

    it('Active Head Rotation (92546) is in the practice panel but not preselected on new orders', async () => {
      const r = await as('clinic').get(`/practices/${S('pr_lakeside')}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const panel = r.body.data.customPanel as {
        testId: string;
        inPanel: boolean;
        defaultSelected: boolean;
      }[];
      const ahr = panel.find((e) => e.testId === S('aht'))!;
      expect(ahr.inPanel).toBe(true);
      expect(ahr.defaultSelected).toBe(false);
      expect(panel.filter((e) => e.defaultSelected).length).toBeGreaterThan(0);
    });

    it('finds an open window', async () => {
      const r = await as('clinic').get(
        `/scheduling/availability?locationId=${S('dl_austin_s')}&testIds=${S('cal')},${S('aht')}&days=15`,
      );
      expect(r.status).toBe(200);
      const day = (
        r.body.data as {
          date: string;
          tooSoon: boolean;
          windows: { windowId: string; available: boolean }[];
        }[]
      ).find((d) => !d.tooSoon && d.windows.some((w) => w.available));
      expect(day).toBeDefined();
      date = day!.date;
      windowId = day!.windows.find((w) => w.available)!.windowId;
    });

    it('clinic creates and submits an order', async () => {
      const r = await as('clinic')
        .post('/orders')
        .send({
          practiceLocationId: S('pl_lakeside_austin'),
          referringProviderId: S('rp_patel'),
          patientId: S('p_reyes'),
          diagoneLocationId: S('dl_austin_s'),
          testIds: [S('cal'), S('aht')],
          diagnosisCodes: [
            {
              code: 'H81.11',
              description: 'Benign paroxysmal vertigo, right ear',
            },
          ],
          clinicalNote: 'Episodic vertigo.',
          appointment: { date, windowId },
          submit: true,
        });
      expectOk(r);
      orderId = r.body.data.id;
      expect(r.body.data.status).toBe('new');
    });

    it('an order names its clinic location, provider, patient, visit location and tests', async () => {
      const body: Record<string, unknown> = {
        practiceLocationId: S('pl_lakeside_austin'),
        referringProviderId: S('rp_patel'),
        patientId: S('p_reyes'),
        diagoneLocationId: S('dl_austin_s'),
        testIds: [S('cal')],
      };
      const refused = (r: request.Response, message: string) => {
        expect([r.status, r.body.error.code]).toEqual([
          400,
          'VALIDATION_FAILED',
        ]);
        expect(JSON.stringify(r.body)).toContain(message);
      };
      const before = (await as('ops').get(`/orders/${orderId}`)).body.data;
      for (const [field, message] of [
        ['practiceLocationId', 'Choose the clinic location.'],
        ['referringProviderId', 'Choose who requested the order.'],
        ['patientId', 'Choose a patient.'],
        ['diagoneLocationId', 'Choose a location for the visit.'],
        ['testIds', 'Choose at least one test.'],
      ]) {
        const empty = field === 'testIds' ? [] : '';
        for (const value of [undefined, null, empty])
          refused(
            await as('clinic')
              .post('/orders')
              .send({ ...body, [field]: value }),
            message,
          );
        if (field === 'testIds') continue;
        for (const value of [null, ''])
          refused(
            await as('ops')
              .patch(`/orders/${orderId}`)
              .send({ [field]: value }),
            message,
          );
      }
      const after = (await as('ops').get(`/orders/${orderId}`)).body.data;
      expect(after).toEqual(before);
    });

    it('a repeat submit is refused and changes nothing (O5, B5, B6)', async () => {
      const again = await as('clinic').post(`/orders/${orderId}/submit`);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe('ORDER_INVALID_STATE');
      expect(
        (await as('clinic').get(`/orders/${orderId}`)).body.data.status,
      ).toBe('new');
    });

    it('a draft without a diagnosis code cannot be submitted, and a technician cannot submit (O6, B7)', async () => {
      const draft = await as('clinic')
        .post('/orders')
        .send({
          practiceLocationId: S('pl_lakeside_austin'),
          referringProviderId: S('rp_patel'),
          patientId: S('p_reyes'),
          diagoneLocationId: S('dl_austin_s'),
          testIds: [S('cal')],
          appointment: { date, windowId },
        });
      expectOk(draft);
      expect(draft.body.data.status).toBe('draft');
      const refused = await as('clinic').post(
        `/orders/${draft.body.data.id}/submit`,
      );
      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe('VALIDATION_FAILED');
      expect(
        (await as('clinic').get(`/orders/${draft.body.data.id}`)).body.data
          .status,
      ).toBe('draft');
      expect(
        (await as('tech').post(`/orders/${draft.body.data.id}/submit`)).status,
      ).toBe(403);
    });

    let bookedTech = '';

    it('a denied test keeps the order at new, and a test not on the order is refused (F1)', async () => {
      const order = await as('ops').get(`/orders/${orderId}`);
      const testIds = (order.body.data.tests as { id: string }[]).map(
        (t) => t.id,
      );
      const partial = await as('ops')
        .put(`/orders/${orderId}/insurance`)
        .send({
          provider: 'Aetna',
          paymentType: 'insurance',
          testCode: '92537',
          amountOwed: 5000,
          verifiedTestIds: [testIds[0]],
          deniedTestIds: [testIds[1]],
        });
      expect(partial.status, JSON.stringify(partial.body)).toBe(200);
      expect(partial.body.data.status).toBe('new');
      const results = (
        partial.body.data.tests as {
          id: string;
          insurance: { result: string };
        }[]
      ).map((t) => t.insurance.result);
      expect(results).toEqual(['covered', 'denied']);

      const unknown = await as('ops')
        .put(`/orders/${orderId}/insurance`)
        .send({
          provider: 'Aetna',
          paymentType: 'insurance',
          testCode: '92537',
          amountOwed: 5000,
          verifiedTestIds: ['nope'],
        });
      expect(unknown.status).toBe(400);
      const both = await as('ops')
        .put(`/orders/${orderId}/insurance`)
        .send({
          provider: 'Aetna',
          paymentType: 'insurance',
          testCode: '92537',
          amountOwed: 5000,
          verifiedTestIds: [testIds[0]],
          deniedTestIds: [testIds[0]],
        });
      expect(both.status).toBe(400);
      expect(
        (
          await as('clinic').put(`/orders/${orderId}/insurance`).send({
            provider: 'x',
            paymentType: 'insurance',
            testCode: 'x',
            amountOwed: 0,
            verifiedTestIds: [],
          })
        ).status,
      ).toBe(403);
    });

    it('confirm is refused until the patient has been called (F2)', async () => {
      const order = await as('ops').get(`/orders/${orderId}`);
      const testIds = (order.body.data.tests as { id: string }[]).map(
        (t) => t.id,
      );
      const ins = await as('ops').put(`/orders/${orderId}/insurance`).send({
        provider: 'Aetna',
        paymentType: 'insurance',
        testCode: '92537',
        amountOwed: 5000,
        verifiedTestIds: testIds,
      });
      expect(ins.status, JSON.stringify(ins.body)).toBe(200);
      expect(ins.body.data.status).toBe('insurance_verified');

      const elig = await as('ops').get(
        `/orders/${orderId}/eligible-technicians`,
      );
      expect(elig.status).toBe(200);
      const techs = elig.body.data.technicians as { id: string }[];
      expect(techs.length).toBeGreaterThan(0);
      bookedTech = (techs.find((t) => t.id === S('t_jordan')) ?? techs[0]).id;

      expect(
        (
          await as('clinic')
            .post(`/orders/${orderId}/confirm`)
            .send({ technicianId: bookedTech })
        ).status,
      ).toBe(403);
      const early = await as('ops')
        .post(`/orders/${orderId}/confirm`)
        .send({ technicianId: bookedTech });
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('ORDER_INVALID_STATE');
      expect((await as('ops').get(`/orders/${orderId}`)).body.data.status).toBe(
        'insurance_verified',
      );
    });

    it('operations confirm a technician after the call (F4)', async () => {
      const call = await as('ops')
        .put(`/orders/${orderId}/call-confirmed`)
        .send({ value: true });
      expect(call.status, JSON.stringify(call.body)).toBe(200);
      expect(call.body.data.patientCallConfirmed).toBe(true);

      const conf = await as('ops')
        .post(`/orders/${orderId}/confirm`)
        .send({ technicianId: bookedTech });
      expectOk(conf);
      expect(conf.body.data.status).toBe('scheduled');
      expect(conf.body.data.appointment.technicianId).toBe(bookedTech);

      // B5: submitting a confirmed order again must not undo the booking.
      const resubmit = await as('clinic').post(`/orders/${orderId}/submit`);
      expect(resubmit.status).toBe(409);
      expect((await as('ops').get(`/orders/${orderId}`)).body.data.status).toBe(
        'scheduled',
      );

      // Insurance and the call are not changed once the booking is confirmed.
      const late = await as('ops')
        .put(`/orders/${orderId}/call-confirmed`)
        .send({ value: false });
      expect(late.status).toBe(409);
      const lateIns = await as('ops').post(`/orders/${orderId}/self-pay`);
      expect(lateIns.status).toBe(409);

      // Make sure the logged-in technician owns the session for the next steps.
      if (bookedTech !== S('t_jordan')) {
        const u = await as('owner').get('/users?limit=100');
        const techUser = (
          u.body.data as { id: string; technicianId?: string; email: string }[]
        ).find((x) => x.technicianId === bookedTech)!;
        tokens.tech = (await login(techUser.email)).body.data.accessToken;
      }
    });

    it('clinic staff never see technicians or how many are free; operations and the technician still do (O3, B9)', async () => {
      const refClinic = await as('clinic').get('/reference');
      expect(refClinic.body.data.technicians).toEqual([]);
      expect(refClinic.body.data.technicianLeave).toEqual([]);
      const refOps = await as('ops').get('/reference');
      expect(refOps.body.data.technicians.length).toBeGreaterThan(0);

      const q = `/scheduling/availability?locationId=${S('dl_austin_s')}&testIds=${S('cal')},${S('aht')}&from=${date}&days=3`;
      const windows = (r: {
        body: {
          data: { windows: { capacity: number; available: boolean }[] }[];
        };
      }) => r.body.data.flatMap((d) => d.windows);
      expect(
        windows(await as('clinic').get(q)).every(
          (w) => w.capacity === (w.available ? 1 : 0),
        ),
      ).toBe(true);
      expect(windows(await as('ops').get(q)).some((w) => w.capacity > 1)).toBe(
        true,
      );

      const asClinic = await as('clinic').get(`/orders/${orderId}`);
      expect(asClinic.body.data.status).toBe('scheduled');
      expect(asClinic.body.data.appointment.technicianId).toBeUndefined();
      const list = await as('clinic').get('/orders?limit=100');
      expect(JSON.stringify(list.body.data)).not.toContain('"technicianId"');
      const range = '/scheduling/calendar?from=2020-01-01&to=2030-12-31';
      type Row = { orderId: string; technicianId?: string };
      const rowFor = async (who: 'clinic' | 'ops') =>
        ((await as(who).get(range)).body.data as Row[]).find(
          (r) => r.orderId === orderId,
        )!;
      expect(await rowFor('clinic')).not.toHaveProperty('technicianId');
      expect((await rowFor('ops')).technicianId).toBe(bookedTech);
      expect(
        (await as('ops').get(`/orders/${orderId}`)).body.data.appointment
          .technicianId,
      ).toBe(bookedTech);
    });

    it('the same technician cannot be booked twice in one window, and moving frees the time (F5, F6)', async () => {
      const patients = await as('clinic').get('/patients?limit=50');
      const other = (patients.body.data as { id: string }[]).find(
        (p) => p.id !== S('p_reyes'),
      )!;
      const created = await as('clinic')
        .post('/orders')
        .send({
          practiceLocationId: S('pl_lakeside_austin'),
          referringProviderId: S('rp_patel'),
          patientId: other.id,
          diagoneLocationId: S('dl_austin_s'),
          testIds: [S('cal'), S('aht')],
          diagnosisCodes: [
            {
              code: 'H81.11',
              description: 'Benign paroxysmal vertigo, right ear',
            },
          ],
          appointment: { date, windowId },
          submit: true,
        });
      expectOk(created);
      const second = created.body.data.id as string;
      const ids = (created.body.data.tests as { id: string }[]).map(
        (t) => t.id,
      );
      await as('ops').put(`/orders/${second}/insurance`).send({
        provider: 'Aetna',
        paymentType: 'insurance',
        testCode: '92537',
        amountOwed: 1000,
        verifiedTestIds: ids,
      });
      await as('ops')
        .put(`/orders/${second}/call-confirmed`)
        .send({ value: true });
      const clash = await as('ops')
        .post(`/orders/${second}/confirm`)
        .send({ technicianId: bookedTech });
      expect(clash.status).toBe(409);
      expect(clash.body.error.code).toBe('TECHNICIAN_NOT_ELIGIBLE');

      // Move it to another window: the call must be repeated, and the old time is released.
      const avail = await as('ops').get(
        `/scheduling/availability?locationId=${S('dl_austin_s')}&testIds=${S('cal')},${S('aht')}&from=${date}&days=10&excludeOrderId=${second}`,
      );
      const target = (
        avail.body.data as {
          date: string;
          tooSoon: boolean;
          windows: { windowId: string; available: boolean }[];
        }[]
      ).flatMap((d) =>
        d.windows
          .filter(
            (w) => w.available && !(d.date === date && w.windowId === windowId),
          )
          .map((w) => ({ date: d.date, windowId: w.windowId })),
      )[0];
      const moved = await as('ops').post(`/orders/${second}/move`).send(target);
      expectOk(moved);
      expect(moved.body.data.appointment.date).toBe(target.date);
      expect(moved.body.data.patientCallConfirmed).toBe(false);
      expect(moved.body.data.hold.status).toBe('active');
      const gone = await as('ops')
        .post(`/orders/${second}/move`)
        .send({ date: 'not-a-date', windowId: 'w1' });
      expect(gone.status).toBe(400);
    });

    it('the technician runs the session and submits results (R1-R9, B1, B2, B7)', async () => {
      // R1: starting opens the session.
      const start = await onItsDay(app.get(DataSource), orderId, () =>
        as('tech').post(`/orders/${orderId}/start`),
      );
      expectOk(start);
      expect(start.body.data.status).toBe('test_in_progress');
      const testIds = (start.body.data.tests as { id: string }[]).map(
        (t) => t.id,
      );

      // The medical history comes from the reference list; answer every visible required question.
      const ref = await as('tech').get('/reference');
      const set = ref.body.data.medicalHistorySet as {
        id: string;
        version: number;
        questions: {
          id: string;
          type: string;
          options?: string[];
          required: boolean;
        }[];
      };
      const fullAnswers = set.questions
        .filter((q) => q.required)
        .map((q) => ({
          questionId: q.id,
          value:
            q.type === 'yes_no'
              ? 'no'
              : q.type === 'multi_choice'
                ? q.options![0]
                : q.type === 'single_choice'
                  ? q.options![0]
                  : 'n/a',
        }));
      const history = (answers: unknown[]) => ({
        questionSetId: set.id,
        questionSetVersion: set.version,
        answers,
      });
      const drawn = SIGNATURE_PNG;
      const sigs = [
        { signerName: 'Elena Reyes', signerRole: 'patient', image: drawn },
        {
          signerName: 'Typed By Request',
          signerRole: 'technician',
          image: drawn,
        },
      ];

      // B7: a signature without a drawn image is refused, a doctor cannot sign here.
      const blank = await as('tech')
        .put(`/orders/${orderId}/medical-history`)
        .send({
          response: history(fullAnswers),
          signatures: [{ ...sigs[0], image: null }],
        });
      expect(blank.status).toBe(400);
      const wrongRole = await as('tech')
        .put(`/orders/${orderId}/testing-signatures`)
        .send({ signatures: [{ ...sigs[0], signerRole: 'doctor' }] });
      expect(wrongRole.status).toBe(400);

      // Another practice cannot see the order at all.
      const outsider = await login(
        'ebrandt@hillcountry-ear.example',
        'Changed-Password-42',
      );
      const hidden = await http
        .get(`${API}/orders/${orderId}`)
        .set('Authorization', `Bearer ${outsider.body.data.accessToken}`);
      expect(hidden.status).toBe(404);

      // Save the history with every required answer, then withhold one for the refusal case.
      const mh = await as('tech')
        .put(`/orders/${orderId}/medical-history`)
        .send({ response: history(fullAnswers), signatures: sigs });
      expect(mh.status, JSON.stringify(mh.body)).toBe(200);

      // R3: a renamed non-PDF is refused. R2: a file for a test that is not performed yet is refused.
      const pending = await as('tech')
        .post(`/orders/${orderId}/tests/${testIds[0]}/result-files`)
        .attach('file', PDF, {
          filename: 'result.pdf',
          contentType: 'application/pdf',
        });
      expect(pending.status).toBe(409);
      expectOk(
        await as('tech')
          .post(`/orders/${orderId}/tests/${testIds[0]}/outcome`)
          .send({ status: 'performed', notes: 'Done' }),
      );
      const fake = await as('tech')
        .post(`/orders/${orderId}/tests/${testIds[0]}/result-files`)
        .attach('file', Buffer.from('MZ not a pdf'), {
          filename: 'x.pdf',
          contentType: 'application/pdf',
        });
      expect(fake.status).toBe(415);

      // R9: a declination needs the patient's drawn signature.
      const noSig = await as('tech')
        .post(`/orders/${orderId}/tests/${testIds[1]}/outcome`)
        .send({
          status: 'declined',
          declination: {
            reason: 'Patient unwell',
            explanation: 'Felt nauseous',
            signature: {
              signerName: 'Elena Reyes',
              signerRole: 'patient',
              image: null,
            },
          },
        });
      expect(noSig.status).toBe(400);

      // R5: a performed test without its result file blocks submit.
      const early = await as('tech')
        .post(`/orders/${orderId}/submit-results`)
        .send({});
      expect(early.status).toBe(409);

      // R4 + B2: the uploaded file comes back byte for byte, as a PDF, not wrapped in JSON.
      const up = await as('tech')
        .post(`/orders/${orderId}/tests/${testIds[0]}/result-files`)
        .attach('file', PDF, {
          filename: 'result.pdf',
          contentType: 'application/pdf',
        });
      expectOk(up);
      const fileId = (
        up.body.data.tests as { id: string; resultFiles: { id: string }[] }[]
      ).find((t) => t.id === testIds[0])!.resultFiles[0].id;
      const dl = await as('tech')
        .get(
          `/orders/${orderId}/tests/${testIds[0]}/result-files/${fileId}/download`,
        )
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(dl.status).toBe(200);
      expect(dl.headers['content-type']).toContain('application/pdf');
      expect(Buffer.compare(dl.body as Buffer, PDF)).toBe(0);
      // B1: out of scope reads as not found.
      const out = await http
        .get(
          `${API}/orders/${orderId}/tests/${testIds[0]}/result-files/${fileId}/download`,
        )
        .set('Authorization', `Bearer ${outsider.body.data.accessToken}`);
      expect(out.status).toBe(404);

      // Resolve the remaining tests.
      for (const id of testIds.slice(1)) {
        expectOk(
          await as('tech')
            .post(`/orders/${orderId}/tests/${id}/outcome`)
            .send({ status: 'performed', notes: 'Done' }),
        );
        expectOk(
          await as('tech')
            .post(`/orders/${orderId}/tests/${id}/result-files`)
            .attach('file', PDF, {
              filename: 'result.pdf',
              contentType: 'application/pdf',
            }),
        );
      }

      // R7: an unanswered required question blocks submit.
      expect(
        (
          await as('tech')
            .put(`/orders/${orderId}/medical-history`)
            .send({ response: history(fullAnswers.slice(1)) })
        ).status,
      ).toBe(200);
      const partial = await as('tech')
        .put(`/orders/${orderId}/testing-signatures`)
        .send({ signatures: sigs });
      expect(partial.status, JSON.stringify(partial.body)).toBe(200);
      const missing = await as('tech')
        .post(`/orders/${orderId}/submit-results`)
        .send({});
      expect(missing.status).toBe(400);
      expect(missing.body.error.details.questionIds).toContain(
        fullAnswers[0].questionId,
      );
      expect(
        (
          await as('tech')
            .put(`/orders/${orderId}/medical-history`)
            .send({ response: history(fullAnswers) })
        ).status,
      ).toBe(200);

      // R8: both drawn signatures are needed. The technician's name comes from the account.
      const ts = await as('tech')
        .put(`/orders/${orderId}/testing-signatures`)
        .send({ signatures: [sigs[0]] });
      expectOk(ts);
      const noTech = await as('tech')
        .post(`/orders/${orderId}/submit-results`)
        .send({});
      expect(noTech.status).toBe(409);
      expect(noTech.body.error.code).toBe('SIGNATURES_MISSING');
      expectOk(
        await as('tech')
          .put(`/orders/${orderId}/testing-signatures`)
          .send({ signatures: sigs }),
      );

      const sub = await as('tech')
        .post(`/orders/${orderId}/submit-results`)
        .send({});
      expectOk(sub);
      expect(sub.body.message).toContain('The referring doctor can now');
      expect(['pending_result', 'report_in_progress']).toContain(
        sub.body.data.status,
      );
      // B12: no placeholder superbill without a file.
      expect(
        (sub.body.data.documents as { kind: string }[]).some(
          (d) => d.kind === 'superbill',
        ),
      ).toBe(false);
      const techSig = (sub.body.data.signatures ?? []) as {
        signerRole: string;
        signerName: string;
      }[];
      if (techSig.length)
        expect(
          techSig.find((x) => x.signerRole === 'technician')!.signerName,
        ).not.toBe('Typed By Request');
    });

    it('order documents are kept in the database and open again byte for byte (O7, B4)', async () => {
      const png = Buffer.from(SIGNATURE_PNG.split(',')[1], 'base64');
      const bin = (
        res: { on: (e: string, f: (c?: Buffer) => void) => void },
        cb: (e: Error | null, b: Buffer) => void,
      ) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c!));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      };
      const up = async (
        who: string,
        buf: Buffer,
        name: string,
        type: string,
        kind: string,
      ) =>
        as(who)
          .post(`/orders/${orderId}/documents`)
          .field('kind', kind)
          .attach('file', buf, { filename: name, contentType: type });
      const pdf = await up(
        'clinic',
        PDF,
        'referral.pdf',
        'application/pdf',
        'referral',
      );
      expect(pdf.status, JSON.stringify(pdf.body)).toBeLessThan(300);
      const img = await up(
        'clinic',
        png,
        'card.png',
        'image/png',
        'insurance_card',
      );
      expect(img.status, JSON.stringify(img.body)).toBeLessThan(300);
      const docs = img.body.data.documents as {
        id: string;
        fileName: string;
      }[];
      for (const [name, bytes, type] of [
        ['referral.pdf', PDF, 'application/pdf'],
        ['card.png', png, 'image/png'],
      ] as const) {
        const id = docs.find((d) => d.fileName === name)!.id;
        const dl = await as('clinic')
          .get(`/orders/${orderId}/documents/${id}/download`)
          .buffer(true)
          .parse(bin as never);
        expect(dl.status).toBe(200);
        expect(dl.headers['content-type']).toContain(type);
        expect(Buffer.compare(dl.body as Buffer, bytes)).toBe(0);
      }
      // The bytes live in the database, not on a local disk that a restart clears.
      const stored = await app
        .get(DataSource)
        .getRepository(StoredFileEntity)
        .count();
      expect(stored).toBeGreaterThanOrEqual(2);
      // Another practice still cannot open it, and a renamed non-PDF is refused.
      const outsider = await login(
        'ebrandt@hillcountry-ear.example',
        'Changed-Password-42',
      );
      const hidden = await http
        .get(`${API}/orders/${orderId}/documents/${docs[0].id}/download`)
        .set('Authorization', `Bearer ${outsider.body.data.accessToken}`);
      expect(hidden.status).toBe(404);
    });

    it('rejects a fake PDF', async () => {
      const r = await as('tech')
        .post(`/orders/${orderId}/documents`)
        .attach('file', Buffer.from('MZ not a pdf'), {
          filename: 'x.pdf',
          contentType: 'application/pdf',
        });
      expect([400, 403, 415]).toContain(r.status);
    });

    it('the doctor drafts, finalizes and signs a real PDF report (P1-P8, B3, B8, B10)', async () => {
      const bin = (
        res: { on: (e: string, f: (c?: Buffer) => void) => void },
        cb: (e: Error | null, b: Buffer) => void,
      ) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c!));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      };
      const outsider = await login(
        'ebrandt@hillcountry-ear.example',
        'Changed-Password-42',
      );
      const outsiderGet = (p: string) =>
        http
          .get(`${API}${p}`)
          .set('Authorization', `Bearer ${outsider.body.data.accessToken}`)
          .buffer(true)
          .parse(bin as never);

      // P8: the doctor opens every result file before signing.
      const before = await as('doctor').get(`/orders/${orderId}`);
      const withFile = (
        before.body.data.tests as {
          id: string;
          resultFiles: { id: string }[];
        }[]
      ).find((t) => t.resultFiles.length)!;
      const rf = await as('doctor')
        .get(
          `/orders/${orderId}/tests/${withFile.id}/result-files/${withFile.resultFiles[0].id}/download`,
        )
        .buffer(true)
        .parse(bin as never);
      expect(rf.status).toBe(200);
      expect((rf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

      // A4 / B8: a draft diagnosis is visible to the doctor only.
      const draft = await as('doctor').put(`/orders/${orderId}/report`).send({
        medicalHistory: 'Vertigo for two weeks',
        answer: 'Left vestibular loss',
        recommendation: 'Vestibular rehab',
        cstResult: 'abnormal',
      });
      expect(draft.status, JSON.stringify(draft.body)).toBe(200);
      expect(draft.body.data.report.medicalHistory).toBe(
        'Vertigo for two weeks',
      );
      for (const who of ['clinic', 'tech', 'ops'])
        expect(
          (await as(who).get(`/orders/${orderId}`)).body.data.report,
        ).toBeUndefined();

      // P1: refused without the tick, and with a performed test's result not chosen.
      const sign = {
        signerName: 'Someone Else',
        signerRole: 'doctor',
        image: null,
      };
      const noTick = await as('doctor')
        .post(`/orders/${orderId}/report/finalize`)
        .send({ attested: false, signature: sign });
      expect(noTick.status).toBe(400);
      const noField = await as('doctor')
        .post(`/orders/${orderId}/report/finalize`)
        .send({ attested: true, signature: sign });
      expect(noField.status).toBe(400);
      const performed = (
        before.body.data.tests as { id: string; status: string }[]
      )
        .filter((t) => t.status === 'performed')
        .map((t) => t.id);
      expect(noField.body.error.details).toEqual({
        fields: [],
        orderTestIds: performed,
      });
      const findings = performed.map((orderTestId) => ({
        orderTestId,
        result: 'normal',
        impression: '',
      }));
      expect(
        (await as('doctor').get(`/orders/${orderId}`)).body.data.status,
      ).toBe('report_in_progress');

      // Only the doctor can finalize.
      expect(
        (
          await as('clinic')
            .post(`/orders/${orderId}/report/finalize`)
            .send({ attested: true, findings, signature: sign })
        ).status,
      ).toBe(403);

      const fin = await as('doctor')
        .post(`/orders/${orderId}/report/finalize`)
        .send({ attested: true, findings, signature: sign });
      expectOk(fin);
      // P7 / B10: nothing is sent and the order stays result_finalized.
      expect(fin.body.data.status).toBe('result_finalized');
      expect(fin.body.data.report.deliveries).toEqual([]);
      expect(fin.body.message).not.toMatch(/sent/i);
      // P4: the signer's name comes from the account.
      expect(fin.body.data.report.signature.signerName).not.toBe(
        'Someone Else',
      );
      expect(fin.body.data.report.signature.signerName).toBe(
        fin.body.data.report.finalizedBy,
      );

      // P2, P3, P6: a real PDF, with the order's details, that people with access can download.
      const doc = (
        fin.body.data.documents as {
          id: string;
          kind: string;
          sizeKb: number;
        }[]
      ).find((d) => d.kind === 'final_report')!;
      const pdf = await as('clinic')
        .get(`/orders/${orderId}/documents/${doc.id}/download`)
        .buffer(true)
        .parse(bin as never);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      const bytes = pdf.body as Buffer;
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      expect(bytes.length).toBeGreaterThan(1500);
      // Text is written as hex strings inside TJ arrays; decode them to read it back.
      const shown = [...bytes.toString('latin1').matchAll(/\[([^\]]*)\]\s*TJ/g)]
        .map((m) =>
          [...m[1].matchAll(/<([0-9a-f]+)>/gi)]
            .map((h) => Buffer.from(h[1], 'hex').toString('latin1'))
            .join(''),
        )
        .join(' ');
      for (const needle of [
        // The order number, never the internal ID; the company's letterhead.
        fin.body.data.orderNumber,
        'Demo operator',
        'support@diagone.example',
        'Lakeside',
        'Vertigo for two weeks',
        'Vestibular rehab',
        // The medical history and the patient's, technician's and doctor's signatures (P3).
        'MEDICAL HISTORY',
        'PATIENT',
        'TECHNICIAN',
        'DOCTOR',
        fin.body.data.report.finalizedBy.split(' ').pop(),
      ])
        expect(shown, needle).toContain(needle);
      expect(shown).not.toContain(orderId);
      expect(shown).not.toMatch(/Report version|Content hash/);
      expect(shown).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
      expect(
        (await outsiderGet(`/orders/${orderId}/documents/${doc.id}/download`))
          .status,
      ).toBe(404);
      // The finalized report is now visible to clinic staff.
      expect(
        (await as('clinic').get(`/orders/${orderId}`)).body.data.report
          .finalizedAt,
      ).toBeDefined();

      // P5: a signed report cannot be edited.
      const locked = await as('doctor')
        .put(`/orders/${orderId}/report`)
        .send({ recommendation: 'Changed' });
      expect(locked.status).toBe(409);
    });
  });

  describe("the lab's own specialist signs (L1 to L6)", () => {
    // DG-24083 is at Austin North, where the lab signs; Nora Haddad ran it and Rachel Stein is the
    // lab's audiologist there. The referring doctor's default (DG-24088, Austin South) is covered above.
    const id = S('DG-24083');
    const token = async (email: string) => (await session(email)).accessToken;
    // The account lock tests (A-9) leave Nora locked; she signs in here as the technician who ran it.
    beforeAll(async () => {
      await app
        .get(DataSource)
        .getRepository(UserEntity)
        .update(
          { id: S('us_nora') },
          { failedLoginCount: 0, lockedUntil: null },
        );
    });
    const call = (t: string) => ({
      get: (p: string) =>
        http.get(`${API}${p}`).set('Authorization', `Bearer ${t}`),
      post: (p: string) =>
        http.post(`${API}${p}`).set('Authorization', `Bearer ${t}`),
      put: (p: string) =>
        http.put(`${API}${p}`).set('Authorization', `Bearer ${t}`),
    });
    const sign = {
      signerName: 'From the request',
      signerRole: 'doctor',
      image: null,
    };
    const valid = {
      profession: 'audiologist',
      number: 'AUD-0000-DEMO',
      state: 'TX',
      expiresOn: '2028-06-30',
    };

    it('lets each location choose who signs; a company admin only, and only its own locations', async () => {
      const ref = await as('owner').get('/reference');
      const signers = Object.fromEntries(
        (
          ref.body.data.diagoneLocations as {
            id: string;
            reportSigner: string;
          }[]
        ).map((l) => [l.id, l.reportSigner]),
      );
      expect(signers[S('dl_austin_n')]).toBe('lab_specialist');
      expect(signers[S('dl_austin_s')]).toBe('referring_doctor');

      const path = `/diagone-locations/${S('dl_houston')}/report-signer`;
      const on = await as('owner')
        .patch(path)
        .send({ reportSigner: 'lab_specialist' });
      expectOk(on);
      expect(on.body.data.reportSigner).toBe('lab_specialist');
      expect(
        (await as('owner').patch(path).send({ reportSigner: 'nobody' })).status,
      ).toBe(400);
      expect(
        (
          await as('tech')
            .patch(path)
            .send({ reportSigner: 'referring_doctor' })
        ).status,
      ).toBe(403);
      const other = await token(SECOND_COMPANY_USERS.owner);
      expect(
        (
          await http
            .patch(`${API}${path}`)
            .set('Authorization', `Bearer ${other}`)
            .send({ reportSigner: 'referring_doctor' })
        ).status,
      ).toBe(404);
      expectOk(
        await as('owner')
          .patch(path)
          .send({ reportSigner: 'referring_doctor' }),
      );
    });

    it('gives the report to the lab specialist: the referring doctor is refused and the specialist sees only their locations', async () => {
      const rachel = call(await token('rachel.stein@diagone.example'));
      const order = await rachel.get(`/orders/${id}`);
      expectOk(order);
      expect(order.body.data.report.signerKind).toBe('lab_specialist');
      // Location scope: an Austin South order is not theirs.
      expect((await rachel.get(`/orders/${S('DG-24079')}`)).status).toBe(404);

      const draft = await as('doctor')
        .put(`/orders/${id}/report`)
        .send({ recommendation: 'x' });
      expect(draft.status).toBe(403);
      expect(draft.body.error.code).toBe('SIGNER_NOT_ALLOWED');
      const fin = await as('doctor')
        .post(`/orders/${id}/report/finalize`)
        .send({ attested: true, signature: sign });
      expect(fin.status).toBe(403);
      // Nor does the referring doctor see the specialist's unsigned draft, only who signs it.
      const asDoctor = (await as('doctor').get(`/orders/${id}`)).body.data;
      expect(asDoctor.report).toBeUndefined();
      expect(asDoctor.reportSigner).toBe('lab_specialist');
      // The doctor cannot add a diagnosis before the specialist signs.
      expect(
        (
          await as('doctor')
            .post(`/orders/${id}/report/diagnoses`)
            .send({ text: 'Too early' })
        ).status,
      ).toBe(409);
      // Fix 2 keeps the refused signature in the activity record.
      const log = await as('owner').get(`/orders/${id}/activity`);
      expect(
        (log.body.data as { action: string; detail: string }[]).some(
          (e) =>
            e.action === 'Signing refused' &&
            e.detail.includes('SIGNER_NOT_ALLOWED'),
        ),
      ).toBe(true);
    });

    it('refuses the person who ran the test, unless they are an audiologist', async () => {
      const noraId = S('us_nora');
      // Nora ran DG-24083. As a physician lab specialist she may not even write its report.
      expectOk(
        await as('owner')
          .patch(`/users/${noraId}`)
          .send({
            roleKey: 'lab_specialist',
            locationIds: [S('dl_austin_n')],
            licence: { ...valid, profession: 'physician', number: 'MD-1' },
          }),
      );
      let nora = call(await token('nora.haddad@diagone.example'));
      // The order tells her why before she tries.
      const seen = (await nora.get(`/orders/${id}`)).body.data;
      expect(seen.signerCheck.code).toBe('SIGNER_NOT_ALLOWED');
      expect(seen.signerCheck.message).toContain('You ran this test');
      const refused = await nora
        .put(`/orders/${id}/report`)
        .send({ recommendation: 'x' });
      expect(refused.status).toBe(403);
      expect(refused.body.message).toContain('You ran this test');
      // As an audiologist she may.
      expectOk(
        await as('owner')
          .patch(`/users/${noraId}`)
          .send({ licence: { ...valid, number: 'AUD-2' } }),
      );
      nora = call(await token('nora.haddad@diagone.example'));
      expect(
        (await nora.get(`/orders/${id}`)).body.data.signerCheck,
      ).toBeUndefined();
      expectOk(
        await nora
          .put(`/orders/${id}/report`)
          .send({ recommendation: 'Vestibular rehabilitation.' }),
      );
      // Back to being a technician, without a licence.
      expectOk(
        await as('owner')
          .patch(`/users/${noraId}`)
          .send({
            roleKey: 'technician',
            technicianId: S('t_nora'),
            licence: null,
          }),
      );
      const u = await as('owner').get(`/users/${noraId}`);
      expect(u.body.data.licence).toBeUndefined();
    });

    it('changes a role with only the changed fields sent, using the links the user already has', async () => {
      const change = (user: string, body: object) =>
        as('owner')
          .patch(`/users/${S(user)}`)
          .send(body);
      const before = (await as('owner').get(`/users/${S('us_nora')}`)).body
        .data;
      expectOk(await change('us_nora', { locationIds: [S('dl_austin_n')] }));

      // The web app leaves out a location that was already ticked, and an unchanged technician profile.
      const lab = await change('us_nora', { roleKey: 'lab_specialist' });
      expectOk(lab);
      expect(lab.body.data).toMatchObject({
        roleKey: 'lab_specialist',
        locationIds: [S('dl_austin_n')],
        technicianId: S('t_nora'),
      });
      const back = await change('us_nora', { roleKey: 'technician' });
      expectOk(back);
      expect(back.body.data).toMatchObject({
        roleKey: 'technician',
        technicianId: S('t_nora'),
      });

      // Still refused when the link is taken away in the same save, or was never there.
      const none = await change('us_nora', {
        roleKey: 'lab_specialist',
        locationIds: [],
      });
      expect(none.status).toBe(400);
      expect(none.body.message).toContain('at least one Diagone location');
      const noProfile = await change('us_stein', { roleKey: 'technician' });
      expect(noProfile.status).toBe(400);
      expect(noProfile.body.message).toContain('technician profile');
      expectOk(await change('us_nora', { locationIds: before.locationIds }));
    });

    it('needs a valid licence to sign, then signs: the signer and licence come from the account, and the report never changes', async () => {
      const steinId = S('us_stein');
      const rachel = call(await token('rachel.stein@diagone.example'));
      const order = (await rachel.get(`/orders/${id}`)).body.data;
      const cal = (order.tests as { id: string; testId: string }[]).find(
        (t) => t.testId === S('cal'),
      )!.id;
      // DG-24083 was placed before the test builder, so it keeps the fixed report form.
      const form = {
        medicalHistory: 'Dizziness on turning the head.',
        cstResult: 'normal',
        answer: 'No caloric asymmetry',
        recommendation: 'No further tests',
      };

      expect(
        (
          await as('owner')
            .patch(`/users/${steinId}`)
            .send({ licence: { ...valid, state: 'Texas' } })
        ).status,
      ).toBe(400);
      expectOk(
        await as('owner')
          .patch(`/users/${steinId}`)
          .send({ licence: { ...valid, expiresOn: '2020-01-31' } }),
      );
      const warned = (await rachel.get(`/orders/${id}`)).body.data;
      expect(warned.signerCheck.code).toBe('LICENCE_INVALID');
      expect(warned.signerCheck.message).toContain('expired on 01/31/2020');
      // Saving the draft answers with the same check, so the page keeps its warning.
      const saved = await rachel
        .put(`/orders/${id}/report`)
        .send({ recommendation: 'Draft under an expired licence.' });
      expectOk(saved);
      expect(saved.body.data.report.recommendation).toBe(
        'Draft under an expired licence.',
      );
      expect(saved.body.data.signerCheck).toEqual(warned.signerCheck);
      // Only a lab specialist is told; the referring doctor is not.
      expect(
        (await as('doctor').get(`/orders/${id}`)).body.data.signerCheck,
      ).toBeUndefined();
      const expired = await rachel
        .post(`/orders/${id}/report/finalize`)
        .send({ attested: true, signature: sign, ...form });
      expect(expired.status).toBe(409);
      expect(expired.body.error.code).toBe('LICENCE_INVALID');
      expectOk(
        await as('owner').patch(`/users/${steinId}`).send({ licence: valid }),
      );
      // With a valid licence the next save has no warning.
      const cleared = await rachel
        .put(`/orders/${id}/report`)
        .send({ recommendation: '' });
      expectOk(cleared);
      expect(cleared.body.data.signerCheck).toBeUndefined();

      // The form's required fields still apply.
      expect(
        (
          await rachel
            .post(`/orders/${id}/report/finalize`)
            .send({ attested: true, signature: sign })
        ).status,
      ).toBe(400);
      // The old form has no field for Calorics, so it takes a finding of its own.
      const noFinding = await rachel
        .post(`/orders/${id}/report/finalize`)
        .send({ attested: true, signature: sign, ...form });
      expect(noFinding.status).toBe(400);
      expect(noFinding.body.message).toContain('Calorics');
      const findings = (order.tests as { id: string; status: string }[])
        .filter((t) => t.status === 'performed')
        .map((t) => ({ orderTestId: t.id, result: 'normal', impression: '' }));
      const fin = await rachel
        .post(`/orders/${id}/report/finalize`)
        .send({ attested: true, signature: sign, ...form, findings });
      expectOk(fin);
      const report = fin.body.data.report;
      expect(fin.body.data.status).toBe('result_finalized');
      expect(report.signature.signerName).toBe('Rachel Stein');
      expect(report.signature.signerRole).toBe('specialist');
      expect(report.signerLicence).toEqual(valid);

      const doc = (
        fin.body.data.documents as { id: string; kind: string }[]
      ).find((d) => d.kind === 'final_report')!;
      const pdf = await rachel
        .get(`/orders/${id}/documents/${doc.id}/download`)
        .buffer(true)
        .parse(((
          res: NodeJS.ReadableStream,
          cb: (e: Error | null, b: Buffer) => void,
        ) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        }) as never);
      const shown = [
        ...(pdf.body as Buffer)
          .toString('latin1')
          .matchAll(/\[([^\]]*)\]\s*TJ/g),
      ]
        .map((m) =>
          [...m[1].matchAll(/<([0-9a-f]+)>/gi)]
            .map((h) => Buffer.from(h[1], 'hex').toString('latin1'))
            .join(''),
        )
        .join(' ');
      for (const needle of [
        'LAB SPECIALIST',
        'Rachel Stein',
        'Audiologist, licence TX AUD-0000-',
        'No caloric asymmetry',
      ])
        expect(shown, needle).toContain(needle);
      expect(shown).not.toContain('From the request');

      // A signed report never changes, and it cannot be sent back any more.
      expect(
        (
          await rachel
            .put(`/orders/${id}/report`)
            .send({ recommendation: 'Changed' })
        ).status,
      ).toBe(409);
      expect(
        (
          await rachel
            .post(`/orders/${id}/report/send-back`)
            .send({ orderTestIds: [cal], reason: 'Too late to change.' })
        ).status,
      ).toBe(409);
    });

    it('lets the referring doctor add their own diagnosis beside the signed report, and nobody outside', async () => {
      const before = (await as('doctor').get(`/orders/${id}`)).body.data;
      const added = await as('doctor')
        .post(`/orders/${id}/report/diagnoses`)
        .send({ text: 'Peripheral vestibular hypofunction is unlikely.' });
      expect(added.status).toBe(201);
      const report = added.body.data.report;
      expect(report.clinicianDiagnoses).toHaveLength(1);
      expect(report.clinicianDiagnoses[0]).toMatchObject({
        text: 'Peripheral vestibular hypofunction is unlikely.',
        authorName: 'Maya Patel',
      });
      // The signed report and its PDF are untouched.
      expect(report.signature).toEqual(before.report.signature);
      expect(report.findings).toEqual(before.report.findings);
      expect(added.body.data.documents).toEqual(before.documents);

      expect(
        (
          await as('doctor')
            .post(`/orders/${id}/report/diagnoses`)
            .send({ text: '' })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('clinic')
            .post(`/orders/${id}/report/diagnoses`)
            .send({ text: 'Not mine to add.' })
        ).status,
      ).toBe(403);
      // A report the doctor signed takes no extra diagnosis.
      expect(
        (
          await as('doctor')
            .post(`/orders/${S('DG-24071')}/report/diagnoses`)
            .send({ text: 'Later thought.' })
        ).status,
      ).toBe(409);
      // Out of scope: another practice's doctor (who may diagnose) gets 404 on every new route, and
      // so does another company's owner reading the order. That owner holds neither report
      // permission, so the permission check answers 403 before the record is looked up.
      const outsider = call(
        (await login('ebrandt@hillcountry-ear.example', 'Changed-Password-42'))
          .body.data.accessToken as string,
      );
      expect(
        (
          await outsider
            .post(`/orders/${id}/report/diagnoses`)
            .send({ text: 'Not my patient.' })
        ).status,
      ).toBe(404);
      expect((await outsider.get(`/orders/${id}`)).status).toBe(404);
      const other = call(await token(SECOND_COMPANY_USERS.owner));
      expect((await other.get(`/orders/${id}`)).status).toBe(404);
      for (const path of ['diagnoses', 'send-back'])
        expect(
          (
            await other
              .post(`/orders/${id}/report/${path}`)
              .send({ text: 'x x', reason: 'x x x x x', orderTestIds: [] })
          ).status,
        ).toBe(403);
    });
  });

  describe('closed modules (D4)', () => {
    it('billing, intake, messages, tasks, notifications and the dashboard answer 404 until they are kept apart by company', async () => {
      for (const path of [
        '/invoices',
        '/intake',
        '/threads',
        '/tasks',
        '/notifications',
        '/dashboard/summary',
        '/courses',
      ]) {
        expect((await as('ops').get(path)).status, path).toBe(404);
        expect((await as('owner').get(path)).status, path).toBe(404);
      }
      expect(
        (
          await as('ops')
            .post('/invoices')
            .send({ practiceId: S('pr_lakeside') })
        ).status,
      ).toBe(404);
    });
  });

  describe('company boundary (SA3, SA4)', () => {
    const second = (who: keyof typeof SECOND_COMPANY_USERS) =>
      login(SECOND_COMPANY_USERS[who]);
    const setStatus = (status: 'active' | 'suspended') =>
      app
        .get(DataSource)
        .getRepository(CompanyEntity)
        .update(S('co_second'), { status });

    beforeAll(async () => {
      tokens.nbOps = (await second('ops')).body.data.accessToken;
      tokens.nbClinic = (await second('clinic')).body.data.accessToken;
      tokens.nbOwner = (await second('owner')).body.data.accessToken;
    });

    it("another company's users see none of this company's orders, and each one is not found", async () => {
      const list = await as('nbOps').get('/orders?limit=100');
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([]);
      expect((await as('nbOps').get(`/orders/${S('DG-24117')}`)).status).toBe(
        404,
      );
      expect(
        (await as('nbClinic').get(`/orders/${S('DG-24117')}`)).status,
      ).toBe(404);
      expect(
        (await as('ops').get('/orders?limit=100')).body.data.length,
      ).toBeGreaterThan(0);
    });

    it("another company's users cannot open this company's patients or practices", async () => {
      expect((await as('nbOps').get(`/patients/${S('p_reyes')}`)).status).toBe(
        404,
      );
      expect(
        (await as('nbOps').get(`/practices/${S('pr_lakeside')}`)).status,
      ).toBe(404);
      expect(
        (
          await as('nbOps')
            .patch(`/practices/${S('pr_lakeside')}`)
            .send({ phone: '(512) 555-0000' })
        ).status,
      ).toBe(404);
      expect(
        (await as('ops').get(`/practices/${S('pr_nb_riverside')}`)).status,
      ).toBe(404);
    });

    it('a clinic changes its own practice and opens its own documents; nobody outside can', async () => {
      const own = `/practices/${S('pr_lakeside')}`;
      const saved = await as('clinic')
        .patch(own)
        .send({ website: 'https://lakeside.example', taxId: null });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(saved.body.data.website).toBe('https://lakeside.example');
      expect(saved.body.data.taxId).toBeUndefined();
      // Status and billing stay with the company.
      expect(
        (await as('clinic').patch(own).send({ status: 'inactive' })).status,
      ).toBe(403);

      const up = await as('clinic')
        .post(`${own}/documents`)
        .field('kind', 'referral')
        .attach('file', PDF, {
          filename: 'agreement.pdf',
          contentType: 'application/pdf',
        });
      expect(up.status, JSON.stringify(up.body)).toBe(201);
      const doc = (
        up.body.data.documents as { id: string; fileName: string }[]
      ).find((d) => d.fileName === 'agreement.pdf')!;
      const path = `${own}/documents/${doc.id}/download`;
      const file = await as('clinic').get(path);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toContain('application/pdf');
      expect(file.headers['content-disposition']).toContain('agreement.pdf');

      expect((await as('nbOps').get(path)).status).toBe(404);
      expect(
        (
          await as('ops').get(
            `/practices/${S('pr_hillcountry')}/documents/${doc.id}/download`,
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await as('clinic').get(
            `/practices/${S('pr_hillcountry')}/documents/${doc.id}/download`,
          )
        ).status,
      ).toBe(404);
      expect((await as('doctor').get(path)).status).toBe(403);
    });

    it('a Super Admin sees no company records (D2, U3)', async () => {
      // The platform role holds no order or patient permission, so these are refused outright.
      expect((await as('super').get('/orders?limit=100')).status).toBe(403);
      expect((await as('super').get(`/orders/${S('DG-24117')}`)).status).toBe(
        403,
      );
      expect((await as('super').get(`/patients/${S('p_reyes')}`)).status).toBe(
        403,
      );
    });

    it("orders are made only from the caller's own company records (SA4)", async () => {
      const own = {
        practiceLocationId: S('pl_nb_riverside'),
        referringProviderId: S('rp_nb_cho'),
        patientId: S('p_nb_quinn'),
        diagoneLocationId: S('dl_nb_tulsa'),
        testIds: [S('cal')],
      };
      const draft = await as('nbClinic').post('/orders').send(own);
      expectOk(draft);
      expect(draft.body.data.practiceId).toBe(S('pr_nb_riverside'));
      // The other company's own users see it; this company's do not.
      expect(
        (await as('nbOps').get(`/orders/${draft.body.data.id}`)).status,
      ).toBe(200);
      expect(
        (await as('ops').get(`/orders/${draft.body.data.id}`)).status,
      ).toBe(404);
      // Another company's patient, location or practice is refused.
      expect(
        (
          await as('nbClinic')
            .post('/orders')
            .send({ ...own, patientId: S('p_reyes') })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('nbClinic')
            .post('/orders')
            .send({ ...own, diagoneLocationId: S('dl_austin_s') })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('nbOps')
            .post('/orders')
            .send({
              ...own,
              practiceId: S('pr_lakeside'),
              practiceLocationId: S('pl_lakeside_austin'),
              referringProviderId: S('rp_patel'),
              patientId: S('p_reyes'),
            })
        ).status,
      ).toBe(404);
      expect(
        (
          await as('nbClinic')
            .patch(`/orders/${draft.body.data.id}`)
            .send({
              diagoneLocationId: S('dl_austin_s'),
              version: draft.body.data.version,
            })
        ).status,
      ).toBe(400);
    });

    it('the database refuses bad data and keeps numbers per company (H1, H2, H6, H7, D10)', async () => {
      const ds = app.get(DataSource);
      // Each statement runs in its own transaction and is rolled back, so later tests see the seed.
      const attempt = async (sql: string, params: unknown[] = []) => {
        const q = ds.createQueryRunner();
        await q.startTransaction();
        try {
          await q.query(sql, params);
        } finally {
          await q.rollbackTransaction();
          await q.release();
        }
      };
      const code = (sql: string, params: unknown[] = []) =>
        attempt(sql, params).then(
          () => 'ok',
          (e: { driverError?: { code?: string } }) => e.driverError?.code,
        );
      const order = S('DG-24117');
      // A status the code does not know (H2).
      expect(
        await code(
          `UPDATE patient_order SET status = 'cancled' WHERE id = $1`,
          [order],
        ),
      ).toBe('23514');
      // An order cannot point at another company's patient or location (H7), or at nothing (H1).
      expect(
        await code(`UPDATE patient_order SET patient_id = $2 WHERE id = $1`, [
          order,
          S('p_nb_quinn'),
        ]),
      ).toBe('23503');
      expect(
        await code(
          `UPDATE patient_order SET diagone_location_id = $2 WHERE id = $1`,
          [order, S('dl_nb_tulsa')],
        ),
      ).toBe('23503');
      expect(
        await code(`UPDATE order_test SET test_id = $1 WHERE order_id = $2`, [
          S('no_such_test'),
          order,
        ]),
      ).toBe('23503');
      // Order numbers and MRNs are unique within a company only (H6, D10).
      expect(
        await code(
          `UPDATE patient_order SET order_number = 'DG-24117' WHERE id = $1`,
          [S('DG-24052')],
        ),
      ).toBe('23505');
      const nbOrder = (
        await ds.query(
          `SELECT id FROM patient_order WHERE company_id = $1 LIMIT 1`,
          [S('co_second')],
        )
      )[0].id;
      expect(
        await code(
          `UPDATE patient_order SET order_number = 'DG-24117' WHERE id = $1`,
          [nbOrder],
        ),
      ).toBe('ok');
      expect(
        await code(
          `UPDATE patient SET mrn = (SELECT mrn FROM patient WHERE id = $2) WHERE id = $1`,
          [S('p_nb_quinn'), S('p_reyes')],
        ),
      ).toBe('ok');
      // An id that is not a UUID names nothing: 404, not a server error.
      expect((await as('ops').get('/orders/DG-24117')).status).toBe(404);
    });

    it('patient search and patient creation stay inside the company (SA4)', async () => {
      const found = await as('nbOps').get('/patients?q=Reyes');
      expect(found.status).toBe(200);
      expect(found.body.data).toEqual([]);
      expect(
        (await as('nbOps').get('/patients?limit=100')).body.data.map(
          (p: { id: string }) => p.id,
        ),
      ).toEqual([S('p_nb_quinn')]);
      const patient = {
        firstName: 'Test',
        lastName: 'Person',
        dob: '1980-01-01',
        sex: 'F',
        phone: '(918) 555-0199',
        email: 'test.person@mail.example',
        language: 'English',
        address: {
          line1: '1 Main St',
          city: 'Tulsa',
          state: 'OK',
          zip: '74103',
        },
      };
      expect(
        (
          await as('nbOps')
            .post('/patients')
            .send({ ...patient, practiceId: S('pr_lakeside') })
        ).status,
      ).toBe(404);
      expectOk(
        await as('nbOps')
          .post('/patients')
          .send({ ...patient, practiceId: S('pr_nb_riverside') }),
      );
    });

    it("scheduling counts only the company's own locations and technicians (SA4)", async () => {
      const own = await as('nbOps').get(
        `/scheduling/availability?locationId=${S('dl_nb_tulsa')}&testIds=${S('cal')}&days=3`,
      );
      expect(own.status).toBe(200);
      expect(
        (
          await as('nbOps').get(
            `/scheduling/availability?locationId=${S('dl_austin_s')}&testIds=${S('cal')}&days=3`,
          )
        ).status,
      ).toBe(404);
      const sugg = await as('nbClinic').get(
        `/scheduling/suggestions?practiceLocationId=${S('pl_nb_riverside')}`,
      );
      expect(sugg.status).toBe(200);
      expect(
        (sugg.body.data.items as { location: { id: string } }[]).map(
          (i) => i.location.id,
        ),
      ).toEqual([S('dl_nb_tulsa')]);
      expect(
        (
          await as('nbClinic').get(
            `/scheduling/suggestions?practiceLocationId=${S('pl_lakeside_austin')}`,
          )
        ).status,
      ).toBe(404);
      const from = new Date().toISOString().slice(0, 10);
      const to = new Date(Date.now() + 60 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const cal = await as('nbOps').get(
        `/scheduling/calendar?from=2026-01-01&to=${to}`,
      );
      expect(cal.status).toBe(200);
      expect(cal.body.data).toEqual([]);
      expect(
        (await as('ops').get(`/scheduling/calendar?from=${from}&to=${to}`)).body
          .data.length,
      ).toBeGreaterThan(0);
      expect(
        (
          await as('nbOps').get(
            `/scheduling/capacity?from=${from}&to=${from}&locationId=${S('dl_austin_s')}`,
          )
        ).status,
      ).toBe(404);
      const nbCap = (
        await as('nbOps').get(`/scheduling/capacity?from=${from}&to=${to}`)
      ).body.data as { locations: { locationId: string }[] }[];
      expect(
        new Set(nbCap.flatMap((d) => d.locations.map((l) => l.locationId))),
      ).toEqual(new Set([S('dl_nb_tulsa')]));
      expect((await as('nbOps').get('/slot-configs')).body.data).toEqual([]);
      expect(
        (
          await as('nbOps')
            .post('/slot-configs')
            .send({
              locationId: S('dl_austin_s'),
              occurrence: 'Daily',
              startDate: from,
              endDate: from,
              windows: ['w1'],
            })
        ).status,
      ).toBe(404);
    });

    it("another company cannot list technicians for, confirm or move this company's orders (SA4)", async () => {
      expect(
        (await as('nbOps').get(`/orders/${S('DG-24117')}/eligible-technicians`))
          .status,
      ).toBe(404);
      expect(
        (
          await as('nbOps')
            .post(`/orders/${S('DG-24117')}/confirm`)
            .send({ technicianId: S('t_nb_ada') })
        ).status,
      ).toBe(404);
      expect(
        (
          await as('nbOps')
            .post(`/orders/${S('DG-24117')}/move`)
            .send({ date: '2027-02-01', windowId: 'w1' })
        ).status,
      ).toBe(404);
    });

    it("reference data, practices and providers list only the company's own (SA5)", async () => {
      const ref = (await as('nbOps').get('/reference')).body.data;
      expect(ref.diagoneLocations.map((l: { id: string }) => l.id)).toEqual([
        S('dl_nb_tulsa'),
      ]);
      expect(
        ref.technicians.every((t: { id: string }) =>
          [S('t_nb_ada'), S('t_nb_ben')].includes(t.id),
        ),
      ).toBe(true);
      expect(ref.testCatalog.length).toBeGreaterThan(0); // the catalog is shared
      expect(
        (await as('nbOps').get('/practices?limit=100')).body.data.map(
          (p: { id: string }) => p.id,
        ),
      ).toEqual([S('pr_nb_riverside')]);
      expect(
        (await as('nbOps').get('/providers?limit=100')).body.data.map(
          (p: { id: string }) => p.id,
        ),
      ).toEqual([S('rp_nb_cho')]);
      expect(
        (await as('ops').get('/practices?limit=100')).body.data.map(
          (p: { id: string }) => p.id,
        ),
      ).not.toContain(S('pr_nb_riverside'));
    });

    it("another company cannot change this company's technicians or practices (SA5)", async () => {
      expect(
        (
          await as('nbOps')
            .put(`/technicians/${S('t_jordan')}/skills`)
            .send({ skills: [S('cal')] })
        ).status,
      ).toBe(404);
      expect(
        (
          await as('nbOps')
            .post(`/technicians/${S('t_jordan')}/leave`)
            .send({ date: '2027-03-01', reason: 'x' })
        ).status,
      ).toBe(404);
      expect(
        (
          await as('nbOps').delete(
            `/technicians/${S('t_jordan')}/leave/2027-03-01`,
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await as('nbOps')
            .post(`/practices/${S('pr_lakeside')}/bundles`)
            .send({
              name: 'Nope',
              whenCpts: ['92517', '92518'],
              billAsCpt: '92519',
              price: 100,
            })
        ).status,
      ).toBe(404);
      expectOk(
        await as('nbOps')
          .put(`/technicians/${S('t_nb_ben')}/skills`)
          .send({ skills: [S('cal'), S('tymp')] }),
      );
    });

    it('only a Super Admin changes the shared catalog (SA5)', async () => {
      const test = {
        code: 'SA5',
        name: 'Probe',
        cpt: '92599',
        description: 'x',
        testingPrompt: 'x',
      };
      expect((await as('nbOwner').post('/tests').send(test)).status).toBe(404);
      expect(
        (await as('ops').put('/settings/holidays').send({ value: [] })).status,
      ).toBe(404);
      expect(
        (await as('nbOwner').patch('/tests/cal').send({ name: 'Renamed' }))
          .status,
      ).toBe(404);
      expect((await as('super').post('/tests').send(test)).status).toBe(201);
    });

    it('users and audit stay inside the company (SA5)', async () => {
      const users = (await as('nbOwner').get('/users?limit=100')).body.data.map(
        (u: { id: string }) => u.id,
      );
      expect(users.length).toBeGreaterThan(0);
      const own = [
        'us_nb_owner',
        'us_nb_ops',
        'us_nb_clinic',
        'us_nb_tech',
      ].map(S);
      expect(users.every((id: string) => own.includes(id))).toBe(true);
      expect(
        (await as('ops').get('/users?limit=100')).body.data.map(
          (u: { id: string }) => u.id,
        ),
      ).not.toContain(S('us_nb_owner'));
      expect(
        (await as('super').get('/users?limit=100')).body.data.map(
          (u: { id: string }) => u.id,
        ),
      ).toEqual([S('us_super')]);
      expect((await as('nbOwner').get(`/users/${S('us_luis')}`)).status).toBe(
        404,
      );
      expect(
        (
          await as('nbOwner')
            .patch(`/users/${S('us_luis')}`)
            .send({ firstName: 'X' })
        ).status,
      ).toBe(404);
      expect(
        (await as('nbOwner').post(`/users/${S('us_luis')}/resend-invitation`))
          .status,
      ).toBe(404);
      // User groups and the role matrix are gone (U4, U5).
      for (const path of ['/user-groups', '/role-matrix'])
        expect((await as('nbOwner').get(path)).status).toBe(404);
      // Another company's location is refused, by the API and by the database's company-aware key.
      expect(
        (
          await as('nbOwner')
            .post('/users')
            .send({
              firstName: 'Gi',
              lastName: 'Ro',
              email: 'gi.ro@northwind-balance.example',
              roleKey: 'operations',
              locationIds: [S('dl_austin_s')],
            })
        ).status,
      ).toBe(400);
      await expect(
        app
          .get(DataSource)
          .query(
            `INSERT INTO user_location (user_id, location_id, company_id) VALUES ($1, $2, $3)`,
            [S('us_nb_ops'), S('dl_austin_s'), S('co_second')],
          ),
      ).rejects.toMatchObject({ driverError: { code: '23503' } });
      const audit = (await as('nbOwner').get('/audit?limit=200')).body.data.map(
        (e: { entityId: string }) => e.entityId,
      );
      expect(audit).not.toContain(S('DG-24117'));
      expect(
        (await as('ops').get('/audit?limit=200')).body.data.length,
      ).toBeGreaterThan(0);
    });

    it('a suspended company cannot sign in, and its tokens stop working', async () => {
      const before = await second('ops');
      expect(before.status).toBe(200);
      await setStatus('suspended');
      try {
        const refused = await second('ops');
        expect(refused.status).toBe(403);
        expect(refused.body.error.code).toBe('COMPANY_SUSPENDED');
        expect(
          (
            await second('ops').then(() =>
              login(SECOND_COMPANY_USERS.ops, 'wrong-password-1'),
            )
          ).body.error.code,
        ).toBe('INVALID_CREDENTIALS');
        expect(
          (
            await http
              .get(`${API}/auth/me`)
              .set('Authorization', `Bearer ${before.body.data.accessToken}`)
          ).status,
        ).toBe(401);
        expect(
          (
            await http
              .post(`${API}/auth/refresh`)
              .send({ refreshToken: before.body.data.refreshToken })
          ).status,
        ).toBe(401);
        // Other companies are not affected.
        expect((await as('ops').get('/auth/me')).status).toBe(200);
      } finally {
        await setStatus('active');
      }
      expect((await second('ops')).status).toBe(200);
    });
  });

  describe('companies (SA6 to SA9)', () => {
    const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
    const make = (name: string, email: string) =>
      as('super')
        .post('/admin/companies')
        .send({
          name,
          owner: { firstName: 'Avery', lastName: 'Stone', email },
        });

    it('every /admin route answers 404 to anyone but a Super Admin (SA6)', async () => {
      for (const who of ['ops', 'owner', 'clinic', 'nbOwner']) {
        expect((await as(who).get('/admin/overview')).status).toBe(404);
        expect((await as(who).get('/admin/companies')).status).toBe(404);
        expect(
          (await as(who).get(`/admin/companies/${S('co_default')}`)).status,
        ).toBe(404);
        expect(
          (
            await as(who)
              .post('/admin/companies')
              .send({
                name: 'Sneaky',
                owner: {
                  firstName: 'A',
                  lastName: 'B',
                  email: 'sneaky@example.com',
                },
              })
          ).status,
        ).toBe(404);
        expect(
          (
            await as(who)
              .patch(`/admin/companies/${S('co_second')}`)
              .send({ status: 'suspended', version: 1 })
          ).status,
        ).toBe(404);
        expect(
          (
            await as(who).post(
              `/admin/companies/${S('co_second')}/owner/invitation`,
            )
          ).status,
        ).toBe(404);
        expect(
          (await as(who).get(`/admin/companies/${S('co_default')}/logo`))
            .status,
        ).toBe(404);
        expect(
          (
            await as(who)
              .put(`/admin/companies/${S('co_second')}/logo`)
              .attach('file', LOGO_PNG, {
                filename: 'logo.png',
                contentType: 'image/png',
              })
          ).status,
        ).toBe(404);
        expect(
          (await as(who).delete(`/admin/companies/${S('co_second')}/logo`))
            .status,
        ).toBe(404);
      }
      expect((await http.get(`${API}/admin/companies`)).status).toBe(401);
      expect(
        (await as('super').get(`/admin/companies/${S('co_missing')}`)).status,
      ).toBe(404);
    });

    it('creates a company with its roles and owner, and the owner signs in from the link to an empty company (SA7, SA9)', async () => {
      const r = await make(
        'Harbor Vestibular',
        'avery@harbor-vestibular.example',
      );
      expect(r.status).toBe(201);
      expect(r.headers['cache-control']).toBe('no-store');
      const { company, invitation } = r.body.data;
      expect(invitation.delivered).toBe(false);
      expect(invitation.link).toMatch(/\/reset-password\?token=.+&invite=1$/);
      expect(company).toMatchObject({
        name: 'Harbor Vestibular',
        status: 'active',
        userCount: 1,
        owner: {
          email: 'avery@harbor-vestibular.example',
          invitation: 'pending',
        },
      });
      expect(r.body.message).toMatch(/No email was sent/);

      // The link is never stored or audited.
      const audit = await app
        .get(DataSource)
        .getRepository(AuditEventEntity)
        .find({ where: { entityId: company.id } });
      expect(audit.map((e) => e.action).sort()).toEqual([
        'Company created',
        'Owner invited',
      ]);
      expect(
        audit.every(
          (e) =>
            e.companyId === null &&
            !e.detail.includes(tokenOf(invitation.link)) &&
            !/Avery|Stone|Harbor/.test(e.detail),
        ),
      ).toBe(true);

      expectOk(
        await http.post(`${API}/auth/reset-password`).send({
          token: tokenOf(invitation.link),
          newPassword: 'Harbor-Owner-42',
        }),
      );
      const signedIn = await login(
        'avery@harbor-vestibular.example',
        'Harbor-Owner-42',
      );
      expect(signedIn.status).toBe(200);
      tokens.harbor = signedIn.body.data.accessToken;
      expect((await as('harbor').get('/auth/me')).body.data.company).toEqual({
        id: company.id,
        name: 'Harbor Vestibular',
      });
      const roles = (await as('harbor').get('/roles')).body.data.map(
        (x: { key: string }) => x.key,
      );
      expect(roles).toEqual(
        expect.arrayContaining([
          'company_owner',
          'operations',
          'clinic',
          'technician',
        ]),
      );
      expect(roles).not.toContain('superadmin');
      expect(
        (await as('harbor').get('/users?limit=100')).body.data.map(
          (u: { email: string }) => u.email,
        ),
      ).toEqual(['avery@harbor-vestibular.example']);
      expect((await as('harbor').get('/orders?limit=100')).body.data).toEqual(
        [],
      );
      expect(
        (await as('harbor').get('/practices?limit=100')).body.data,
      ).toEqual([]);
      expect(
        (await as('harbor').get('/reference')).body.data.diagoneLocations,
      ).toEqual([]);

      const detail = (await as('super').get(`/admin/companies/${company.id}`))
        .body.data;
      expect(detail.owner.invitation).toBe('accepted');
      const again = await as('super').post(
        `/admin/companies/${company.id}/owner/invitation`,
      );
      expect(again.status).toBe(409);
    });

    it('refuses a taken company name or email, and a bad request (SA7)', async () => {
      expect(
        (await make('harbor VESTIBULAR ', 'someone.else@example.com')).body
          .error.code,
      ).toBe('CONFLICT_UNIQUE');
      expect(
        (await make('Brand New Co', 'PRIYA.Natarajan@diagone.example')).status,
      ).toBe(409);
      expect(
        (await as('super').get('/admin/companies?q=Brand')).body.data,
      ).toEqual([]);
      expect(
        (await as('super').post('/admin/companies').send({ name: 'No Owner' }))
          .status,
      ).toBe(400);
      expect(
        (
          await as('super')
            .post('/admin/companies')
            .send({
              name: 'Bad Email',
              owner: { firstName: 'A', lastName: 'B', email: 'nope' },
            })
        ).status,
      ).toBe(400);
    });

    it('a new owner link ends the earlier one, and an expired link is refused (SA8)', async () => {
      const first = (await make('Summit Balance', 'jo@summit-balance.example'))
        .body.data;
      const second = await as('super').post(
        `/admin/companies/${first.company.id}/owner/invitation`,
      );
      expect(second.status).toBe(200);
      expect(second.headers['cache-control']).toBe('no-store');
      const old = await http.post(`${API}/auth/reset-password`).send({
        token: tokenOf(first.invitation.link),
        newPassword: 'Summit-Owner-42',
      });
      expect(old.body.error.code).toBe('LINK_INVALID');
      const third = (
        await as('super').post(
          `/admin/companies/${first.company.id}/owner/invitation`,
        )
      ).body.data;
      await app
        .get(DataSource)
        .getRepository(AuthTokenEntity)
        .update(
          {
            tokenHash: createHash('sha256')
              .update(tokenOf(third.link))
              .digest('hex'),
          },
          { expiresAt: new Date(Date.now() - 1000) },
        );
      expect(
        (await as('super').get(`/admin/companies/${first.company.id}`)).body
          .data.owner.invitation,
      ).toBe('expired');
      expect(
        (
          await http.post(`${API}/auth/reset-password`).send({
            token: tokenOf(third.link),
            newPassword: 'Summit-Owner-42',
          })
        ).body.error.code,
      ).toBe('LINK_INVALID');
      expect(
        (
          await as('super').get('/admin/companies?invitation=expired')
        ).body.data.map((c: { id: string }) => c.id),
      ).toContain(first.company.id);
    });

    it("suspending ends the company's sessions and blocks sign-in; reactivating restores it (SA6)", async () => {
      const id = (await as('super').get('/admin/companies?q=Harbor')).body
        .data[0].id;
      const { version } = (await as('super').get(`/admin/companies/${id}`)).body
        .data;
      expect(
        (
          await as('super')
            .patch(`/admin/companies/${id}`)
            .send({ status: 'suspended', version: version + 5 })
        ).body.error.code,
      ).toBe('VERSION_CONFLICT');
      expect(
        (
          await as('super')
            .patch(`/admin/companies/${id}`)
            .send({ name: 'Northwind Balance', version })
        ).status,
      ).toBe(409);
      const suspended = await as('super')
        .patch(`/admin/companies/${id}`)
        .send({ status: 'suspended', version });
      expect(suspended.status).toBe(200);
      expect(suspended.body.data.status).toBe('suspended');
      expect((await as('harbor').get('/auth/me')).status).toBe(401);
      expect(
        (await login('avery@harbor-vestibular.example', 'Harbor-Owner-42')).body
          .error.code,
      ).toBe('COMPANY_SUSPENDED');
      expect(
        (
          await as('super').get('/admin/companies?status=suspended')
        ).body.data.map((c: { id: string }) => c.id),
      ).toEqual([id]);
      const back = await as('super').patch(`/admin/companies/${id}`).send({
        status: 'active',
        name: 'Harbor Vestibular Group',
        version: suspended.body.data.version,
      });
      expect(back.body.data).toMatchObject({
        status: 'active',
        name: 'Harbor Vestibular Group',
      });
      expect(
        (await login('avery@harbor-vestibular.example', 'Harbor-Owner-42'))
          .status,
      ).toBe(200);
      const actions = (
        await app
          .get(DataSource)
          .getRepository(AuditEventEntity)
          .find({ where: { entityId: id } })
      ).map((e) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'Company suspended',
          'Company reactivated',
          'Company renamed',
        ]),
      );
    });

    it('sets the report letterhead: contact details and a logo checked by content (P3, SA6)', async () => {
      const bin = (
        res: { on: (e: string, f: (c?: Buffer) => void) => void },
        cb: (e: Error | null, b: Buffer) => void,
      ) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c!));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      };
      const id = S('co_second');
      const before = (await as('super').get(`/admin/companies/${id}`)).body
        .data;
      expect(before).toMatchObject({ hasLogo: false });
      expect(
        (
          await as('super')
            .patch(`/admin/companies/${id}`)
            .send({ email: 'not-an-email', version: before.version })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('super')
            .patch(`/admin/companies/${id}`)
            .send({ phone: 'call me', version: before.version })
        ).status,
      ).toBe(400);
      const saved = await as('super').patch(`/admin/companies/${id}`).send({
        phone: '(405) 555-0199',
        fax: '(405) 555-0198',
        email: 'Front@Northwind-Balance.example',
        website: 'www.northwind-balance.example',
        version: before.version,
      });
      expect(saved.status).toBe(200);
      expect(saved.body.data).toMatchObject({
        phone: '(405) 555-0199',
        fax: '(405) 555-0198',
        email: 'front@northwind-balance.example',
        website: 'www.northwind-balance.example',
      });
      // An empty string clears a field.
      const cleared = await as('super')
        .patch(`/admin/companies/${id}`)
        .send({ fax: '', version: saved.body.data.version });
      expect(cleared.body.data.fax).toBe('');

      // The logo is checked by content, not by name.
      const fake = await as('super')
        .put(`/admin/companies/${id}/logo`)
        .attach('file', PDF, {
          filename: 'logo.png',
          contentType: 'image/png',
        });
      expect(fake.status).toBe(415);
      expect(
        (
          await as('super')
            .put(`/admin/companies/${S('co_missing')}/logo`)
            .attach('file', LOGO_PNG, {
              filename: 'logo.png',
              contentType: 'image/png',
            })
        ).status,
      ).toBe(404);
      const up = await as('super')
        .put(`/admin/companies/${id}/logo`)
        .attach('file', LOGO_PNG, {
          filename: 'logo.png',
          contentType: 'image/png',
        });
      expect(up.status).toBe(200);
      expect(up.body.data.hasLogo).toBe(true);
      const img = await as('super')
        .get(`/admin/companies/${id}/logo`)
        .buffer(true)
        .parse(bin as never);
      expect(img.status).toBe(200);
      expect(img.headers['content-type']).toContain('image/png');
      expect((img.body as Buffer).equals(LOGO_PNG)).toBe(true);
      const removed = await as('super').delete(`/admin/companies/${id}/logo`);
      expect(removed.body.data.hasLogo).toBe(false);
      expect(
        (await as('super').get(`/admin/companies/${id}/logo`)).status,
      ).toBe(404);

      // Audit text names the fields, never their values.
      const events = await app
        .get(DataSource)
        .getRepository(AuditEventEntity)
        .find({ where: { entityId: id } });
      const actions = events.map((e) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'Company letterhead updated',
          'Company logo updated',
          'Company logo removed',
        ]),
      );
      expect(JSON.stringify(events)).not.toMatch(
        /555-0199|northwind-balance\.example/,
      );
    });

    it("a company's owner edits its own logo and contact details, and nothing else (SA13)", async () => {
      const bin = (
        res: { on: (e: string, f: (c?: Buffer) => void) => void },
        cb: (e: Error | null, b: Buffer) => void,
      ) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c!));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      };
      const mine = await as('owner').get('/company');
      expectOk(mine);
      expect(mine.body.data).toMatchObject({ id: S('co_default') });
      // A profile, not the Super Admin's record: no owner or user count.
      expect(Object.keys(mine.body.data).sort()).toEqual(
        [
          'email',
          'fax',
          'hasLogo',
          'id',
          'name',
          'phone',
          'version',
          'website',
        ].sort(),
      );
      const before = mine.body.data;

      // Only the owner holds the permission; a Super Admin has no company.
      for (const who of ['ops', 'clinic', 'doctor', 'tech', 'super']) {
        expect((await as(who).get('/company')).status, who).toBe(403);
        expect(
          (
            await as(who)
              .patch('/company')
              .send({ phone: '(512) 555-0111', version: before.version })
          ).status,
          who,
        ).toBe(403);
        expect(
          (
            await as(who).put('/company/logo').attach('file', LOGO_PNG, {
              filename: 'logo.png',
              contentType: 'image/png',
            })
          ).status,
          who,
        ).toBe(403);
        expect((await as(who).delete('/company/logo')).status, who).toBe(403);
        expect((await as(who).get('/company/logo')).status, who).toBe(403);
      }

      // The name and the status stay a Super Admin's (SA6); a stale version is refused.
      for (const extra of [{ name: 'Renamed' }, { status: 'suspended' }]) {
        expect(
          (
            await as('owner')
              .patch('/company')
              .send({ ...extra, version: before.version })
          ).status,
        ).toBe(400);
      }
      expect(
        (
          await as('owner')
            .patch('/company')
            .send({ phone: 'call me', version: before.version })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('owner')
            .patch('/company')
            .send({ phone: '(512) 555-0111', version: before.version - 1 })
        ).status,
      ).toBe(409);

      const saved = await as('owner')
        .patch('/company')
        .send({ phone: '(512) 555-0111', version: before.version });
      expectOk(saved);
      expect(saved.body.data).toMatchObject({
        phone: '(512) 555-0111',
        name: before.name,
      });
      // The Super Admin sees the same change.
      expect(
        (await as('super').get(`/admin/companies/${S('co_default')}`)).body.data
          .phone,
      ).toBe('(512) 555-0111');

      // Logo: checked by content, then set, read back and removed.
      expect(
        (
          await as('owner').put('/company/logo').attach('file', PDF, {
            filename: 'logo.png',
            contentType: 'image/png',
          })
        ).status,
      ).toBe(415);
      const up = await as('owner')
        .put('/company/logo')
        .attach('file', LOGO_PNG, {
          filename: 'logo.png',
          contentType: 'image/png',
        });
      expectOk(up);
      expect(up.body.data.hasLogo).toBe(true);
      const img = await as('owner')
        .get('/company/logo')
        .buffer(true)
        .parse(bin as never);
      expect(img.status).toBe(200);
      expect(img.headers['content-type']).toContain('image/png');
      expect((img.body as Buffer).equals(LOGO_PNG)).toBe(true);

      // Out of scope: another company's owner reaches only their own company, never this one.
      const theirs = await as('nbOwner').get('/company');
      expectOk(theirs);
      expect(theirs.body.data.id).toBe(S('co_second'));
      expect(theirs.body.data.hasLogo).toBe(false);
      expect((await as('nbOwner').get('/company/logo')).status).toBe(404);
      expectOk(
        await as('nbOwner')
          .patch('/company')
          .send({ phone: '(918) 555-0123', version: theirs.body.data.version }),
      );
      expect((await as('owner').get('/company')).body.data.phone).toBe(
        '(512) 555-0111',
      );

      const removed = await as('owner').delete('/company/logo');
      expectOk(removed);
      expect(removed.body.data.hasLogo).toBe(false);
      expect((await as('owner').get('/company/logo')).status).toBe(404);

      // Audit text names the fields, never their values. Put the phone back for later tests.
      const events = await app
        .get(DataSource)
        .getRepository(AuditEventEntity)
        .find({ where: { entityId: S('co_default') } });
      expect(events.map((e) => e.action)).toEqual(
        expect.arrayContaining([
          'Company letterhead updated',
          'Company logo updated',
          'Company logo removed',
        ]),
      );
      expect(JSON.stringify(events)).not.toMatch(/555-0111/);
      expectOk(
        await as('owner')
          .patch('/company')
          .send({ phone: before.phone, version: removed.body.data.version }),
      );
    });

    it('the dashboard shows counts and platform events, never patient data (SA6, D2)', async () => {
      const o = (await as('super').get('/admin/overview')).body.data;
      expect(o.companies.total).toBeGreaterThanOrEqual(4);
      expect(o.companies.active + o.companies.suspended).toBe(
        o.companies.total,
      );
      expect(o.ownerInvitationsPending).toBeGreaterThanOrEqual(0);
      expect(o.recentCompanies[0].name).toBe('Summit Balance');
      expect(o.activity.length).toBeGreaterThan(0);
      expect(JSON.stringify(o)).not.toMatch(
        new RegExp(`${S('p_reyes')}|${S('DG-24117')}|DG-24117|Reyes`),
      );
      const page = await as('super').get('/admin/companies?limit=2&offset=0');
      expect(page.body.data).toHaveLength(2);
      expect(page.body.meta.total).toBe(o.companies.total);
    });
  });

  describe('audit', () => {
    it('records PHI access', async () => {
      const r = await as('ops').get('/audit?category=phi_access&limit=50');
      expect(r.status).toBe(200);
      expect((r.body.data as unknown[]).length).toBeGreaterThan(0);
    });

    it('search finds the words the activity list shows, and the saved ones (N7)', async () => {
      const ds = app.get(DataSource);
      const { companyId } = await ds
        .getRepository(UserEntity)
        .findOneByOrFail({ email: 'owner@diagone.example' });
      const id = randomUUID();
      /** [saved by, action, detail, what a person reads on screen and searches for] */
      const cases: [string, string, string, string[]][] = [
        [
          'Auth',
          'Refresh token reuse',
          `Token family revoked for user ${id}.`,
          [
            'signed out for safety: an old sign-in',
            'Sign-in system',
            'token family',
          ],
        ],
        [
          'Hold sweeper',
          'Hold released',
          'No decision before the release time. The window was freed; pick a new one.',
          [
            'Reserved time released',
            'time is free again',
            'Automatic booking check',
            'Hold released',
          ],
        ],
        [
          'Delivery worker',
          'Fax delivered',
          'Final report sent.',
          ['Report delivery'],
        ],
        [
          'Zed Sample',
          'Impersonation started',
          `Acting as user ${id} (Zed Role).`,
          ['Signed in on behalf of', 'Role: Zed Role'],
        ],
        [
          'Zed Sample',
          'Access refused',
          'Zed was refused GET /api/v1/orders/:id: it needs order:view_all or order:view_assigned.',
          ["Zed tried to open something their role doesn't allow (orders)."],
        ],
        [
          'Zed Sample',
          'Access refused',
          'Zed was refused PATCH /api/v1/diagone-locations/:id: it needs a:b.',
          [
            "Zed tried to do something their role doesn't allow (diagone locations).",
          ],
        ],
        [
          'Zed Sample',
          'Access refused',
          'Zed was refused GET /api/v1/audit: it needs audit:view.',
          ['allow (activity log)'],
        ],
        [
          'Zed Sample',
          'Access refused',
          `Zed was refused order ${id}: outside their scope.`,
          ['not one of their orders'],
        ],
        [
          'Zed Sample',
          'Signing refused',
          'Zed was refused signing the report (LICENCE_EXPIRED): Expired.',
          ['signing the report: Expired'],
        ],
        [
          'Zed Sample',
          'Report e-signed',
          `Attestation recorded as the lab specialist's signature (sha256:${'f8'.repeat(32)}).`,
          ["Signature recorded as the lab specialist's."],
        ],
        [
          'Zed Sample',
          'Testing information signed',
          'Technician signature captured. Document v72 locked.',
          ['Version 72 signed and can no longer be changed.'],
        ],
        [
          'Zed Sample',
          'User updated',
          'User Zed changed: firstName, practiceId, roleId, locationIds. (impersonated by Sam)',
          ['first name, clinic, role, locations.', 'on their behalf'],
        ],
        [
          'Zed Sample',
          'Patient details updated',
          'Changed: dob, lastName.',
          ['date of birth, last name'],
        ],
        [
          'Zed Sample',
          'Practice updated',
          'Zed Clinic: taxId, billingAddress.',
          ['tax ID, billing address'],
        ],
        [
          'Zed Sample',
          'Test updated',
          `${id}: name, cpt`,
          ['Changed: name, CPT code'],
        ],
        [
          'Zed Sample',
          'Technician skills updated',
          `Zed: ${id}, ${id}`,
          ['Zed: 2 tests'],
        ],
        [
          'Zed Sample',
          'Role created',
          'Zed desk (zed_desk), scope practice, 5 permission(s).',
          ['Zed desk, sees their own clinic only, 5'],
        ],
        ['Zed Sample', 'Role deleted', 'Zed desk (zed_desk).', ['Zed desk.']],
      ];
      const find = async (who: string, q: string) =>
        (
          await as(who).get(`/audit?limit=200&q=${encodeURIComponent(q)}`)
        ).body.data.map((e: { id: string }) => e.id) as string[];
      for (const [actorName, action, detail, searches] of cases) {
        const row = randomUUID();
        await ds.getRepository(AuditEventEntity).insert({
          id: row,
          at: new Date(),
          companyId,
          actorName,
          actorRole: actorName === 'Zed Sample' ? 'Zed Role' : 'System',
          category: 'admin',
          action,
          detail,
        });
        for (const q of searches) {
          expect(await find('owner', q), q).toContain(row);
          // Another company never finds it.
          expect(await find('nbOwner', q), q).not.toContain(row);
        }
        // Words that are not in the entry do not find it.
        expect(await find('owner', 'no such words')).not.toContain(row);
        // The saved record is unchanged.
        expect(
          await ds.getRepository(AuditEventEntity).findOneByOrFail({ id: row }),
        ).toMatchObject({ actorName, action, detail });
      }
    });

    it('clinic users cannot read the audit log', async () => {
      expect((await as('clinic').get('/audit')).status).toBe(403);
    });
  });

  describe('refused attempts (Fix 2)', () => {
    type Ev = {
      action: string;
      actorName: string;
      actorRole: string;
      detail: string;
      at: string;
      entityId?: string;
      category: string;
    };
    const uuid =
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

    it('a Super Admin refused patient orders sees the attempt in the dashboard activity', async () => {
      // The API refuses the list, and the web app reports the screen it refused.
      expect((await as('super').get('/orders')).status).toBe(403);
      const screen = await as('super')
        .post('/audit/refusals')
        .send({ screen: 'Orders' });
      expect(screen.status).toBe(201);
      expect(screen.body.data).toEqual({ recorded: true });
      // Only a screen title is accepted: no free text, no record details.
      expect(
        (
          await as('super')
            .post('/audit/refusals')
            .send({ screen: '<b>Linda Morales</b>' })
        ).status,
      ).toBe(400);

      const o = (await as('super').get('/admin/overview')).body.data;
      const refused = (o.activity as Ev[]).filter(
        (e) => e.action === 'Access refused',
      );
      const route = refused.find((e) => /GET .*orders/.test(e.detail))!;
      expect(route, JSON.stringify(o.activity)).toBeDefined();
      expect(route.detail).toMatch(/needs order:/);
      expect(route.actorRole).toBe('Super Admin');
      expect(route.category).toBe('access_refused');
      expect(Date.parse(route.at)).not.toBeNaN();
      expect(
        refused.some((e) => e.detail.endsWith('refused the Orders screen.')),
      ).toBe(true);
      // Platform activity names companies, never their long IDs, and holds no patient details.
      for (const e of o.activity as Ev[])
        if (/^Company /.test(e.detail)) expect(e.detail).not.toMatch(uuid);
      expect(JSON.stringify(o.activity)).not.toMatch(/Morales|Whitaker/);
    });

    it('activity text shows company and user names instead of their IDs', async () => {
      const ds = app.get(DataSource);
      const row = await ds
        .getRepository(AuditEventEntity)
        .findOneByOrFail({ action: 'Company created' });
      expect(row.detail).toMatch(uuid);
      const [shown] = await app.get(AuditService).toDtos([row], null);
      expect(shown.detail).not.toMatch(uuid);
      expect(shown.detail).toMatch(/^Company .+ created with owner .+\.$/);
      // A company viewer gets no names from outside its company.
      const [scoped] = await app
        .get(AuditService)
        .toDtos([row], S('co_second'));
      expect(scoped.detail).toBe(row.detail);
    });

    it('a refused signature is recorded even though the signing rolls back', async () => {
      const id = S('DG-24079');
      const sign = { signerName: 'x', signerRole: 'doctor', image: null };
      // Refused inside the transaction (the report is not complete), and before it (no tick).
      expect(
        (
          await as('doctor')
            .post(`/orders/${id}/report/finalize`)
            .send({ attested: true, signature: sign })
        ).status,
      ).toBe(400);
      expect(
        (
          await as('doctor')
            .post(`/orders/${id}/report/finalize`)
            .send({ attested: false, signature: sign })
        ).status,
      ).toBe(400);
      // Refused by permission: clinic staff cannot sign.
      expect(
        (
          await as('clinic')
            .post(`/orders/${id}/report/finalize`)
            .send({ attested: true, signature: sign })
        ).status,
      ).toBe(403);
      expect((await as('doctor').get(`/orders/${id}`)).body.data.status).toBe(
        'report_in_progress',
      );

      const r = await as('owner').get(
        '/audit?category=access_refused&limit=100',
      );
      expectOk(r);
      const rows = r.body.data as Ev[];
      const signing = rows.filter(
        (e) => e.action === 'Signing refused' && e.entityId === id,
      );
      expect(signing.length).toBeGreaterThanOrEqual(2);
      expect(signing.map((e) => e.detail).join(' ')).toMatch(
        /VALIDATION_FAILED/,
      );
      expect(
        rows.some(
          (e) =>
            e.action === 'Access refused' &&
            e.entityId === id &&
            /report\/finalize: it needs report:diagnose/.test(e.detail),
        ),
      ).toBe(true);
      expect(JSON.stringify(rows)).not.toMatch(/Morales|Linda/);
    });

    it("another company's refused read is recorded for that company only, without the ID", async () => {
      const id = S('DG-24079');
      const owner = (await login(SECOND_COMPANY_USERS.owner)).body.data
        .accessToken as string;
      const call = (p: string) =>
        http.get(`${API}${p}`).set('Authorization', `Bearer ${owner}`);
      const u = (await call('/auth/me')).body.data.user as {
        firstName: string;
        lastName: string;
      };
      const me = { name: `${u.firstName} ${u.lastName}` };
      expect(me.name).toBeTruthy();
      expect((await call(`/orders/${id}`)).status).toBe(404);
      // A made-up ID gives exactly the same record: it never shows which IDs exist.
      expect(
        (await call('/orders/00000000-0000-7000-8000-000000000000')).status,
      ).toBe(404);

      const theirs = (
        (await call('/audit?category=access_refused&limit=100')).body
          .data as Ev[]
      ).filter((e) => e.actorName === me.name);
      const reads = theirs.filter((e) =>
        /refused an order: not found or outside their company/.test(e.detail),
      );
      expect(reads.length).toBeGreaterThanOrEqual(2);
      expect(new Set(reads.map((e) => e.detail)).size).toBe(1);
      expect(JSON.stringify(theirs)).not.toContain(id);
      // They never see the first company's refusals.
      expect(theirs.some((e) => e.action === 'Signing refused')).toBe(false);
      // And the first company sees none of theirs, in its log or the order's activity.
      const ours = (
        await as('owner').get('/audit?category=access_refused&limit=200')
      ).body.data as Ev[];
      expect(ours.some((e) => e.actorName === me.name)).toBe(false);
      const activity = (await as('owner').get(`/orders/${id}/activity`)).body
        .data as Ev[];
      expect(activity.some((e) => e.actorName === me.name)).toBe(false);
    });
  });
});
