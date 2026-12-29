/**
 * Diagone domain types. These mirror the platform's data model: the order is the
 * central record, and every booking, test outcome, signature, report and delivery
 * hangs off it.
 */

export type ISODate = string; // "2026-12-18"
export type ISODateTime = string; // "2026-12-15T09:30:00"
export type Cents = number;

/* ----------------------------------------------------------------------------
 * Locations, practices, people
 * ------------------------------------------------------------------------- */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface Address {
  line1: string;
  city: string;
  state: string; // USPS two-letter code
  zip: string;
}

export interface DiagoneLocation {
  id: string;
  name: string;
  address: Address;
  geo: GeoPoint;
  phone: string;
  /** Who signs the test reports of orders at this location (L1). Default: the referring doctor. */
  reportSigner: ReportSigner;
  /** The location's deadlines and "today" use this zone, for example "America/Chicago". */
  timeZone: string;
}

/** Who signs a location's test reports: the order's referring doctor, or the lab's own specialist. */
export type ReportSigner = 'referring_doctor' | 'lab_specialist';

/** The licensed profession of someone who signs reports as the lab's specialist. */
export type LicenceProfession = 'audiologist' | 'physician';

/** A signer's licence. Valid while every field is filled and it has not expired (UTC dates). */
export interface SignerLicence {
  profession: LicenceProfession;
  number: string;
  /** Two-letter state that issued it. */
  state: string;
  expiresOn: ISODate;
}

export interface PracticeLocation {
  id: string;
  name: string;
  address: Address;
  geo: GeoPoint;
}

export interface PanelEntry {
  testId: string;
  /** Price the practice is invoiced for this test. */
  price: Cents;
  /** Shown in this practice's custom panel when ordering. */
  inPanel: boolean;
  /** Ticked by default on a new order. */
  defaultSelected: boolean;
}

export interface PracticeContact {
  id: string;
  name: string;
  email: string;
  phone: string;
  locationId: string;
  role: 'Practice Admin' | 'Practice Staff';
  title: string;
  status: 'active' | 'inactive';
  notify: NotificationPrefs;
}

export interface NotificationPrefs {
  cancellations: boolean;
  finalResults: boolean;
  scheduling: boolean;
  insurance: boolean;
  dailySummary: boolean;
}

export interface WorkingHours {
  start: string; // "08:00"
  end: string; // "17:30"
  days: string[]; // ["Mon", "Tue", ...]
}

export interface BundleRule {
  id: string;
  whenCpts: string[]; // e.g. ["92517", "92518"]
  billAsCpt: string; // "92519"
  name: string;
  price: Cents;
}

export interface Practice {
  id: string;
  name: string;
  specialty: string;
  phone: string;
  fax: string;
  reportEmail: string;
  website?: string;
  ptan?: string;
  taxId?: string;
  billingAddress?: Address;
  color: string;
  transactionId?: string;
  status: 'onboarding' | 'active' | 'inactive';
  billingType: 'by_test' | 'by_patient';
  requiresTwoFactor: boolean;
  workingHours: WorkingHours;
  locations: PracticeLocation[];
  customPanel: PanelEntry[];
  bundles: BundleRule[];
  contacts: PracticeContact[];
  documents: OrderDocument[];
}

export interface ReferringProvider {
  id: string;
  practiceId: string;
  name: string;
  npi: string;
  title: string;
  email?: string;
  phone?: string;
  providerType?: string;
}

export interface Technician {
  id: string;
  name: string;
  locationId: string;
  /** Test ids this technician is skilled to perform. */
  skills: string[];
}

export interface StaffUser {
  id: string;
  name: string;
  title: string;
  email: string;
}

/* ----------------------------------------------------------------------------
 * Tests and questionnaires
 * ------------------------------------------------------------------------- */

export interface TestType {
  id: string;
  code: string; // short label, e.g. "VNG"
  name: string;
  cpt: string;
  description: string;
  /** Question the technician answers on the testing information form. */
  testingPrompt: string;
}

export type QuestionType = 'yes_no' | 'single_choice' | 'multi_choice' | 'text';

export interface Question {
  id: string;
  prompt: string;
  type: QuestionType;
  options?: string[];
  /** For yes/no questions: ask for an explanation when the answer is "yes". */
  explainWhenYes?: boolean;
  explainPrompt?: string;
  /** Only shown when another question has this answer. */
  showIf?: { questionId: string; value: string };
  required: boolean;
}

/** Normal limits of a measured value for ages `fromAge` to `toAge` (whole years, both included). */
export interface AgeLimit {
  fromAge: number;
  /** Null: no upper age. */
  toAge: number | null;
  low: number | null;
  high: number | null;
  note: string;
}

