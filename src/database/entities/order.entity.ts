import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, OneToOne, PrimaryColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type {
  AppointmentRecord,
  AppointmentStatus,
  DeliveryChannel,
  DeliveryStatus,
  DocumentKind,
  HoldStatus,
  Icd10Code,
  InsuranceResult,
  OrderSource,
  OrderStatus,
  OrderTestStatus,
  QuestionnaireResponse,
  Signature,
} from '../../contracts/domain';
import { PracticeEntity } from './practice.entity';

@Entity('patient_order')
@Index(['practiceId', 'status'])
export class OrderEntity {
  /** Human order number, e.g. DG-24117. */
  @PrimaryColumn({ type: 'varchar', length: 20 }) id!: string;
  @Index('IDX_patient_order_company') @Column({ type: 'varchar', length: 40 }) companyId!: string;
  @Column({ type: 'varchar', length: 10 }) source!: OrderSource;
  @Index() @Column({ type: 'varchar', length: 24, default: 'draft' }) status!: OrderStatus;
  @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @Column({ type: 'varchar', length: 40 }) practiceLocationId!: string;
  @Column({ type: 'varchar', length: 40 }) referringProviderId!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) patientId!: string;
  @Column({ type: 'varchar', length: 120 }) createdBy!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) createdById!: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) submittedAt!: Date | null;
  @Index() @Column({ type: 'varchar', length: 40 }) diagoneLocationId!: string;
  @Column({ type: 'jsonb', default: () => "'[]'" }) diagnosisCodes!: Icd10Code[];
  @Column({ type: 'text', default: '' }) clinicalNote!: string;
  @Column({ type: 'text', default: '' }) technicianNote!: string;
  @Column({ type: 'varchar', length: 10, default: 'insurance' }) insurancePaymentType!: 'insurance' | 'self_pay';
  @Column({ type: 'boolean', default: false }) patientCallConfirmed!: boolean;
  @Column({ type: 'varchar', length: 40, nullable: true }) intakeItemId!: string | null;
  @Column({ type: 'varchar', length: 160, nullable: true }) insuranceProvider!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) testCode!: string | null;
  /** Medical history answers saved while the session is in progress. */
  @Column({ type: 'jsonb', nullable: true }) medicalHistoryDraft!: QuestionnaireResponse | null;
  @Column({ type: 'timestamptz', nullable: true }) resultsSubmittedAt!: Date | null;
  @Column({ type: 'varchar', length: 120, nullable: true }) resultsSubmittedBy!: string | null;
  @Column({ type: 'jsonb', nullable: true }) resultsMedicalHistory!: QuestionnaireResponse | null;
  @Column({ type: 'varchar', length: 10, nullable: true }) reportDueDate!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) invoiceId!: string | null;
  @Column({ type: 'text', nullable: true }) cancelReason!: string | null;
  @Column({ type: 'text', nullable: true }) missingInfo!: string | null;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;

  @ManyToOne(() => PracticeEntity) @JoinColumn({ name: 'practice_id' }) practice!: PracticeEntity;
  @OneToMany(() => OrderTestEntity, (t) => t.order, { cascade: true }) tests!: OrderTestEntity[];
  @OneToOne(() => AppointmentEntity, (a) => a.order, { cascade: true }) appointment!: AppointmentEntity | null;
  @OneToOne(() => BookingHoldEntity, (h) => h.order, { cascade: true }) hold!: BookingHoldEntity | null;
  @OneToMany(() => AppointmentRecordEntity, (r) => r.order, { cascade: true }) appointmentHistory!: AppointmentRecordEntity[];
  @OneToMany(() => OrderNoteEntity, (n) => n.order, { cascade: true }) notes!: OrderNoteEntity[];
  @OneToMany(() => DocumentEntity, (d) => d.order, { cascade: true }) documents!: DocumentEntity[];
  @OneToMany(() => SignatureEntity, (s) => s.order, { cascade: true }) signatures!: SignatureEntity[];
  @OneToOne(() => ReportEntity, (r) => r.order, { cascade: true }) report!: ReportEntity | null;
}

