# AGENTS.md: Diagone API

Diagone is a Ditstek product sold to vestibular testing operators. A clinic orders tests, the operator confirms and runs them, and the clinic's doctor signs the report. The goal is a demo on 22 Jan 2027 of four flows: order, confirm and assign, result upload, report PDF.

NestJS 12, strict TypeScript, Node 22.12 or later, PostgreSQL 16, TypeORM 1.x. (`package.json` describes it as Prisma. That is wrong.) Hosted on Render from the `Dockerfile`.

## Commands

| Task                      | Command                                                                          |
| ------------------------- | -------------------------------------------------------------------------------- |
| Install                   | `npm install`, then `cp .env.example .env`                                       |
| Run                       | `npm run start:dev` (port 4000, docs at `/api/docs`, health at `/health`)        |
| Build, run built app      | `npm run build`, `npm run start:prod`                                            |
| Type check                | `npm run typecheck`                                                              |
| Format changed files      | `npx prettier --write <files>` (`npm run format` does the whole repo; ask first) |
| Unit tests                | `npm test`                                                                       |
| One unit test file        | `npx vitest run src/modules/orders/order-state.spec.ts`                          |
| End-to-end tests          | `npm run test:e2e` (needs PostgreSQL)                                            |
| New migration             | `npm run migration:generate -- src/database/migrations/Name`                     |
| Apply, undo migration     | `npm run migration:run`, `npm run migration:revert`                              |
| Load demo data            | `npm run seed`                                                                   |
| Wipe and reload demo data | `npm run seed:reset`                                                             |

There is no lint script yet and no CI. The README mentions `docker compose`, but there is no compose file, so bring your own PostgreSQL.

## Database safety

- `seed:reset` **drops the whole schema**. It is blocked only when `NODE_ENV=production`, so a laptop whose `DATABASE_URL` points to staging will wipe staging. Check `DATABASE_URL` first, every time.
- `test:e2e` also drops and reseeds its database. It uses `TEST_DATABASE_URL`, or `diagone_test` on localhost. Never point it at staging.
- The Docker image applies migrations each time it starts. A merged migration reaches staging on the next deploy.
- Never edit a migration that has run on staging. Add a new one and register it in `src/database/migrations/index.ts`. (One exception, agreed on 23 Dec 2026: the five early migrations were replaced by `1799000000000-Baseline`, and staging is reset once when it is first deployed.)

## Where things are

```
src/contracts/     domain.ts, rbac.ts: types shared with the frontend
src/config/env.ts  environment variables, checked at start
src/common/        guards, decorators, error type, response wrapper, uploads, dates
src/core/          access policy, audit, notifications, storage, counters, settings
src/database/      entities, migrations, seed
src/modules/       one folder per area; controllers -> services
test/              app.e2e-spec.ts: runs one order through all four flows
```

The test builder is in `src/modules/test-builder/`: `draft-rules.ts` holds every rule for publishing.

Order code is in `src/modules/orders/`:

| Flow               | File                                                                                                                                |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Order              | `services/orders.service.ts`                                                                                                        |
| Slots              | `services/availability.service.ts`, `common/utils/scheduling.ts` (windows are constants; deadlines and closed days are per company) |
| No free time       | `services/no-free-time.service.ts` (the reason, and another location)                                                               |
| Deadlines          | `core/company-calendar.service.ts`, `common/utils/deadline-rules.ts`, `modules/companies/deadline-settings.*` (DL1 to DL9)          |
| Confirm and assign | `services/booking.service.ts`                                                                                                       |
| Result upload      | `services/testing.service.ts`                                                                                                       |
| Report             | `services/report.service.ts`, `services/delivery.gateway.ts`                                                                        |
| Status rules       | `order-state.ts`                                                                                                                    |
| Next step          | `next-step.ts` (fixed rules, NS1 to NS5), added by `OrderStore`                                                                     |
| Warnings           | `warnings.ts` (fixed rules, NS8 to NS10, NS13, NS14), added by `OrderStore`                                                         |
| Tests on an order  | `services/order-versions.service.ts`, `history-form.ts` (versions fixed on submit, TB3)                                             |
| Order response     | `order.mapper.ts`                                                                                                                   |