/**
 * A number the technician records. The app shows it beside its limits and never compares the two:
 * only the doctor says whether a result is normal or abnormal.
 */
export interface MeasuredValue {
  id: string;
  label: string;
  unit: string;
  /** Recorded once, or once for each side (both sides share the limits). */
  sides: 'single' | 'left_right';
  required: boolean;
  /** Age ranges never overlap. */
  limits: AgeLimit[];
}

/** A measured value as recorded, with the limits that were shown for the patient's age. */
export interface RecordedValue {
  valueId: string;
  side: 'left' | 'right' | null;
  value: number;
  /** Null: no limits set for this age. */
  limit: AgeLimit | null;
}

/**
 * What one part of a test's section in the report shows. The first seven are filled from the order, once
 * each. The others are the company's own, and there can be several of each.
 */
export type ReportPartKind =
  | 'about'
  | 'values'
  | 'answers'
  | 'notes'
  | 'files'
  | 'result'
  | 'impression'
  | 'text'
  | 'heading'
  | 'image'
  | 'divider'
  | 'spacer'
  | 'html';

/** How one of the company's own parts looks. What is left out has the report's standard look. */
export interface ReportPartStyle {
  align?: 'left' | 'center' | 'right';
  /** Letter size, or a spacer's height, in points. */
  size?: number;
  bold?: boolean;
  /** Such as "#0b6a9a". */
  color?: string;
  /** An image's width, as a percentage of the page's. */
  width?: number;
}

export interface ReportPart {
  id: string;
  kind: ReportPartKind;
  /** The company's own name for the part. Empty: the standard one. */
  title: string;
  /**
   * What a `text` or `heading` says, or an `html` part's code (see `report-html.ts`). The text of `about`
   * is the wording's own `text`.
   */
  text: string;
  /** Only for the kind `image`: an uploaded report image. */
  imageId?: string;
  style?: ReportPartStyle;
  /** Off: not in the report. The result is always on. */
  isOn: boolean;
}

/** What the report says about a test. */
export interface TestReportWording {
  heading: string;
  text: string;
  /** Ready-made sentences the doctor may pick. The app never picks one. */
  phrases: string[];
  /** Whether the doctor must choose normal or abnormal before signing. */
  resultRequired: boolean;
  /** The parts of the test's section in print order. Left out: the standard layout. */
  parts?: ReportPart[];
}

/** Everything a company sets for a test. Saved with each version of the test. */
export interface TestProfile {
  questions: Question[];
  values: MeasuredValue[];
  /** The medical history questions this test needs. */
  historyQuestionIds: string[];
  preparation: string;
  /** NS14: an order with this test needs a hearing test document. Left out: it does not. */
  needsHearingTest?: boolean;
  report: TestReportWording;
}

export type TestVersionStatus = 'draft' | 'published';

/** What one version of a test says. */
export interface TestContent {
  name: string;
  cpt: string;
  description: string;
  testingPrompt: string;
  profile: TestProfile;
}

/** Something to correct before a draft can be published. `field` is a path such as `values.0.limits`. */
export interface DraftProblem {
  field: string;
  message: string;
}

export interface PublishedTestVersion extends TestContent {
  id: string;
  versionNo: number;
  /** Diagone's version, not one of the company's. */
  isStandard: boolean;
  publishedAt: ISODateTime;
  publishedBy: string;
}

export interface TestDraft extends TestContent {
  /** Send it back when saving or publishing, so nobody overwrites a draft they have not seen. */
  savedAt: ISODateTime;
  problems: DraftProblem[];
}

/** A test in the test builder's list. */
export interface CompanyTestSummary {
  id: string;
  code: string;
  name: string;
  cpt: string;
  /** A Diagone test, not one of the company's own. */
  isStandard: boolean;
  isOn: boolean;
  /** Diagone no longer offers this standard test to anyone. */
  isRetired: boolean;
  /** The published version new orders use. Null: never published, so nobody can order it. */
  versionNo: number | null;
  hasDraft: boolean;
  /** Clinics with the test on their list, and technicians who can perform it. */
  clinicCount: number;
  technicianCount: number;
}

export interface TestAvailability {
  /** Price in cents. */
  clinics: {
    practiceId: string;
    name: string;
    isListed: boolean;
    price: number;
  }[];
  technicians: { technicianId: string; name: string; canPerform: boolean }[];
}

/** A test opened in the test builder. `versions` starts with the one new orders use. */
export interface CompanyTest extends CompanyTestSummary {
  draft: TestDraft | null;
  versions: PublishedTestVersion[];
  availability: TestAvailability;
}

