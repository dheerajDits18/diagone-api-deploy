import { REMOVED, tidy } from './deidentify';
import { SENTENCE_MAX, type SentFinding } from './draft-prompt';

/**
 * AI5 and AI6: what a sentence of the draft must pass before anyone sees it. The rules compare words
 * and numbers with the findings the sentence cites. When in doubt a sentence is dropped, so a good one
 * is sometimes lost; the signer can always write their own.
 */
export interface CheckedSentence {
  text: string;
  findingIds: string[];
}
export type DropReason =
  'findings' | 'form' | 'test' | 'number' | 'side' | 'result' | 'words';
export interface CheckedDraft {
  summary: CheckedSentence[];
  recommendation: CheckedSentence | null;
  dropped: { text: string; reason: DropReason }[];
}

const SUMMARY_MAX = 2;

const set = (words: string) => new Set(words.split(/\s+/));

/** Words that say nothing clinical, so a sentence may use them freely. */
const NEUTRAL = set(
  `a an the and or of in on at to for from by with as is are was were be been it its this that these
  those which while there their has have had also test tests testing tested finding findings result
  results impression impressions show shows showed shown record records recorded report reports
  reported mark marked chosen enter entered describe describes described state states stated note
  noted side sides ear ears value values measure measured measurement measurements signer`,
);
/** For the recommendation as well: general steps that name no diagnosis or treatment. */
const NEUTRAL_STEP = set(
  `consider correlate correlating correlation correlated clinical clinically clinician review
  reviewing discuss follow up followup referring doctor provider patient patients history symptoms
  symptom recommend recommended should may can if needed appropriate context visit further repeat
  repeating evaluation assessment`,
);
const NEGATIONS = set(
  'no not without never none neither nor cannot denies denied',
);
const NORMAL = set('normal normally');
const ABNORMAL = set('abnormal abnormally abnormality abnormalities');
const TURNS = set('but however although though except');
/** How many words after "no" or "not" it still covers. */
const NEGATION_REACH = 6;

const NUMBER_WORDS = new Map(
  (
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen ' +
    'sixteen seventeen eighteen nineteen twenty'
  )
    .split(' ')
    .map((word, n): [string, number] => [word, n]),
);

/** Names of tests that may not be in the company's own list. */
const KNOWN_TESTS =
  `vng eng vhit hit vemp cvemp ovemp ecochg abr baer oae ctsib caloric calorics tympanometry
  tympanogram audiogram audiometry posturography rotary chair mri ct dix hallpike
  electrocochleography videonystagmography fukuda romberg`.split(/\s+/);

