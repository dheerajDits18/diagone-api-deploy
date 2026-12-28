# Diagone: technical spec for the 22 January demo

**Status:** draft for review · 22 Dec 2026 · Owner: Anirudh Chauhan · Goes in `docs/` in both repos

This document says how the four demo flows work and what must change in the code. What each flow must do is in [frd.md](frd.md). Dates and owners are in [plan.md](plan.md).

**What was checked:** I read the API and frontend code supplied on 22 Dec, and the hosted API's documentation. **I did not run the code or sign in to the hosted system.** The hosted version may differ from these files. Test each fault below before fixing it.

| Mark       | Meaning                                                          |
| ---------- | ---------------------------------------------------------------- |
| (none)     | From the Dated Plan (22 Dec), the Gate 1 brief or the code       |
| `[DESIGN]` | From the design documents                                        |
| `[GUESS]`  | My choice, because nothing settles it. Please confirm or change. |

Where documents disagree, the Dated Plan wins. Where a document and the code disagree on how something works, the code wins, and the difference is listed.

## 1. The system today

| Part     | Built with                                                                                               | State                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Frontend | Next.js 16.5, React 19, Tailwind 4, on Vercel                                                            | All screens exist. Only sign-in uses the API; the rest is sample data in the browser.     |
| API      | NestJS 12, TypeORM 1.x, PostgreSQL 16, on Render                                                         | All four flows have routes and rules. No PDF, working download, file storage or delivery. |
| Tests    | API: 4 unit test files and 1 end-to-end file that runs one order through all four flows. Frontend: none. | No CI in either repo                                                                      |

**So the demo is mostly three jobs:** connect the existing screens to the API, make files and the PDF real, and fix the faults in section 4.

**How a request travels:** browser, then this app's own server route on Vercel, then the API. Tokens stay in HttpOnly cookies on the server side. The browser never calls the API directly.

**Many operators, one system (SA1 to SA12).** Each operator is a `company` row. These tables carry `company_id`: `app_user` (null for super admins), `role` (null for the shared built-in roles, the Super Admin role among them), `user_location`, `diagone_location`, `practice`, `provider`, `technician`, `patient`, `patient_order`, `caller_id`, `intake_item`, `invoice`, `message_thread`, `notification` and `task` (the last two null for platform items) and `audit_event` (null for platform events). A child row (an order's tests, a practice's locations) has no `company_id`: it is reached only through its parent, which is checked. Shared by every company: standard tests, ICD-10 codes, standard question sets, permission keys, settings and training courses. `test`, `test_version` and `question_set` have an empty `company_id` for Diagone's own rows, and a company's id for its own.

