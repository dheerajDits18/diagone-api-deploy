# Diagone: build plan to 22 January

**Status:** draft for review · 22 Dec 2026 · Owner: Anirudh Chauhan · Goes into the repo Mon 28 Dec, after the repos move

The plan is 36 person-days against 40 left (0.90), with no work booked from 30 Dec to 3 Jan. It follows the re-dated Dated Plan of 22 Dec and Dinesh's review of the same day. What each flow must do is in [frd.md](frd.md); how it is built, and the faults to fix, are in [specs.md](specs.md).

**Must be true on Tue 29 Dec:** one order typed in the portal is saved in the hosted database and confirmed to a technician, with no sample data in between.

## 1. Schedule

IDs such as O1 or P2 are requirements in the FRD. IDs such as B5 or W1 are code faults in the spec. `[ADDED]` marks a small step that is not in the Dated Plan; its time comes out of the flow it belongs to.

### Before the break: Tue 22 to Tue 29 Dec (5 days)

| Due | Owner | Work | Days | Done when |
|---|---|---|---|---|
| Wed 23 | Anirudh | **Gate 1:** buyer, price and four flows agreed | 0.5 | Dinesh's yes noted in the brief |
| Wed 23 | Anirudh | Plan re-dated | 0.5 | Sent to Dinesh |
| Wed 23 `[ADDED]` | Dheeraj | Change the hosted demo passwords; take the password out of the code and the API docs page | | B11 |
| Wed 23 `[ADDED]` | Anirudh | Super admin: companies kept apart, owner invitation, roles per company (API SA-1 to SA-7) | 2 | SA1 to SA12; full e2e suite passes on each PR |
| Wed 23 `[ADDED]` | Anirudh | Super admin screens: dashboard, companies, company detail (FE-SA-1 to FE-SA-3) | | Matches the approved mockup; lint, typecheck and build pass |
| Thu 24 | Dheeraj | Portal order saved in the hosted database | 2 | O1; still there after a new sign-in (W1, W2, W4) |
| Thu 24 | Anirudh | Architecture and direction documents match the four flows | 0.5 | One MVP list, one buyer |
| Thu 24 | Dheeraj | Both repos in the Ditstek GitHub organisation | 0.5 | Dinesh can open both; hosted app still deploys |
| Mon 28 `[ADDED]` | Anirudh | Check the hosted seed data gives bookable times; check database provider and expiry | | Flow 2 can be run (H2) |
| Mon 28 | Both | Order list and detail from the API; order sample data removed | 1.5 | O2, O5 (W3, B5, B6) |
| Mon 28 | Anirudh | CLAUDE.md and AGENTS.md in each repo; frd.md, specs.md and plan.md in `docs/` | | Merged |
| Tue 29 | Both | Confirm and assign, first pass | 2 | F1 to F4; recording made |
| Tue 29 | Anirudh | Pilot users named, or who plays the operator | 0.5 | 3 names in the Dated Plan |
| Tue 29 | Both | Freeze: 3-minute recording, how-to-run note, open issues, reviewer login | 1 | In OneDrive; login sent privately |

### Break: Wed 30 Dec to Sun 3 Jan

No work booked.

### Week 3: Mon 4 to Fri 8 Jan (5 days)

| Due | Owner | Work | Done when |
|---|---|---|---|
| Mon 4 | Both | Re-estimate what is left | New total agreed |
| Mon 4 `[ADDED]` | Dheeraj | Object storage connected; order documents upload and download | O7 (B2, B4, W5) |
| Tue 5 `[ADDED]` | Anirudh | Trial PDF on the hosted API; route to open result files | File opens from storage (B1) |
| Wed 6 | Dheeraj | Technician workspace, first pass | R1 to R9 (B12, W6, W8) |
| Thu 7 | Anirudh | Report form, attest and e-sign, real PDF | P1 to P8, A4 (B3, B7, B8, B10, W7) |
| Fri 8 | Both | **Live demo:** order to report PDF on staging | FRD section 9, one order |

### Week 4: Mon 11 to Fri 15 Jan (5 days)

| Due | Owner | Work | Done when |
|---|---|---|---|
| Mon 11 | Dheeraj | CI runs lint and tests on every push | A failing test blocks a pull request |
| Wed 13 | Dheeraj | Tests on all four flows in CI | One success and one refusal case per flow |
| Wed 13 | Anirudh | Full seed data | Matches spec section 6 |
| Fri 15 | Anirudh | Cost sheet in OneDrive | Linked from the price page |
| Fri 15 | Both | Flows finished, review findings fixed | All O, F, R and P items. **MVP complete** |

### Week 5: Mon 18 to Fri 22 Jan (5 days)