/** The company's medical history questions. Each test ticks the ones it needs. */
export interface HistoryQuestions {
  versionNo: number;
  isStandard: boolean;
  questions: Question[];
  /** For each question in use, the names of the tests that need it. It can't be removed. */
  usedBy: Record<string, string[]>;
  draft: {
    questions: Question[];
    savedAt: ISODateTime;
    problems: DraftProblem[];
  } | null;
}

export interface ReportSettings {
  /** Whether new orders have the cervical screening (CST) section in their report. */
  cstSection: boolean;
}

/** The medical history questions of one order, fixed when it is submitted. */
export interface HistoryForm {
  questionSetId: string;
  questionSetVersion: number;
  questions: Question[];
}

/** Which report form an order uses: the fixed fields, or one section per ordered test. */
export type ReportFormat = 'fixed' | 'by_test';

export interface QuestionSet {
  id: string;
  name: string;
  version: number;
  scope: 'medical_history' | 'test';
  testId?: string;
  questions: Question[];
}

export interface QuestionAnswer {
  questionId: string;
  value: string; // "yes" | "no" | option | options joined by "|" | free text
  explanation?: string;
}

export interface QuestionnaireResponse {
  questionSetId: string;
  questionSetVersion: number;
  answers: QuestionAnswer[];
  answeredBy: string; // technician id
  answeredAt: ISODateTime;
}

/* ----------------------------------------------------------------------------
 * Patients
 * ------------------------------------------------------------------------- */

export interface InsurancePolicy {
  payer: string;
  memberId: string;
  groupNumber: string;
  subscriber: string;
}

export interface Patient {
  id: string;
  practiceId: string;
  mrn: string;
  firstName: string;
  lastName: string;
  dob: ISODate;
  sex: 'F' | 'M' | 'X';
  phone: string;
  email: string;
  language: string;
  address: Address;
  insurance: InsurancePolicy | null;
}

/* ----------------------------------------------------------------------------
 * Orders, scheduling, insurance
 * ------------------------------------------------------------------------- */

export type OrderSource = 'portal' | 'fax' | 'email';

export type OrderStatus =
  | 'draft'
  | 'received'
  | 'needs_information'
  | 'new'
  | 'insurance_verified'
  | 'scheduled'
  | 'no_show'
  | 'test_in_progress'
  | 'test_performed'
  | 'pending_result'
  | 'report_in_progress'
  | 'result_finalized'
  | 'delivered'
  | 'delivery_failed'
  | 'closed'
  | 'cancelled';

export type OrderTestStatus = 'pending' | 'performed' | 'declined' | 'skipped';

export type InsuranceResult = 'checking' | 'covered' | 'self_pay' | 'denied';

export interface TestInsurance {
  priorAuthRequired: boolean;
  priorAuthNote: string;
  result: InsuranceResult;
  amountOwed: Cents;
  verifiedBy?: string;
  verifiedAt?: ISODateTime;
}

export interface Signature {
  id: string;
  signerName: string;
  signerRole: 'patient' | 'technician' | 'doctor' | 'specialist';
  /** PNG data URL of the drawn signature (or null for click-to-attest signatures). */
  image: string | null;
  signedAt: ISODateTime;
  device: string;
  contentHash: string;
}

export interface ResultFile {
  id: string;
  fileName: string;
  sizeKb: number;
  uploadedAt: ISODateTime;
  uploadedBy: string;
}

export interface Declination {
  reason: string;
  explanation: string;
  signature: Signature;
}

/** A test's details as this order uses them: fixed when it is submitted, the latest ones on a draft. */
export interface OrderTestInfo {
  code: string;
  name: string;
  cpt: string;
  testingPrompt: string;
  versionNo: number;
}

/** A number the technician fills in. Its limits come with the recorded value, never before it. */
export type ValueField = Omit<MeasuredValue, 'limits'>;

/**
 * What the technician records for a test, on the order's own version of it. Not sent in lists, for a
 * draft, or to clinic staff before the report is signed.
 */
export interface TestRecord {
  questions: Question[];
  valueFields: ValueField[];
  answers: QuestionAnswer[];
  values: RecordedValue[];
  /** What the report says about the test, and the sentences the doctor may pick. */
  wording: TestReportWording;
}

export interface OrderTest {
  id: string;
  testId: string;
  test: OrderTestInfo;
  record?: TestRecord;
  status: OrderTestStatus;
  notes: string;
  insurance: TestInsurance;
  declination?: Declination;
  resultFiles: ResultFile[];
}

export interface TimeWindow {
  id: string; // "w1".."w5"
  start: string; // "08:00"
  end: string; // "09:30"
}

export type HoldStatus = 'active' | 'confirmed' | 'released' | 'expired';

