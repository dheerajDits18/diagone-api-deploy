import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import type {
  AppointmentRecord,
  AppointmentStatus,
  DeliveryChannel,
  DeliveryStatus,
  DocumentKind,
  HistoryForm,
  HoldStatus,
  Icd10Code,
  InsuranceResult,
  NextStep,
  OrderWarning,
  OrderSource,
  ReportSigner,
  SignerLicence,
  OrderStatus,
  OrderTestStatus,
  PreparationHow,
  QuestionAnswer,
  QuestionnaireResponse,
  RecordedValue,
  ReportDueStatus,
  ReportFormat,
  Signature,
  SignerCheck,
} from '../../contracts/domain';
import {
  PatientEntity,
  TestTypeEntity,
  TestVersionEntity,
} from './catalog.entity';
import { DateColumn, PrimaryUuid, UuidColumn, VALUES, oneOf } from './columns';
import { CompanyEntity, UserEntity } from './identity.entity';
import { IntakeItemEntity, InvoiceEntity } from './ops.entity';
import {
  DiagoneLocationEntity,
  PracticeEntity,
  PracticeLocationEntity,
  ReferringProviderEntity,
  TechnicianEntity,
} from './practice.entity';

/**
 * An order. `id` is the internal key; `orderNumber` (DG-24117) is what people see, and is unique
 * within a company. The practice, patient, provider and Diagone location must all belong to the
 * order's company: each foreign key includes `company_id`.
 */
