import type { Invoice } from "../../contracts/domain";

export const seedInvoices: Invoice[] = [
  {
    id: "INV-2026-11-LKE",
    practiceId: "pr_lakeside",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    issuedAt: "2026-12-01T09:00:00",
    status: "issued",
    lines: [
      { orderId: "DG-24047", patientLabel: "B. Foster", testId: "cal", cpt: "92537", serviceDate: "2026-11-18", amount: 28500 },
      { orderId: "DG-24047", patientLabel: "B. Foster", testId: "aht", cpt: "92546", serviceDate: "2026-11-18", amount: 16500 },
      { orderId: "DG-24060", patientLabel: "T. Wright", testId: "cal", cpt: "92537", serviceDate: "2026-11-30", amount: 28500 },
      { orderId: "DG-24060", patientLabel: "T. Wright", testId: "ctsib", cpt: "92548", serviceDate: "2026-11-30", amount: 9500 },
    ],
  },
  {
    id: "INV-2026-11-HCE",
    practiceId: "pr_hillcountry",
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
    issuedAt: "2026-12-01T09:05:00",
    status: "settled_offline",
    settledNote: "Check #10482 received Mon 7 Dec",
    lines: [
      { orderId: "DG-24052", patientLabel: "A. Ruiz", testId: "cal", cpt: "92537", serviceDate: "2026-11-20", amount: 27500 },
      { orderId: "DG-24052", patientLabel: "A. Ruiz", testId: "cvemp", cpt: "92517", serviceDate: "2026-11-20", amount: 13500 },
    ],
  },
];
