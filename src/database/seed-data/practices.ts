import type { NotificationPrefs, PanelEntry, Practice, PracticeContact, ReferringProvider } from "../../contracts/domain";

const allOn: NotificationPrefs = { cancellations: true, finalResults: true, scheduling: true, insurance: true, dailySummary: false };
const resultsOnly: NotificationPrefs = { cancellations: false, finalResults: true, scheduling: false, insurance: false, dailySummary: true };

/** Price list shared by most practices; each practice overrides a few lines. */
function panel(overrides: Partial<Record<string, Partial<PanelEntry>>> = {}): PanelEntry[] {
  const base: Record<string, PanelEntry> = {
    // Active Head Rotation (92546) is in the panel but not preselected: its CPT code ends on 1 Jan 2027, so demo orders should not carry it by default.
    aht: { testId: "aht", price: 16500, inPanel: true, defaultSelected: false },
    abr: { testId: "abr", price: 21000, inPanel: true, defaultSelected: true },
    cal: { testId: "cal", price: 28500, inPanel: true, defaultSelected: true },
    cvemp: { testId: "cvemp", price: 14000, inPanel: true, defaultSelected: true },
    ovemp: { testId: "ovemp", price: 14000, inPanel: true, defaultSelected: false },
    ecochg: { testId: "ecochg", price: 19000, inPanel: true, defaultSelected: false },
    oae: { testId: "oae", price: 6500, inPanel: false, defaultSelected: false },
    tymp: { testId: "tymp", price: 4500, inPanel: false, defaultSelected: false },
    ctsib: { testId: "ctsib", price: 9500, inPanel: true, defaultSelected: false },
  };
  return Object.values(base).map((p) => ({ ...p, ...(overrides[p.testId] ?? {}) }));
}

function contact(id: string, name: string, email: string, phone: string, locationId: string, role: PracticeContact["role"], title: string, status: PracticeContact["status"] = "active", notify = allOn): PracticeContact {
  return { id, name, email, phone, locationId, role, title, status, notify };
}

const hours = { start: "08:00", end: "17:30", days: ["Mon", "Tue", "Wed", "Thu", "Fri"] };

