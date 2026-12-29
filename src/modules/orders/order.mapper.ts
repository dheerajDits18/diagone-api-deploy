import type {
  DiagnosisReport,
  Order,
  OrderDocument,
  OrderSummary,
  OrderTest,
  OrderTestInfo,
  ReportDelivery,
  ResultCorrection,
  ResultFile,
  Signature,
  TestRecord,
} from '../../contracts/domain';
import { iso } from '../../common/utils/dates';
import { hasPreparation } from './order-state';
import type {
  AppointmentEntity,
  BookingHoldEntity,
  ClinicianDiagnosisEntity,
  DocumentEntity,
  OrderEntity,
  OrderTestEntity,
  ReportDeliveryEntity,
  ReportEntity,
  ResultFileEntity,
  ResultRevisionEntity,
  SignatureEntity,
} from '../../database/entities';

/** Loaded by `OrderStore` only: it adds each test's details, which `toOrderDto` needs. */
export const ORDER_RELATIONS = {
  tests: { resultFiles: true },
  appointment: true,
  hold: true,
  appointmentHistory: true,
  notes: true,
  documents: true,
  signatures: true,
  report: { deliveries: true },
  clinicianDiagnoses: true,
} as const;

const each = <const K extends string>(...keys: K[]) =>
  Object.fromEntries(keys.map((k) => [k, true])) as Record<K, true>;

/**
 * What a list reads of each order. The large columns (signature images, forms, answers, notes) stay
 * in the database. `OrderStore.loadMany` reads the three to-many children apart: joining them would
 * repeat the order once for every test, document and delivery together.
 */
export const LIST_SELECT = {
  ...each(
    'id',
    'orderNumber',
    'companyId',
    'status',
    'practiceId',
    'patientId',
    'diagoneLocationId',
    'createdAt',
    'patientCallConfirmed',
    'preparationGivenAt',
    'resultsSubmittedAt',
    'resultsSubmittedById',
    'reportDueDate',
    'reportWarningDate',
  ),
  appointment: each(
    'id',
    'date',
    'windowId',
    'technicianId',
    'status',
    'startedAt',
  ),
  hold: each('id', 'status', 'decisionDeadline'),
  report: each('id', 'attested', 'finalizedAt', 'signerKind'),
};
export const LIST_TEST_SELECT = each(
  'id',
  'orderId',
  'testId',
  'testVersionId',
  'position',
  'status',
  'insuranceResult',
  'verifiedAt',
);
export const LIST_DOCUMENT_SELECT = each('id', 'orderId', 'kind', 'uploadedAt');

/** An order as `OrderStore.loadMany` loads it. Naming a column that was not read does not compile. */
export type ListedOrder = Pick<
  OrderEntity,
  | Exclude<keyof typeof LIST_SELECT, 'appointment' | 'hold' | 'report'>
  | 'today'
  | 'reportDueStatus'
  | 'onClosedDay'
  | 'hasInstructions'
  | 'needsHearingTest'
  | 'signerCheck'
  | 'nextStep'
  | 'warnings'
> & {
  appointment: Pick<
    AppointmentEntity,
    keyof typeof LIST_SELECT.appointment
  > | null;
  hold: Pick<BookingHoldEntity, keyof typeof LIST_SELECT.hold> | null;
  report:
    | (Pick<ReportEntity, keyof typeof LIST_SELECT.report> & {
        deliveries: ReportDeliveryEntity[];
      })
    | null;
  tests: (Pick<OrderTestEntity, keyof typeof LIST_TEST_SELECT> &
    Pick<OrderTestEntity, 'test' | 'testVersion'>)[];
  documents: Pick<DocumentEntity, keyof typeof LIST_DOCUMENT_SELECT>[];
};

/** Order plus its optimistic-lock version (send it back in If-Match). */
export type OrderDto = Order & { version: number };

export function signatureDto(s: SignatureEntity): Signature {
  return {
    id: s.id,
    signerName: s.signerName,
    signerRole: s.signerRole,
    image: s.image,
    signedAt: s.signedAt.toISOString(),
    device: s.device,
    contentHash: s.contentHash,
  };
}

export function documentDto(d: DocumentEntity): OrderDocument {
  return {
    id: d.id,
    kind: d.kind,
    fileName: d.fileName,
    sizeKb: d.sizeKb,
    uploadedAt: d.uploadedAt.toISOString(),
    uploadedBy: d.uploadedBy,
    ...(d.locked ? { locked: true } : {}),
    ...(d.version != null ? { version: d.version } : {}),
  };
}

