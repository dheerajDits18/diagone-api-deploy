# Diagone API (NestJS)

Backend for the Diagone portal frontend (`../frontend`). It serves the same domain model the frontend uses (`src/contracts/domain.ts` and `src/contracts/rbac.ts` are shared with `frontend/src/types`), with real authentication, database-driven roles and permissions, data scoping, PHI masking and an append-only audit log.

## Stack

| Concern    | Choice                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------- |
| Framework  | NestJS 12, TypeScript (strict), Node 22.12+                                                         |
| Database   | PostgreSQL 16 with TypeORM 1.x (migrations, no `synchronize`)                                       |
| Auth       | JWT access token (15 min, HS256) + opaque rotating refresh token (12 h) via Passport                |
| Validation | class-validator / class-transformer, global `ValidationPipe` (whitelist, forbid unknown, transform) |
| Docs       | Swagger UI at **http://localhost:4000/api/docs**                                                    |
| Security   | helmet, CORS allow-list, rate limiting (@nestjs/throttler), request ids, login lockout              |
| Tests      | Vitest (unit) + Vitest/Supertest end-to-end against a real Postgres                                 |

## Quick start

```bash
cp .env.example .env
docker compose up -d postgres        # or point DATABASE_URL at your own Postgres 16
npm install
npm run seed:reset                   # runs migrations, then loads the demo data
npm run start:dev                    # http://localhost:4000
```

- API base: `http://localhost:4000/api/v1`
- Health: `GET http://localhost:4000/health`
- Swagger: `http://localhost:4000/api/docs` (click **Authorize** and paste an access token)

Production: `npm run build && npm run migration:run && npm run start:prod`. Seeding is refused when `NODE_ENV=production`.

## Response format

Every JSON response is wrapped:

```json
{
  "success": true,
  "data": {},
  "message": "optional",
  "meta": { "total": 120, "limit": 25, "offset": 0 }
}
```

`meta` appears on paginated lists (`?limit=&offset=`). Errors:

```json
{
  "success": false,
  "data": null,
  "message": "Readable text",
  "error": { "code": "ORDER_INVALID_STATE", "details": {}, "requestId": "…" }
}
```

Codes include `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT_UNIQUE`, `IN_USE`, `ROLE_PROTECTED`, `ORDER_INVALID_STATE`, `SLOT_UNAVAILABLE`, `HOLD_EXPIRED`, `INSURANCE_NOT_VERIFIED`, `TECHNICIAN_NOT_ELIGIBLE`, `TESTS_NOT_RESOLVED`, `SIGNATURES_MISSING`, `DOCUMENT_LOCKED`, `DUPLICATE_ORDER`, `RATE_LIMITED`.

## Authentication