- **Reads:** `companyKey(user)` filters every list; `sameCompany` and the access policy turn another company's record into 404.
- **Writes:** `companyOf(user)` sets `company_id`, and answers 404 for a caller with no company.
- **Super admin:** no company, so company data is empty or 404 for them (D2). `/admin/*` routes answer 404 to everyone else (`@PlatformAdmin`).
- **Tests (TB1, TB2):** `TestCatalogService` decides which tests a company has: the standard ones plus its own, each at the company's latest published version, or Diagone's if it has none. `company_test` turns a test off for one company; no row means on. Triggers refuse any change to a published `test_version` or `question_set`, and any use of one company's test in another.
- **An order's tests (TB3):** A draft shows the latest versions. Submitting fixes, in one transaction, each test's version, the medical history form (`historyForm`: the questions its tests need, each asked once, a follow-up always with its parent) and the CST setting. It refuses a test that is turned off or not on the clinic's list. When the tests of a submitted order change, an added test gets its latest version, the others keep theirs, and the form gains or loses only the questions that change needs. Every order carries its own test names in `tests[].test`; screens and the PDF use those, never the live catalog. The API accepts answers only to the order's own form. A new standard history question is added to every standard test as a new version. A test's code never changes. Intake is closed; when it opens, orders it books directly must be fixed the same way.
- **Test builder API (TB4):** `/company/tests`, `/company/history-questions` and `/company/report-settings`, all under `test:manage` and always for the caller's own company. A test has at most one draft per company. A draft is saved even when unfinished and lists its `problems`; publishing refuses until there are none, then the version is locked. Saving and publishing send the draft's `savedAt`; if someone else changed it, the answer is 409 `VERSION_CONFLICT`. A company's version numbers continue after Diagone's. A company's own test needs a code no standard test uses, and nobody can order it until it is published and `PUT /company/tests/{id}/availability` lists a clinic. That route replaces both lists: clinics with prices, and technicians. A medical history question cannot be removed while any test's version in use needs it, a turned-off test included. The rules are in `diagone-api/src/modules/test-builder/draft-rules.ts`.
- **Tests page (TB4):** `/tests`, `/tests-history` and `/tests-<id>` in the frontend, for `test:manage`; the code is in `diagone-frontend/features/tests/`. The draft (details, questions, history, values, preparation, report wording) is saved and published together. Clinics, prices and technicians are saved apart and apply at once. Publishing saves first, then opens the first problem or asks to confirm. After `VERSION_CONFLICT` what was typed stays until the user reloads. Links and closing the tab ask before unsaved changes are lost; the browser's Back button does not. Ticked history questions that are no longer in the company's list are dropped when a test is opened.
- **What the technician records (TB5, TB6):** `POST /orders/{id}/tests/{orderTestId}/outcome` with `performed` also takes `answers` (the test's own questions) and `values` (`valueId`, `side`, `value`). Each list replaces what was saved. They may be unfinished until `submit-results`, which refuses with `orderTestIds` while a required answer, explanation or value is missing. A declined or skipped test keeps none. Each value is stored with the limits for the patient's age on the visit date, worked out again on submit in case the date of birth was corrected. The API and screens never compare the two. The order's `tests[].record` holds the questions, value boxes, answers and values; lists and drafts leave it out, and clinic staff get it only once the report is signed. The technician's screen does not show limits. Testing signatures cover the answers, values and test versions: changing one removes the signatures, so both people sign again. The rules are in `diagone-api/src/modules/orders/test-record.ts`.
- **Suspended company:** sign-in answers `COMPANY_SUSPENDED` (403) after a correct password; existing access and refresh tokens stop working.
- **Roles (SA10, changed 23 Dec):** six built-in roles have no company and are shared by every company: `superadmin`, `company_owner`, `operations`, `technician`, `clinic`, `doctor`. A company sees the five non-platform ones plus its own custom roles. Only a super admin edits a built-in role, for every company at once; a company clones one (`POST /roles/{key}/clone`) and edits the copy. A custom role never reuses a built-in key.
- **Role kinds:** `role.kind` is `platform`, `operator` or `practice`. `permission.applies_to` is `platform`, `company` or `both`. The Super Admin role holds `company:manage`, `catalog:manage`, `user:impersonate`, `user:manage`, `role:manage` and `audit:view`, and nothing else; there is no "every permission" bypass. Two triggers enforce the rules: `app_user_role_check` (a platform role has no company, any other role has one, and a custom role belongs to the user's company) and `role_permission_kind_check` (a permission only goes to the kinds it applies to).
- **Permissions are code (U7, 23 Dec):** the catalog is `BUILT_IN_PERMISSIONS` with the labels in `modules/rbac/catalog.ts`. `syncCatalog` writes it on every start, and creates any built-in role that is missing; it never changes an existing role. There are no custom keys: `GET /permissions` only. User groups, the role matrix and `app_user.staff_role` are gone (U4 to U6).

**Database rules (schema baseline, 23 Dec 2026).** One migration, `1799000000000-Baseline`, holds the whole schema; staging is reset once when it is first deployed (D8). From here on, schema changes are new migrations as usual.

- **Ids:** every primary key is a `uuid`, made by the API with `newId()` (UUID v7, time-ordered). The client never chooses an id for a new record. Natural keys stay: `permission.key`, `icd10_code.code`, `app_setting.key`, `counter.key`, `stored_file.key`. Seed data keeps readable names (`us_mei`, `DG-24117`); `seedId(name)` turns each into a fixed UUID, in the seed and in tests.
- **Order numbers:** `patient_order.id` is the UUID used in URLs; `order_number` (`DG-24201`) is what people see, unique per company, from the counter `order:<companyId>` (D10). MRNs are unique per company too.
- **Company-aware foreign keys:** each company record has `UNIQUE (id, company_id)`, and links between company records include `company_id` (an order's practice, patient, provider and location; a user's practice, technician, provider and locations). The database refuses a link into another company (H7).
- **Checks:** every status and kind column has a `CHECK (... IN (...))` built from the contract types (`entities/columns.ts`; the type check fails if a value is missing). Dates are the `date` type, read back as `YYYY-MM-DD` strings (`database/pg-types.ts`). People who acted are stored by name and by `*_by_id`.
- **Errors:** the database's refusals reach the client as API errors: unique 409 `CONFLICT_UNIQUE`, foreign key 409 `IN_USE`, check 400 `VALIDATION_FAILED`, an id that is not a UUID 404.
- **Hand-written in the migration:** the `audit_event` append-only trigger and the two role triggers. Everything else is generated from the entities: `npm run typeorm -- schema:log` must report no changes.

- **Closed modules (D4):** intake, billing, messages, tasks, notifications, the old dashboard and training are not registered and answer 404.

## 2. Order status

The API sets status. The frontend only shows it.

```
draft -> new -> insurance_verified -> scheduled -> test_in_progress
      -> test_performed -> pending_result -> report_in_progress
      -> result_finalized
```

- `test_performed` is passed through inside submit, so no user sees it.
- A doctor can finalize straight from `pending_result` without saving a draft.
- `cancelled` is allowed up to `scheduled`.
- **Today the order runs on to `delivered`** right after finalize, although nothing is sent (B10). The demo should stop at `result_finalized`.

## 3. API used by the demo

Read from the API code and the hosted documentation (`/api/docs`) on 22 Dec. I did not call these routes. Base path `/api/v1`.

| Flow | Route                                                                               | Purpose                                                                                               |
| ---- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| All  | `POST /auth/login`, `/auth/refresh`, `GET /auth/me`                                 | Sign in                                                                                               |
| 1    | `GET /reference`                                                                    | Tests, locations, technicians, ICD-10 list, windows, hold rules                                       |
| 1    | `GET /patients`, `POST /patients`, `GET /providers`                                 | Find or add a patient; pick a provider                                                                |
| 1    | `GET /scheduling/suggestions`, `GET /scheduling/availability`                       | Closest locations; windows                                                                            |
| 1    | `POST /orders`, `PATCH /orders/{id}`, `POST /orders/{id}/submit`                    | Draft, edit, submit                                                                                   |
| 1    | `POST /orders/{id}/documents`, `GET .../documents/{docId}/download`                 | Order documents (PDF, PNG, JPEG)                                                                      |
| 1    | `GET /orders`, `GET /orders/{id}`                                                   | List and detail                                                                                       |
| 2    | `PUT /orders/{id}/insurance`                                                        | Insurer, payment type, total owed and which tests are verified. The existing screen matches this one. |
| 2    | `PUT /orders/{id}/tests/{orderTestId}/insurance`                                    | One test: covered, self-pay, denied or checking                                                       |
| 2    | `PUT /orders/{id}/call-confirmed`                                                   | Patient called                                                                                        |
| 2    | `POST /orders/{id}/move`                                                            | Change the held window                                                                                |
| 2    | `GET /orders/{id}/eligible-technicians`, `POST /orders/{id}/confirm`                | Pick a technician; confirm                                                                            |
| 3    | `POST /orders/{id}/start`                                                           | Check in and start                                                                                    |
| 3    | `PUT /orders/{id}/medical-history`, `PUT /orders/{id}/testing-signatures`           | Medical history; patient and technician signatures                                                    |
| 3    | `POST /orders/{id}/tests/{orderTestId}/outcome`, `.../result-files`                 | Outcome; result PDF                                                                                   |
| 3, 4 | **To build:** `GET /orders/{id}/tests/{orderTestId}/result-files/{fileId}/download` | Open a result file (B1)                                                                               |
| 3    | `POST /orders/{id}/submit-results`                                                  | Submit                                                                                                |
| 4    | `PUT /orders/{id}/report`, `POST /orders/{id}/report/finalize`                      | Save draft; attest, sign and finalize                                                                 |

**Super admin routes** (super admin only; 404 for anyone else):

| Route                                                       | Purpose                                                                                                                                                                    |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/overview`                                       | Companies by status, owner invitations pending, 5 newest companies, 10 latest platform events. No patient data.                                                            |
| `GET /admin/companies`, `POST /admin/companies`             | List (search, `status`, `invitation`); create a company with its roles and owner. The reply holds the owner's set-password link once, sent with `Cache-Control: no-store`. |
| `GET /admin/companies/{id}`, `PATCH /admin/companies/{id}`  | Detail; rename, suspend or reactivate (`version` required). Suspending ends every session.                                                                                 |
| `POST /admin/companies/{id}/owner/invitation`               | A new link for an owner who has not set a password. Earlier links stop working.                                                                                            |
| `/admin/companies/{id}/roles[/{key}[/permissions\|/clone]]` | One company's roles (the built-ins plus its own), same rules as `/roles`                                                                                                   |
| `/roles` as a super admin                                   | The built-in roles; edits reach every company                                                                                                                              |
| `POST /roles/{key}/clone`                                   | Copy a role into a custom role of the caller's company (`role:manage`)                                                                                                     |
| `POST`, `PATCH`, `DELETE /permissions`                      | Super admin only (D3)                                                                                                                                                      |

The signed PDF needs no route of its own. Stored as an order document, it downloads through the documents route once B2 is fixed.

**Response rules:** success is `{ success, data, message?, meta? }`; errors add `error: { code, details, requestId }`. Lists use `limit` and `offset`. An order's `version` goes in the request body, and only `PATCH /orders/{id}` checks it.

## 4. Faults to fix in the code

These come from reading the code. "Needed by" is the date the plan depends on it.

### API

| #   | What happens now                                                                                                                                                                                                             | Fix                                                                                                                                           | Where                                             | Needed by      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------------- |
| B1  | **Result files can be uploaded but never opened.** There is no download route.                                                                                                                                               | Add the route in section 3, with the same access check and audit entry as documents.                                                          | `testing.controller.ts`                           | Tue 5 Jan      |
| B2  | **Document download looks broken.** Every reply is wrapped as JSON, including the file, so the user would get JSON and not a PDF. No test covers it.                                                                         | Let files skip the wrapper; add a test that compares the bytes.                                                                               | `response.interceptor.ts`                         | Mon 4 Jan      |
| B3  | **No PDF is made.** Finalize saves a file name and a made-up size (340 KB) with no file.                                                                                                                                     | Generate the PDF, store it, save its key and hash. If that fails, the report must not end up signed without a PDF.                            | `report.service.ts`                               | Thu 7 Jan      |
| B4  | **Files are written to the server's own disk**, which Render's free plan clears at each restart.                                                                                                                             | Add an object storage version of `StorageService`; its two methods, `put` and `get`, stay the same.                                           | `storage.service.ts`                              | Mon 4 Jan      |
| B5  | **Submitting an order again can undo a booking.** The status rules let `scheduled`, `insurance_verified` and `no_show` go back to `new`, and submit then removes the technician. Clinic staff can do this through the API.   | In submit, accept only `draft`, `received` and `needs_information`. Moving an order still needs the other transitions, so do not remove them. | `orders.service.ts`                               | Mon 28 Dec     |
| B6  | **Two create requests make two orders.** There is no protection against repeats.                                                                                                                                             | Create the draft once, then submit that ID; with B5 a second submit is refused. Disable the button too.                                       | Wizard, `orders.service.ts`                       | Mon 28 Dec     |
| B7  | **Some rules are checked only on screen:** diagnosis code and documents at submit; patient call at confirm; answered medical history; drawn signatures; required report fields. The signer's name is taken from the request. | Check them in the API. Take the doctor's and technician's names from the account.                                                             | Orders, booking, testing and report services      | With each flow |
| B8  | **A draft diagnosis is sent to clinic staff and the technician** in the order reply.                                                                                                                                         | Leave `report` out until it is finalized, except for users who can diagnose. `[GUESS]`                                                        | `order.mapper.ts`                                 | Thu 7 Jan      |
| B9  | **Clinic staff receive technician names and leave reasons** (`/reference`) and free-technician counts (`/scheduling/availability`).                                                                                          | Leave them out for practice users.                                                                                                            | `reference.service.ts`, `availability.service.ts` | Fri 15 Jan     |
| B10 | **The API says reports were emailed and faxed when they were not.** A stand-in marks both delivered, sets the order to `delivered` and tells the clinic it was sent.                                                         | Add a setting, off by default, that skips delivery and leaves `result_finalized`.                                                             | `report.service.ts`                               | Thu 7 Jan      |
| B11 | **The demo password is written in the code and shown in the public API docs.** Section 5 has the places.                                                                                                                     | Remove it from all three, change the hosted passwords, and give each account its own.                                                         | See section 5                                     | **Now**        |
| B12 | **Documents that do not exist are listed.** Submit adds testing information, declination and superbill entries with no file; opening one gives "not found".                                                                  | Hide entries without a file in the demo `[GUESS]`.                                                                                            | `testing.service.ts`, order detail                | Wed 6 Jan      |

### Frontend

| #   | What happens now                                                                                                                                                                                                 | Fix                                                                                                                                                                               | Where                                       | Needed by                                                                  |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------- |
| W1  | **Only sign-in has server routes.**                                                                                                                                                                              | Add routes that pass data calls to the API, reusing the token handling. Allow only the routes in section 3. Files need separate handling because the current helper is JSON only. | `lib/server/auth.ts`, `app/api/`            | Thu 24 Dec                                                                 |
| W2  | **Parallel requests can sign the user out.** Each would refresh the token by itself, and reusing an old refresh token cancels the whole session. This starts to matter once screens load several things at once. | Refresh before loading a page's data, or load that data in one server call. A lock in one server's memory is not enough on Vercel, where requests can run on different instances. | `lib/server/auth.ts`                        | Thu 24 Dec                                                                 |
| W3  | **Orders come from sample data kept in the browser**, including patients (`localStorage`).                                                                                                                       | Move the four flows to the API, screen by screen; remove them from the store.                                                                                                     | `context/DataStore.tsx`                     | Mon 28 Dec for orders                                                      |
| W4  | **The date is fixed at 15 Dec 2026**, and slots, holds and order numbers are worked out in the browser.                                                                                                          | Use the real date and the API's values.                                                                                                                                           | `lib/dates.ts`, `lib/scheduling.ts`, wizard | Thu 24 Dec                                                                 |
| W5  | **Uploads keep only the file's name and size.** There is also a "Use sample file" link, and a 25 MB limit where the API has 50.                                                                                  | Send the file; remove the link; match the limit in W6.                                                                                                                            | `FileDrop.tsx`                              | Mon 4 Jan, with B4. The API accepts an order without documents until then. |
| W6  | **Vercel limits a request to 4.5 MB**, or 20 MB in a beta that needs a paid plan. The API's 50 MB cannot pass through it.                                                                                        | For the demo, limit files to 4 MB with a clear message `[GUESS]`. Later, upload straight to storage.                                                                              | Upload route                                | Wed 6 Jan                                                                  |
| W7  | **Messages say reports were emailed and faxed**, and the signature's device reads "Web portal (MFA)" although there is no two-factor step.                                                                       | Remove both.                                                                                                                                                                      | `DoctorTestResult.tsx`                      | Thu 7 Jan                                                                  |
| W8  | **"Sign as [name]" fills in a signature** with one click.                                                                                                                                                        | Remove it, or keep it for local development only `[GUESS]`.                                                                                                                       | `SignaturePad.tsx`                          | Wed 6 Jan                                                                  |

W6 source: [Vercel limits](https://vercel.com/docs/functions/limitations), read 22 Dec.

**Settled by reading the code:** result files have no download route (was G1). There is no report PDF route, and none is needed (was G2). Finalize queues email and fax but sends neither (was G3). There is no repeat-request protection (was G4).

## 5. Passwords and keys found

No live keys, tokens or hosted database addresses were found in either zip. The values are not repeated here.

| Where                                                           | What                                                                                                                         | Action                                                   |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| API `.env.example`, line 28                                     | Demo password for every seeded account                                                                                       | Replace with an empty value                              |
| API `src/database/seed.ts`, line 32                             | The same password, used if none is set. The seed also prints it when it finishes.                                            | Remove the default; stop if none is set; do not print it |
| API `src/modules/auth/auth.dto.ts`, line 9                      | The same password as the sign-in example, so it is **shown publicly** at the hosted `/api/docs`, beside a demo email address | Use a made-up example                                    |
| API `.env.example`, `src/config/env.ts`, `vitest.config.e2e.ts` | Local database login and a development-only signing secret                                                                   | Low risk. Production refuses to start without its own.   |

**Why it matters:** if the hosted accounts were seeded with the default, anyone who reads the docs page could sign in, possibly as super admin. I did not try. Change the hosted passwords whether or not that is so. The password also stays in Git history after it is removed, so do not use it again.

## 6. Staging needs

- **H1. File storage.** See B4. Needed for order documents, results and PDFs. [Render free plan](https://render.com/docs/free) clears local files at each restart.
- **H2. Database.** If it is a free Render database, it expires 30 days after creation: **about 16 Jan** if it was created on 17 Dec, as the progress note suggests. Check this week.
- **H3. Slow first load.** A free Render service sleeps after 15 minutes and takes about a minute to wake. Open it before a demo, or pay for the month.
- **H4. Booking dates.** Clinics can book only from 3 business days ahead. **This does not block the demo:** the API lets a technician start any `scheduled` visit, whatever its date, so one order can run through all four flows in one sitting. The lead time and hold rules are fixed in the code (`common/utils/scheduling.ts`), not settings. Leave them.
- **H5. Seeding.** The hosted app runs as production, where the seed is refused. It has to be run from a developer's machine against the hosted database. `seed:reset` **deletes everything first**, so take care which database it points to.
- **H6. Time zone.** The API takes "today" in UTC, so from 6 pm in Texas it is already tomorrow. The earliest bookable date can then be a day later than expected.

**Seed data**

|             | In the code | Dated Plan, due 13 Jan |
| ----------- | ----------- | ---------------------- |
| Practices   | 3           | 3                      |
| Locations   | 5           | 2                      |
| Technicians | 12          | 4                      |
| Orders      | 17          | 30                     |

- Keep the locations and technicians already there; they are more than the plan asks for `[GUESS]`.
- Order dates are fixed around 15 Dec 2026. Make them relative to the day the seed runs, or old holds are released at once.
- **No open sessions need seeding.** The API offers five times every business day and ignores the "open slots" set-up. The sample screens do use that set-up, so the two will show different times until the screens use the API.
- Leave Active Head Rotation out of demo orders: its CPT code, 92546, ends on 1 Jan 2027 (section 7).

## 7. After 22 January

None of this is built for the demo. It is kept here so the research is not lost.

### Report email

- Email the report to the practice's report address, show the result on the order, and keep the download if sending fails.
- `[GUESS]` Send a sign-in link with no patient details, not the PDF itself.
- Render's free plan blocks the standard email (SMTP) ports, so use an email provider's web API.

### Medicare coverage flag (LCD L34537)

I read the rule on the CMS site on 22 Dec. Two facts matter when it is built:

- **It applies in seven states only.** It belongs to Palmetto GBA: Alabama, Georgia, Tennessee, North Carolina, South Carolina, Virginia and West Virginia. The mockup's locations are all in Texas and Oklahoma, so the flag would never apply to them. To show it, at least one practice and location must be in a covered state.
- **Dizziness alone is not enough.** The rule says a diagnosis of dizziness alone does not qualify, although R42 (dizziness) is on the related billing article's list of 57 accepted codes.

| Flag           | When `[GUESS]`                                                     |
| -------------- | ------------------------------------------------------------------ |
| Not applicable | Payer is not Medicare, or the location is outside the seven states |
| Likely covered | At least one ICD-10 code on the list, other than R42               |
| Needs review   | R42 is the only listed code, or no code is on the list             |

- **L1.** The flag shows on order detail for operations. It informs and never blocks an order.
- **L2.** It says "likely", links to the rule, and does not promise payment.
- **L3.** The code list is stored as data with its source and date, not in the code.
- **L4.** The LLD has no "Medicare" field, only a free-text insurer name. Add a payer type or match the name.
- **L5.** The seven H90 codes marked with an asterisk are covered only for a first balance evaluation. Treat them as "needs review" `[GUESS]`.
- **L6.** The list of procedure codes the rule covers sits behind a licence page I did not accept. Someone needs to check which tests it applies to.

Sources: [LCD L34537](https://www.cms.gov/medicare-coverage-database/details/lcd-details.aspx?LCDId=34537), [billing article A56497](https://www.cms.gov/medicare-coverage-database/details/article-details.aspx?articleId=56497).

### CPT codes on the superbill

- **S1.** The superbill lists one line per performed test: date of service, CPT code, description, fee, plus the order's ICD-10 codes. Declined tests are left out.
- **S2.** Practice bundles apply, for example 92517 + 92518 billed as 92519 `[DESIGN]`.
- **S3.** **92546 stops being valid on 1 Jan 2027**, before the demo. **This affects the demo too:** leave the test out of demo orders, or hide its code. It is replaced by 92527 and add-on 92528. The mockup uses 92546 for Active Head Rotation. Do not swap in the new code automatically: 92527 describes a computer-controlled rotating chair, which may not be what this test is. A coder should choose. Sources: [ASHA](https://www.asha.org/news/2026/cms-proposes-medicare-payment-for-new-vestibular-cpt-codes/), [final rule summary](https://www.hfma.org/wp-content/uploads/2026/12/510161-CY-2027-Physician-Fee-Schedule-Final-Rule-Summary-Part-I.pdf).
- **S4.** The operator or the clinic bills the insurer, not Ditstek. Which of the two is open, and it affects what the superbill must show.

## 8. Conflicts between documents

| #        | Conflict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Used here                                                                                                                 |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| C1       | **Customer.** Decision Record: Diagone runs the tests. Gate 1 and Buyer one-pager: Diagone is software sold to operators.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Sold to operators, confirmed by Anirudh on 22 Dec. A corrected Decision Record is ready to upload.                        |
| C2       | **Where tests happen.** Decision Record, SAD and LLD: at Diagone's own locations. Gate 1 and Buyer one-pager: technicians and equipment go into clinics.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Tests happen at a location on the operator's list, which could be a clinic. Ask how Topple works. `[GUESS]`               |
| C3       | **MVP size.** SAD and LLD: the full feature set, including fax intake, invoices, training, messaging and tasks. Dated Plan: four flows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Four flows                                                                                                                |
| C4       | **Report delivery.** Architecture, SAD, LLD: email or fax. Dated Plan (22 Dec): neither before 22 Jan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Download only                                                                                                             |
| C5       | **Slot hold.** Product Flow pages 5, 6 and 10 say a 1-day hold. Its page 7, SAD and LLD tie it to the appointment date.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Tied to the appointment date                                                                                              |
| C6       | **Two-factor sign-in.** SAD and LLD require it. The Dated Plan has no time for it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Not in the demo                                                                                                           |
| C7       | **Before submitting results.** LLD: medical history and signatures required. Dated Plan: outcome and file only. API code: both required.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Both included, because the API refuses submit without them                                                                |
| C8       | **Diagnosis form.** LLD: four generic fields, unconfirmed. Mockup, Architecture and hosted API: a detailed list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Detailed list                                                                                                             |
| C9       | **Hosting.** SAD and LLD: AWS with queues, Cognito and SES. Actual: Vercel and Render.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Actual hosting, synthetic data only                                                                                       |
| C10      | **Superbill timing.** Costing document: phase 2. Dated Plan (22 Dec): after 22 Jan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | After 22 Jan                                                                                                              |
| C11      | **Order numbers.** LLD: `TOP-2026-000123`, which looks like Topple's name. Mockup: `DG-24117`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `DG-` and a number, starting at 24200 in each company, set by the API (D10). Longer term, a prefix per operator `[GUESS]` |
| D2 to D9 | **Super admin decisions (22 Dec).** D2: the super admin never sees a company's patients or orders. D3: tests, codes, question sets and permission keys are one platform catalog; only a super admin adds keys. D4: intake, billing, messages, tasks and training are closed. D5: replaced on 23 Dec by SA10 as changed (U1, U2): built-in roles are shared, and companies clone them. D6: owners manage their users and roles through the API; their screens come later. D7: the owner link is shown once to the super admin; email comes later. D8: suspending ends every session. D9: no company is deleted in this phase. | As stated                                                                                                                 |
| C12      | **Pilot terms.** Dinesh's 22 Dec review: 60 days free. Corrected Gate 1 brief: paid from day one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Not a build question. Settle at Gate 1.                                                                                   |

### Where the code differs from the documents

| Subject                      | Documents                                 | Code                                     | Used            |
| ---------------------------- | ----------------------------------------- | ---------------------------------------- | --------------- |
| Next.js version              | 15 (Project Links)                        | 16.5                                     | 16.5            |
| Database library             | API `package.json` says Prisma            | TypeORM                                  | TypeORM         |
| Repeat requests              | LLD: `Idempotency-Key` header             | The header is allowed but ignored        | B5 and B6       |
| Record version               | LLD: a header                             | In the request body, on order edits only | Code            |
| Result upload                | LLD: only after every test has an outcome | Once that test is marked performed       | Code            |
| Open slots                   | LLD: published sessions                   | Five times every business day            | Code            |
| Patient search               | Name, birth date or phone                 | Name or MRN                              | Code            |
| Two-factor sign-in           | Required for some roles                   | A flag on the user that nothing checks   | Not in the demo |
| Report corrections           | New signed version                        | Not built; a signed report is locked     | Not in the demo |
| Clinic's view of technicians | Never see names or counts                 | Both are sent                            | Documents (B9)  |
| Shared password              | Progress note: removed from the README    | Still in three other places              | B11             |