@Entity('patient_order')
@Index(['practiceId', 'status'])
@Index('IDX_patient_order_company_status', ['companyId', 'status'])
@Unique('UQ_patient_order_company_number', ['companyId', 'orderNumber'])
@Check('CHK_patient_order_status', oneOf('status', VALUES.orderStatus))
@Check('CHK_patient_order_source', oneOf('source', VALUES.orderSource))
@Check(
  'CHK_patient_order_payment_type',
  oneOf('insurance_payment_type', VALUES.paymentType),
)
@Check(
  'CHK_patient_order_report_format',
  oneOf('report_format', VALUES.reportFormat),
)
@Check(
  'CHK_patient_order_preparation_how',
  oneOf('preparation_given_how', VALUES.preparationHow),
)
export class OrderEntity {
  @PrimaryUuid() id!: string;
  /** Human order number, e.g. DG-24117. */
  @Column({ type: 'varchar', length: 20 }) orderNumber!: string;
  @Index('IDX_patient_order_company') @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Column({ type: 'varchar', length: 10 }) source!: OrderSource;
  @Index()
  @Column({ type: 'varchar', length: 24, default: 'draft' })
  status!: OrderStatus;
  @UuidColumn() practiceId!: string;
  @ManyToOne(() => PracticeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'practice_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  practice!: PracticeEntity;
  @Index() @UuidColumn() practiceLocationId!: string;
  @ManyToOne(() => PracticeLocationEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'practice_location_id' })
  practiceLocation!: PracticeLocationEntity;
  @Index() @UuidColumn() referringProviderId!: string;
  @ManyToOne(() => ReferringProviderEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'referring_provider_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  referringProvider!: ReferringProviderEntity;
  @Index() @UuidColumn() patientId!: string;
  @ManyToOne(() => PatientEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'patient_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  patient!: PatientEntity;
  /** Name of the person who placed the order, kept as it was then. */
  @Column({ type: 'varchar', length: 120 }) createdBy!: string;
  @UuidColumn({ nullable: true }) createdById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by_id' })
  creator!: UserEntity | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) submittedAt!: Date | null;
  @Index() @UuidColumn() diagoneLocationId!: string;
  @ManyToOne(() => DiagoneLocationEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'diagone_location_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  diagoneLocation!: DiagoneLocationEntity;
  @Column({ type: 'jsonb', default: () => "'[]'" })
  diagnosisCodes!: Icd10Code[];
  @Column({ type: 'text', default: '' }) clinicalNote!: string;
  @Column({ type: 'text', default: '' }) technicianNote!: string;
  @Column({ type: 'varchar', length: 10, default: 'insurance' })
  insurancePaymentType!: 'insurance' | 'self_pay';
  @Column({ type: 'boolean', default: false }) patientCallConfirmed!: boolean;
  /** NS13: staff recorded that the patient got the preparation instructions. The first three are set together. */
  @Column({ type: 'timestamptz', nullable: true })
  preparationGivenAt!: Date | null;
  @Column({ type: 'varchar', length: 10, nullable: true })
  preparationGivenHow!: PreparationHow | null;
  /** The person's name, kept as it was then. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  preparationGivenBy!: string | null;
  @UuidColumn({ nullable: true }) preparationGivenById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'preparation_given_by_id' })
  preparationGiver!: UserEntity | null;
  @UuidColumn({ nullable: true }) intakeItemId!: string | null;
  @ManyToOne(() => IntakeItemEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'intake_item_id' })
  intakeItem!: IntakeItemEntity | null;
  @Column({ type: 'varchar', length: 160, nullable: true }) insuranceProvider!:
    string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) testCode!:
    string | null;
  /** The medical history questions, fixed when the order is submitted. Null on a draft. */
  @Column({ type: 'jsonb', nullable: true }) historyForm!: HistoryForm | null;
  /** Whether the report has the CST section, fixed when the order is submitted. */
  @Column({ type: 'boolean', default: true }) cstSection!: boolean;
  @Column({ type: 'varchar', length: 10, default: 'fixed' })
  reportFormat!: ReportFormat;
  /** Medical history answers saved while the session is in progress. */
  @Column({ type: 'jsonb', nullable: true })
  medicalHistoryDraft!: QuestionnaireResponse | null;
  @Column({ type: 'timestamptz', nullable: true })
  resultsSubmittedAt!: Date | null;
  @Column({ type: 'varchar', length: 120, nullable: true })
  resultsSubmittedBy!: string | null;
  @UuidColumn({ nullable: true }) resultsSubmittedById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'results_submitted_by_id' })
  resultsSubmitter!: UserEntity | null;
  @Column({ type: 'jsonb', nullable: true })
  resultsMedicalHistory!: QuestionnaireResponse | null;
  @DateColumn({ nullable: true }) reportDueDate!: string | null;
  /** "Due soon" shows from this day. Null: no warning. Saved with the due date, so neither moves later. */
  @DateColumn({ nullable: true }) reportWarningDate!: string | null;
  @UuidColumn({ nullable: true }) invoiceId!: string | null;
  @ManyToOne(() => InvoiceEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'invoice_id' })
  invoice!: InvoiceEntity | null;
  @Column({ type: 'text', nullable: true }) cancelReason!: string | null;
  @Column({ type: 'text', nullable: true }) missingInfo!: string | null;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;

  @OneToMany(() => OrderTestEntity, (t) => t.order, { cascade: true })
  tests!: OrderTestEntity[];
  @OneToOne(() => AppointmentEntity, (a) => a.order, { cascade: true })
  appointment!: AppointmentEntity | null;
  @OneToOne(() => BookingHoldEntity, (h) => h.order, { cascade: true })
  hold!: BookingHoldEntity | null;
  @OneToMany(() => AppointmentRecordEntity, (r) => r.order, { cascade: true })
  appointmentHistory!: AppointmentRecordEntity[];
  @OneToMany(() => OrderNoteEntity, (n) => n.order, { cascade: true })
  notes!: OrderNoteEntity[];
  @OneToMany(() => DocumentEntity, (d) => d.order, { cascade: true })
  documents!: DocumentEntity[];
  @OneToMany(() => SignatureEntity, (s) => s.order, { cascade: true })
  signatures!: SignatureEntity[];
  @OneToOne(() => ReportEntity, (r) => r.order, { cascade: true })
  report!: ReportEntity | null;
  /** Oldest first. Set by `OrderStore.load`; lists leave them out. */
  @OneToMany(() => ResultRevisionEntity, (r) => r.order)
  corrections!: ResultRevisionEntity[];
  @OneToMany(() => ClinicianDiagnosisEntity, (d) => d.order)
  clinicianDiagnoses!: ClinicianDiagnosisEntity[];

  /** Not columns: worked out by `OrderStore` for the location's date and the company's closed days. */
  /** Today's date at the order's location. */
  today?: string;
  reportDueStatus?: ReportDueStatus | null;
  onClosedDay?: boolean;
  /** A test on the order has preparation instructions, in the version the order keeps. */
  hasInstructions?: boolean;
  /** A test on the order needs a hearing test document, in the version the order keeps. */
  needsHearingTest?: boolean;
  /** For the caller the order was loaded for. */
  signerCheck?: SignerCheck | null;
  nextStep?: NextStep;
  warnings?: OrderWarning[];
}