export interface BookingHold {
  status: HoldStatus;
  placedAt: ISODateTime;
  /** Operations aim to verify insurance by this time (business days after the request, set by the company). */
  verifyBy: ISODateTime;
  /** One business day before `releaseAt`: operator decides self-pay, move or cancel. */
  decisionDeadline: ISODateTime;
  /** Business days before the visit, set by the company: an unconfirmed hold is released. */
  releaseAt: ISODateTime;
}

export type AppointmentStatus =
  | 'requested'
  | 'scheduled'
  | 'in_progress'
  | 'completed'
  | 'no_show'
  | 'cancelled';

export interface Appointment {
  id: string;
  date: ISODate;
  windowId: string;
  technicianId?: string;
  status: AppointmentStatus;
  startedAt?: ISODateTime;
  /** The visit still stands, but its day was closed after it was booked. */
  onClosedDay?: true;
}

export type DocumentKind =
  | 'demographics'
  | 'insurance_card'
  | 'hearing_test'
  | 'office_notes'
  | 'referral'
  | 'testing_information'
  | 'declination_report'
  | 'superbill'
  | 'final_report';

export interface OrderDocument {
  id: string;
  kind: DocumentKind;
  fileName: string;
  sizeKb: number;
  uploadedAt: ISODateTime;
  uploadedBy: string;
  locked?: boolean;
  version?: number;
}

export interface Icd10Code {
  code: string;
  description: string;
}

export type DeliveryChannel = 'email' | 'fax';
export type DeliveryStatus = 'queued' | 'sent' | 'delivered' | 'failed';

export interface ReportDelivery {
  id: string;
  channel: DeliveryChannel;
  destination: string;
  status: DeliveryStatus;
  attemptedAt: ISODateTime;
  error?: string;
}

export type NormalAbnormal = 'normal' | 'abnormal' | '';

/** The doctor's own finding for one performed test. The app never fills in the result. */
export interface TestFinding {
  orderTestId: string;
  result: Exclude<NormalAbnormal, ''> | null;
  impression: string;
}

/** One sentence of an AI summary draft, and the tests whose findings it was written from. */
export interface DraftSentence {
  text: string;
  orderTestIds: string[];
}

/** An AI summary draft (AI1 to AI9). It is shown once and never stored; the signer decides what to use. */
export interface SummaryDraft {
  /** For "Summary of findings". At most 2. */
  summary: DraftSentence[];
  /** For "Next step". */
  recommendation: DraftSentence | null;
  /** Performed tests that no sentence was written from. */
  notMentioned: string[];
  /** Drafts left for this order. */
  left: number;
}

/** What was recorded for a test when the doctor sent it back. */
export interface EarlierRecord {
  orderTestId: string;
  notes: string;
  answers: QuestionAnswer[];
  values: RecordedValue[];
  /** File names. */
  files: string[];
}

/**
 * One "Send back": the doctor's reason, and what the technician had recorded before correcting it. The
 * order is `test_in_progress` again until the technician submits. Not sent to clinic staff or in lists.
 */
export interface ResultCorrection {
  id: string;
  reason: string;
  sentBackBy: string;
  sentBackAt: ISODateTime;
  tests: EarlierRecord[];
}

/** Which report form a submitted order uses, and whether it has the CST section. Fixed on submit. */
export interface OrderReportForm {
  format: ReportFormat;
  cstSection: boolean;
}

/**
 * Doctor's diagnosis form. An order on the `by_test` form uses `findings`, not the fields named after a
 * test. The `fixed` form uses both: `findings` holds the tests that have no field.
 */
export interface DiagnosisReport {
  version: number;
  medicalHistory: string;
  cstOption: string;
  cstImpression: string;
  cstResult: NormalAbnormal;
  ctsibInterpretation: boolean;
  ctsibResult: NormalAbnormal;
  tympInterpretation: boolean;
  tympResult: NormalAbnormal;
  oaeInterpretation: boolean;
  abrInterpretation: boolean;
  abrResult: NormalAbnormal;
  ovempResult: NormalAbnormal;
  rightAmplitude: string;
  leftAmplitude: string;
  ecochgImpression: string;
  /**
   * The report's first line, "Answer": the signer's conclusion in their own words (P9). Absent on a
   * report signed before this line existed.
   */
  answer?: string;
  /** The report's second line, "Next step": what the signer recommends the referring doctor does (P9). */
  recommendation: string;
  /** "Summary of findings": optional, `by_test` only, printed only when filled in (AI1). */
  findingsSummary?: string;
  /** `by_test` only. Not sent in lists. */
  findings?: TestFinding[];
  attested: boolean;
  savedAt?: ISODateTime;
  finalizedAt?: ISODateTime;
  finalizedBy?: string;
  signature?: Signature;
  /** Who signs this report, fixed from the location's setting when results were submitted. */
  signerKind: ReportSigner;
  /** The specialist's licence as it was when they signed (lab specialist reports only). */
  signerLicence?: SignerLicence;
  /** The referring doctor's own diagnoses, added after a lab specialist signed. Never edited. */
  clinicianDiagnoses: ClinicianDiagnosis[];
  deliveries: ReportDelivery[];
}