export function resultFileDto(f: ResultFileEntity): ResultFile {
  return {
    id: f.id,
    fileName: f.fileName,
    sizeKb: f.sizeKb,
    uploadedAt: f.uploadedAt.toISOString(),
    uploadedBy: f.uploadedBy,
  };
}

/** The test's details at the order's own version. `OrderStore` loads them with the order. */
export function testInfo(t: OrderTestEntity): OrderTestInfo {
  const v = t.testVersion!;
  return {
    code: t.test.code,
    name: v.name,
    cpt: v.cpt,
    testingPrompt: v.testingPrompt,
    versionNo: v.versionNo,
  };
}

/** Only for a submitted order loaded on its own: a list does not load the profile, a draft has no fixed one. */
export function recordOf(t: OrderTestEntity): TestRecord | undefined {
  const profile = t.testVersionId ? t.testVersion?.profile : undefined;
  return (
    profile && {
      questions: profile.questions,
      valueFields: profile.values.map(({ limits: _, ...field }) => field),
      answers: t.answers,
      values: t.measuredValues,
      wording: profile.report,
    }
  );
}

function testDto(t: OrderTestEntity, signatures: SignatureEntity[]): OrderTest {
  const declSig = signatures.find(
    (s) => s.purpose === 'declination' && s.orderTestId === t.id,
  );
  const record = recordOf(t);
  return {
    id: t.id,
    testId: t.testId,
    test: testInfo(t),
    ...(record ? { record } : {}),
    status: t.status,
    notes: t.notes,
    insurance: {
      priorAuthRequired: t.priorAuthRequired,
      priorAuthNote: t.priorAuthNote,
      result: t.insuranceResult,
      amountOwed: t.amountOwed,
      ...(t.verifiedBy ? { verifiedBy: t.verifiedBy } : {}),
      ...(t.verifiedAt ? { verifiedAt: t.verifiedAt.toISOString() } : {}),
    },
    ...(t.declineReason && declSig
      ? {
          declination: {
            reason: t.declineReason,
            explanation: t.declineExplanation ?? '',
            signature: signatureDto(declSig),
          },
        }
      : {}),
    resultFiles: [...(t.resultFiles ?? [])]
      .sort((a, b) => +a.uploadedAt - +b.uploadedAt)
      .map(resultFileDto),
  };
}

function correctionDto(r: ResultRevisionEntity): ResultCorrection {
  return {
    id: r.id,
    reason: r.reason,
    sentBackBy: r.sentBackBy,
    sentBackAt: r.sentBackAt.toISOString(),
    tests: r.before.map((t) => ({
      orderTestId: t.orderTestId,
      notes: t.notes,
      answers: t.answers,
      values: t.measuredValues,
      files: t.files.map((f) => f.fileName),
    })),
  };
}

export function reportDto(
  r: ReportEntity,
  signatures: SignatureEntity[],
  diagnoses: ClinicianDiagnosisEntity[] = [],
): DiagnosisReport {
  const sig = r.signatureId
    ? signatures.find((s) => s.id === r.signatureId)
    : undefined;
  return {
    version: r.reportVersion,
    ...(r.form as unknown as Omit<
      DiagnosisReport,
      'version' | 'attested' | 'deliveries'
    >),
    ...(r.findings
      ? {
          findings: r.findings.map((f) => ({
            orderTestId: f.orderTestId,
            result: f.result,
            impression: f.impression,
          })),
        }
      : {}),
    attested: r.attested,
    ...(r.savedAt ? { savedAt: r.savedAt.toISOString() } : {}),
    ...(r.finalizedAt ? { finalizedAt: r.finalizedAt.toISOString() } : {}),
    ...(r.finalizedBy ? { finalizedBy: r.finalizedBy } : {}),
    ...(sig ? { signature: signatureDto(sig) } : {}),
    signerKind: r.signerKind,
    ...(r.signerLicence ? { signerLicence: r.signerLicence } : {}),
    clinicianDiagnoses: [...diagnoses]
      .sort((a, b) => +a.createdAt - +b.createdAt)
      .map((d) => ({
        id: d.id,
        text: d.text,
        authorName: d.authorName,
        createdAt: d.createdAt.toISOString(),
      })),
    deliveries: deliveriesDto(r.deliveries),
  };
}