@Entity('order_test')
@Check('CHK_order_test_status', oneOf('status', VALUES.orderTestStatus))
@Check(
  'CHK_order_test_insurance_result',
  oneOf('insurance_result', VALUES.insuranceResult),
)
export class OrderTestEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.tests, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @Index() @UuidColumn() testId!: string;
  @ManyToOne(() => TestTypeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'test_id' })
  test!: TestTypeEntity;
  /** The version of the test this order uses, fixed when the order is submitted. Null on a draft. */
  @Index('IDX_order_test_version')
  @UuidColumn({ nullable: true })
  testVersionId!: string | null;
  @ManyToOne(() => TestVersionEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'test_version_id' })
  testVersion!: TestVersionEntity | null;
  /** Answers to the test's own questions, and the values the technician measured. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  answers!: QuestionAnswer[];
  @Column({ type: 'jsonb', default: () => "'[]'" })
  measuredValues!: RecordedValue[];
  @Column({ type: 'int', default: 0 }) position!: number;
  @Column({ type: 'varchar', length: 10, default: 'pending' })
  status!: OrderTestStatus;
  @Column({ type: 'text', default: '' }) notes!: string;
  @Column({ type: 'boolean', default: false }) priorAuthRequired!: boolean;
  @Column({ type: 'text', default: 'Not required' }) priorAuthNote!: string;
  @Column({ type: 'varchar', length: 10, default: 'checking' })
  insuranceResult!: InsuranceResult;
  @Column({ type: 'int', default: 0 }) amountOwed!: number;
  @Column({ type: 'varchar', length: 120, nullable: true }) verifiedBy!:
    string | null;
  @UuidColumn({ nullable: true }) verifiedById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'verified_by_id' })
  verifier!: UserEntity | null;
  @Column({ type: 'timestamptz', nullable: true }) verifiedAt!: Date | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) declineReason!:
    string | null;
  @Column({ type: 'text', nullable: true }) declineExplanation!: string | null;
  @Column({ type: 'timestamptz', nullable: true }) resolvedAt!: Date | null;
  @OneToMany(() => ResultFileEntity, (f) => f.orderTest, { cascade: true })
  resultFiles!: ResultFileEntity[];
}

/**
 * The order's current appointment; earlier bookings are kept in appointment_history.
 * `UQ_appointment_technician_slot`: one technician has one patient per session.
 */
@Entity('appointment')
@Index(['date', 'windowId'])
@Index(['technicianId', 'date'])
@Index('UQ_appointment_technician_slot', ['technicianId', 'date', 'windowId'], {
  unique: true,
  where: `"technician_id" IS NOT NULL AND "status" IN ('scheduled', 'in_progress', 'completed')`,
})
@Check('CHK_appointment_status', oneOf('status', VALUES.appointmentStatus))
export class AppointmentEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() orderId!: string;
  @OneToOne(() => OrderEntity, (o) => o.appointment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @DateColumn() date!: string;
  @Column({ type: 'varchar', length: 4 }) windowId!: string;
  @UuidColumn({ nullable: true }) technicianId!: string | null;
  @ManyToOne(() => TechnicianEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'technician_id' })
  technician!: TechnicianEntity | null;
  @Column({ type: 'varchar', length: 12, default: 'requested' })
  status!: AppointmentStatus;
  @Column({ type: 'timestamptz', nullable: true }) startedAt!: Date | null;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity('booking_hold')