/** L3, L4: why the signed-in lab specialist cannot write or sign a report. */
export interface SignerCheck {
  code: 'SIGNER_NOT_ALLOWED' | 'LICENCE_INVALID';
  message: string;
}

export interface ClinicianDiagnosis {
  id: string;
  text: string;
  authorName: string;
  createdAt: ISODateTime;
}

export interface ResultsSubmission {
  submittedAt: ISODateTime;
  submittedBy: string;
  testingInfoSignatures: Signature[];
  medicalHistory: QuestionnaireResponse;
  dueDate: ISODate;
  /** "Due soon" shows from this day. Absent when the company has no warning. */
  warningDate?: ISODate;
  /** Set while the report waits for its signature. Uses today's date at the location. */
  dueStatus?: ReportDueStatus;
}

export type ReportDueStatus = 'due_soon' | 'overdue';

export interface AppointmentRecord {
  id: string;
  date: ISODate;
  windowId: string;
  locationId: string;
  assignedTests: number;
  scheduledOn: ISODate;
  status:
    'new' | 'confirmed' | 'rescheduled' | 'done' | 'cancelled' | 'no_show';
  editedAt: ISODateTime;
  editor: string;
}

export interface OrderNote {
  id: string;
  kind: 'operation' | 'technician';
  author: string;
  text: string;
  at: ISODateTime;
}

/** What an order needs next. `none`: nothing is left to do. */
export type NextStepCode =
  | 'submit_order'
  | 'add_information'
  | 'verify_insurance'
  | 'decide_insurance'
  | 'pick_new_time'
  | 'call_patient'
  | 'assign_technician'
  | 'wait_for_visit'
  | 'start_visit'
  | 'visit_day_passed'
  | 'rebook_or_cancel'
  | 'submit_results'
  | 'correct_results'
  | 'sign_report'
  | 'resend_report'
  | 'none';

/** A button for the next step. The API checks the permission again when it is used. */
export type StepAction =
  | 'edit_order'
  | 'verify_insurance'
  | 'switch_to_self_pay'
  | 'move_visit'
  | 'move_to_today'
  | 'mark_preparation_given'
  | 'upload_hearing_test'
  | 'cancel_order'
  | 'record_call'
  | 'assign_technician'
  | 'start_visit'
  | 'record_no_show'
  | 'record_results'
  | 'correct_results'
  | 'write_report'
  | 'view_report'
  | 'add_diagnosis';

/** NS1: worked out by the API on each read. Screens show it and never work it out themselves. */
export interface NextStep {
  code: NextStepCode;
  title: string;
  /** Who has to do it, such as "Operations". Never a person's name. Null when nothing is left to do. */
  who: string | null;
  /** The signed-in person has to do it now. False when they can only wait, or when nothing is left. */
  isYours: boolean;
  /** Only what the signed-in person may do, the main one first. Empty: they can only wait. */
  actions: { key: StepAction; label: string }[];
}

export type WarningCode =
  | 'preparation_not_given'
  | 'hearing_test_missing'
  | 'report_due_soon'
  | 'report_late'
  | 'visit_not_today';

/** How the patient got the preparation instructions, as staff recorded it. The system sends nothing itself. */
export type PreparationHow = 'printed' | 'phone' | 'other';

/** NS8: sent only to the people who can fix it and to operations. Worked out like the next step. */
export interface OrderWarning {
  code: WarningCode;
  title: string;
  /** Only what the signed-in person may do. Empty: someone else has to fix it. */
  actions: { key: StepAction; label: string }[];
}

/** `GET /orders/{id}/move-to-today`: who is free today, for a confirmed visit booked on another day. */
export interface MoveToTodayOptions {
  /** Today's date at the order's location. */
  date: ISODate;
  /** What is booked now. Both are kept when that technician is free then. */
  windowId: string;
  technicianId: string | null;
  windows: { windowId: string; technicians: { id: string; name: string }[] }[];
}