function deliveriesDto(
  deliveries: ReportDeliveryEntity[] = [],
): ReportDelivery[] {
  return [...deliveries]
    .sort((a, b) => a.channel.localeCompare(b.channel) * -1)
    .map((d) => ({
      id: d.id,
      channel: d.channel,
      destination: d.destination,
      status: d.status,
      attemptedAt: d.attemptedAt.toISOString(),
      ...(d.error ? { error: d.error } : {}),
    }));
}

/** Oldest first. The id settles files uploaded together, so a list and the order agree. */
const byUpload = (
  a: Pick<DocumentEntity, 'id' | 'uploadedAt'>,
  b: Pick<DocumentEntity, 'id' | 'uploadedAt'>,
) => +a.uploadedAt - +b.uploadedAt || a.id.localeCompare(b.id);

function appointmentDto(o: ListedOrder): Pick<Order, 'appointment'> {
  const a = o.appointment;
  if (!a) return {};
  return {
    appointment: {
      id: a.id,
      date: a.date,
      windowId: a.windowId,
      ...(a.technicianId ? { technicianId: a.technicianId } : {}),
      status: a.status,
      ...(a.startedAt ? { startedAt: a.startedAt.toISOString() } : {}),
      ...(o.onClosedDay ? { onClosedDay: true as const } : {}),
    },
  };
}

/** An order loaded by `OrderStore` -> the web app's Order, field for field. */
export function toOrderDto(o: OrderEntity): OrderDto {
  const sigs = o.signatures ?? [];
  const bySigned = (a: SignatureEntity, b: SignatureEntity) =>
    +a.signedAt - +b.signedAt;
  const historySignatures = sigs
    .filter((s) => s.purpose === 'medical_history')
    .sort(bySigned)
    .map(signatureDto);
  const testingDraft = sigs
    .filter((s) => s.purpose === 'testing_information' && !s.locked)
    .sort(bySigned)
    .map(signatureDto);
  const testingLocked = sigs
    .filter((s) => s.purpose === 'testing_information' && s.locked)
    .sort(bySigned)
    .map(signatureDto);
  const hasResults = !!(o.resultsSubmittedAt || o.resultsMedicalHistory);

  return {
    id: o.id,
    orderNumber: o.orderNumber,
    version: o.version,
    source: o.source,
    status: o.status,
    practiceId: o.practiceId,
    practiceLocationId: o.practiceLocationId,
    referringProviderId: o.referringProviderId,
    patientId: o.patientId,
    createdBy: o.createdBy,
    createdAt: o.createdAt.toISOString(),
    ...(o.submittedAt ? { submittedAt: o.submittedAt.toISOString() } : {}),
    diagoneLocationId: o.diagoneLocationId,
    tests: [...(o.tests ?? [])]
      .sort((a, b) => a.position - b.position)
      .map((t) => testDto(t, sigs)),
    diagnosisCodes: o.diagnosisCodes,
    clinicalNote: o.clinicalNote,
    technicianNote: o.technicianNote,
    ...appointmentDto(o),
    ...(o.hold
      ? {
          hold: {
            status: o.hold.status,
            placedAt: o.hold.placedAt.toISOString(),
            verifyBy: o.hold.verifyBy.toISOString(),
            decisionDeadline: o.hold.decisionDeadline.toISOString(),
            releaseAt: o.hold.releaseAt.toISOString(),
          },
        }
      : {}),
    insurancePaymentType: o.insurancePaymentType,
    patientCallConfirmed: o.patientCallConfirmed,
    documents: [...(o.documents ?? [])].sort(byUpload).map(documentDto),
    ...(o.intakeItemId ? { intakeItemId: o.intakeItemId } : {}),
    appointmentHistory: [...(o.appointmentHistory ?? [])]
      .sort((a, b) => +b.editedAt - +a.editedAt)
      .map((h) => ({
        id: h.id,
        date: h.date,
        windowId: h.windowId,
        locationId: h.locationId,
        assignedTests: h.assignedTests,
        scheduledOn: h.scheduledOn,
        status: h.status,
        editedAt: h.editedAt.toISOString(),
        editor: h.editor,
      })),
    notes: [...(o.notes ?? [])]
      .sort((a, b) => +b.at - +a.at)
      .map((n) => ({
        id: n.id,
        kind: n.kind,
        author: n.author,
        text: n.text,
        at: n.at.toISOString(),
      })),
    ...(o.insuranceProvider ? { insuranceProvider: o.insuranceProvider } : {}),
    ...(o.testCode ? { testCode: o.testCode } : {}),
    ...(o.historyForm ? { historyForm: o.historyForm } : {}),
    ...(o.medicalHistoryDraft
      ? { medicalHistoryDraft: o.medicalHistoryDraft }
      : {}),
    ...(historySignatures.length ? { historySignatures } : {}),
    ...(testingDraft.length ? { testingSignatures: testingDraft } : {}),
    ...(hasResults
      ? {
          results: {
            submittedAt: iso(o.resultsSubmittedAt) ?? '',
            submittedBy: o.resultsSubmittedBy ?? '',
            testingInfoSignatures: testingLocked,
            medicalHistory: (o.resultsMedicalHistory ?? o.medicalHistoryDraft)!,
            dueDate: o.reportDueDate ?? '',
            ...(o.reportWarningDate
              ? { warningDate: o.reportWarningDate }
              : {}),
            ...(o.reportDueStatus ? { dueStatus: o.reportDueStatus } : {}),
          },
        }
      : {}),
    ...(hasPreparation(o) ? { hasPreparation: true } : {}),
    ...(o.preparationGivenAt
      ? {
          preparationGiven: {
            at: o.preparationGivenAt.toISOString(),
            by: o.preparationGivenBy!,
            how: o.preparationGivenHow!,
          },
        }
      : {}),
    ...(o.corrections?.length
      ? { corrections: o.corrections.map(correctionDto) }
      : {}),
    ...(o.submittedAt
      ? { reportForm: { format: o.reportFormat, cstSection: o.cstSection } }
      : {}),
    // L1: who signs, shown even while the draft is hidden.
    ...(o.report ? { reportSigner: o.report.signerKind } : {}),
    ...(o.report
      ? { report: reportDto(o.report, sigs, o.clinicianDiagnoses) }
      : {}),
    ...(o.invoiceId ? { invoiceId: o.invoiceId } : {}),
    ...(o.cancelReason ? { cancelReason: o.cancelReason } : {}),
    ...(o.missingInfo ? { missingInfo: o.missingInfo } : {}),
    ...(o.nextStep ? { nextStep: o.nextStep } : {}),
    ...(o.warnings ? { warnings: o.warnings } : {}),
  };
}