export const practices: Practice[] = [
  {
    id: "pr_lakeside",
    name: "Lakeside ENT",
    specialty: "ENT",
    phone: "(512) 555-0102",
    fax: "(512) 555-0103",
    reportEmail: "reports@lakeside-ent.example",
    website: "https://lakeside-ent.example",
    ptan: "A1B2C3",
    taxId: "74-3349012",
    billingAddress: { line1: "2100 W Slaughter Ln", city: "Austin", state: "TX", zip: "78745" },
    color: "#2563eb",
    transactionId: "5486948",
    status: "active",
    billingType: "by_test",
    requiresTwoFactor: true,
    workingHours: hours,
    locations: [
      { id: "pl_lakeside_austin", name: "Lakeside ENT - South Austin", address: { line1: "2100 W Slaughter Ln", city: "Austin", state: "TX", zip: "78745" }, geo: { lat: 30.17, lng: -97.81 } },
      { id: "pl_lakeside_rr", name: "Lakeside ENT - Round Rock", address: { line1: "300 University Blvd", city: "Round Rock", state: "TX", zip: "78665" }, geo: { lat: 30.56, lng: -97.65 } },
    ],
    customPanel: panel(),
    bundles: [{ id: "bd_1", whenCpts: ["92517", "92518"], billAsCpt: "92519", name: "Cervical/Ocular Vestibular Evoked Myogenic Potentials", price: 24000 }],
    contacts: [
      contact("pc_ana", "Ana Torres", "ana.torres@lakeside-ent.example", "(512) 555-0110", "pl_lakeside_austin", "Practice Admin", "Front desk lead"),
      contact("pc_jill", "Jill Moreno", "jill.moreno@lakeside-ent.example", "(512) 555-0111", "pl_lakeside_austin", "Practice Staff", "Scheduler"),
      contact("pc_kyle", "Kyle Bishop", "kyle.bishop@lakeside-ent.example", "(512) 555-0112", "pl_lakeside_rr", "Practice Staff", "Medical assistant"),
      contact("pc_rita", "Rita Shah", "rita.shah@lakeside-ent.example", "(512) 555-0113", "pl_lakeside_rr", "Practice Staff", "Billing coordinator", "inactive", resultsOnly),
    ],
    documents: [
      { id: "pdoc_1", kind: "referral", fileName: "Business_associate_agreement.pdf", sizeKb: 412, uploadedAt: "2026-06-02T10:00:00", uploadedBy: "Priya Natarajan" },
      { id: "pdoc_2", kind: "referral", fileName: "Referral_form_template.pdf", sizeKb: 188, uploadedAt: "2026-06-02T10:02:00", uploadedBy: "Priya Natarajan" },
    ],
  },
  {
    id: "pr_hillcountry",
    name: "Hill Country Ear & Balance",
    specialty: "Neuro",
    phone: "(512) 555-0230",
    fax: "(512) 555-0231",
    reportEmail: "frontdesk@hillcountry-ear.example",
    website: "https://hillcountry-ear.example",
    ptan: "H7K2P9",
    taxId: "74-5521093",
    billingAddress: { line1: "1340 Wonder World Dr", city: "San Marcos", state: "TX", zip: "78666" },
    color: "#16a34a",
    status: "active",
    billingType: "by_patient",
    requiresTwoFactor: true,
    workingHours: { start: "08:30", end: "17:00", days: ["Mon", "Tue", "Wed", "Thu"] },
    locations: [
      { id: "pl_hc_sanmarcos", name: "Hill Country Ear & Balance - San Marcos", address: { line1: "1340 Wonder World Dr", city: "San Marcos", state: "TX", zip: "78666" }, geo: { lat: 29.86, lng: -97.95 } },
    ],
    customPanel: panel({ ovemp: { inPanel: false }, ecochg: { inPanel: false }, cal: { price: 27500 } }),
    bundles: [],
    contacts: [contact("pc_dee", "Dee Alvarado", "dee@hillcountry-ear.example", "(512) 555-0232", "pl_hc_sanmarcos", "Practice Admin", "Office manager")],
    documents: [],
  },
  {
    id: "pr_bayou",
    name: "Bayou Sinus & Ear",
    specialty: "ENT",
    phone: "(713) 555-0311",
    fax: "(713) 555-0312",
    reportEmail: "results@bayou-sinus.example",
    ptan: "B5Y8U1",
    color: "#f97316",
    status: "active",
    billingType: "by_test",
    requiresTwoFactor: false,
    workingHours: hours,
    locations: [
      { id: "pl_bayou_heights", name: "Bayou Sinus & Ear - Heights", address: { line1: "1919 N Loop W", city: "Houston", state: "TX", zip: "77008" }, geo: { lat: 29.81, lng: -95.42 } },
    ],
    customPanel: panel({ abr: { inPanel: false }, cal: { price: 29000 } }),
    bundles: [],
    contacts: [contact("pc_luke", "Luke Fontenot", "luke@bayou-sinus.example", "(713) 555-0313", "pl_bayou_heights", "Practice Admin", "Practice manager")],
    documents: [],
  },
  ...(
    [
      ["pr_trinity", "Trinity Audiology", "AUD", "(214) 555-0420", "#a855f7", "active", "Dallas", "75201", 32.79, -96.8],
      ["pr_capital", "Capital Neurology Associates", "Neuro", "(512) 555-0611", "#0ea5e9", "active", "Austin", "78705", 30.29, -97.74],
      ["pr_gulf", "Gulf Coast ENT Specialists", "ENT", "(361) 555-0730", "#ef4444", "inactive", "Corpus Christi", "78411", 27.73, -97.38],
      ["pr_brazos", "Brazos Valley Ear Clinic", "ENT", "(979) 555-0844", "#84cc16", "active", "College Station", "77845", 30.6, -96.31],
      ["pr_redriver", "Red River Balance Center", "Neuro", "(405) 555-0951", "#eab308", "onboarding", "Oklahoma City", "73112", 35.51, -97.56],
      ["pr_alamo", "Alamo ENT and Allergy", "ENT", "(210) 555-1066", "#14b8a6", "active", "San Antonio", "78229", 29.5, -98.57],
      ["pr_pecan", "Pecan Street Hearing", "AUD", "(512) 555-1170", "#f43f5e", "inactive", "Austin", "78701", 30.27, -97.74],
    ] as const
  ).map(([id, name, specialty, phone, color, status, city, zip, lat, lng]) => ({
    id,
    name,
    specialty,
    phone,
    fax: phone.replace(/\d$/, "9"),
    reportEmail: `reports@${id.slice(3)}.example`,
    ptan: id.slice(3, 6).toUpperCase() + "4K2",
    color,
    status,
    billingType: "by_test" as const,
    requiresTwoFactor: true,
    workingHours: hours,
    locations: [{ id: `pl_${id.slice(3)}_main`, name: `${name} - ${city}`, address: { line1: "100 Main St", city, state: city === "Oklahoma City" ? "OK" : "TX", zip }, geo: { lat, lng } }],
    customPanel: panel(),
    bundles: [],
    contacts: [],
    documents: [],
  })),
];

export const referringProviders: ReferringProvider[] = [
  { id: "rp_patel", practiceId: "pr_lakeside", name: "Dr. Maya Patel", npi: "1497738201", title: "MD, Otolaryngology", email: "mpatel@lakeside-ent.example", phone: "(512) 555-0120", providerType: "Otolaryngologist" },
  { id: "rp_okafor", practiceId: "pr_lakeside", name: "Dr. Daniel Okafor", npi: "1730264519", title: "MD, Otolaryngology", email: "dokafor@lakeside-ent.example", phone: "(512) 555-0121", providerType: "Otolaryngologist" },
  { id: "rp_grey", practiceId: "pr_lakeside", name: "Dr. Meredith Grey", npi: "1144525462", title: "DO, Neurotology", email: "mgrey@lakeside-ent.example", phone: "(512) 555-0122", providerType: "Neurotologist" },
  { id: "rp_brandt", practiceId: "pr_hillcountry", name: "Dr. Elise Brandt", npi: "1063517742", title: "MD, Neurotology", email: "ebrandt@hillcountry-ear.example", phone: "(512) 555-0233", providerType: "Neurotologist" },
  { id: "rp_nguyen", practiceId: "pr_bayou", name: "Dr. Kevin Nguyen", npi: "1215930467", title: "DO, Otolaryngology", email: "knguyen@bayou-sinus.example", phone: "(713) 555-0314", providerType: "Otolaryngologist" },
];
