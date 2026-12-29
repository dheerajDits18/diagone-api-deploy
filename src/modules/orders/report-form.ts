import { hasPart } from '../../common/utils/report-parts';
import type { TestFinding } from '../../contracts/domain';
import type {
  DiagnosisForm,
  OrderEntity,
  OrderTestEntity,
} from '../../database/entities';
import { pdfText } from './services/pdf-text';
import { testingContent } from './test-record';

/**
 * The doctor's report form. An order placed before the test builder keeps the fixed form, with fields
 * named after some of the standard tests, and one finding for each other performed test. Every later order has one finding for each performed test (TB5).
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
  answer: '',
  recommendation: '',
};

type Field = keyof DiagnosisForm;
type ReportOrder = Pick<OrderEntity, 'reportFormat' | 'cstSection' | 'tests'>;

/**
 * Where the fixed form holds the finding of a standard test. Its other tests (Calorics, cVEMP, Active
 * Head Rotation, and OAE, which has only a tick) get an entry of their own, as on the per-test form.
 */
const FIXED_FIELD: Partial<Record<string, Field>> = {
  CTSIB: 'ctsibResult',
  Tymp: 'tympResult',
  ABR: 'abrResult',
  oVEMP: 'ovempResult',
  ECochG: 'ecochgImpression',
};
const fixedField = (o: ReportOrder, t: OrderTestEntity): Field | undefined =>
  o.reportFormat === 'fixed' ? FIXED_FIELD[t.test.code] : undefined;

function fieldsOf(o: ReportOrder): Field[] {
  if (o.reportFormat === 'fixed')
    return Object.keys(EMPTY_DIAGNOSIS) as Field[];
  const cst: Field[] = ['cstOption', 'cstImpression', 'cstResult'];
  return [
    'medicalHistory',
    ...(o.cstSection ? cst : []),
    'answer',
    'recommendation',
    'findingsSummary',
  ];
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

/** P9: the two lines a report opens with, by the name the signer sees. Only the signer writes them. */
const OPENING_LINES = [
  ['answer', 'Answer'],
  ['recommendation', 'Next step'],
] as const;
/** The longest a line may be when the report is signed. A longer draft is kept whole, never cut. */
export const OPENING_LINE_MAX = 300;

/** Nothing the report would print: also true for characters the PDF leaves out. */
const isBlank = (v?: string) => !pdfText(v ?? '').trim();
const lengthOf = (v?: string) => (v ?? '').trim().length;

/** What stops signing because of an opening line, naming each one. */
export function openingLineProblems(f: DiagnosisForm): {
  fields: string[];
  message: string;
} {
  const missing = OPENING_LINES.filter(([k]) => isBlank(f[k]));
  const long = OPENING_LINES.filter(([k]) => lengthOf(f[k]) > OPENING_LINE_MAX);
  const said = [
    ...(missing.length
      ? [
          `Write the ${missing.map(([, name]) => name).join(' and the ')} before signing.`,
        ]
      : []),
    ...long.map(
      ([k, name]) =>
        `Shorten the ${name} to ${OPENING_LINE_MAX} characters before signing. It has ${lengthOf(f[k])}.`,
    ),
  ];
  return {
    fields: [...missing, ...long].map(([k]) => k),
    message: said.join(' '),
  };
}

/** P1: the fields a report cannot be signed without (the same ones the screen requires), besides the opening lines. */
export function missingRequired(f: DiagnosisForm): string[] {
  const out: string[] = [];
  if (!f.medicalHistory?.trim()) out.push('medicalHistory');
  if (!f.cstResult) out.push('cstResult');
  if (f.ctsibInterpretation && !f.ctsibResult) out.push('ctsibResult');
  if (f.tympInterpretation && !f.tympResult) out.push('tympResult');
  if (f.abrInterpretation && !f.abrResult) out.push('abrResult');
  return out;
}

/** Leaves out the field of a performed test: `testsWithoutFinding` reports that by the test's name. */
export const missingFields = (o: ReportOrder, f: DiagnosisForm): string[] => {
  const onForm: string[] = fieldsOf(o);
  const ofTests = performed(o.tests).map((t) => fixedField(o, t) as string);
  return missingRequired(f).filter(
    (k) => onForm.includes(k) && !ofTests.includes(k),
  );
};

const performed = (tests: OrderTestEntity[]) =>
  tests
    .filter((t) => t.status === 'performed')
    .sort((a, b) => a.position - b.position);

/**
 * One finding for each performed test without a field of its own: the given one, else the saved one,
 * else an empty one. Null when a given finding is for any other test, or a test comes twice.
 */
export function mergeFindings(
  o: ReportOrder,
  saved: TestFinding[],
  given: TestFinding[],
): TestFinding[] | null {
  const tests = performed(o.tests).filter((t) => !fixedField(o, t));
  const ids = new Set(given.map((f) => f.orderTestId));
  const isKnown = (id: string) => tests.some((t) => t.id === id);
  if (ids.size !== given.length || ![...ids].every(isKnown)) return null;
  return tests.map(({ id, testVersion }) => {
    const f = [...given, ...saved].find((x) => x.orderTestId === id);
    // An impression the report does not print must not be signed unseen.
    const wording = testVersion?.profile?.report;
    const isPrinted =
      o.reportFormat === 'fixed' || !wording || hasPart(wording, 'impression');
    return {
      orderTestId: id,
      result: f?.result ?? null,
      impression: (isPrinted && f?.impression) || '',
    };
  });
}

/**
 * The performed tests that still have no finding. A test never passes with nothing entered: where the
 * company requires a choice (A5) it needs normal or abnormal, elsewhere a written impression will do.
 */
export function testsWithoutFinding(
  o: ReportOrder,
  form: DiagnosisForm,
  findings: TestFinding[],
): OrderTestEntity[] {
  return performed(o.tests).filter((t) => {
    const field = fixedField(o, t);
    if (field) return !String(form[field] ?? '').trim();
    const f = findings.find((x) => x.orderTestId === t.id);
    if (f?.result) return false;
    const isChoiceRequired =
      t.testVersion?.profile.report.resultRequired ?? true;
    return isChoiceRequired || !f?.impression.trim();
  });
}

/** Why a report cannot be signed yet, naming every test without a finding and each opening line at fault. */
export function refusalMessage(
  names: string[],
  hasOtherFields: boolean,
  openingLines = '',
) {
  if (!names.length && !openingLines)
    return 'Complete the required fields before finalizing.';
  const list = [names.slice(0, -1).join(', '), names.at(-1)]
    .filter(Boolean)
    .join(' and ');
  const others = hasOtherFields
    ? ' Complete the other required fields too.'
    : '';
  const findings = names.length
    ? `Add a finding for ${list} before signing.`
    : '';
  return [openingLines, findings].filter(Boolean).join(' ') + others;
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
  if (o.reportFormat === 'fixed')
    return { form, version, ...(findings.length ? { findings } : {}) };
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