@Index(['status', 'releaseAt'])
@Check('CHK_booking_hold_status', oneOf('status', VALUES.holdStatus))
export class BookingHoldEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() orderId!: string;
  @OneToOne(() => OrderEntity, (o) => o.hold, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @Column({ type: 'varchar', length: 10, default: 'active' })
  status!: HoldStatus;
  @Column({ type: 'timestamptz' }) placedAt!: Date;
  @Column({ type: 'timestamptz' }) verifyBy!: Date;
  @Column({ type: 'timestamptz' }) decisionDeadline!: Date;
  @Column({ type: 'timestamptz' }) releaseAt!: Date;
}

@Entity('appointment_history')
@Check(
  'CHK_appointment_history_status',
  oneOf('status', VALUES.appointmentRecordStatus),
)
export class AppointmentRecordEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.appointmentHistory, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @DateColumn() date!: string;
  @Column({ type: 'varchar', length: 4 }) windowId!: string;
  @UuidColumn() locationId!: string;
  @ManyToOne(() => DiagoneLocationEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'location_id' })
  location!: DiagoneLocationEntity;
  @Column({ type: 'int' }) assignedTests!: number;
  @DateColumn() scheduledOn!: string;
  @Column({ type: 'varchar', length: 12 })
  status!: AppointmentRecord['status'];
  @Column({ type: 'timestamptz' }) editedAt!: Date;
  /** Name of the editor, kept as it was then. */
  @Column({ type: 'varchar', length: 120 }) editor!: string;
  @UuidColumn({ nullable: true }) editorId!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'editor_id' })
  editorUser!: UserEntity | null;
}

@Entity('order_note')
@Check('CHK_order_note_kind', oneOf('kind', VALUES.noteKind))
export class OrderNoteEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.notes, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @Column({ type: 'varchar', length: 12 }) kind!: 'operation' | 'technician';
  @Column({ type: 'varchar', length: 120 }) author!: string;
  @UuidColumn({ nullable: true }) authorId!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'author_id' })
  authorUser!: UserEntity | null;
  @Column({ type: 'text' }) text!: string;
  @Column({ type: 'timestamptz' }) at!: Date;
}

/** Order and practice documents. File bytes live in object storage (storageKey). */
@Entity('order_document')
@Check('CHK_order_document_kind', oneOf('kind', VALUES.documentKind))
export class DocumentEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn({ nullable: true }) orderId!: string | null;
  @ManyToOne(() => OrderEntity, (o) => o.documents, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity | null;
  @Index() @UuidColumn({ nullable: true }) practiceId!: string | null;
  @ManyToOne(() => PracticeEntity, (p) => p.documents, {
    onDelete: 'CASCADE',
    nullable: true,
  })
  @JoinColumn({ name: 'practice_id' })
  practice!: PracticeEntity | null;
  @Column({ type: 'varchar', length: 24 }) kind!: DocumentKind;
  @Column({ type: 'varchar', length: 255 }) fileName!: string;
  @Column({ type: 'int' }) sizeKb!: number;
  @Column({ type: 'varchar', length: 300, nullable: true }) storageKey!:
    string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) sha256!:
    string | null;
  @Column({ type: 'timestamptz' }) uploadedAt!: Date;
  @Column({ type: 'varchar', length: 120 }) uploadedBy!: string;
  @UuidColumn({ nullable: true }) uploadedById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'uploaded_by_id' })
  uploader!: UserEntity | null;
  @Column({ type: 'boolean', default: false }) locked!: boolean;
  @Column({ type: 'int', nullable: true }) version!: number | null;
}

@Entity('result_file')
export class ResultFileEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() orderTestId!: string;
  @ManyToOne(() => OrderTestEntity, (t) => t.resultFiles, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'order_test_id' })
  orderTest!: OrderTestEntity;
  @Column({ type: 'varchar', length: 255 }) fileName!: string;
  @Column({ type: 'int' }) sizeKb!: number;
  @Column({ type: 'varchar', length: 80, default: 'application/pdf' })
  contentType!: string;
  @Column({ type: 'varchar', length: 300, nullable: true }) storageKey!:
    string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) sha256!:
    string | null;
  @Column({ type: 'timestamptz' }) uploadedAt!: Date;
  @Column({ type: 'varchar', length: 120 }) uploadedBy!: string;
  @UuidColumn({ nullable: true }) uploadedById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'uploaded_by_id' })
  uploader!: UserEntity | null;
}

