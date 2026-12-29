# Diagone: functional requirements for the 22 January demo

**Status:** draft for review · 22 Dec 2026 · Owner: Anirudh Chauhan · Goes in `docs/` in both repos

This document says what the four demo flows must do, and how to check each one. How they are built is in [specs.md](specs.md). Dates and owners are in [plan.md](plan.md).

## 1. How to read it

| Mark       | Meaning                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------- |
| (none)     | From the Dated Plan (22 Dec) or the Gate 1 brief                                             |
| `[DESIGN]` | From the design documents                                                                    |
| `[CODE]`   | From the existing API or frontend code, read on 22 Dec                                       |
| `[GUESS]`  | My choice, because nothing settles it. Please confirm or change.                             |
| C1, B1, W1 | A conflict (C), or a known fault in the API (B) or frontend (W). All are listed in specs.md. |

**API today** in the tables shows how far the API code already goes: **Yes**, **Partly** or **No**. It comes from reading the code, not running it. **On the screens, every flow still uses sample data**, so all frontend work is still to do.

## 2. Scope

| #   | Flow               | User         | Result                                                                 |
| --- | ------------------ | ------------ | ---------------------------------------------------------------------- |
| 1   | Order              | Clinic staff | An order with patient, tests, location and time is saved and submitted |
| 2   | Confirm and assign | Operations   | Insurance recorded per test, technician assigned, order confirmed      |
| 3   | Result upload      | Technician   | Outcome and result file saved per test, results submitted              |
| 4   | Report PDF         | Doctor       | Report signed; real PDF stored and downloadable                        |

**A flow is done when** it saves to the hosted database, shows on the hosted link with no sample data, and has a test.

**Out until after 22 Jan:** report email, superbill codes, Medicare coverage flag, fax and email intake, clearinghouse eligibility check, test device import, billing claims and invoices, training, messaging and tasks.

