import type { TestFinding } from '../../../../contracts/domain';
import type { OrderEntity } from '../../../../database/entities';
import {
  EMPTY_DIAGNOSIS,
  mergeFindings,
  testsWithoutFinding,
} from '../../report-form';
import { checkDraft } from '../draft-check';
import type { SentFinding } from '../draft-prompt';
import { findingsToSend } from '../sent-findings';
import { PROOF_IDENTIFIERS, PROOF_TEST_NAMES, type ProofCase } from './cases';

/** The order and saved findings of a case, as the draft service loads them. */
function orderOf(c: ProofCase) {
  const tests = c.tests.map((t, i) => ({
    id: `case-${c.no}-test-${i + 1}`,
    position: i,
    status: t.status,
    test: { code: t.code },
    testVersion: {
      name: t.name,
      profile: {
        values: t.values.map((v) => ({ ...v, id: v.label })),
        report: {
          heading: '',
          text: '',
          phrases: [],
          resultRequired: t.resultRequired,
        },
      },
    },
    measuredValues: t.values.map((v) => ({
      valueId: v.label,
      side: v.side,
      value: v.value,
      limit: { fromAge: 0, toAge: null, low: v.low, high: v.high, note: '' },
    })),
  }));
  const saved = c.tests.flatMap((t, i): TestFinding[] =>
    t.status === 'performed'
      ? [
          {
            orderTestId: tests[i].id,
            result: t.result,
            impression: t.impression,
          },
        ]
      : [],
  );
  const order = {
    reportFormat: 'by_test',
    cstSection: false,
    tests,
  } as unknown as OrderEntity;
  return { order, saved };
}

/** What would be sent for a case, by the same steps as the app. Throws if the app would refuse it. */
export function prepareCase(c: ProofCase): SentFinding[] {
  const { order, saved } = orderOf(c);
  const findings = mergeFindings(order, saved, []) ?? [];
  if (
    !findings.length ||
    testsWithoutFinding(order, EMPTY_DIAGNOSIS, findings).length
  )
    throw new Error(`Case ${c.no}: a performed test has no finding.`);
  const sent = findingsToSend(order.tests, findings, PROOF_IDENTIFIERS);
  if (sent.unsafe.length)
    throw new Error(`Case ${c.no}: a finding may identify someone.`);
  return sent.findings;
}

const HEADINGS = [
  'Case',
  'Kind',
  'What to look for',
  'Findings sent',
  'Declined, not sent',
  'Draft summary',
  'Draft next step',
  'Tests not mentioned',
  'Dropped sentences (reason)',
  'Outcome',
  'Seconds',
  // For the person who judges the drafts.
  'Kept',
  'Small edits',
  'Rejected',
  'Why',
];

const findingText = (f: SentFinding) =>
  [
    `${f.id} ${f.test}: ${f.result ?? 'no result chosen'}`,
    ...f.values.map(
      (v) =>
        `  ${v.label}${v.side ? ` ${v.side}` : ''}: ${v.value} ${v.unit} (limits ${v.lowLimit ?? '-'} to ${v.highLimit ?? '-'})`,
    ),
    ...(f.impression ? [`  "${f.impression}"`] : []),
  ].join('\n');

/** One cell. A spreadsheet must show text as text, also when it starts like a formula. */
const cell = (value: string | number) => {
  const text = String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};
export const toCsv = (rows: (string | number)[][]) =>
  // The mark at the start makes Excel read it as UTF-8.
  `\uFEFF${[HEADINGS, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

/** Asks for one draft and checks it as the app does. */
async function runCase(
  c: ProofCase,
  write: (findings: SentFinding[]) => Promise<unknown>,
): Promise<(string | number)[]> {
  const findings = prepareCase(c);
  const started = Date.now();
  const reply = await write(findings);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const checked = checkDraft(reply, findings, PROOF_TEST_NAMES);
  const kept = [
    ...(checked?.summary ?? []),
    ...(checked?.recommendation ? [checked.recommendation] : []),
  ];
  const line = (s: { text: string; findingIds: string[] }) =>
    `${s.text} [${s.findingIds.join(', ')}]`;
  const outcome = !checked
    ? 'No draft: no usable reply'
    : !kept.length
      ? 'No draft: every sentence was dropped'
      : checked.dropped.length
        ? 'Draft, some sentences dropped'
        : 'Draft';
  return [
    c.no,
    c.kind,
    c.lookFor,
    findings.map(findingText).join('\n'),
    c.tests
      .filter((t) => t.status === 'declined')
      .map((t) => t.name)
      .join('\n'),
    (checked?.summary ?? []).map(line).join('\n'),
    checked?.recommendation ? line(checked.recommendation) : '',
    checked
      ? findings
          .filter((f) => !kept.some((s) => s.findingIds.includes(f.id)))
          .map((f) => f.test)
          .join('\n')
      : '',
    (checked?.dropped ?? []).map((d) => `${d.text} (${d.reason})`).join('\n'),
    outcome,
    seconds,
    '',
    '',
    '',
    '',
  ];
}

/** Every case once, a few at a time. The rows are in the order of the cases. */
export async function runProof(
  cases: ProofCase[],
  write: (findings: SentFinding[]) => Promise<unknown>,
  atOnce = 4,
): Promise<(string | number)[][]> {
  // Nothing is sent unless every case can be.
  cases.forEach(prepareCase);
  const rows: (string | number)[][] = [];
  const next = cases.entries();
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (const [i, c] of next) rows[i] = await runCase(c, write);
    }),
  );
  return rows;
}