export type SignaturePurpose =
  'medical_history' | 'testing_information' | 'declination' | 'final_report';

/**
 * E-signature record: signer, role, image, time, device and content hash. Locked rows are immutable.
 * `signerName` is kept as legal evidence; `capturedById` is the signed-in account.
 */
@Entity('signature')
@Index(['orderId', 'purpose'])
@Check('CHK_signature_purpose', oneOf('purpose', VALUES.signaturePurpose))
@Check('CHK_signature_signer_role', oneOf('signer_role', VALUES.signerRole))
export class SignatureEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.signatures, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @Index() @UuidColumn({ nullable: true }) orderTestId!: string | null;
  @ManyToOne(() => OrderTestEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_test_id' })
  orderTest!: OrderTestEntity | null;
  @Column({ type: 'varchar', length: 24 }) purpose!: SignaturePurpose;
  @Column({ type: 'varchar', length: 120 }) signerName!: string;
  @Column({ type: 'varchar', length: 12 })
  signerRole!: Signature['signerRole'];
  /** PNG data URL, or null for click-to-attest signatures. */
  @Column({ type: 'text', nullable: true }) image!: string | null;
  @Column({ type: 'timestamptz' }) signedAt!: Date;
  @Column({ type: 'varchar', length: 160 }) device!: string;
  @Column({ type: 'varchar', length: 100 }) contentHash!: string;
  @UuidColumn({ nullable: true }) capturedById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'captured_by_id' })
  capturedBy!: UserEntity | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) ipAddress!:
    string | null;
  /** Draft (pad) signatures are replaceable until results are submitted, then locked. */
  @Column({ type: 'boolean', default: false }) locked!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

export interface DiagnosisForm {
  medicalHistory: string;
  cstOption: string;
  cstImpression: string;
  cstResult: string;
  ctsibInterpretation: boolean;
  ctsibResult: string;
  tympInterpretation: boolean;
  tympResult: string;
  oaeInterpretation: boolean;
  abrInterpretation: boolean;
  abrResult: string;
  ovempResult: string;
  rightAmplitude: string;
  leftAmplitude: string;
  ecochgImpression: string;
  /** "Answer" and "Next step", the report's opening lines (P9). A form saved before them has no `answer`. */
  answer?: string;
  recommendation: string;
  /** "Summary of findings" (AI1): optional, on the per-test form only. */
  findingsSummary?: string;
}

/** Doctor's diagnosis report (current version) for an order. */
@Entity('report')
@Check('CHK_report_signer_kind', oneOf('signer_kind', VALUES.reportSigner))
export class ReportEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() orderId!: string;
  @OneToOne(() => OrderEntity, (o) => o.report, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @Column({ type: 'int', default: 1 }) reportVersion!: number;
  @Column({ type: 'jsonb' }) form!: DiagnosisForm;
  @Column({ type: 'boolean', default: false }) attested!: boolean;
  @Column({ type: 'timestamptz', nullable: true }) savedAt!: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) finalizedAt!: Date | null;
  @Column({ type: 'varchar', length: 120, nullable: true }) finalizedBy!:
    string | null;
  @UuidColumn({ nullable: true }) finalizedById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'finalized_by_id' })
  finalizer!: UserEntity | null;
  @UuidColumn({ nullable: true }) signatureId!: string | null;
  @ManyToOne(() => SignatureEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'signature_id' })
  signature!: SignatureEntity | null;
  @OneToMany(() => ReportDeliveryEntity, (d) => d.report, { cascade: true })
  deliveries!: ReportDeliveryEntity[];
  /** Set by `OrderStore.load`; lists leave them out. */
  @OneToMany(() => ReportFindingEntity, (f) => f.report)
  findings!: ReportFindingEntity[];
  /** Who signs, fixed from the location's setting when results are first submitted (L1). */
  @Column({ type: 'varchar', length: 20, default: 'referring_doctor' })
  signerKind!: ReportSigner;
  /** The specialist's licence when they signed (L3). */
  @Column({ type: 'jsonb', nullable: true })
  signerLicence!: SignerLicence | null;
  /**
   * How many AI summary drafts were asked for (AI8). Null: none. Never loaded or written with the
   * report: only `SummaryDraftService` reads and counts it.
   */
  @Column({ type: 'int', nullable: true, select: false, insert: false })
  summaryDrafts!: number | null;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/**
 * The referring doctor's own diagnosis, added after the lab's specialist signed the report (L6). The
 * signed report never changes; each entry is added and never edited. A child of `order`, so it has
 * no `company_id`: it is reached only through its order, which is scope-checked.
 */
