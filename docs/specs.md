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
- **Tests page (TB4):** `/tests`, `/tests-history` and `/tests-<id>` in the frontend, for `test:manage`; the code is in `diagone-frontend/features/tests/`. The draft (details, questions, history, values, preparation, report template) is saved and published together. Clinics, prices and technicians are saved apart and apply at once. Publishing saves first, then opens the first problem or asks to confirm. After `VERSION_CONFLICT` what was typed stays until the user reloads. Links and closing the tab ask before unsaved changes are lost; the browser's Back button does not. Ticked history questions that are no longer in the company's list are dropped when a test is opened.
- **Report template (TB4):** a test version's `profile.report.parts` lists the parts of the test's section in the report, in print order: seven built-in ones (`about`, `values`, `answers`, `notes`, `files`, `result`, `impression`) and any number of the company's own (`text`, `heading`, `image`, `divider`, `spacer`, `html`), up to 30 in all. Each can be moved, and a built-in one renamed or turned off, except that the result always stays. No `parts` means the standard layout, as in every version saved before. A part with nothing to show is not printed. When the impression is off, the doctor is not asked for one and the API drops any that is sent. `POST /company/tests/{id}/report-preview` takes the content on screen, saves nothing, and returns the report as a PDF with made-up data, marked as a preview and drawn by the same code as a signed report. The rules are in `diagone-api/src/common/utils/report-parts.ts`. The screen is `diagone-frontend/features/tests/report-builder/`: the owner works on the page itself, by dragging or with buttons.
- **Own HTML in a report (TB4):** an `html` part is never put in a page or run. `report-html.ts`, the same file in both repos, turns it into text, lists, tables, lines and uploaded images; anything else is left out and named on the screen. Scripts, styles that move things, links and files from other addresses are never used, because reports hold patient data. The API reads the code with `htmlparser2`, the browser with `DOMParser`.
- **Report images (TB4):** `POST /company/report-images` (PNG or JPEG by content, up to 1 MB and 3000 pixels a side) returns an id; `GET /company/report-images/{id}` shows it. Both need `test:manage`. A file is stored under its company, so another company's id finds nothing, and it is never replaced or deleted, because published versions stay. If one can't be read, the PDF says "Image not available" in its place.
- **What the technician records (TB5, TB6):** `POST /orders/{id}/tests/{orderTestId}/outcome` with `performed` also takes `answers` (the test's own questions) and `values` (`valueId`, `side`, `value`). Each list replaces what was saved. They may be unfinished until `submit-results`, which refuses with `orderTestIds` while a required answer, explanation or value is missing. A declined or skipped test keeps none. Each value is stored with the limits for the patient's age on the visit date, worked out again on submit in case the date of birth was corrected. The API and screens never compare the two. The order's `tests[].record` holds the questions, value boxes, answers and values; lists and drafts leave it out, and clinic staff get it only once the report is signed. The technician's screen does not show limits. Testing signatures cover the answers, values and test versions: changing one removes the signatures, so both people sign again. The rules are in `diagone-api/src/modules/orders/test-record.ts`.
- **The doctor's report (TB5, TB6):** an order's `reportForm` says which form it uses, fixed on submit. `by_test`, for every order submitted from now on, has a section for each ordered test: the measured values beside their limits, then the doctor's own `result`, `impression` and ready-made sentences. After those come the medical history, and CST if `cstSection` is on. `PUT /orders/{id}/report` and `POST .../report/finalize` take `findings` (`orderTestId`, `result`, `impression`) for performed tests only. A result stays null until the doctor chooses. Signing is refused with `orderTestIds`, and a message naming the tests, while a performed test has no finding (TB7): a result, or a written impression where `resultRequired` is off and the report prints the impression. `fixed`, for orders submitted earlier, keeps the old form, where the tests without a result field (Calorics, cVEMP, AHR, OAE) take `findings` too; adding a company's own test to such an open order moves it to `by_test`, because the old form has no place for it.
- **Send back (TB5):** before signing, `POST /orders/{id}/report/send-back` (`orderTestIds`, `reason`; `report:diagnose`) returns performed tests to the technician. The order is `test_in_progress` again, the doctor's result for those tests is cleared, and what was recorded is kept in `result_revision` and returned as `corrections`. The technician can change only those tests' answers, values, notes and files, then signs again; the patient does not. The report's due date stays. Clinic staff never get `corrections`. `correctionsSeen` stops a doctor from saving on a page opened before a correction. Orders on the `fixed` form have no Send back. The rules are in `diagone-api/src/modules/orders/report-form.ts` and `order-state.ts`.
- **Opening lines (P9):** the form's `answer` and `recommendation` are the report's Answer and Next step. They print under the title, after the patient's name and order number, and nowhere else. `finalize` refuses with 400, the line's name in the message and its key in `details.fields`, while one is empty or over 300 characters; `PUT .../report` takes up to 8000, so an older long draft is kept whole until the signer shortens it. `answer` is a key in the saved form, so there is no new column. A report signed before it has no `answer`, and the screen shows it as it was.
- **The report PDF (TB3, TB6):** for a `by_test` order the PDF has a section for each ordered test: its report wording, the measured values beside the limits for the patient's age, the answers, notes, file names, result and impression, all from the order's own test versions. A summary follows with the medical history, and CST if on. A ready-made sentence is printed only if the doctor picked it. The PDF never compares a value with its limits. A `fixed` order prints as before. The doctor's signature hash also covers the findings, answers, values, limits, test versions and last correction. The PDF is made once, at signing, and stored, so later changes never reach it. Its built-in fonts have no symbols such as `≥` or `Ω`: these are written out (`>=`, `ohm`), and a letter they cannot draw becomes `?`. The rules are in `diagone-api/src/modules/orders/services/report-pdf.ts` and `pdf-text.ts`.
- **Preparation sheet (TB4):** `GET /orders/{id}/preparation-sheet` returns a PDF for the patient: the visit, then each ordered test with the preparation text of the order's own version. It is made each time and not stored, so it shows the current booking and says when the time is not confirmed yet. It exists from submit until the visit starts, and only if a test on the order has instructions (`hasPreparation` on the order; otherwise 409). A test without any says so instead of being left out. Everyone who may see the order can open it, from the Appointment tab, and each opening is in the audit log.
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
- **Unfinished screens (SA14):** `GET` and `PATCH /admin/features` read and set `{ fax, invoice }`, kept in the `app_setting` row `features` (no row means off) and sent to every user as `SessionProfile.features`. In the frontend a route names its switch with `feature` in `lib/routes.ts`. The switches only show or hide screens: they still hold sample data, and the closed modules stay closed.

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
| 1    | `GET /scheduling/no-free-time`                                                      | Why nothing is free there, and another location with a time (O3). Names no technician                 |
| 1    | `POST /orders`, `PATCH /orders/{id}`, `POST /orders/{id}/submit`                    | Draft, edit, submit                                                                                   |
| 1    | `POST /orders/{id}/documents`, `GET .../documents/{docId}/download`                 | Order documents (PDF, PNG, JPEG)                                                                      |
| 1    | `GET /orders`, `GET /orders/{id}`                                                   | List and detail                                                                                       |
| 2    | `PUT /orders/{id}/insurance`                                                        | Insurer, payment type, total owed and which tests are verified. The existing screen matches this one. |
| 2    | `PUT /orders/{id}/tests/{orderTestId}/insurance`                                    | One test: covered, self-pay, denied or checking                                                       |
| 2    | `PUT /orders/{id}/call-confirmed`                                                   | Patient called                                                                                        |
| 2    | `POST /orders/{id}/move`                                                            | Change the held window                                                                                |
| 2    | `GET /orders/{id}/eligible-technicians`, `POST /orders/{id}/confirm`                | Pick a technician; confirm                                                                            |
| 2    | `GET /orders/{id}/move-to-today`, `POST /orders/{id}/move-to-today`                 | Move a confirmed visit to today (NS11)                                                                |
| 2    | `POST /orders/{id}/preparation-given`                                               | Record that the patient got the preparation instructions (NS13)                                       |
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

**Response rules:** success is `{ success, data, message?, meta? }`; errors add `error: { code, details, requestId }`. Lists use `limit` and `offset`, and `meta` returns them with `total`. `limit` is at most 200. Left out, it is 50, or 200 for `/practices`, `/providers`, `/roles`, `/admin/companies/{id}/roles`, `/company/tests`, `/slot-configs` and `/orders/{id}/activity`, which used to return every row. `/reference`, `/permissions` and the calendar are not paged. An order's `version` goes in the request body, and only `PATCH /orders/{id}` checks it.

### Company deadlines (DL1 to DL9)

Added 29 Dec 2026. What it must do is in [frd.md](frd.md), section 7b.

| Route                                             | Use                                                                                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `GET /company/deadlines`                          | The rules, defaults, limits, closed days, shared holidays and location time zones                                              |
| `PUT /company/deadlines`                          | Save the four numbers. Send `version`; `VERSION_CONFLICT` (409) when someone else saved first                                  |
| `GET /company/deadlines/history`                  | Who changed what, newest first (`limit`, `offset`)                                                                             |
| `PUT /company/deadlines/locations/{id}/time-zone` | Set a location's time zone                                                                                                     |
| `POST /company/deadlines/closed-days`             | Close a day. `CLOSED_DAY_HAS_VISITS` (409) lists the visits in `details.visits`; send `confirmVisits: true` to close it anyway |
| `DELETE /company/deadlines/closed-days/{id}`      | Open the day again                                                                                                             |

- **Access:** the routes need `company:profile` and the built-in `company_owner` role. The permission alone is not enough, because an owner can give it to a custom role.
- **Storage:** `company_deadline` (one row per company; no row means the defaults) and `company_closed_day`. The database checks the same limits as `common/utils/deadline-rules.ts`. `diagone_location.time_zone` holds the zone. The shared holidays stay in `app_setting`, key `holidays`.
- **Reading them:** `CompanyCalendarService.load(m, companyId)` reads the database each time, so a change applies at once. Booking uses `{ lock: true }`, so a visit cannot slip onto a day while the owner is closing it.
- **Saved dates:** the three hold times are saved when the hold is made, and `report_due_date` and `report_warning_date` when the results are submitted. Nothing recomputes them later, except that moving a visit makes a new hold. Results sent back and submitted again keep their first due date.
- **Reports already waiting** when this was released have no warning date, so they show "overdue" but never "due soon".
- **What the API returns:** `results.dueStatus` (`due_soon` or `overdue`), `appointment.onClosedDay`, `closed` on each capacity day, and `timeZone` on each location. The frontend shows these and does not work them out.
- **Not marked:** the clinic and technician calendars (`GET /scheduling/calendar`) do not say that a day is closed.
- **Release:** deploy the API first, with its migrations `1799700000000-CompanyDeadlines` and `1799800000000-ReportWarningDate`, then the frontend. Existing locations start on Chicago time, so each owner must check theirs.

### Owner's dashboard (OP1 to OP9)

Added 29 Dec 2026. What it must do is in [frd.md](frd.md), section 7c.

`GET /company/performance?days=7|30|90` (default 30) returns `CompanyPerformance`: `orderToSigned`, `latestSigned`, `reports` and `ordersByClinic`.

- **Access:** as for the deadlines: `company:profile` and the built-in `company_owner` role. The company comes from the token.
- **Where the times come from:** `patient_order.submitted_at` and `report.finalized_at`. The activity record is not read. Seeded orders have the times but no matching activity records.
- **Counting:** a few queries, whatever the number of orders, all through `AccessPolicyService.scopeOrders`. They select no patient column. The code is `diagone-api/src/modules/companies/performance.service.ts`.
- **Late:** "overdue" uses `reportDueStatus` with `todayIn` for the location, the same rule as the orders list. "Signed late" compares the date of signing at the location with `report_due_date`. "Waiting" is every order with results submitted and no signature, also when they were sent back (`UNSIGNED_REPORT`). A location's time zone is read now, so changing it can change which past reports count as signed late.
- **The old `/dashboard/summary`** stays closed (D4). Some of its queries mix companies, so nothing here uses it.
- **Screen:** `diagone-frontend/features/dashboard/OwnerDashboard.tsx`. Times are in the viewer's time zone, which is shown.
- **Home page (OP8):** `homeOf` in `diagone-frontend/lib/routes.ts` picks a role's first screen. The API still sends `dashboard` as every role's `home`; nothing was changed in the database.
- **Revenue (OP9):** the routes are gone from `lib/routes.ts`; `RevenueView.tsx` is kept, unused.
- **Release:** deploy the API first, then the frontend. There is no migration.

### Next step of an order (NS1 to NS5)

Added 29 Dec 2026. What it must do is in [frd.md](frd.md), section 7d.

- **Response:** `nextStep` on every order, in `GET /orders`, `GET /orders/{id}` and the reply to each change: `code`, `title`, `who` (null when nothing is left) and `actions` (`key`, `label`), the main one first.
- **Rules:** `diagone-api/src/modules/orders/next-step.ts`, a pure function of the order, the caller, the time and today's date at the location. Nothing is stored, so a step that depends on the date is right after midnight.
- **Where it runs:** `OrderStore.load` and `loadMany`, after the date marks. It adds at most one query to a list, whatever its length: the caller's licence, only for a lab specialist with unsigned reports.
- **Buttons are not security.** Each route still checks its own permission.
- **Insurance** is read from the tests, not from the status, so a test added after verification asks for insurance again.
- **Sent back** is read as `test_in_progress` with `results_submitted_at` set, because lists do not load the corrections.
- **No button** on Received, Needs information (only intake makes them, and it is closed) or Delivery failed (delivery is a stand-in, B10).
- **Order page:** `diagone-frontend/features/orders/NextStepCard.tsx` shows the step and only decides where each button goes. It replaced the page's own banners and header buttons.
- **Insurance after a change of tests (F1):** changing the tests of a submitted order sets `new` or `insurance_verified` again from the tests. `POST /orders/{id}/confirm` also checks every test itself, and answers `INSURANCE_NOT_VERIFIED`.
- **Release:** API first, then the frontend. There is no migration.

### Warnings and the visit day (NS8 to NS11)

Added 29 Dec 2026.

- **Response:** `warnings` on every order, in lists too: `code` (`report_due_soon`, `report_late`, `visit_not_today`, `preparation_not_given` from NS13, and `hearing_test_missing` from NS14), `title` and `actions`, like those of the next step. The list is empty when there is nothing this person should know.
- **Rules:** `diagone-api/src/modules/orders/warnings.ts`, a pure function run by `OrderStore` beside the next step. It adds no query.
- **Only on the opened order:** a technician's warning about a visit that is still to come. In a list, every coming visit would have it.
- **Late:** `reportDueStatus` and `UNSIGNED_REPORT` (`common/utils/deadline-rules.ts`) are the one rule for the order, the lists and the owner's figures. Results sent back are included, because the due date stays.
- **Start:** `POST /orders/{id}/start` answers `VISIT_NOT_TODAY` (409) on any other day, and `POST .../no-show` before the visit's day. History, signatures, outcomes and files need `test_in_progress`; before, the API took them from a scheduled visit too. A session that runs past midnight stays open.
- **Move to today** (`booking:confirm`): `GET /orders/{id}/move-to-today` lists who is free today in each window. `POST` moves the visit; `windowId` and `technicianId` are optional and default to what is booked. The order stays `scheduled`, with its patient call and hold. `TECHNICIAN_NOT_ELIGIBLE` (409) when that technician is not free. Only for a confirmed visit, and not on a weekend, holiday or closed day.
- **Order page:** warnings are above the next step in `NextStepCard.tsx`. A button that the next step already has is not shown twice.
- **Release:** deploy the API and then the frontend soon after. With the old frontend a technician can still press "Start session" on the wrong day and gets the API's message. There is no migration.

### Next step and warnings in lists (NS12)

Added 29 Dec 2026.

- **Schedule:** each row of `GET /scheduling/calendar` has `nextStep` and `warnings`, from `OrderStore.loadMany`, so it always agrees with `GET /orders`. The number of queries does not grow with the number of visits. Clinic staff get the rows without `technicianId` (O3, B9).
- **`nextStep.isYours`:** the signed-in person has to do the step now. It is false when they can only wait, also on a coming visit that operations could move to today. The order page, the list and the schedule read it; none works it out.
- **Screens:** `NextStepSummary` shows both in the orders list and the operations schedule. The clinic and technician calendars have no room for the words, so they show a warning sign, and both in the tooltip. `needsYou` counts the days on the operations calendar; it replaced the screen's own rule, which knew only about insurance, the patient call and no-shows.
- **Buttons:** `lib/next-step.ts` knows which screen a button opens. For a dialog on the order's page it remembers the button in memory, never in the browser's storage, and the page opens the dialog if the API still offers it. A button that saves at once never runs that way.
- **Release:** deploy the API first. The new schedule screen needs `nextStep` and `warnings`. There is no migration.

### Preparation given (NS13)

Added 29 Dec 2026.

- **Route:** `POST /orders/{id}/preparation-given` with `how` (`printed`, `phone`, `other`), for `order:create`. It answers 409 when no test on the order has instructions, once the visit has started, and when it is marked already. It only records; nothing is sent. The audit log keeps who and how.
- **Response:** `preparationGiven` (`at`, `by`, `how`) on the order, not in lists. The warning is `preparation_not_given`, in lists and on the schedule too, with the button `mark_preparation_given`.
- **Who is warned:** `order:create` without `report:diagnose`, and `booking:confirm`. Doctors hold `order:create` as well, so they can mark it on the Appointment tab, but they get no warning.
- **Cleared** in `BookingService.move` and `OrdersService.update`; `moveToToday` keeps it.
- **In lists:** `OrderStore` asks the database which test versions have instructions, in one more query whatever the number of orders. `hasPreparation` uses the same answer.
- **Data:** four nullable columns on `patient_order`: `preparation_given_at`, `_how`, `_by` and `_by_id`.
- **Release:** deploy the API first, with its migration `1799900000000-PreparationGiven`, then the frontend. Visits that are already confirmed show the warning until someone marks them.

### Required hearing test (NS14)

Added 29 Dec 2026.

- **Setting:** `needsHearingTest` in a test version's `profile`. It is optional, and left out means no, so every older version means no. An order keeps the version it was submitted with. It is on the Details section of the test's page.
- **Warning:** `hearing_test_missing`, with the button `upload_hearing_test`, for `order:create` without `report:diagnose`, `testing:perform` and `booking:confirm`. Results sent back do not bring it back.
- **Upload:** the existing `POST /orders/{id}/documents` with the kind `hearing_test`. `HearingTestDialog` opens from the order, the lists and the schedule.
- **In lists:** the query for preparation instructions (NS13) answers this too, so there is no extra query.
- **Release:** deploy the API first: the old API refuses the setting when a test is saved. There is no migration.

### AI summary draft (AI1 to AI11)

Added 29 Dec 2026. What it must do is in [frd.md](frd.md), section 7.

- **`POST /orders/{id}/report/summary-draft`** (no body; `report:diagnose` or `report:sign_lab`) returns `SummaryDraft`: `summary` and `recommendation` (each sentence with `orderTestIds`), `notMentioned` (performed tests no sentence used) and `left`. It reads the saved findings, so save first. It changes nothing in the report or the order's `version`.
- **`POST /orders/{id}/report/summary-draft/used`** (no body) records that the signer copied text from a draft.
- **`summaryDraft: { left }`** on `GET /orders/{id}` and the reply to `PUT .../report` is sent only when the caller may ask for a draft. Show no button without it.
- **Refusals:** 403 `SIGNER_NOT_ALLOWED`; 409 `LICENCE_INVALID`, `DRAFT_OFF`, `DRAFT_LIMIT`, `DOCUMENT_LOCKED` or `ORDER_INVALID_STATE`; 400 `VALIDATION_FAILED` (a finding is missing) or `DRAFT_IDENTIFIERS`, both with `orderTestIds`; 422 `DRAFT_NOT_MADE`.
- **The steps** are in `services/summary-draft.service.ts`: lock the order, check, take out identifying details, count, unlock, ask the AI, check the reply. The order is not locked while the AI writes.
- **The rules** are pure functions in `src/modules/orders/summary-draft/`: `deidentify.ts` (AI3), `draft-prompt.ts` (what is sent and the reply's schema) and `draft-check.ts` (AI5, AI6). A sentence may use only words from the findings it cites and a short list of neutral words, so a good sentence is sometimes dropped.
- **What AI3 cannot see:** a misspelt name, or a name that is not on the order, such as a relative's.
- **The provider** is `SummaryWriter`; `ClaudeSummaryWriter` is the only class that knows it. It uses `claude-opus-5-6` at effort `medium`, one retry, and 30 seconds in total. Anthropic keeps requests to this model for 30 days: agreed for made-up patients only, and to be decided again before real ones.
- **Data:** `report.summary_drafts` (null: none), read and written only by the draft service. `findingsSummary` is a key in the saved form, so it has no column.
- **Screen (AI11):** `diagone-frontend/features/diagnosis/SummaryDraft.tsx`, with its rules in `lib/summary-draft.ts`. The page saves the report before it asks. The draft is kept only while the page is open, never in browser storage. The data route allows 60 seconds.
- **Proof:** `npm run proof:summary-draft` checks 20 made-up cases and sends nothing. With `-- --paid <file>.csv` it makes 20 paid calls, through the same code as the app, and writes a CSV with empty columns for a clinician: kept, small edits, rejected, why. It uses no database.
- **Release:** `ANTHROPIC_API_KEY` on the API only. Deploy the API first, with migration `1800000000000-SummaryDraftCount`, then the frontend. Tests replace `SummaryWriter` and never use a key.

### Lists of orders (NS7)

Added 29 Dec 2026.

- **Response:** `GET /orders` sends `OrderSummary` (in `domain.ts`), not the whole order: number, status, patient, practice, location, visit, test codes and insurance result, kinds of documents, results and due dates, report signing and delivery, and `nextStep`. Signatures, notes, history, file details and the report's text come only with `GET /orders/{id}`.
- **Same names, same rules:** each field has the same name and value as on the order, so the response interceptor hides the same things (technicians, draft reports).
- **Loading:** `OrderStore.loadMany` reads the columns named in `LIST_SELECT` (`order.mapper.ts`). Tests, documents and deliveries are read apart, because joining them repeats the order for every combination. To show something new in a list, add it to the select and to `OrderSummary`; a column that is not selected does not compile.
- **Measured** on a local database with 1,007 made-up orders and pad signatures of about 16 KB. The whole list for operations (954 orders, five requests) went from 5.8 s and 37.6 MB to about 0.15 s and 1.3 MB.
- **Release:** the frontend works with either API, so the order does not matter. There is no migration.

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
- **H4. Booking dates.** Clinics can book only from the company's booking notice: 3 business days ahead by default. **This does not block the demo:** the API lets a technician start any `scheduled` visit, whatever its date, so one order can run through all four flows in one sitting. The company owner can change the deadlines (section 3, Company deadlines).
- **H5. Seeding.** The hosted app runs as production, where the seed is refused. It has to be run from a developer's machine against the hosted database. `seed:reset` **deletes everything first**, so take care which database it points to.
- **H6. Time zone.** Settled 29 Dec. For bookings, holds and reports, "today" is the date at the location and deadlines are at 5:00 PM there. Before, the API used UTC. Signer licence dates still use UTC.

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