/** An order in a list. It keeps the same names as `toOrderDto`, so the same hiding rules apply. */
export function toOrderSummary(o: ListedOrder): OrderSummary {
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    practiceId: o.practiceId,
    patientId: o.patientId,
    diagoneLocationId: o.diagoneLocationId,
    createdAt: o.createdAt.toISOString(),
    tests: [...o.tests]
      .sort((a, b) => a.position - b.position)
      .map((t) => ({
        id: t.id,
        testId: t.testId,
        test: { code: t.test.code, name: t.testVersion!.name },
        status: t.status,
        insurance: {
          result: t.insuranceResult,
          ...(t.verifiedAt ? { verifiedAt: t.verifiedAt.toISOString() } : {}),
        },
      })),
    ...appointmentDto(o),
    documents: [...o.documents]
      .sort(byUpload)
      .map((d) => ({ id: d.id, kind: d.kind })),
    ...(o.resultsSubmittedAt
      ? {
          results: {
            submittedAt: o.resultsSubmittedAt.toISOString(),
            dueDate: o.reportDueDate ?? '',
            ...(o.reportDueStatus ? { dueStatus: o.reportDueStatus } : {}),
          },
        }
      : {}),
    ...(o.report
      ? {
          reportSigner: o.report.signerKind,
          // `attested` and `signerKind` are what `hideDraftReport` looks at.
          report: {
            attested: o.report.attested,
            ...(o.report.finalizedAt
              ? { finalizedAt: o.report.finalizedAt.toISOString() }
              : {}),
            signerKind: o.report.signerKind,
            deliveries: deliveriesDto(o.report.deliveries),
          },
        }
      : {}),
    ...(o.nextStep ? { nextStep: o.nextStep } : {}),
    ...(o.warnings ? { warnings: o.warnings } : {}),
  };
}
