import type {
  MeasuredValue,
  Question,
  RecordedValue,
  TestContent,
} from '../../contracts/domain';
import type { PdfCompany } from '../orders/services/pdf-layout';
import type { ReportPdfData } from '../orders/services/report-pdf';
import { limitFor } from '../orders/test-record';

const AGE = 45;
const SIGNED = new Date('2026-01-15T15:00:00Z');

/** Any number will do: between the limits when there are two, so a preview never looks like a finding. */
function sampleValues(v: MeasuredValue): RecordedValue[] {
  const limit = limitFor(v.limits, AGE);
  const { low = null, high = null } = limit ?? {};
  const value =
    low !== null && high !== null
      ? Number(((low + high) / 2).toFixed(2))
      : (low ?? high ?? 1);
  const sides =
    v.sides === 'left_right' ? (['left', 'right'] as const) : ([null] as const);
  return sides.map((side) => ({ valueId: v.id, side, value, limit }));
}

/** Follow-up questions are left out: whether they are asked depends on a real answer. */
const sampleAnswers = (questions: Question[]) =>
  questions
    .filter((q) => !q.showIf)
    .map((q) => ({
      questionId: q.id,
      value:
        q.type === 'yes_no'
          ? 'no'
          : q.type === 'text'
            ? 'Sample answer'
            : (q.options?.[0] ?? ''),
    }));

/** Made-up data that prints a test's content the way a signed report would. No real patient is used. */
export function sampleReport(
  code: string,
  t: TestContent,
  history: Question[],
  company: PdfCompany,
  cstSection: boolean,
): ReportPdfData {
  const { questions, values, historyQuestionIds, report } = t.profile;
  const asked = history.filter((q) => historyQuestionIds.includes(q.id));
  const signature = (role: string) => ({
    role,
    name: `Sample ${role}`,
    signedAt: SIGNED,
    device: 'Web portal',
  });
  return {
    isSample: true,
    company,
    orderNumber: 'SAMPLE',
    timeZone: 'UTC',
    practice: { name: 'Sample Clinic', phone: '', fax: '' },
    patient: {
      name: 'Sample Patient',
      dob: `${2026 - AGE}-01-01`,
      mrn: 'SAMPLE',
    },
    visit: {
      date: '2026-01-15',
      time: '09:00-10:00',
      locationName: 'Sample location',
    },
    provider: 'Sample Provider',
    technician: 'Sample Technician',
    tests: [
      {
        code,
        name: t.name.trim() || code,
        cpt: t.cpt,
        status: 'performed',
        notes: 'Sample note from the technician.',
        files: ['sample-result.pdf'],
        record: {
          questions,
          answers: sampleAnswers(questions),
          valueFields: values,
          values: values.flatMap(sampleValues),
          wording: report,
        },
        finding: {
          result: 'chosen by the doctor',
          impression: report.phrases[0]?.trim() || "The doctor's impression.",
        },
      },
    ],
    medicalHistory: { questions: asked, answers: sampleAnswers(asked) },
    form: {
      medicalHistory: "The doctor's summary of the medical history.",
      cstOption: 'Chosen by the doctor',
      cstImpression: '',
      cstResult: 'chosen by the doctor',
      answer: "The signer's conclusion, in one or two sentences.",
      recommendation: 'What the signer recommends the referring doctor does.',
    } as ReportPdfData['form'],
    byTest: { cstSection },
    patientSignature: signature('Patient'),
    technicianSignature: signature('Technician'),
    signer: signature('Doctor'),
  };
}