export interface Order {
  id: string; // UUID: use it in URLs and API calls
  /** What people see, e.g. "DG-24117". Unique within the company. */
  orderNumber: string;
  source: OrderSource;
  status: OrderStatus;
  practiceId: string;
  practiceLocationId: string;
  referringProviderId: string;
  patientId: string;
  createdBy: string;
  createdAt: ISODateTime;
  submittedAt?: ISODateTime;
  diagoneLocationId: string;
  tests: OrderTest[];
  diagnosisCodes: Icd10Code[];
  clinicalNote: string;
  technicianNote: string;
  appointment?: Appointment;
  hold?: BookingHold;
  insurancePaymentType: 'insurance' | 'self_pay';
  patientCallConfirmed: boolean;
  documents: OrderDocument[];
  intakeItemId?: string;
  appointmentHistory?: AppointmentRecord[];
  notes?: OrderNote[];
  insuranceProvider?: string;
  testCode?: string;
  /** The medical history questions for this order's tests, fixed on submit. Not sent in lists. */
  historyForm?: HistoryForm;
  medicalHistoryDraft?: QuestionnaireResponse;
  historySignatures?: Signature[];
  testingSignatures?: Signature[];
  results?: ResultsSubmission;
  /** The visit is still to come and a test has instructions, so there is a sheet to print. Not sent in lists. */
  hasPreparation?: boolean;
  /**
   * NS13: staff recorded that the patient got the instructions for this visit. Gone again when the visit
   * moves to another time or its tests change. Not sent in lists.
   */
  preparationGiven?: { at: ISODateTime; by: string; how: PreparationHow };
  /** Oldest first. */
  corrections?: ResultCorrection[];
  reportForm?: OrderReportForm;
  /** L1: who signs this order's report, once results are submitted. Shown even while the draft is hidden. */
  reportSigner?: ReportSigner;
  /**
   * L3, L4: sent only to a lab specialist opening an unsigned lab report. SIGNER_NOT_ALLOWED: they may
   * not write it (they ran the test and are not an audiologist). LICENCE_INVALID: they may save a draft
   * but not sign until their licence is fixed. Absent when they may sign.
   */
  signerCheck?: SignerCheck;
  /**
   * Sent only while the AI summary draft is switched on, to someone who may sign this open `by_test`
   * report: how many drafts are left for the order (AI8). Absent: show no draft button.
   */
  summaryDraft?: { left: number };
  report?: DiagnosisReport;
  invoiceId?: string;
  cancelReason?: string;
  missingInfo?: string;
  /** Sent with every order, in lists too. */
  nextStep?: NextStep;
  /** Sent with every order, in lists too. Only what this person should know about. */
  warnings?: OrderWarning[];
}

/**
 * An order as `GET /orders` sends it: only what a list of orders shows. Signatures, notes, history,
 * file details and the report's text come with the order itself. Every `Order` is also one of these.
 */
export interface OrderSummary extends Pick<
  Order,
  | 'id'
  | 'orderNumber'
  | 'status'
  | 'practiceId'
  | 'patientId'
  | 'diagoneLocationId'
  | 'createdAt'
  | 'appointment'
  | 'reportSigner'
  | 'nextStep'
  | 'warnings'
> {
  tests: (Pick<OrderTest, 'id' | 'testId' | 'status'> & {
    test: Pick<OrderTestInfo, 'code' | 'name'>;
    insurance: Pick<TestInsurance, 'result' | 'verifiedAt'>;
  })[];
  documents: Pick<OrderDocument, 'id' | 'kind'>[];
  results?: Pick<ResultsSubmission, 'submittedAt' | 'dueDate' | 'dueStatus'>;
  report?: Pick<
    DiagnosisReport,
    'attested' | 'finalizedAt' | 'signerKind' | 'deliveries'
  >;
}

/* ----------------------------------------------------------------------------
 * Intake, billing, activity, notifications
 * ------------------------------------------------------------------------- */

export type IntakeChannel = 'fax' | 'email';
export type IntakeStatus =
  'new' | 'in_review' | 'needs_information' | 'converted' | 'deleted';

export interface IntakeItem {
  id: string;
  channel: IntakeChannel;
  from: string; // caller id / sender
  matchedPracticeId?: string;
  receivedAt: ISODateTime;
  pages: number;
  subject: string;
  tag: 'referral' | 'insurance' | 'records' | 'other';
  status: IntakeStatus;
  extracted: {
    patientName: string;
    dob: ISODate;
    tests: string[];
    referringProvider: string;
    diagnosis: string;
  };
  orderId?: string;
}

export type InvoiceStatus = 'draft' | 'issued' | 'settled_offline' | 'void';

export interface InvoiceLine {
  orderId: string;
  patientLabel: string;
  testId: string;
  cpt: string;
  serviceDate: ISODate;
  amount: Cents;
}

export interface Invoice {
  id: string;
  practiceId: string;
  periodStart: ISODate;
  periodEnd: ISODate;
  issuedAt?: ISODateTime;
  status: InvoiceStatus;
  lines: InvoiceLine[];
  settledNote?: string;
}

export type AuditCategory =
  | 'order'
  | 'booking'
  | 'insurance'
  | 'testing'
  | 'signature'
  | 'report'
  | 'phi_access'
  | 'intake'
  | 'billing'
  | 'session'
  | 'admin'
  /** A refused attempt: a screen, a route, a record outside the caller's scope, or a signature. */
  | 'access_refused';