@Entity('order_test')
export class OrderTestEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 20 }) orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.tests, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_id' }) order!: OrderEntity;
  @Column({ type: 'varchar', length: 40 }) testId!: string;
  @Column({ type: 'int', default: 0 }) position!: number;
  @Column({ type: 'varchar', length: 10, default: 'pending' }) status!: OrderTestStatus;
  @Column({ type: 'text', default: '' }) notes!: string;
  @Column({ type: 'boolean', default: false }) priorAuthRequired!: boolean;
  @Column({ type: 'text', default: 'Not required' }) priorAuthNote!: string;
  @Column({ type: 'varchar', length: 10, default: 'checking' }) insuranceResult!: InsuranceResult;
  @Column({ type: 'int', default: 0 }) amountOwed!: number;
  @Column({ type: 'varchar', length: 120, nullable: true }) verifiedBy!: string | null;
  @Column({ type: 'timestamptz', nullable: true }) verifiedAt!: Date | null;
  @Column({ type: 'varchar', length: 200, nullable: true }) declineReason!: string | null;
  @Column({ type: 'text', nullable: true }) declineExplanation!: string | null;
  @Column({ type: 'timestamptz', nullable: true }) resolvedAt!: Date | null;
  @OneToMany(() => ResultFileEntity, (f) => f.orderTest, { cascade: true }) resultFiles!: ResultFileEntity[];
}

/** The order's current appointment; earlier bookings are kept in appointment_history. */
@Entity('appointment')
@Index(['date', 'windowId'])
@Index(['technicianId', 'date'])
export class AppointmentEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index({ unique: true }) @Column({ type: 'varchar', length: 20 }) orderId!: string;
  @OneToOne(() => OrderEntity, (o) => o.appointment, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_id' }) order!: OrderEntity;
  @Column({ type: 'varchar', length: 10 }) date!: string;
  @Column({ type: 'varchar', length: 4 }) windowId!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) technicianId!: string | null;
  @Column({ type: 'varchar', length: 12, default: 'requested' }) status!: AppointmentStatus;
  @Column({ type: 'timestamptz', nullable: true }) startedAt!: Date | null;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

@Entity('booking_hold')
@Index(['status', 'releaseAt'])
export class BookingHoldEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index({ unique: true }) @Column({ type: 'varchar', length: 20 }) orderId!: string;
  @OneToOne(() => OrderEntity, (o) => o.hold, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_id' }) order!: OrderEntity;
  @Column({ type: 'varchar', length: 10, default: 'active' }) status!: HoldStatus;
  @Column({ type: 'timestamptz' }) placedAt!: Date;
  @Column({ type: 'timestamptz' }) verifyBy!: Date;
  @Column({ type: 'timestamptz' }) decisionDeadline!: Date;
  @Column({ type: 'timestamptz' }) releaseAt!: Date;
}

@Entity('appointment_history')
export class AppointmentRecordEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 20 }) orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.appointmentHistory, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_id' }) order!: OrderEntity;
  @Column({ type: 'varchar', length: 10 }) date!: string;
  @Column({ type: 'varchar', length: 4 }) windowId!: string;
  @Column({ type: 'varchar', length: 40 }) locationId!: string;
  @Column({ type: 'int' }) assignedTests!: number;
  @Column({ type: 'varchar', length: 10 }) scheduledOn!: string;
  @Column({ type: 'varchar', length: 12 }) status!: AppointmentRecord['status'];
  @Column({ type: 'timestamptz' }) editedAt!: Date;
  @Column({ type: 'varchar', length: 120 }) editor!: string;
}

@Entity('order_note')
export class OrderNoteEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 20 }) orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.notes, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_id' }) order!: OrderEntity;
  @Column({ type: 'varchar', length: 12 }) kind!: 'operation' | 'technician';
  @Column({ type: 'varchar', length: 120 }) author!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) authorId!: string | null;
  @Column({ type: 'text' }) text!: string;
  @Column({ type: 'timestamptz' }) at!: Date;
}