| Endpoint                                                  | Purpose                                                                                                                                                    |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/login`                                        | `{ email, password }` → `{ accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt, profile }`. 5 failures lock the account for 15 minutes. |
| `POST /auth/refresh`                                      | `{ refreshToken }` → new pair. Reusing an old refresh token revokes the whole token family.                                                                |
| `POST /auth/logout`                                       | Revokes the refresh token.                                                                                                                                 |
| `GET /auth/me`                                            | Profile, role, permissions and data scope.                                                                                                                 |
| `POST /auth/forgot-password`, `POST /auth/reset-password` | Reset flow (link is logged outside production; plug in your mailer in `NotifyService`).                                                                    |
| `POST /auth/change-password`                              | Signed-in change.                                                                                                                                          |
| `POST /auth/impersonate/:userId`                          | Super Admin only: 30-minute token as another user, audited.                                                                                                |

Send `Authorization: Bearer <accessToken>` on every other call.

## Super Admin and dynamic roles

Roles and permissions live in the database (`role`, `permission`, `role_permission`), not in code.

- **Super Admin** (`superadmin`) always passes every permission check, including permissions created later. The role cannot be edited or deleted, and the last active Super Admin cannot be deactivated.
- Anyone with `role:manage` can create roles, choose their **scope** (`practice`, `assigned`, `location` or `all`), their home page, and tick permissions. A non-Super Admin can only grant permissions they hold themselves.
- New permission keys (`module:action`) can be created at runtime and granted to roles. Guard code reads them with `@RequirePermissions('reports:export')`.
- A user's permissions are re-read on every request, so changes take effect immediately without a new login.
- A role still assigned to users cannot be deleted (`409 IN_USE`); built-in roles are protected (`409 ROLE_PROTECTED`).

| Endpoint                                                                                | Permission         |
| --------------------------------------------------------------------------------------- | ------------------ |
| `GET /roles`, `GET /roles/:key`                                                         | any signed-in user |
| `POST /roles`, `PATCH /roles/:key`, `PUT /roles/:key/permissions`, `DELETE /roles/:key` | `role:manage`      |
| `GET /permissions`                                                                      | any signed-in user |
| `POST /permissions`, `PATCH /permissions/:key`, `DELETE /permissions/:key`              | `role:manage`      |
| Users and user groups (`/users`, `/user-groups`, `/role-matrix`)                        | `user:manage`      |

## Endpoint map (prefix `/api/v1`)

| Area               | Endpoints                                                                                                                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard          | `GET dashboard/summary`                                                                                                                                                                                                                                               |
| Orders             | `GET/POST orders`, `GET/PATCH orders/:id`, `POST orders/:id/submit`, `/cancel`, `/notes`, `/documents` (upload, download, delete), `PUT orders/:id/tests/:otId/insurance`, `PUT orders/:id/insurance`, `POST orders/:id/self-pay`, `PUT orders/:id/call-confirmed`    |
| Scheduling         | `GET scheduling/suggestions`, `GET scheduling/availability`, `GET scheduling/calendar`, `GET orders/:id/eligible-technicians`, `POST orders/:id/confirm`, `POST orders/:id/move`, `GET/POST slot-configs`                                                             |
| Testing            | `POST orders/:id/start`, `/no-show`, `PUT orders/:id/medical-history`, `PUT orders/:id/testing-signatures`, `POST orders/:id/tests/:otId/outcome`, `POST/DELETE orders/:id/tests/:otId/result-files`, `POST orders/:id/skip-undone`, `POST orders/:id/submit-results` |
| Reports            | `PUT orders/:id/report`, `POST orders/:id/report/finalize`, `POST orders/:id/report/deliveries/:id/resend`                                                                                                                                                            |
| Intake (fax/email) | `GET/POST intake`, `GET/PATCH/DELETE intake/:id`, `POST intake/:id/convert`                                                                                                                                                                                           |
| Patients           | `GET/POST patients`, `GET/PATCH patients/:id`                                                                                                                                                                                                                         |
| Practices          | `GET/POST practices`, `GET/PATCH practices/:id`, locations, contacts, panel, bundles, documents, `GET/POST providers`                                                                                                                                                 |
| Reference data     | `GET reference` (tests, ICD-10, question sets, locations, technicians, settings), plus admin writes                                                                                                                                                                   |
| Billing            | `GET/POST invoices`, `GET invoices/:id`, `PATCH invoices/:id/status`, `GET invoices/:id/export` (CSV), `GET orders/:id/superbill`                                                                                                                                     |
| Comms              | notifications, tasks, message threads                                                                                                                                                                                                                                 |
| Audit              | `GET audit`, `GET orders/:id/activity`                                                                                                                                                                                                                                |

Training endpoints are deferred from the MVP and are not registered by the API in this branch.

The full, typed contract is in Swagger.

## HIPAA-minded behaviour

- **Data scope**: practice users only reach their practice's records, technicians only their assigned sessions; out-of-scope ids return `404` rather than `403`.
- **PHI masking**: phone, email and address are masked without `phi:view_contact`; date of birth, MRN and member id are masked without `phi:reveal`.
- **Audit**: reads of orders, patients and documents are logged as `phi_access`; every write is logged. The `audit_event` table is append-only (a database trigger blocks UPDATE and DELETE).
- **Account emails**: set-password invitations and password resets go through Brevo's HTTP API when `BREVO_API_KEY` and `MAIL_FROM` (a sender verified in Brevo) are set; see `.env.example`. They hold a name and a link, never patient data. Without them nothing is sent, replies say so, and outside production the link is logged. Replies say an email was sent only when Brevo accepted it.
- **Uploads**: 50 MB cap, file type checked by magic bytes, stored through `StorageService`. With the five `S3_*` variables set (see `.env.example`) files go to the S3-compatible bucket; without them they go to Postgres (table `stored_file`). Both survive restarts and redeploys. Files are only served by the API after its access check, never by a bucket address.
- Passwords are bcrypt-hashed; refresh tokens are stored only as SHA-256 hashes.

Before real PHI: run behind TLS, use a managed Postgres with encryption at rest, set a strong `JWT_ACCESS_SECRET`, replace the local storage and the delivery/fax/email stubs, and sign a BAA with each vendor.

## Booking rules

Holds and capacity follow the low-level design: a submitted portal order places a hold on its window (by default: verify insurance within 1 business day, decide 2 business days before, auto-release 1 business day before, at 5:00 PM at the location; each company's owner can change these with `/company/deadlines`). Capacity per window is free skilled technicians minus unassigned holds, guarded by Postgres advisory locks, and a unique index prevents double-booking a technician. The `HoldSweeper` cron runs every minute (only where `RUN_SCHEDULER=true`).

## Scripts

| Script                                                       | Does                                                                                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run start:dev`                                          | Watch mode                                                                                                                             |
| `npm run build` / `start:prod`                               | Compile to `dist/` and run                                                                                                             |
| `npm run migration:run` / `migration:revert`                 | Apply or roll back migrations                                                                                                          |
| `npm run migration:generate -- src/database/migrations/Name` | Diff entities into a new migration                                                                                                     |
| `npm run seed` / `seed:reset`                                | Load demo data (reset wipes first)                                                                                                     |
| `npm test`                                                   | Unit tests                                                                                                                             |
| `npm run test:e2e`                                           | End-to-end tests; creates and reseeds `diagone_test` (override with `TEST_DATABASE_URL`). The DB user needs `CREATEDB` the first time. |
| `npm run typecheck`                                          | `tsc --noEmit`                                                                                                                         |

## Project layout

```
src/
  contracts/        shared types with the frontend (domain.ts, rbac.ts)
  config/           env validation
  common/           guards, decorators, envelope interceptor, error filter, utils
  core/             audit, notifications, counters, storage, access policy, settings
  database/         entities, migrations, data source, seed + seed data
  modules/          auth, rbac, users, practices, patients, reference, orders
                    (orders, scheduling, testing, reports, intake), billing, comms,
                    audit, dashboard, health (training is deferred and not registered)
test/               end-to-end tests
```

## Connecting the frontend

Point the frontend at `http://localhost:4000/api/v1`, store the access token in memory and the refresh token in an httpOnly cookie or secure storage, and call `POST /auth/refresh` when a request returns `401`. Role and permission data for the role switcher and the admin screens comes from `GET /roles` and `GET /permissions`.
