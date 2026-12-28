import { hasPart } from '../../common/utils/report-parts';
import type { TestFinding } from '../../contracts/domain';
import type {
  DiagnosisForm,
  OrderEntity,
  OrderTestEntity,
} from '../../database/entities';
import { testingContent } from './test-record';

/**
 * The doctor's report form. An order placed before the test builder keeps the fixed form, with fields
 * named after the standard tests. Every later order has one finding for each performed test (TB5).
 */
export const EMPTY_DIAGNOSIS: DiagnosisForm = {
  medicalHistory: '',
  cstOption: '',
  cstImpression: '',
  cstResult: '',
  ctsibInterpretation: false,
  ctsibResult: '',
  tympInterpretation: false,
  tympResult: '',
  oaeInterpretation: false,
  abrInterpretation: false,
  abrResult: '',
  ovempResult: '',
  rightAmplitude: '',
  leftAmplitude: '',
  ecochgImpression: '',
  recommendation: '',
};

type Field = keyof DiagnosisForm;
type ReportOrder = Pick<OrderEntity, 'reportFormat' | 'cstSection' | 'tests'>;

function fieldsOf(o: ReportOrder): Field[] {
  if (o.reportFormat === 'fixed')
    return Object.keys(EMPTY_DIAGNOSIS) as Field[];
  const cst: Field[] = ['cstOption', 'cstImpression', 'cstResult'];
  return ['medicalHistory', ...(o.cstSection ? cst : []), 'recommendation'];
}

/** The saved form with the given changes. A field that is not on this order's form is left out. */
export function pickForm(
  o: ReportOrder,
  given: Partial<Record<Field, unknown>>,
  saved: DiagnosisForm,
): DiagnosisForm {
  const changes = fieldsOf(o).flatMap((k) =>
    given[k] === undefined ? [] : [[k, given[k]]],
  );
  return { ...EMPTY_DIAGNOSIS, ...saved, ...Object.fromEntries(changes) };
}

/** P1: the fields a report cannot be signed without (the same ones the screen requires). */
export function missingRequired(f: DiagnosisForm): string[] {
  const out: string[] = [];
  if (!f.medicalHistory?.trim()) out.push('medicalHistory');
  if (!f.cstResult) out.push('cstResult');
  if (!f.recommendation?.trim()) out.push('recommendation');
  if (f.ctsibInterpretation && !f.ctsibResult) out.push('ctsibResult');
  if (f.tympInterpretation && !f.tympResult) out.push('tympResult');
  if (f.abrInterpretation && !f.abrResult) out.push('abrResult');
  return out;
}

export const missingFields = (o: ReportOrder, f: DiagnosisForm): string[] => {
  const onForm: string[] = fieldsOf(o);
  return missingRequired(f).filter((k) => onForm.includes(k));
};

const performed = (tests: OrderTestEntity[]) =>
  tests
    .filter((t) => t.status === 'performed')
    .sort((a, b) => a.position - b.position);

/**
 * One finding for each performed test: the given one, else the saved one, else an empty one. Null when
 * a given finding is not for a performed test of this order, or a test comes twice.
 */
export function mergeFindings(
  o: ReportOrder,
  saved: TestFinding[],
  given: TestFinding[],
): TestFinding[] | null {
  const tests = o.reportFormat === 'by_test' ? performed(o.tests) : [];
  const ids = new Set(given.map((f) => f.orderTestId));
  const isKnown = (id: string) => tests.some((t) => t.id === id);
  if (ids.size !== given.length || ![...ids].every(isKnown)) return null;
  return tests.map(({ id, testVersion }) => {
    const f = [...given, ...saved].find((x) => x.orderTestId === id);
    // An impression the report does not print must not be signed unseen.
    const wording = testVersion?.profile?.report;
    const isPrinted = !wording || hasPart(wording, 'impression');
    return {
      orderTestId: id,
      result: f?.result ?? null,
      impression: (isPrinted && f?.impression) || '',
    };
  });
}

/** The tests whose result the doctor still has to choose. The company decides which need one (A5). */
export function missingResults(
  o: ReportOrder,
  findings: TestFinding[],
): string[] {
  return findings
    .filter((f) => {
      const t = o.tests.find((x) => x.id === f.orderTestId)!;
      return !f.result && t.testVersion!.profile.report.resultRequired;
    })
    .map((f) => f.orderTestId);
}

/**
 * What the doctor's signature covers. On the per-test form that is also what was recorded for each test,
 * on which version of it, and the limits the doctor saw.
 */
export function signedReport(
  o: Pick<OrderEntity, 'reportFormat' | 'tests' | 'corrections'>,
  version: number,
  form: DiagnosisForm,
  findings: TestFinding[],
) {
  if (o.reportFormat === 'fixed') return { form, version };
  const tests = [...o.tests].sort((a, b) => a.position - b.position);
  return {
    form,
    version,
    findings,
    tests: testingContent(tests).tests,
    limits: tests.map((t) => t.measuredValues.map((v) => v.limit)),
    correction: o.corrections.at(-1)?.id ?? null,
  };
}