## Patterns to follow

- **Reading an order:** use `OrderStore.load(m, user, id)`. It applies the caller's scope and returns 404 outside it. Never query orders by ID directly. It also adds each test's details at the order's own version: use `testInfo(t)`, never the live catalog, for a test on an order.
- **Reading a list of orders:** use `OrderStore.loadMany` and `toOrderSummary`. They read only the columns in `LIST_SELECT` (NS7). Never load signatures, notes or forms for a list.
- **Changing an order:** open a transaction, load with `{ lock: true }`, check status with `assertTransition`, call `store.touch` (raises `version`), then write an audit entry. Take the slot lock with `availability.lockWindow` before checking capacity.
- **Errors:** throw the helpers in `common/errors.ts` with a code from `ErrorCode`. Do not throw plain `Error` or Nest exceptions.
- **Permissions:** put `@RequirePermissions` or `@RequireAnyPermission` on every route. Permissions decide what a role can do; scope decides which records.
- **Input:** a DTO class with class-validator. Unknown fields are rejected.
- **Responses:** return plain data. The interceptor wraps it as `{ success, data, message?, meta? }`. Return `Paged` for lists. File downloads must skip this wrapper (B2).
- **Dates** are `YYYY-MM-DD` strings. "Today" is the date at the order's location: use `todayIn` or `CompanyCalendarService.today`, not UTC (signer licence dates still use UTC). Pass the company's `closed` days to every business-day sum. **Money** is in whole cents.
- **Shared types:** a change to `src/contracts/` must be made in the frontend's `types/` in the same piece of work.

## Rules that must hold

- Synthetic patients only. The hosting has no BAA.
- Never log names, answers, diagnoses or request bodies. Log IDs. Audit text holds field names, not values. The one exception is company deadlines, closed days and time zones, which record the old and new value (DL8).
- Never commit passwords, keys or `.env` files, or put a real value in an example or API doc.
- One technician has one patient per session. Keep both the slot lock and the unique index `UQ_appointment_technician_slot`.
- Every test must be covered or self-pay before an order is confirmed.
- Results need the medical history, plus patient and technician signatures, before submit.
- A finalized report is never edited.
- The signer's name comes from the signed-in account, never from the request (B7).
- Uploaded files are checked by content, not by name. Files go through `StorageService`, never straight to disk.
- Do not say something was sent, emailed or faxed unless it was.

## Scope

Build only what `docs/frd.md` lists. Intake, billing, invoices, messages, tasks and training are closed (not registered, D4): leave their code as it is. Do not extend or delete it.

**Companies (SA1 to SA12).** Each operator is a company, and its data never reaches another company. A new table that holds a company's data gets `company_id`; a child row (an order's tests, a practice's locations) does not, and is reached only through its checked parent. Filter every list with `companyKey(user)`, set `company_id` on every insert with `companyOf(user)`, and answer 404 for another company's record. Never look up a test by ID alone: use `TestCatalogService`, because a company's own tests are private to it. Super admin routes go under `/admin` with `@PlatformAdmin()`. Every new route needs a test where a second company's user gets 404 (seed: `co_second`, `SECOND_COMPANY_USERS`).

"Operator" means the company that buys Diagone. Names such as `DiagoneLocation` and the `operations` role mean the operator's. Do not rename them without asking.

## Tests and pull requests

- One branch and pull request per task, naming the IDs it covers.
- Every change to a flow needs a passing case and a refused case in `test/app.e2e-spec.ts`. Every new route needs an out-of-scope test that expects 404.
- Ask before adding a dependency, changing the schema or sign-in, or deploying.
