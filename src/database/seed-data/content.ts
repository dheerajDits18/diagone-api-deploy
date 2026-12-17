import type { Course, MessageThread, SlotConfig } from "../../contracts/domain";

export const seedCourses: Course[] = [
  { id: "cr_intro", name: "Diagone introduction", description: "How the Diagone portal works, from placing an order to reading the final report.", contentFile: "diagone-introduction.pdf", cover: "tablet", audience: ["Diagone Staff", "Diagone Technician", "Practice Staff"], createdAt: "2026-09-01T10:00:00" },
  { id: "cr_vemp", name: "VEMP electrode placement", description: "Step-by-step electrode placement and patient positioning for cervical and ocular VEMP.", contentFile: "vemp-placement.mp4", cover: "ear", audience: ["Diagone Technician"], createdAt: "2026-09-12T10:00:00" },
  { id: "cr_calorics", name: "Caloric irrigation safety", description: "Contraindications, water temperature checks and what to do if a patient feels unwell.", contentFile: "caloric-safety.pdf", cover: "lab", audience: ["Diagone Technician", "Diagone Doctor"], createdAt: "2026-10-03T10:00:00" },
  { id: "cr_insurance", name: "Insurance verification basics", description: "Reading eligibility responses, prior authorisation and when to offer self-pay.", contentFile: "insurance-basics.pdf", cover: "none", audience: ["Diagone Staff", "Diagone Admin"], createdAt: "2026-10-20T10:00:00" },
  { id: "cr_balance", name: "Balance testing for fall risk", description: "Using CTSIB results to support a fall-prevention referral.", contentFile: "balance-fall-risk.pdf", cover: "balance", audience: ["Diagone Doctor", "Practice Staff"], createdAt: "2026-11-08T10:00:00" },
];

export const seedThreads: MessageThread[] = [
  {
    id: "th_1",
    subject: "DG-24121 insurance follow-up",
    counterpart: "Lakeside ENT",
    counterpartKind: "practice",
    orderId: "DG-24121",
    audience: ["operations", "clinic"],
    unread: true,
    messages: [
      { id: "m1", from: "Priya Natarajan", body: "Hi Ana, the payer still hasn't confirmed Active Head Rotation for Olivia Bennett. Could you send the latest insurance card?", at: "2026-12-14T15:10:00", mine: false },
      { id: "m2", from: "Ana Torres", body: "Uploading it now. She switched to the Medicare Advantage plan last month.", at: "2026-12-14T15:42:00", mine: true },
      { id: "m3", from: "Priya Natarajan", body: "Thanks, got it. I'll re-run the check this morning.", at: "2026-12-15T08:20:00", mine: false },
    ],
  },
  {
    id: "th_2",
    subject: "Appointment reminder",
    counterpart: "Helen Park",
    counterpartKind: "patient",
    orderId: "DG-24098",
    audience: ["operations"],
    unread: false,
    messages: [
      { id: "m4", from: "Diagone", body: "Reminder: your balance testing appointment is Tue 15 Dec at 10:00 AM at Diagone Austin South. Please avoid caffeine for 24 hours.", at: "2026-12-14T09:00:00", mine: true },
      { id: "m5", from: "Helen Park", body: "Thank you, I will be there.", at: "2026-12-14T09:22:00", mine: false },
    ],
  },
  {
    id: "th_3",
    subject: "Room 2 calibration",
    counterpart: "Austin South team",
    counterpartKind: "team",
    audience: ["technician", "operations"],
    unread: true,
    messages: [
      { id: "m6", from: "Mei Chen", body: "Room 2 calorics unit was calibrated this morning. All good for today's sessions.", at: "2026-12-15T07:45:00", mine: false },
    ],
  },
  {
    id: "th_4",
    subject: "DG-24079 report question",
    counterpart: "Diagone Operations",
    counterpartKind: "team",
    orderId: "DG-24079",
    audience: ["doctor", "operations"],
    unread: false,
    messages: [
      { id: "m7", from: "Dr. Maya Patel", body: "Can the technician confirm whether ECochG was run with the TM electrode?", at: "2026-12-12T17:25:00", mine: true },
      { id: "m8", from: "Priya Natarajan", body: "Mei confirmed it was a TM electrode. Note added to the order.", at: "2026-12-13T09:05:00", mine: false },
    ],
  },
];

/** Open-slot setup per Diagone location. Every config publishes the five 90-minute windows. */
export const seedSlotConfigs: SlotConfig[] = [
  { id: "sc_1", locationId: "dl_austin_s", occurrence: "Weekly", startDate: "2026-09-01", endDate: "2027-06-30", windows: ["w1", "w2", "w3", "w4", "w5"], createdAt: "2026-08-20T10:00:00" },
  { id: "sc_2", locationId: "dl_austin_n", occurrence: "Weekly", startDate: "2026-09-01", endDate: "2027-06-30", windows: ["w1", "w2", "w3", "w4", "w5"], createdAt: "2026-08-20T10:00:00" },
  { id: "sc_3", locationId: "dl_houston", occurrence: "Weekly", startDate: "2026-10-01", endDate: "2027-06-30", windows: ["w1", "w2", "w3", "w4"], createdAt: "2026-09-15T10:00:00" },
  { id: "sc_4", locationId: "dl_dallas", occurrence: "Weekly", startDate: "2026-11-01", endDate: "2027-03-31", windows: ["w1", "w2", "w3"], createdAt: "2026-10-12T10:00:00" },
  { id: "sc_5", locationId: "dl_okc", occurrence: "Weekly", startDate: "2026-11-15", endDate: "2027-03-31", windows: ["w2", "w3", "w4"], createdAt: "2026-11-02T10:00:00" },
];
