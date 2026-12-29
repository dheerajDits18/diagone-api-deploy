import { Column, PrimaryColumn } from 'typeorm';
import type {
  AppointmentRecord,
  AppointmentStatus,
  AuditCategory,
  CompanyStatus,
  Course,
  DeliveryChannel,
  DeliveryStatus,
  DocumentKind,
  HoldStatus,
  InsuranceResult,
  IntakeItem,
  InvoiceStatus,
  LicenceProfession,
  MessageThread,
  OrderSource,
  OrderStatus,
  OrderTestStatus,
  PreparationHow,
  ReportSigner,
  PracticeContact,
  Signature,
  ReportFormat,
  SlotConfig,
  TestVersionStatus,
} from '../../contracts/domain';
import type {
  PermissionAppliesTo,
  RoleKind,
  RoleScope,
} from '../../contracts/rbac';

/** Primary key: a UUID made by the API (`newId()`, UUID v7). */
export const PrimaryUuid = () => PrimaryColumn({ type: 'uuid' });

/** A UUID column, usually a foreign key. */
export const UuidColumn = (opts: { nullable?: boolean } = {}) =>
  Column({ type: 'uuid', nullable: opts.nullable ?? false });

/** A calendar date. Read and written as a `YYYY-MM-DD` string (see `database/pg-types.ts`). */
export const DateColumn = (opts: { nullable?: boolean } = {}) =>
  Column({ type: 'date', nullable: opts.nullable ?? false });

/**
 * Takes every member of the union `T`, and nothing else: the type check fails when the contract
 * gains a value this list does not have. Used for the CHECK constraints below.
 */
const every =
  <T extends string>() =>
  <const A extends readonly T[]>(
    values: A & ([T] extends [A[number]] ? unknown : 'missing a value'),
  ): A =>
    values;

/** SQL for a CHECK constraint: the column holds one of `values` (or is null). */
export const oneOf = (column: string, values: readonly string[]) =>
  `"${column}" IN (${values.map((v) => `'${v}'`).join(', ')})`;

export const VALUES = {
  companyStatus: every<CompanyStatus>()(['active', 'suspended']),
  userStatus: every<'active' | 'inactive'>()(['active', 'inactive']),
  roleScope: every<RoleScope>()(['practice', 'assigned', 'location', 'all']),
  roleKind: every<RoleKind>()(['platform', 'operator', 'practice']),
  appliesTo: every<PermissionAppliesTo>()(['platform', 'company', 'both']),
  authTokenPurpose: every<'invite' | 'reset'>()(['invite', 'reset']),
  practiceStatus: every<'onboarding' | 'active' | 'inactive'>()([
    'onboarding',
    'active',
    'inactive',
  ]),
  billingType: every<'by_test' | 'by_patient'>()(['by_test', 'by_patient']),
  contactRole: every<PracticeContact['role']>()([
    'Practice Admin',
    'Practice Staff',
  ]),
  contactStatus: every<PracticeContact['status']>()(['active', 'inactive']),
  questionScope: every<'medical_history' | 'test'>()([
    'medical_history',
    'test',
  ]),
  testVersionStatus: every<TestVersionStatus>()(['draft', 'published']),
  reportFormat: every<ReportFormat>()(['fixed', 'by_test']),
  findingResult: every<'normal' | 'abnormal'>()(['normal', 'abnormal']),
  sex: every<'F' | 'M' | 'X'>()(['F', 'M', 'X']),
  orderSource: every<OrderSource>()(['portal', 'fax', 'email']),
  orderStatus: every<OrderStatus>()([
    'draft',
    'received',
    'needs_information',
    'new',
    'insurance_verified',
    'scheduled',
    'no_show',
    'test_in_progress',
    'test_performed',
    'pending_result',
    'report_in_progress',
    'result_finalized',
    'delivered',
    'delivery_failed',
    'closed',
    'cancelled',
  ]),
  paymentType: every<'insurance' | 'self_pay'>()(['insurance', 'self_pay']),
  preparationHow: every<PreparationHow>()(['printed', 'phone', 'other']),
  orderTestStatus: every<OrderTestStatus>()([
    'pending',
    'performed',
    'declined',
    'skipped',
  ]),
  insuranceResult: every<InsuranceResult>()([
    'checking',
    'covered',
    'self_pay',
    'denied',
  ]),
  appointmentStatus: every<AppointmentStatus>()([
    'requested',
    'scheduled',
    'in_progress',
    'completed',
    'no_show',
    'cancelled',
  ]),
  holdStatus: every<HoldStatus>()([
    'active',
    'confirmed',
    'released',
    'expired',
  ]),
  appointmentRecordStatus: every<AppointmentRecord['status']>()([
    'new',
    'confirmed',
    'rescheduled',
    'done',
    'cancelled',
    'no_show',
  ]),
  noteKind: every<'operation' | 'technician'>()(['operation', 'technician']),
  documentKind: every<DocumentKind>()([
    'demographics',
    'insurance_card',
    'hearing_test',
    'office_notes',
    'referral',
    'testing_information',
    'declination_report',
    'superbill',
    'final_report',
  ]),
  signaturePurpose: every<
    'medical_history' | 'testing_information' | 'declination' | 'final_report'
  >()([
    'medical_history',
    'testing_information',
    'declination',
    'final_report',
  ]),
  signerRole: every<Signature['signerRole']>()([
    'patient',
    'technician',
    'doctor',
    'specialist',
  ]),
  reportSigner: every<ReportSigner>()(['referring_doctor', 'lab_specialist']),
  licenceProfession: every<LicenceProfession>()(['audiologist', 'physician']),
  deliveryChannel: every<DeliveryChannel>()(['email', 'fax']),
  deliveryStatus: every<DeliveryStatus>()([
    'queued',
    'sent',
    'delivered',
    'failed',
  ]),
  intakeChannel: every<IntakeItem['channel']>()(['fax', 'email']),
  intakeTag: every<IntakeItem['tag']>()([
    'referral',
    'insurance',
    'records',
    'other',
  ]),
  intakeStatus: every<IntakeItem['status']>()([
    'new',
    'in_review',
    'needs_information',
    'converted',
    'deleted',
  ]),
  invoiceStatus: every<InvoiceStatus>()([
    'draft',
    'issued',
    'settled_offline',
    'void',
  ]),
  auditCategory: every<AuditCategory>()([
    'order',
    'booking',
    'insurance',
    'testing',
    'signature',
    'report',
    'phi_access',
    'intake',
    'billing',
    'session',
    'admin',
    'access_refused',
  ]),
  counterpartKind: every<MessageThread['counterpartKind']>()([
    'practice',
    'patient',
    'team',
  ]),
  courseCover: every<Course['cover']>()([
    'lab',
    'tablet',
    'ear',
    'balance',
    'none',
  ]),
  slotOccurrence: every<SlotConfig['occurrence']>()([
    'Weekly',
    'Monthly',
    'Daily',
  ]),
};