/** Order and practice documents. File bytes live in object storage (storageKey). */
@Entity('order_document')
export class DocumentEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 20, nullable: true }) orderId!: string | null;
  @ManyToOne(() => OrderEntity, (o) => o.documents, { onDelete: 'CASCADE', nullable: true }) @JoinColumn({ name: 'order_id' }) order!: OrderEntity | null;
  @Index() @Column({ type: 'varchar', length: 40, nullable: true }) practiceId!: string | null;
  @ManyToOne(() => PracticeEntity, (p) => p.documents, { onDelete: 'CASCADE', nullable: true }) @JoinColumn({ name: 'practice_id' }) practice!: PracticeEntity | null;
  @Column({ type: 'varchar', length: 24 }) kind!: DocumentKind;
  @Column({ type: 'varchar', length: 255 }) fileName!: string;
  @Column({ type: 'int' }) sizeKb!: number;
  @Column({ type: 'varchar', length: 300, nullable: true }) storageKey!: string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) sha256!: string | null;
  @Column({ type: 'timestamptz' }) uploadedAt!: Date;
  @Column({ type: 'varchar', length: 120 }) uploadedBy!: string;
  @Column({ type: 'boolean', default: false }) locked!: boolean;
  @Column({ type: 'int', nullable: true }) version!: number | null;
}

@Entity('result_file')
export class ResultFileEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) orderTestId!: string;
  @ManyToOne(() => OrderTestEntity, (t) => t.resultFiles, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_test_id' }) orderTest!: OrderTestEntity;
  @Column({ type: 'varchar', length: 255 }) fileName!: string;
  @Column({ type: 'int' }) sizeKb!: number;
  @Column({ type: 'varchar', length: 80, default: 'application/pdf' }) contentType!: string;
  @Column({ type: 'varchar', length: 300, nullable: true }) storageKey!: string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) sha256!: string | null;
  @Column({ type: 'timestamptz' }) uploadedAt!: Date;
  @Column({ type: 'varchar', length: 120 }) uploadedBy!: string;
}

export type SignaturePurpose = 'medical_history' | 'testing_information' | 'declination' | 'final_report';

/** E-signature record: signer, role, image, time, device and content hash. Locked rows are immutable. */
@Entity('signature')
@Index(['orderId', 'purpose'])
export class SignatureEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 20 }) orderId!: string;
  @ManyToOne(() => OrderEntity, (o) => o.signatures, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_id' }) order!: OrderEntity;
  @Column({ type: 'varchar', length: 40, nullable: true }) orderTestId!: string | null;
  @Column({ type: 'varchar', length: 24 }) purpose!: SignaturePurpose;
  @Column({ type: 'varchar', length: 120 }) signerName!: string;
  @Column({ type: 'varchar', length: 12 }) signerRole!: Signature['signerRole'];
  /** PNG data URL, or null for click-to-attest signatures. */
  @Column({ type: 'text', nullable: true }) image!: string | null;
  @Column({ type: 'timestamptz' }) signedAt!: Date;
  @Column({ type: 'varchar', length: 160 }) device!: string;
  @Column({ type: 'varchar', length: 100 }) contentHash!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) capturedById!: string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) ipAddress!: string | null;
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
  recommendation: string;
}

/** Doctor's diagnosis report (current version) for an order. */
@Entity('report')
export class ReportEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index({ unique: true }) @Column({ type: 'varchar', length: 20 }) orderId!: string;
  @OneToOne(() => OrderEntity, (o) => o.report, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'order_id' }) order!: OrderEntity;
  @Column({ type: 'int', default: 1 }) reportVersion!: number;
  @Column({ type: 'jsonb' }) form!: DiagnosisForm;
  @Column({ type: 'boolean', default: false }) attested!: boolean;
  @Column({ type: 'timestamptz', nullable: true }) savedAt!: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) finalizedAt!: Date | null;
  @Column({ type: 'varchar', length: 120, nullable: true }) finalizedBy!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) signatureId!: string | null;
  @OneToMany(() => ReportDeliveryEntity, (d) => d.report, { cascade: true }) deliveries!: ReportDeliveryEntity[];
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity('delivery_attempt')
export class ReportDeliveryEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) reportId!: string;
  @ManyToOne(() => ReportEntity, (r) => r.deliveries, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'report_id' }) report!: ReportEntity;
  @Column({ type: 'varchar', length: 6 }) channel!: DeliveryChannel;
  @Column({ type: 'varchar', length: 254 }) destination!: string;
  @Column({ type: 'varchar', length: 10, default: 'queued' }) status!: DeliveryStatus;
  @Column({ type: 'int', default: 1 }) attemptNo!: number;
  @Column({ type: 'timestamptz' }) attemptedAt!: Date;
  @Column({ type: 'text', nullable: true }) error!: string | null;
}
export type { DocumentKind } from '../../contracts/domain';