| Due | Owner | Work | Done when |
|---|---|---|---|
| Mon 18 to Thu 21 | Both | 3 pilot users run the flow | Feedback log in OneDrive |
| Wed 20 | Anirudh | 5-minute demo video | Recorded |
| Thu 21 | Both | Proposal: scope, phases, price, risks | Sent for review |
| Fri 22 | Both | **Demo day** | Full acceptance test passes |

Mon 18 Jan is a US public holiday (Martin Luther King Jr. Day). Start any US pilot user on Tue 19.

## 2. Does it fit?

| Work | By 29 Dec | From 4 Jan | Total |
|---|---|---|---|
| Gate 1, plan and documents | 1.5 | 0 | 1.5 |
| Repo move | 0.5 | 0 | 0.5 |
| Pilot names | 0.5 | 0 | 0.5 |
| 1. Order | 3.5 | 2.5 | 6 |
| 2. Confirm and assign | 2 | 5 | 7 |
| 3. Result upload | 0 | 6 | 6 |
| 4. Report PDF | 0 | 6 | 6 |
| CI | 0 | 1 | 1 |
| Seed data | 0 | 1.5 | 1.5 |
| Hardening and recordings | 1 | 5 | 6 |
| **Total** | **9 of 10** | **27 of 30** | **36 of 40** |

- **How 39 became 36** `[GUESS on splits]`**:** report email 1, superbill codes 1 and Medicare flag 2 come out; repo move and pilot names add 1.
- **The total fits, but the middle does not.** About 24 of the 27 days after the break are due by Fri 15 Jan, when 20 are available. That leaves out about 3 days for the pilot, video and proposal.
- Dinesh's estimates for flows 1 and 2 are shorter than ours. If 22 to 29 Dec proves him right, the gap closes. The 4 Jan re-estimate decides.
- Signatures and medical history were never sized. They must fit in flow 3's 6 days.
- **The code faults were not known when this was sized.** Reading the code on 22 Dec found 12 in the API and 8 in the frontend. Most sit inside work already planned, such as the PDF, file storage and connecting screens. B5, B7, B8, B9 and B11 are extra. Size them on 4 Jan. If something must move, B9 goes first; B5 and B11 do not move.
- **In our favour:** the API already has all four flows, seed data, and an automated test that runs one order from start to finish.

**Check every Monday:** work left divided by days left, for each person and the team. The Dated Plan's three cuts are used. Above 0.9, cut next `[GUESS]`: seed orders from 30 to 10, then changing a held slot, then saving a draft. The four flows are not cut.

## 3. What depends on what

- **Technicians with the right skills** come before any order can show a time. They are in the existing seed data. Open sessions are not needed.
- **Object storage** comes before order documents, result files and report PDFs. The API accepts an order without documents, so flow 1 can be saved on 24 Dec without it.
- **Signature pad and medical history form** come before results can be submitted.
- **The PDF generator** and **a way to open result files** (B1) come before the report.
- **CI** comes before the flow tests.

## 4. Risks

| Risk | Effect | Action | By |
|---|---|---|---|
| Work due by 15 Jan is about 4 days over | MVP complete slips | Re-estimate; use the cut list | Mon 4 Jan |
| Free database may expire about 16 Jan (if it is Render's, created 17 Dec) | Staging data lost before the pilot | Check the provider; upgrade or move it | Mon 28 Dec |
| Repo move breaks hosted deploys | Hosted link down over the break | Move after the order works; redeploy the same day | Thu 24 Dec |
| Hosted API behaves differently from the code we read | Rework | Call each flow 3 and 4 route once before building | Mon 4 Jan |
| PDF generation fails or is slow on free hosting | 8 Jan demo slips | Trial first; simpler PDF library as fallback | Tue 5 Jan |
| Only one person can deploy on Vercel's free plan | Deploys wait | Ask Dinesh for the paid seat | Wed 23 Dec |
| Flow diagram has no named approver | Rework | Ask at Gate 1 | Wed 23 Dec |
| Pilot users not agreed | Pilot cannot pass | Dinesh and Nidhi stand in | Tue 29 Dec |
| Demo password is public in the API docs page | Anyone could sign in to the hosted demo | Change the passwords; remove it from the code | Wed 23 Dec |
| Hosting has no BAA | Real patient data not allowed | Synthetic data only | Always |

## 5. Questions

For Dinesh at Gate 1, Wed 23 Dec:

- [ ] Approve the buyer, price, four flows and re-dated plan.
- [ ] Pilot terms: 60 days free (his review) or paid from day one (the corrected brief)?
- [ ] Pilot users: real operators, or Dinesh and Nidhi?
- [ ] Who approved the flow diagram on 21 Dec?
- [ ] Approve the paid Vercel seat.
- [ ] Should we ask one operator about the $1,500 price before 8 Jan?

To settle later:

- [ ] Do Topple's technicians test at Topple's own sites, inside clinics, or both?
- [ ] Who can confirm the diagnosis form clinically? (before Thu 7 Jan)
- [ ] Will each operator get its own copy of the system, or share one?