@Entity('clinician_diagnosis')
export class ClinicianDiagnosisEntity {
  @PrimaryColumn({
    type: 'uuid',
    primaryKeyConstraintName: 'PK_clinician_diagnosis',
  })
  id!: string;
  @Index('IDX_clinician_diagnosis_order') @UuidColumn() orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.clinicianDiagnoses, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'order_id',
    foreignKeyConstraintName: 'FK_clinician_diagnosis_order',
  })
  order!: OrderEntity;
  @UuidColumn({ nullable: true }) authorId!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'author_id',
    foreignKeyConstraintName: 'FK_clinician_diagnosis_author',
  })
  author!: UserEntity | null;
  @Column({ type: 'varchar', length: 120 }) authorName!: string;
  @Column({ type: 'text' }) text!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** The doctor's finding for one ordered test. `result` stays empty until the doctor chooses. */
@Entity('report_finding')
@Unique('UQ_report_finding_test', ['reportId', 'orderTestId'])
@Check('CHK_report_finding_result', oneOf('result', VALUES.findingResult))
export class ReportFindingEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() reportId!: string;
  @ManyToOne(() => ReportEntity, (r) => r.findings, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'report_id' })
  report!: ReportEntity;
  @Index('IDX_report_finding_order_test') @UuidColumn() orderTestId!: string;
  @ManyToOne(() => OrderTestEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_test_id' })
  orderTest!: OrderTestEntity;
  @Column({ type: 'varchar', length: 10, nullable: true }) result!:
    'normal' | 'abnormal' | null;
  @Column({ type: 'text', default: '' }) impression!: string;
}

/** One "Send back": who, why, which tests, and what was recorded for them before the correction. */
@Entity('result_revision')
export class ResultRevisionEntity {
  @PrimaryUuid() id!: string;
  @Index('IDX_result_revision_order') @UuidColumn() orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.corrections, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @Column({ type: 'text' }) reason!: string;
  @Column({ type: 'jsonb' }) before!: {
    orderTestId: string;
    notes: string;
    answers: QuestionAnswer[];
    measuredValues: RecordedValue[];
    /** The stored files stay, also when the technician replaces one. */
    files: Pick<ResultFileEntity, 'fileName' | 'storageKey' | 'sha256'>[];
  }[];
  @Column({ type: 'varchar', length: 120 }) sentBackBy!: string;
  @UuidColumn({ nullable: true }) sentBackById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'sent_back_by_id' })
  sender!: UserEntity | null;
  @Column({ type: 'timestamptz' }) sentBackAt!: Date;
}

@Entity('delivery_attempt')
@Check('CHK_delivery_attempt_channel', oneOf('channel', VALUES.deliveryChannel))
@Check('CHK_delivery_attempt_status', oneOf('status', VALUES.deliveryStatus))
export class ReportDeliveryEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() reportId!: string;
  @ManyToOne(() => ReportEntity, (r) => r.deliveries, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'report_id' })
  report!: ReportEntity;
  @Column({ type: 'varchar', length: 6 }) channel!: DeliveryChannel;
  @Column({ type: 'varchar', length: 254 }) destination!: string;
  @Column({ type: 'varchar', length: 10, default: 'queued' })
  status!: DeliveryStatus;
  @Column({ type: 'int', default: 1 }) attemptNo!: number;
  @Column({ type: 'timestamptz' }) attemptedAt!: Date;
  @Column({ type: 'text', nullable: true }) error!: string | null;
}
export type { DocumentKind } from '../../contracts/domain';