export interface AuditEvent {
  id: string;
  at: ISODateTime;
  actorName: string;
  actorRole: string;
  category: AuditCategory;
  action: string;
  entityId?: string;
  detail: string;
  sensitive: boolean;
  /** The company the event belongs to, by name. Absent for platform events. */
  companyName?: string;
}

export interface AppNotification {
  id: string;
  audience: import('./rbac').RoleKey[];
  title: string;
  body: string;
  at: ISODateTime;
  read: boolean;
  route?: string;
}

/* ----------------------------------------------------------------------------
 * Users, groups, roles, training, messages, open slots
 * ------------------------------------------------------------------------- */

export interface AppUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  officePhone: string;
  officeExt: string;
  title: string;
  state: string;
  city: string;
  /** Diagone locations the user works at (scope `location`). Stored in `user_location`. */
  locationIds: string[];
  primaryLocationId?: string;
  status: 'active' | 'inactive';
  technicianId?: string;
  /** Needed to sign reports as the lab's specialist. */
  licence?: SignerLicence;
  /** Portal role (see RoleDefinition) that drives permissions and data scope. */
  roleKey?: import('./rbac').RoleKey;
}

export interface Course {
  id: string;
  name: string;
  description: string;
  contentFile: string;
  cover: 'lab' | 'tablet' | 'ear' | 'balance' | 'none';
  audience: string[];
  createdAt: ISODateTime;
}

export interface MessageItem {
  id: string;
  from: string;
  body: string;
  at: ISODateTime;
  mine: boolean;
}

export interface MessageThread {
  id: string;
  subject: string;
  counterpart: string;
  counterpartKind: 'practice' | 'patient' | 'team';
  orderId?: string;
  audience: import('./rbac').RoleKey[];
  unread: boolean;
  messages: MessageItem[];
}

/** One booked or held session on the schedule (`GET /scheduling/calendar`), already in the caller's scope. */
export interface CalendarSession {
  id: string;
  orderId: string;
  orderNumber: string;
  date: ISODate;
  windowId: string;
  /** Null while the order holds a window without an assigned technician. Never sent to clinic staff (O3). */
  technicianId?: string | null;
  status: AppointmentStatus;
  locationId: string;
  patientId: string;
  patientName: string;
  practiceId: string;
  practiceName: string;
  orderStatus: OrderStatus;
  patientCallConfirmed: boolean;
  testCount: number;
  /** The same as in the list of orders, for the same person. */
  nextStep: NextStep;
  warnings: OrderWarning[];
}

/** Technician sessions in one window at one location (`GET /scheduling/capacity`). */
export interface CapacityWindow {
  windowId: string;
  start: string;
  end: string;
  /** Active technicians at the location who are not on leave that day. */
  capacity: number;
  /** Sessions taken: assigned technicians plus holds without one. */
  booked: number;
  free: number;
}

/**
 * Why a location has no free time for a set of tests (GET /scheduling/no-free-time). `reason` is null
 * when a time is free after all.
 * - no_trained_technician: nobody there is trained in the tests named in `tests`.
 * - no_technician_for_all: each test has someone, but nobody can do every one, and a visit has one technician.
 * - fully_booked: someone can do them all, but is booked or away on every day looked at.
 */
export interface NoFreeTime {
  reason:
    'no_trained_technician' | 'no_technician_for_all' | 'fully_booked' | null;
  /** Names of the tests nobody at the location is trained in. */
  tests: string[];
  /** Another location of the company with a free time for all the tests: same state first, then nearest. */
  suggestion: DiagoneLocation | null;
}

export interface CapacityDay {
  date: ISODate;
  /** A closed day that still has visits. It has no free sessions. Closed days without visits are left out. */
  closed: boolean;
  locations: { locationId: string; windows: CapacityWindow[] }[];
}

export interface SlotConfig {
  id: string;
  locationId: string;
  occurrence: 'Weekly' | 'Monthly' | 'Daily';
  startDate: ISODate;
  endDate: ISODate;
  windows: string[]; // ["w1".."w5"]
  createdAt: ISODateTime;
}

export interface Task {
  id: string;
  audience: import('./rbac').RoleKey[];
  title: string;
  orderId?: string;
  due: ISODate;
  done: boolean;
}

/* ------------------------------- companies ------------------------------- */

/** An operator: the company that buys Diagone. Its users only ever see its own records. */
export type CompanyStatus = 'active' | 'suspended';

/** Where a company owner's invitation stands: a live link, a password set, or only ended links. */
export type InvitationState = 'pending' | 'accepted' | 'expired';