**Also not in the demo** `[GUESS]`**:** two-factor sign-in, notifications, no-show and reschedule screens, follow-up orders for declined tests, dashboards (except the owner's, section 7c), calendars and admin screens.

## 3. Who uses it

Diagone is sold to companies such as Topple that provide vestibular diagnosis to clinics (Anirudh, 22 Dec). That company is the **operator**. The **practice** is the clinic that refers the patient.

| Role           | Works for | Sees                                   |
| -------------- | --------- | -------------------------------------- |
| Clinic staff   | Practice  | Their practice's orders                |
| Operations     | Operator  | All orders                             |
| Technician     | Operator  | Visits assigned to them                |
| Doctor         | Practice  | Their practice's orders `[CODE]`       |
| Lab specialist | Operator  | Orders at their Diagone locations (L2) |

| ID  | Requirement                                                                                                               | How to check                                                                                              | API today                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| A1  | Each person signs in with their own account. No shared password.                                                          | Four people sign in with four different passwords                                                         | Partly: demo accounts share one password (B11) |
| A2  | A record outside a person's access is reported as not found.                                                              | A second practice's clinic user opens the order's address and sees "not found"                            | Yes                                            |
| A3  | Every patient is synthetic.                                                                                               | Review the seed data                                                                                      | Yes                                            |
| A4  | A diagnosis is visible only to the doctor until it is signed. `[GUESS]`                                                   | While the report is a draft, clinic staff and the technician cannot see it, on screen or in the API reply | No (B8)                                        |
| U1  | The demo shows one operator, with a made-up name unless Topple agrees to be shown. `[GUESS]`                              | Read the screens                                                                                          | Seed data says "Diagone"                       |
| U2  | Screens and the PDF show the operator's name where they mean the company doing the test. The name comes from one setting. | Change the setting; every screen and the PDF change                                                       | No                                             |

## 4. Flow 1: Order

**Clinic staff.** Find or add a patient; choose provider, tests and diagnosis codes; choose location and time; add documents; review and submit.

| ID  | Requirement                                                                                                                                                   | How to check                                                                            | API today                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| O1  | Submitting saves the order with status `new`.                                                                                                                 | Submit, sign out, sign in: it is still there                                            | Yes                                                              |
| O2  | The order list and detail read only from the API.                                                                                                             | The order shows in a second browser                                                     | Yes                                                              |
| O3  | A time shows only if a technician at that location is free and can do every test. Clinic staff see neither technician names nor how many are free `[DESIGN]`. | Book the last free technician; the time disappears. Read the API reply as clinic staff. | Partly: slots are right, but names and counts are sent (B9)      |
| O4  | Submitting holds one technician session. If the time has just gone, the user is told and sees fresh times.                                                    | Two users submit for the last place at once: one succeeds, one gets the message         | Yes                                                              |
| O5  | Pressing Submit twice makes one order, and never changes an order that is already booked.                                                                     | Double-click; send submit again on a confirmed order                                    | No (B5, B6)                                                      |
| O6  | A missing required field is named on its own step.                                                                                                            | Try each step empty                                                                     | Partly: the API does not check diagnosis codes or documents (B7) |
| O7  | Uploaded documents open from the order.                                                                                                                       | Upload a PDF and a photo, restart the API, open both                                    | No (B2, B4)                                                      |
| O8  | A patient can be found by name or MRN. `[CODE]`                                                                                                               | Search both                                                                             | Yes. Birth date and phone are in the design, not the code.       |
| O9  | An unfinished order can be saved as a draft and finished later.                                                                                               | Save, sign in again, submit                                                             | Yes, once patient, provider, location and one test are chosen    |

**Required:** patient, provider, at least one test, at least one ICD-10 code, location, date and time, demographics document, insurance card. Self-pay patients do not need an insurance card `[CODE]`. Hearing test and office notes are optional.

**Rules** `[CODE]`**:** five times a day, business days only, and no sooner than the company's booking notice (3 business days by default). An unconfirmed hold is released 1 business day before the visit by default, at 5:00 PM at the location. The company owner can change these (section 7b).

## 5. Flow 2: Confirm and assign

**Operations.** Open a new order; record insurance; call the patient; choose a technician; confirm.

| ID  | Requirement                                                                                          | How to check                                                   | API today                                       |
| --- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------- |
| F1  | The order becomes `insurance_verified` only when every test is covered or self-pay.                  | Mark one test denied: it stays `new`                           | Yes                                             |
| F2  | Confirm is refused until insurance is verified and the patient has been called.                      | Try each one missing                                           | Partly: the call is checked on screen only (B7) |
| F3  | Only technicians at that location, free then and able to do every test, can be chosen.               | Compare the list with skills and leave                         | Yes                                             |
| F4  | Confirming sets `scheduled`. The clinic sees date, time and location; the technician sees the visit. | Sign in as each                                                | Yes                                             |
| F5  | A technician never has two patients in one session.                                                  | Two people confirm the same technician at once: one is refused | Yes                                             |
| F6  | Changing the time before confirming frees the old one and resets the hold.                           | Move an order; the old time returns                            | Yes                                             |

Insurance is recorded per test as covered, self-pay, denied or checking, with insurer and amount owed. Prior authorization is not shown `[GUESS]`.

## 6. Flow 3: Result upload

**Technician.** Start the visit; fill in medical history; record each test; collect signatures; upload result files; submit.

| ID  | Requirement                                                                    | How to check                         | API today                                                         |
| --- | ------------------------------------------------------------------------------ | ------------------------------------ | ----------------------------------------------------------------- |
| R1  | Starting a visit sets `test_in_progress`.                                      | Start one                            | Yes                                                               |
| R2  | A result file is accepted only for a test marked performed. `[CODE]`           | Upload to a pending test: refused    | Yes                                                               |
| R3  | Only PDF files are accepted, checked on the server.                            | Rename an image to `.pdf`: refused   | Yes. The size limit is 50 MB in the API but lower on Vercel (W6). |
| R4  | Result files still open after the API restarts.                                | Upload, restart, open                | No (B1, B4)                                                       |
| R5  | Submit is refused if any test has no outcome, or a performed test has no file. | Try both                             | Yes                                                               |
| R6  | After submit the order is `pending_result` and is in the doctor's list.        | Sign in as the doctor                | Yes                                                               |
| R7  | Patient and technician sign on screen before submit.                           | Submit with one missing: refused     | Partly: a signature with no drawing is accepted (B7)              |
| R8  | Medical history must be recorded before submit. `[CODE]`                       | Submit without it: refused           | Partly: an empty form is accepted (B7)                            |
| R9  | A declined test records a reason, an explanation and the patient's signature.  | Decline without a signature: refused | Yes                                                               |

Medical history is the 14-question form already in the API. The API also has a `skipped` outcome that needs no reason; do not offer it in the demo `[GUESS]`.

## 7. Flow 4: Report PDF

**Doctor.** Open the results; fill in the form; preview; confirm and finalize. The PDF is made and stored.

| ID  | Requirement                                                                                                                                                                                                       | How to check                                                     | API today                                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------- |
| P1  | Finalize is refused if the confirmation is not ticked or a required field is empty, or while a performed test has no finding (TB7).                                                                               | Try each                                                         | Partly: only the tick is checked (B7)                           |
| P2  | Finalizing makes a real PDF from the saved data.                                                                                                                                                                  | Open it                                                          | No: only a file name is saved (B3)                              |
| P3  | The PDF shows practice, patient name and birth date, order number, visit date and location, tests with outcomes, every form field, the confirmation, and the doctor's name with signing time. `[GUESS on layout]` | Compare with the order                                           | No (B3)                                                         |
| P4  | The tick is saved as the doctor's e-signature: account, name, time, IP address, device, version and a hash of the content. The name comes from the account.                                                       | Send a different name in the request: the account's name is kept | Partly: the name is taken from the request (B7)                 |
| P5  | A signed report cannot be edited.                                                                                                                                                                                 | Save after finalizing: refused                                   | Yes. Corrected versions are not built, and are not in the demo. |
| P6  | People allowed to see the order can download the PDF. There is no public link.                                                                                                                                    | Clinic staff download it; another practice cannot                | No (B2, B3)                                                     |
| P7  | Finalizing sends nothing, and nothing says it did. The order stays `result_finalized`.                                                                                                                            | Finalize; read the order and the messages                        | No: it is marked as delivered by email and fax (B10)            |
| P8  | The doctor can open every result file before signing.                                                                                                                                                             | Open each                                                        | No: there is no download route (B1)                             |

**Form fields** `[CODE]`

| Field                                                                | Type                          | Required on screen today        |
| -------------------------------------------------------------------- | ----------------------------- | ------------------------------- |
| Medical history                                                      | Text                          | Yes                             |
| Cervical screening test (CST): impression; notes                     | List; text                    | No                              |
| CST result                                                           | Normal or abnormal            | Yes                             |
| CTSIB, tympanometry, auditory brain response: interpretation; result | On or off; normal or abnormal | Result, if interpretation is on |
| Otoacoustic emission: interpretation                                 | On or off                     | No                              |
| oVEMP                                                                | Normal or abnormal            | No                              |
| Right amplitude; left amplitude                                      | Text                          | No                              |
| Electrocochleography impression                                      | Text                          | No                              |
| Recommendation                                                       | Text                          | Yes                             |

Use the same required fields in the API `[GUESS]`. **For a clinician:** the CST result is always required, but CST is not one of the nine orderable tests. Calorics, cVEMP and active head rotation can be ordered but have no field. Are both intended?

From 29 Dec 2026 (TB7) the old form also asks for a result and impression for each performed test that has no result field: calorics, cVEMP, active head rotation and otoacoustic emission. The other five need their own field filled in when they were performed.

**Who signs: the lab's own specialist** (Added 28 Dec 2026, Anirudh.)

| ID  | Requirement                                                                                                                                                                                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | Each Diagone location chooses who signs its test reports: the referring doctor (the default, as before) or the lab's own specialist. A company admin (`practice:admin`) changes it. A report keeps the signer it had when its results were first submitted.                                                                                         |
| L2  | The lab specialist (built-in role, location scope, permission `report:sign_lab`) reads the results and signs the reports at their locations. Where the lab signs, the referring doctor cannot write or sign the report, and does not see the unsigned draft.                                                                                        |
| L3  | The specialist signs only with a valid licence on their account: profession (audiologist or physician), number, state and expiry date, not expired. The licence is part of the signed content and shows under the signature on the PDF. The signer's name comes from the account.                                                                   |
| L4  | In a technician-run lab, the person who ran the test (submitted the results, or was the booked technician) cannot write or sign its report. An audiologist who ran the test can.                                                                                                                                                                    |
| L5  | Before signing, the specialist can send tests back to the technician with a reason, the same "Send back" the referring doctor uses (TB5). The order returns to testing, the technician sees the reason, corrects those tests and submits again. Only orders with the per-test report have "Send back"; orders placed before it keep the fixed form. |
| L6  | Once the specialist has signed, the referring doctor sees the signed report and can add their own diagnosis as a separate entry. The signed report and its PDF never change, and an entry is never edited.                                                                                                                                          |

Refused attempts (wrong signer, invalid licence, ran the test) are recorded under N7.

## 7a. Super admin and companies

Added 22 Dec 2026 (Anirudh). Diagone runs many operators on one system. Each operator is a **company**, kept apart from the others now rather than later. A **super admin** works for Diagone: they create companies, invite each company's owner and keep the built-in roles that every company shares. They never see a company's patients or orders. Each company owner then manages their own users and roles.

| ID   | Requirement                                                                                                                                                                                                                                                                             | How to check                                                                                                                        | API today |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------- |
| SA1  | Every user, role, practice, location, technician, provider, patient and order belongs to one company. Super admins belong to none.                                                                                                                                                      | Read the schema after the migration                                                                                                 | Yes       |
| SA2  | Existing data moves to the default company ("Demo operator") with no change in behaviour.                                                                                                                                                                                               | The full e2e suite passes after the migration                                                                                       | Yes       |
| SA3  | A suspended company's users cannot sign in, and their sessions end.                                                                                                                                                                                                                     | Suspend; try to sign in and refresh                                                                                                 | Yes       |
| SA4  | A user never sees another company's records. Each one answers "not found".                                                                                                                                                                                                              | Company B's users open company A's addresses                                                                                        | Yes       |
| SA5  | User lists, reference data, audit and practices show only the company's own. The shared catalog (standard tests, ICD-10 codes, standard question sets, settings, permission keys) is changed only by a super admin. A company adds and changes its own tests (TB1 to TB6).              | Compare A and B                                                                                                                     | Yes       |
| SA6  | Only a super admin can list, create, rename, suspend and reactivate companies. Anyone else gets "not found".                                                                                                                                                                            | Try as an owner: 404                                                                                                                | Yes       |
| SA7  | Creating a company creates its roles, its owner and a one-time set-password link, shown once to the super admin. Nothing claims it was emailed.                                                                                                                                         | Create; read the response and the screen                                                                                            | Yes (API) |
| SA8  | A new link ends the earlier unused ones.                                                                                                                                                                                                                                                | Make two; the first refuses                                                                                                         | Yes       |
| SA9  | The owner sets a password from the link and signs in to an empty company with its own roles.                                                                                                                                                                                            | Use the link                                                                                                                        | Yes       |
| SA10 | The built-in roles are shared by every company. Only a super admin edits them, and a change reaches every company at once. A company changes a built-in role by cloning it into a custom role of its own; custom roles stay inside the company. (Changed 23 Dec 2026, Anirudh: U1, U2.) | Edit a built-in role as super admin; check two companies. As an owner, edit a built-in role (refused), then clone and edit the copy | Yes       |
| SA11 | A company role is never a Super Admin role, and never holds a platform permission. Nobody grants a permission they do not hold. The Super Admin role holds only platform permissions (U3).                                                                                              | Try each                                                                                                                            | Yes       |
| SA12 | The owner role cannot be deleted or lose `user:manage` or `role:manage`.                                                                                                                                                                                                                | Try both                                                                                                                            | Yes       |
| SA13 | A company's owner edits the company's own logo and report contact details (phone, fax, email, website) on a Company profile screen. Not its name or status (SA6). Other roles may not, and no company reaches another's. (Added 25 Dec 2026, Anirudh.)                                  | As the owner, change a phone and the logo, then sign a report. As operations: refused. As company B's owner: only B's profile       | Yes       |

### Test builder

Added 28 Dec 2026 (Anirudh). Built in steps; the last column says what works now.

| ID  | Requirement                                                                                                                                                                                                                                                                  | How to check                                                                | API today |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------- |
| TB1 | A company's own tests are seen, ordered, priced and assigned only inside that company.                                                                                                                                                                                       | Use company A's test as company B: refused, like a test that does not exist | Yes       |
| TB2 | A test has numbered versions. A published version never changes.                                                                                                                                                                                                             | Change one in the database: refused                                         | Yes       |
| TB3 | An order keeps the test versions, history questions and CST setting it was submitted with.                                                                                                                                                                                   | Publish a change; open an older order                                       | Yes       |
| TB4 | A user with "Manage tests" (the owner by default) turns tests on or off, adds tests, and sets questions, history questions, values, limits by age, preparation and the report template, with a preview.                                                                      | Do each as the owner; as operations: refused                                | Yes       |
| TB5 | The technician enters measured values. The doctor sees them read-only, and may send them back before signing.                                                                                                                                                                | Correct one; both numbers are kept                                          | Yes       |
| TB6 | The app shows a value beside its limits and never says whether it is normal. Only the doctor does.                                                                                                                                                                           | Enter a value far outside the limits: no label anywhere                     | Yes       |
| TB7 | A report cannot be signed while a performed test has no finding: normal or abnormal, or a written impression if the test's setting lets the choice be left out. The refusal names every such test. A test that was not performed needs no finding, and the report shows why. | Order two tests, fill in one, sign: refused, and the other is named         | Yes       |

**Not in this phase:** invitation email, owner screens for users and roles (owners use the API until then), a per-company order prefix (C11), deleting a company, moving a user between companies.

## 7b. Company deadlines

Added 29 Dec 2026, Anirudh. Each company sets its own deadlines. This replaces the fixed values in the older documents. All numbers are business days: no weekends, shared holidays or the company's own closed days.

| Setting                    | Default | Limits                                       |
| -------------------------- | ------- | -------------------------------------------- |
| Verify insurance within    | 1       | 1 to 3 after the request                     |
| Release unconfirmed visits | 1       | 1 to 3 before the visit                      |
| Report due within          | 2       | 1 to 10 after the results are submitted      |
| Show "due soon"            | 1       | 0 (off) to one less than the report due days |

Two values follow from these and are not set by hand. The **decision deadline** is one day before the release. The **booking notice** is verify + release + 1, so 3 by default.

| ID  | Requirement                                                                                                                                                                                | How to check                                                     | API today |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- | --------- |
| DL1 | Only the company owner sees and changes the settings, on the Settings tab of Company profile. A custom role with the same permission is refused, and the refusal is recorded.              | Open it as the owner; call the route as operations               | Yes       |
| DL2 | A value outside its limits is refused. The new booking notice shows before saving.                                                                                                         | Send a release of 4 days; change the release on the screen       | Yes       |
| DL3 | A change never moves a date already set on an order. If staff move a visit, its new dates use the current settings.                                                                        | Change every setting; open an older order                        | Yes       |
| DL4 | Deadlines are at 5:00 PM in the location's time zone, and "today" is the date there. The owner sets each location's zone. A new location gets its state's zone.                            | Compare an order in Texas with one in New York                   | Yes       |
| DL5 | The owner can close extra days. If a day has visits, the owner sees the order numbers and must confirm. The visits stay booked.                                                            | Close a day that has a visit                                     | Yes       |
| DL6 | A visit on a closed day shows "Booked on a closed day" to operations and technicians. The day stays on the operations schedule and takes no new visits.                                    | Open the orders list and the schedule                            | Yes       |
| DL7 | A report waiting for its signature shows "due soon" from its warning date, to doctors, lab specialists and operations, and "overdue" after its due date. On screen only: no email is sent. | Read the list on the warning date and the day after the due date | Yes       |
| DL8 | Every change records who made it, when, and the old and new values. The owner sees this history on the Settings tab.                                                                       | Change a value; read the history                                 | Yes       |
| DL9 | One company's settings and closed days never affect another company.                                                                                                                       | Close a day in company A; book it in company B                   | Yes       |

## 7c. Owner's dashboard

Added 29 Dec 2026. This replaces the sample dashboards of every company role.

| ID  | Requirement                                                                                                                                                                                                                                                                                                                                                                  | How to check                                                                                                    | API today   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------- |
| OP1 | The owner's dashboard shows real figures for the last 7, 30 (the default) or 90 days: that many times 24 hours, up to now. Any other period is refused.                                                                                                                                                                                                                      | Send `days=8`: refused                                                                                          | Yes         |
| OP2 | It shows how many reports were signed in the period, and the average and median time from the order being submitted to the report being signed, in real elapsed time. With none signed it shows no time, not 0. Orders with no submitted time are left out.                                                                                                                  | Take orders from submit to signed; compare with "Order submitted" and "Report finalized" in the activity record | Yes         |
| OP3 | It lists the 10 latest reports signed in the period: order number, clinic, both times and the time taken. Times under 1 hour are in minutes. The order number opens the order.                                                                                                                                                                                               | Sign a report; it is first in the list                                                                          | Yes         |
| OP4 | It shows how many reports wait for a signature and which of them are overdue, now, whatever the period; and how many were signed in the period after their due date. A report is late from the day after its due date, by the date at the order's location. Results sent back to the technician still count as waiting, and as overdue once late (changed 29 Dec 2026, NS9). | A report due today is not late. Compare a location in another time zone                                         | Yes         |
| OP5 | It counts the orders submitted in the period by clinic, highest first. Cancelled orders are included and the screen says so. Drafts are not.                                                                                                                                                                                                                                 | Cancel a submitted order: the count stays                                                                       | Yes         |
| OP6 | The figures hold no patient name, id, date of birth or diagnosis.                                                                                                                                                                                                                                                                                                            | Read the API reply                                                                                              | Yes         |
| OP7 | Only the built-in Company Owner role sees them, for its own company. Every other role is refused, a custom role with the same permission and a super admin included, and the refusal is recorded.                                                                                                                                                                            | Call the route as each role, and as a second company's owner                                                    | Yes         |
| OP8 | Every other company role starts on Orders and has no Dashboard in its menu. An old dashboard link opens the same screen. A role that cannot open Orders starts on the first screen it can open. The Super Admin's dashboard is unchanged.                                                                                                                                    | Sign in as each role; open `/dashboard`                                                                         | Screen only |
| OP9 | The revenue pages are hidden from everyone, because their numbers are made up.                                                                                                                                                                                                                                                                                               | Open `/dashboard-revenue`: not found                                                                            | Screen only |

## 7d. Next step and warnings

Added 29 Dec 2026, Anirudh. Built in steps; the table lists what works now. Where the older sections disagree, this one wins.

| ID   | Requirement                                                                                                                                                                                                                                                                                                                                                                                             | How to check                                                                | API today |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------- |
| NS1  | Every order has one next step, with who has to do it, by fixed rules in the API. No AI, and no screen works it out for itself.                                                                                                                                                                                                                                                                          | Read an order in each status                                                | Yes       |
| NS2  | The step comes with buttons only for what the signed-in person's role may do. Everyone else sees who they are waiting for.                                                                                                                                                                                                                                                                              | Read the same order as operations and as clinic staff                       | Yes       |
| NS3  | The order page, the lists and the reply to every change give the same step for the same person.                                                                                                                                                                                                                                                                                                         | Compare the list with the order                                             | Yes       |
| NS4  | "Today" is the date at the order's location.                                                                                                                                                                                                                                                                                                                                                            | Compare a location in another time zone                                     | Yes       |
| NS5  | The step names a role, never a technician. Clinic staff are not told that results were sent back: they read "The technician is finishing the results".                                                                                                                                                                                                                                                  | Send results back; read the order as clinic staff                           | Yes       |
| NS6  | The order page shows the step at the top, with its buttons.                                                                                                                                                                                                                                                                                                                                             | Take an order from draft to signed                                          | Yes       |
| NS7  | A list of orders loads only what it shows, with the same values and the same hiding rules as the order itself. A longer list takes no more database queries.                                                                                                                                                                                                                                            | Compare the list with the order for each role                               | Yes       |
| NS8  | An order shows warnings to the people who can fix them and to operations, by fixed rules in the API, in lists and on the order. Each has a button when the person may fix it. A warning blocks nothing by itself.                                                                                                                                                                                       | Read the same order as each role                                            | Yes       |
| NS9  | "Report due soon" shows from the saved warning date and "report late" from the day after the due date, until the report is signed. That includes results sent back to the technician, who sees it with "Correct results". The signer gets "Write report". Clinic staff see the late status, without a button.                                                                                           | Send a late report back; read it as each role                               | Yes       |
| NS10 | A confirmed visit whose day has passed warns operations (Move visit, Move to today) and its technician (Record no-show). A technician who opens a visit booked for a later day is told it is not today.                                                                                                                                                                                                 | Let the day pass; open a visit early                                        | Yes       |
| NS11 | A visit starts only on its own day, by the date at its location, and nothing can be recorded before it starts. A no-show can be recorded from that day on. Operations can move a confirmed visit to today: the time, technician and patient call are kept if the technician is free, otherwise operations picks another. Not on a closed day. Corrections of sent-back results are not tied to the day. | Start a visit early; move it to today; start it                             | Yes       |
| NS12 | The orders list and the schedule show the same next step and warnings as the order. A warning's button there opens the screen or dialog that fixes it. On the operations calendar, the number on a day counts the visits with a warning or with a next step for the signed-in person.                                                                                                                   | Compare the list and the schedule for each role; press a button in the list | Yes       |

## 8. Requirements for every flow

| ID  | Requirement                                                                                                                                                                                                                                                                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | Every screen has loading, empty and error states. An error says what to do and keeps what the user typed.                                                                                                                                                                                                                               |
| N2  | A button cannot be pressed again while its action is running.                                                                                                                                                                                                                                                                           |
| N3  | No patient or order data is kept in the browser's storage.                                                                                                                                                                                                                                                                              |
| N4  | Each change to an order, and each opening of an order or file, is recorded in the audit log with who and when.                                                                                                                                                                                                                          |
| N5  | Logs hold IDs, not patient details.                                                                                                                                                                                                                                                                                                     |
| N6  | The four flows work in current Chrome and Edge on a laptop, and flow 3 on a tablet. `[GUESS]`                                                                                                                                                                                                                                           |
| N7  | Refused access (a screen, a route, a record outside the caller's scope) and refused signing are recorded, even when the action is rolled back, and appear in the activity list with who, what and when (with the time zone). Activity text shows company and user names, not IDs, and no patient details. (Added 28 Dec 2026, Anirudh.) |

## 9. Acceptance test: 8 January and demo day

On the hosted link, with four separate sign-ins:

1. Clinic staff submit an order with two tests and two documents. It is in the list after a refresh.
2. Operations record insurance for both tests, confirm the call, assign a technician and confirm. The clinic sees the appointment.
3. The technician starts the visit, records the medical history and both outcomes, collects both signatures, uploads two PDFs and submits.
4. The doctor opens both result files, completes the form, confirms and finalizes.
5. The clinic downloads the PDF. Its patient, tests, findings and signature match what was entered.

By 13 Jan each flow also has an automated test in CI with at least one refusal `[GUESS on cases]`: a taken time, confirm before insurance is verified, a file for a pending test, and finalize without the confirmation. The API's existing end-to-end test already covers the successful path, except downloads and the PDF.

## 10. Questions

- [ ] Is the diagnosis form right, given the two gaps in section 7? (a clinician, before 7 Jan)
- [ ] May clinic staff see a draft diagnosis? This document says no.
- [ ] Do Topple's technicians test at Topple's own sites, inside clinics, or both?
- [ ] What operator name should the demo show?
