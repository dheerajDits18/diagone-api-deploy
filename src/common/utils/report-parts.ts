import type {
  ReportPart,
  ReportPartKind,
  TestReportWording,
} from '../../contracts/domain';
import { BASE_SIZE, imagesIn, type Block } from './report-html';
import { parseReportHtml } from './report-html-parser';

/** The parts every test has, in the order of the standard layout. They are filled from the order. */
export const BUILT_IN_PARTS = [
  'about',
  'values',
  'answers',
  'notes',
  'files',
  'result',
  'impression',
] as const satisfies ReportPartKind[];

/** The parts a company adds itself: the same in every report of the test. */
export const OWN_PARTS = [
  'text',
  'heading',
  'image',
  'divider',
  'spacer',
  'html',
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

/** What one of the company's own parts prints. Empty for a part that is filled from the order. */
export function ownBlocks({ kind, text, imageId, style }: ReportPart): Block[] {
  const { align = 'left', size, bold, color = null, width = 100 } = style ?? {};
  switch (kind) {
    case 'text':
    case 'heading':
      return text.trim()
        ? [
            {
              kind: 'text',
              runs: [
                {
                  text: text.replace(/\r\n?/g, '\n'),
                  bold: bold ?? kind === 'heading',
                  italic: false,
                  underline: false,
                  color,
                  size: size ?? (kind === 'heading' ? 13 : BASE_SIZE),
                },
              ],
              align,
              indent: 0,
              marker: '',
              gapAfter: 6,
            },
          ]
        : [];
    case 'image':
      return imageId
        ? [
            {
              kind: 'image',
              id: imageId,
              width: { percent: width },
              align,
              alt: '',
            },
          ]
        : [];
    case 'divider':
      return [{ kind: 'rule', color }];
    case 'spacer':
      return [{ kind: 'space', size: size ?? 16 }];
    case 'html':
      return parseReportHtml(text).blocks;
    default:
      return [];
  }
}

/** The uploaded images a test's section shows. */
export const reportImageIds = (w?: TestReportWording): string[] => [
  ...new Set(
    reportParts(w)
      .filter((p) => p.isOn)
      .flatMap((p) => imagesIn(ownBlocks(p))),
  ),
];