export interface CompanyOwner {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  invitation: InvitationState;
  /** End of the live link, when invitation is "pending". */
  invitationExpiresAt: ISODateTime | null;
}

/** A company as the Super Admin sees it: counts only, never patients or orders (D2). */
export interface Company {
  id: string;
  name: string;
  status: CompanyStatus;
  owner: CompanyOwner | null;
  userCount: number;
  createdAt: ISODateTime;
  version: number;
  /** Report letterhead contact details; empty strings when not set. */
  phone: string;
  fax: string;
  email: string;
  website: string;
  /** True when a letterhead logo is uploaded (GET /admin/companies/:id/logo). */
  hasLogo: boolean;
}

/**
 * A company's own view of its profile (GET /company): what its reports are headed with.
 * The name is shown but only a Super Admin changes it (SA6).
 */
export type CompanyProfile = Pick<
  Company,
  'id' | 'name' | 'version' | 'phone' | 'fax' | 'email' | 'website' | 'hasLogo'
>;

/** Unfinished screens a Super Admin can show or hide for every company at once (SA14). Off until switched on. */
export const PLATFORM_FEATURES = ['fax', 'invoice'] as const;
export type PlatformFeature = (typeof PLATFORM_FEATURES)[number];
export type PlatformFeatures = Record<PlatformFeature, boolean>;

/** A company's deadlines, in business days. Changing them never moves a date already set on an order. */
export interface DeadlineRules {
  /** Verify insurance within this many days of the order. */
  verifyDays: number;
  /** Release an unconfirmed visit this many days before it. */
  releaseDays: number;
  /** A report is due this many days after the results. */
  reportDueDays: number;
  /** Warn this many days before a report is due. 0 means no warning. */
  reportWarningDays: number;
}
export type DeadlineLimits = Record<
  keyof DeadlineRules,
  { min: number; max: number }
>;

/** An extra day a company is closed, on top of weekends and the shared holidays. */
export interface ClosedDay {
  id: string;
  date: ISODate;
  reason: string;
}

export interface LocationTimeZone {
  id: string;
  name: string;
  state: string;
  timeZone: string;
}

/** GET /company/deadlines: the owner's Settings tab. */
export interface DeadlineSettings {
  rules: DeadlineRules;
  defaults: DeadlineRules;
  limits: DeadlineLimits;
  /** Worked out from the rules: staff decide this many days before the visit. */
  decisionDays: number;
  /** Worked out from the rules: clinics book at least this many days ahead. */
  bookingNoticeDays: number;
  /** Sent back when saving the rules. 0 until they are first saved. */
  version: number;
  /** From today on, earliest first. */
  closedDays: ClosedDay[];
  /** The shared holidays from today on. A company cannot change them. */
  holidays: ISODate[];
  /** The company's active locations, by name. */
  locations: LocationTimeZone[];
  /** The zones a location can have. */
  timeZones: string[];
}

/** A visit already booked on a day the owner wants to close. */
export interface ClosedDayVisit {
  orderId: string;
  orderNumber: string;
}

/** Figures for the Super Admin's dashboard. */
export interface PlatformOverview {
  companies: { total: number; active: number; suspended: number };
  ownerInvitationsPending: number;
  recentCompanies: Company[];
  /** The latest platform events (no company), newest first. */
  activity: AuditEvent[];
}

/** The periods the owner can choose, in days. */
export type PerformanceDays = 7 | 30 | 90;

export interface SignedReportTime {
  orderId: string;
  orderNumber: string;
  clinic: string;
  submittedAt: ISODateTime;
  signedAt: ISODateTime;
  /** Real elapsed time from submitted to signed. */
  elapsedMinutes: number;
}

export interface OverdueReport {
  orderId: string;
  orderNumber: string;
  clinic: string;
  dueDate: ISODate;
}

/** GET /company/performance: the owner's dashboard. It never holds patient details. */
export interface CompanyPerformance {
  /** The period: this many times 24 hours, up to now. */
  days: PerformanceDays;
  /** Reports signed in the period. The times are null when there are none. */
  orderToSigned: {
    count: number;
    averageMinutes: number | null;
    medianMinutes: number | null;
  };
  /** The 10 latest reports signed in the period, newest first. */
  latestSigned: SignedReportTime[];
  reports: {
    /** Waiting for a signature now, whatever the period. */
    waiting: number;
    /** Of those, past the due date at the order's location. */
    overdue: number;
    /** Oldest due date first. */
    overdueList: OverdueReport[];
    /** Signed in the period, on a later date than the due date at the order's location. */
    signedLate: number;
  };
  /** Orders submitted in the period, cancelled ones included, highest first. */
  ordersByClinic: { clinicId: string; clinic: string; orders: number }[];
}
