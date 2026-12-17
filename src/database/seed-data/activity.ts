import type { AppNotification, AuditEvent, Task } from "../../contracts/domain";

export const seedAudit: AuditEvent[] = [
  { id: "ev_1", at: "2026-12-15T08:47:00", actorName: "Fax intake", actorRole: "System", category: "intake", action: "Fax received", entityId: "fx_3021", detail: "4 pages from (512) 555-0231, matched to Hill Country Ear & Balance.", sensitive: false },
  { id: "ev_2", at: "2026-12-15T08:50:00", actorName: "Ana Torres", actorRole: "Clinic staff", category: "order", action: "Draft saved", entityId: "DG-24125", detail: "Order draft created for E. Brooks.", sensitive: false },
  { id: "ev_3", at: "2026-12-14T16:25:00", actorName: "Priya Natarajan", actorRole: "Operations", category: "intake", action: "Needs information", entityId: "DG-24126", detail: "Requested insurance card and ICD-10 code from the practice.", sensitive: false },
  { id: "ev_4", at: "2026-12-14T10:12:00", actorName: "Dr. Maya Patel", actorRole: "Doctor", category: "booking", action: "Window requested", entityId: "DG-24117", detail: "Tue 22 Dec, 8:00 AM at Diagone Austin South. Slot held until Mon 21 Dec, 5:00 PM.", sensitive: false },
  { id: "ev_5", at: "2026-12-14T09:31:00", actorName: "Jordan Lee", actorRole: "Technician", category: "testing", action: "Results submitted", entityId: "DG-24088", detail: "2 of 3 tests performed, 1 declined with signed declination.", sensitive: false },
  { id: "ev_6", at: "2026-12-14T09:28:00", actorName: "Jordan Lee", actorRole: "Technician", category: "signature", action: "Testing information signed", entityId: "DG-24088", detail: "Patient and technician signatures captured. Document v1 locked.", sensitive: true },
  { id: "ev_7", at: "2026-12-12T17:20:00", actorName: "Dr. Maya Patel", actorRole: "Doctor", category: "report", action: "Diagnosis draft saved", entityId: "DG-24079", detail: "Report v1 draft.", sensitive: true },
  { id: "ev_8", at: "2026-12-11T16:05:00", actorName: "Delivery worker", actorRole: "System", category: "report", action: "Fax delivery failed", entityId: "DG-24071", detail: "Line busy after 3 attempts to (512) 555-0103.", sensitive: false },
  { id: "ev_9", at: "2026-12-11T11:20:00", actorName: "Priya Natarajan", actorRole: "Operations", category: "insurance", action: "Insurance verified", entityId: "DG-24109", detail: "Calorics and CTSIB covered. Amount owed $55.00.", sensitive: true },
  { id: "ev_10", at: "2026-12-10T09:02:00", actorName: "Priya Natarajan", actorRole: "Operations", category: "booking", action: "Booking confirmed", entityId: "DG-24098", detail: "Assigned Jordan Lee, Tue 15 Dec 10:00 AM. Patient called and confirmed.", sensitive: false },
];

export const seedNotifications: AppNotification[] = [
  { id: "n_1", audience: ["operations"], title: "Decision deadline tomorrow", body: "DG-24121: insurance still open for Active Head Rotation. Decide by Wed 16 Dec, 5:00 PM.", at: "2026-12-15T08:00:00", read: false, route: "order-DG-24121" },
  { id: "n_2", audience: ["operations"], title: "New fax referral", body: "4 pages from Hill Country Ear & Balance.", at: "2026-12-15T08:47:00", read: false, route: "fax" },
  { id: "n_3", audience: ["operations"], title: "Report delivery failed", body: "DG-24071 fax to Lakeside ENT failed. Email was delivered.", at: "2026-12-11T16:05:00", read: true, route: "order-DG-24071" },
  { id: "n_4", audience: ["doctor"], title: "Results ready for diagnosis", body: "DG-24088 results were submitted. Due Wed 16 Dec.", at: "2026-12-14T09:31:00", read: false, route: "diagnosis-DG-24088" },
  { id: "n_5", audience: ["doctor"], title: "Report overdue", body: "DG-24079 was due Mon 14 Dec.", at: "2026-12-15T07:00:00", read: false, route: "diagnosis-DG-24079" },
  { id: "n_6", audience: ["clinic", "doctor"], title: "Booking confirmed", body: "DG-24098 confirmed for Tue 15 Dec, 10:00 AM at Diagone Austin South.", at: "2026-12-10T09:02:00", read: true, route: "order-DG-24098" },
  { id: "n_7", audience: ["clinic"], title: "Final report available", body: "DG-24071 final report is ready in the portal.", at: "2026-12-11T16:03:00", read: false, route: "orders" },
  { id: "n_8", audience: ["technician"], title: "2 sessions today", body: "10:00 AM H. Park and 1:00 PM R. Chen at Diagone Austin South.", at: "2026-12-15T07:30:00", read: false, route: "dashboard" },
];

export const seedTasks: Task[] = [
  { id: "tk_1", audience: ["operations"], title: "Verify insurance for DG-24117", orderId: "DG-24117", due: "2026-12-15", done: false },
  { id: "tk_2", audience: ["operations"], title: "Decide on DG-24121 (self-pay, move or cancel)", orderId: "DG-24121", due: "2026-12-16", done: false },
  { id: "tk_3", audience: ["operations"], title: "Call patient and confirm DG-24109", orderId: "DG-24109", due: "2026-12-16", done: false },
  { id: "tk_4", audience: ["doctor"], title: "Diagnose DG-24088", orderId: "DG-24088", due: "2026-12-16", done: false },
  { id: "tk_5", audience: ["clinic"], title: "Finish draft order for E. Brooks", orderId: "DG-24125", due: "2026-12-15", done: false },
];
