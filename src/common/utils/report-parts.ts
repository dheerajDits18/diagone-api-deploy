import type {
  ReportPart,
  ReportPartKind,
  TestReportWording,
} from '../../contracts/domain';

/** The parts every test has, in the order of the standard layout. */
export const BUILT_IN_PARTS = [
  'about',
  'values',
  'answers',
  'notes',
  'files',
  'result',
  'impression',
] as const satisfies ReportPartKind[];

/**
 * The parts of a test's section in the report, in print order. A version saved before layouts existed,
 * or never arranged, has none and gets the standard layout.
 */
export const reportParts = (w?: TestReportWording): ReportPart[] =>
  w?.parts ??
  BUILT_IN_PARTS.map((kind) => ({
    id: kind,
    kind,
    title: '',
    text: '',
    isOn: true,
  }));

/** Whether the report prints this part. The doctor is not asked for an impression it leaves out. */
export const hasPart = (w: TestReportWording, kind: ReportPartKind): boolean =>
  reportParts(w).some((p) => p.kind === kind && p.isOn);