const plain = (text: string) =>
  tidy(text)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
    .replace(/n't\b/g, ' not')
    .replace(/'s\b/g, '');
const wordsOf = (text: string): string[] => plain(text).match(/\p{L}+/gu) ?? [];

/** Every number, with its sign. The dash in "5-7" is not a minus. */
const numbersOf = (text: string): number[] =>
  [
    ...plain(text).matchAll(
      /(?<![\p{L}\p{N}.])-?\d+(?:\.\d+)?|\d+(?:\.\d+)?/gu,
    ),
  ].map((m) => Number(m[0]));

/** The word and the same word without a common ending, so "responses" meets "response". */
function formsOf(word: string): string[] {
  const out = [word];
  for (const end of ['s', 'es', 'd', 'ed', 'ing', 'ly'])
    if (word.endsWith(end) && word.length - end.length > 3)
      out.push(word.slice(0, -end.length));
  if (word.endsWith('ing') && word.length > 6)
    out.push(`${word.slice(0, -3)}e`);
  if (word.endsWith('ies') && word.length > 5)
    out.push(`${word.slice(0, -3)}y`);
  return out;
}
const withForms = (words: Iterable<string>) =>
  new Set([...words].flatMap(formsOf));
const isIn = (word: string, known: Set<string>) =>
  formsOf(word).some((f) => known.has(f));

/** Each word, and whether a "no" or "not" before it in the same clause covers it. */
function readings(text: string): { word: string; negated: boolean }[] {
  return plain(text)
    .split(/[,;:!?()\n]|\.(?!\d)/)
    .flatMap((clause) => {
      let reach = 0;
      return (clause.match(/\p{L}+/gu) ?? []).map((word) => {
        if (NEGATIONS.has(word)) {
          reach = NEGATION_REACH;
          return { word, negated: false };
        }
        if (TURNS.has(word)) reach = 0;
        return { word, negated: reach-- > 0 };
      });
    });
}

const textsOf = (f: SentFinding) => [
  f.test,
  f.impression,
  ...f.values.flatMap((v) => [v.label, v.unit, v.side ?? '']),
];

const includesName = (words: string[], name: string) => {
  const wanted = wordsOf(name).join(' ');
  return !!wanted && ` ${words.join(' ')} `.includes(` ${wanted} `);
};

function namesOtherTest(text: string, source: string[], testNames: string[]) {
  const said = wordsOf(text);
  const known = source.map(wordsOf);
  const forms = withForms(known.flat());
  return (
    testNames.some(
      (name) =>
        includesName(said, name) &&
        !known.some((words) => includesName(words, name)),
    ) ||
    // "Caloric" is the cited Calorics, not another test.
    KNOWN_TESTS.some((name) => said.includes(name) && !isIn(name, forms))
  );
}

function hasOtherNumber(text: string, cited: SentFinding[], source: string[]) {
  const allowed = new Set([
    ...source.flatMap(numbersOf),
    ...cited.flatMap((f) =>
      f.values.flatMap((v) => [v.value, v.lowLimit, v.highLimit]),
    ),
  ]);
  const words = new Set(source.flatMap(wordsOf));
  return (
    numbersOf(text).some((n) => !allowed.has(n)) ||
    wordsOf(text).some((w) => {
      const n = NUMBER_WORDS.get(w);
      return n !== undefined && !allowed.has(n) && !words.has(w);
    })
  );
}

/** A value given for the other side: "10 on the left" when 10 was recorded on the right. */
function swapsSides(text: string, cited: SentFinding[], source: string[]) {
  const values = cited.flatMap((f) => f.values);
  const anywhere = new Set([
    ...source.flatMap(numbersOf),
    ...values.flatMap((v) => [v.lowLimit, v.highLimit]),
  ]);
  return plain(text)
    .split(/[,;]|\band\b|\bbut\b|\bwhile\b|\bversus\b|\bcompared\b/)
    .some((part) => {
      const sides = ['left', 'right'].filter((s) => wordsOf(part).includes(s));
      if (sides.length !== 1) return false;
      return numbersOf(part).some(
        (n) =>
          !anywhere.has(n) &&
          !values.some(
            (v) => v.value === n && (!v.side || v.side === sides[0]),
          ),
      );
    });
}

/** "Normal" or "abnormal" may only repeat what the signer chose, for every finding the sentence cites. */
function contradictsResult(text: string, cited: SentFinding[]) {
  return readings(text)
    .filter(({ word }) => NORMAL.has(word) || ABNORMAL.has(word))
    .some(({ word, negated }) => {
      const claim = NORMAL.has(word) !== negated ? 'normal' : 'abnormal';
      return cited.some((f) => f.result !== claim);
    });
}

/** A clinical word the cited findings do not have, or one that lost or gained its "no". */
function addsWords(
  text: string,
  cited: SentFinding[],
  source: string[],
  findings: SentFinding[],
  neutral: Set<string>,
) {
  const read = source.flatMap(readings);
  const known = withForms(read.map((r) => r.word));
  const plainly = withForms(read.filter((r) => !r.negated).map((r) => r.word));
  const denied = withForms(read.filter((r) => r.negated).map((r) => r.word));
  if (cited.length > 1 || (known.has('left') && known.has('right')))
    known.add('both');
  if (cited.length === findings.length) known.add('all');
  return readings(text).some(({ word, negated }) => {
    // The result check has already settled these.
    if (NORMAL.has(word) || ABNORMAL.has(word)) return false;
    if (NEGATIONS.has(word))
      return (
        !known.has(word) &&
        !readings(text).some(
          (r) => r.negated && (NORMAL.has(r.word) || ABNORMAL.has(r.word)),
        )
      );
    if (neutral.has(word)) return false;
    if (word === 'both' || word === 'all') return !known.has(word);
    if (NUMBER_WORDS.has(word)) return false;
    return !isIn(word, negated ? denied : plainly);
  });
}

function problemOf(
  s: CheckedSentence,
  findings: SentFinding[],
  testNames: string[],
  isStep: boolean,
): DropReason | null {
  const cited = findings.filter((f) => s.findingIds.includes(f.id));
  if (!cited.length || cited.length !== new Set(s.findingIds).size)
    return 'findings';
  if (
    !/\p{L}/u.test(s.text) ||
    s.text.length > SENTENCE_MAX ||
    s.text.includes(REMOVED) ||
    /[\n<>{}]|[.!?;]\s+\S/.test(s.text)
  )
    return 'form';
  const source = cited.flatMap(textsOf);
  if (namesOtherTest(s.text, source, testNames)) return 'test';
  if (hasOtherNumber(s.text, cited, source)) return 'number';
  if (swapsSides(s.text, cited, source)) return 'side';
  if (contradictsResult(s.text, cited)) return 'result';
  const neutral = isStep ? new Set([...NEUTRAL, ...NEUTRAL_STEP]) : NEUTRAL;
  return addsWords(s.text, cited, source, findings, neutral) ? 'words' : null;
}

function isSentence(x: unknown): x is CheckedSentence {
  const s = x as CheckedSentence | null;
  return (
    typeof s === 'object' &&
    s !== null &&
    typeof s.text === 'string' &&
    Array.isArray(s.findingIds) &&
    s.findingIds.every((id) => typeof id === 'string')
  );
}

/**
 * The reply with only the sentences that pass. Null when it does not have the asked-for shape.
 * `testNames` are the names and codes of every test the company knows.
 */
export function checkDraft(
  reply: unknown,
  findings: SentFinding[],
  testNames: string[],
): CheckedDraft | null {
  const r = reply as { summary?: unknown; recommendation?: unknown } | null;
  if (
    typeof r !== 'object' ||
    r === null ||
    !Array.isArray(r.summary) ||
    !r.summary.every(isSentence) ||
    (r.recommendation !== null && !isSentence(r.recommendation))
  )
    return null;
  const dropped: CheckedDraft['dropped'] = [];
  const keep = (given: CheckedSentence, isStep: boolean): CheckedSentence[] => {
    const s = {
      text: tidy(given.text).trim(),
      findingIds: [...new Set(given.findingIds)],
    };
    const reason = problemOf(s, findings, testNames, isStep);
    if (!reason) return [s];
    dropped.push({ text: s.text, reason });
    return [];
  };
  const summary = r.summary.flatMap((s) => keep(s, false));
  for (const s of summary.splice(SUMMARY_MAX))
    dropped.push({ text: s.text, reason: 'form' });
  const step = r.recommendation;
  return {
    summary,
    recommendation: (step && keep(step, true)[0]) || null,
    dropped,
  };
}
