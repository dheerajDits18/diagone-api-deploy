import type {
  AgeLimit,
  DraftProblem,
  MeasuredValue,
  Question,
  ReportPart,
  TestContent,
} from '../../contracts/domain';
import {
  BUILT_IN_PARTS,
  OWN_PARTS,
  ownBlocks,
} from '../../common/utils/report-parts';

const blank = (s: string) => !s.trim();
const hasRepeat = (items: string[]) =>
  new Set(items.map((x) => x.trim().toLowerCase())).size !== items.length;

/** The answers a question can have, or null for free text. */
function answersOf(q: Question): string[] | null {
  if (q.type === 'text') return null;
  return q.type === 'yes_no' ? ['yes', 'no'] : (q.options ?? []);
}

/** What stops a list of questions from being published. `path` is where the list is in the draft. */
export function questionProblems(
  questions: Question[],
  path = 'questions',
): DraftProblem[] {
  const out: DraftProblem[] = [];
  const earlier = new Map<string, Question>();
  questions.forEach((q, i) => {
    const add = (message: string) =>
      out.push({
        field: `${path}.${i}`,
        message: `Question ${i + 1}: ${message}`,
      });
    if (blank(q.prompt)) add('write the question.');
    if (earlier.has(q.id)) add('it is in the list twice.');
    if (q.type === 'single_choice' || q.type === 'multi_choice') {
      const options = q.options ?? [];
      if (options.length < 2) add('add at least two choices.');
      if (options.some(blank)) add('a choice is empty.');
      if (hasRepeat(options)) add('two choices are the same.');
      // Several chosen answers are stored in one text, joined by this character.
      if (options.some((o) => o.includes('|')))
        add('a choice cannot contain the character "|".');
    }
    if (q.showIf) {
      const parent = earlier.get(q.showIf.questionId);
      const answers = parent && answersOf(parent);
      if (!parent)
        add('it follows a question that is not above it in the list.');
      else if (!answers)
        add('it can only follow a question with set answers, not free text.');
      else if (!answers.includes(q.showIf.value))
        add('it follows an answer that the question above does not have.');
    }
    earlier.set(q.id, q);
  });
  return out;
}

/** Ages are whole years and both ends belong to the range, so 0 to 17 is followed by 18. */
function limitProblems(limits: AgeLimit[]): string[] {
  const out: string[] = [];
  for (const l of limits) {
    const ages = l.toAge === null ? `${l.fromAge}+` : `${l.fromAge}-${l.toAge}`;
    if (l.toAge !== null && l.toAge < l.fromAge)
      out.push(`ages ${ages}: the last age is below the first.`);
    if (l.low === null && l.high === null)
      out.push(`ages ${ages}: enter a lowest or a highest limit.`);
    if (l.low !== null && l.high !== null && l.low > l.high)
      out.push(`ages ${ages}: the lowest limit is above the highest.`);
  }
  const sorted = [...limits].sort((a, b) => a.fromAge - b.fromAge);
  for (let i = 1; i < sorted.length; i++) {
    // Compared with every earlier range, because a wide one can reach past the next.
    const reach = Math.max(
      ...sorted.slice(0, i).map((l) => l.toAge ?? Infinity),
    );
    if (sorted[i].fromAge <= reach)
      out.push(`two age ranges both include age ${sorted[i].fromAge}.`);
  }
  return out;
}

function valueProblems(values: MeasuredValue[]): DraftProblem[] {
  const out: DraftProblem[] = [];
  const ids = new Set<string>();
  const labels = new Set<string>();
  values.forEach((v, i) => {
    const label = v.label.trim();
    const add = (message: string, field = `values.${i}`) =>
      out.push({ field, message: `${label || `Value ${i + 1}`}: ${message}` });
    if (!label) add('enter a name.');
    if (ids.has(v.id) || (label && labels.has(label.toLowerCase())))
      add('it is in the list twice.');
    ids.add(v.id);
    labels.add(label.toLowerCase());
    for (const message of limitProblems(v.limits))
      add(message, `values.${i}.limits`);
  });
  return out;
}

const EMPTY_PART: Record<(typeof OWN_PARTS)[number], string> = {
  text: 'A text in the report is empty. Fill it in or remove it.',
  heading: 'A heading in the report is empty. Fill it in or remove it.',
  image: 'An image in the report has no picture. Upload one or remove it.',
  html: 'An HTML part of the report prints nothing. Fill it in or remove it.',
  divider: '',
  spacer: '',
};

function partProblems(parts?: ReportPart[]): DraftProblem[] {
  if (!parts) return [];
  const out: DraftProblem[] = [];
  const add = (message: string) => out.push({ field: 'report.parts', message });
  const isComplete = BUILT_IN_PARTS.every(
    (kind) => parts.filter((p) => p.kind === kind).length === 1,
  );
  if (!isComplete || new Set(parts.map((p) => p.id)).size !== parts.length)
    add('The report layout is not complete. Go back to the standard layout.');
  if (parts.some((p) => p.kind === 'result' && !p.isOn))
    add('The report must show the result.');
  for (const kind of OWN_PARTS)
    if (parts.some((p) => p.kind === kind && p.isOn && !ownBlocks(p).length))
      add(EMPTY_PART[kind]);
  return out;
}

/** What stops a test's draft from being published. `history` is the company's published question list. */
export function testProblems(
  t: TestContent,
  history: Question[],
): DraftProblem[] {
  const { profile: p } = t;
  const out: DraftProblem[] = [];
  const need = (field: string, value: string, message: string) => {
    if (blank(value)) out.push({ field, message });
  };
  need('name', t.name, 'Enter the name of the test.');
  need(
    'testingPrompt',
    t.testingPrompt,
    'Enter what the technician is asked about this test.',
  );
  if (!/^\d{5}$/.test(t.cpt))
    out.push({ field: 'cpt', message: 'Enter a 5-digit CPT code.' });
  out.push(...questionProblems(p.questions), ...valueProblems(p.values));
  // Results can't be submitted without a medical history (A3).
  if (!p.historyQuestionIds.length)
    out.push({
      field: 'historyQuestionIds',
      message: 'Choose at least one medical history question.',
    });
  if (p.historyQuestionIds.some((id) => !history.some((q) => q.id === id)))
    out.push({
      field: 'historyQuestionIds',
      message:
        "A chosen medical history question is not in your company's list.",
    });
  need('report.heading', p.report.heading, 'Enter the heading for the report.');
  if (p.report.phrases.some(blank) || hasRepeat(p.report.phrases))
    out.push({
      field: 'report.phrases',
      message: 'A ready-made sentence is empty or in the list twice.',
    });
  out.push(...partProblems(p.report.parts));
  return out;
}

/** What stops a new medical history list from being published. `usedBy`: question id to test names. */
export function historyProblems(
  questions: Question[],
  current: Question[],
  usedBy: Record<string, string[]>,
): DraftProblem[] {
  const out = questionProblems(questions);
  if (!questions.length)
    out.push({ field: 'questions', message: 'Add at least one question.' });
  for (const q of current)
    if (usedBy[q.id] && !questions.some((x) => x.id === q.id))
      out.push({
        field: 'questions',
        message: `"${q.prompt}" cannot be removed. It is used by: ${usedBy[q.id].join(', ')}.`,
      });
  return out;
}
