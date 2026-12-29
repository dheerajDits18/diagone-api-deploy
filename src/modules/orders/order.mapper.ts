import type {
  DiagnosisReport,
  Order,
  OrderDocument,
  OrderTest,
  OrderTestInfo,
  ResultCorrection,
  ResultFile,
  Signature,
  TestRecord,
} from '../../contracts/domain';
import { iso } from '../../common/utils/dates';
import { hasPreparation } from './order-state';
import type {
  ClinicianDiagnosisEntity,
  DocumentEntity,
  OrderEntity,
  OrderTestEntity,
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
    deliveries: [...(r.deliveries ?? [])]
      .sort((a, b) => a.channel.localeCompare(b.channel) * -1)
      .map((d) => ({
        id: d.id,
        channel: d.channel,
        destination: d.destination,
        status: d.status,
        attemptedAt: d.attemptedAt.toISOString(),
        ...(d.error ? { error: d.error } : {}),
      })),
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
    ...(o.appointment
      ? {
          appointment: {
            id: o.appointment.id,
            date: o.appointment.date,
            windowId: o.appointment.windowId,
            ...(o.appointment.technicianId
              ? { technicianId: o.appointment.technicianId }
              : {}),
            status: o.appointment.status,
            ...(o.appointment.startedAt
              ? { startedAt: o.appointment.startedAt.toISOString() }
              : {}),
            ...(o.onClosedDay ? { onClosedDay: true as const } : {}),
          },
        }
      : {}),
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
    documents: [...(o.documents ?? [])]
      .sort((a, b) => +a.uploadedAt - +b.uploadedAt)
      .map(documentDto),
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
  };
}
