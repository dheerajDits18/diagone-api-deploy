import { describe, expect, it } from 'vitest';
import type {
  AgeLimit,
  MeasuredValue,
  Question,
  ReportPart,
  TestContent,
} from '../../contracts/domain';
import { reportParts } from '../../common/utils/report-parts';
import { emptyProfile } from '../../core/test-catalog.service';
import { historyProblems, questionProblems, testProblems } from './draft-rules';

const q = (id: string, over: Partial<Question> = {}): Question => ({
  id,
  prompt: `Question ${id}`,
  type: 'yes_no',
  required: true,
  ...over,
});
const limit = (
  fromAge: number,
  toAge: number | null,
  low: number | null = 1,
  high: number | null = 2,
): AgeLimit => ({ fromAge, toAge, low, high, note: '' });
const value = (over: Partial<MeasuredValue> = {}): MeasuredValue => ({
  id: 'v1',
  label: 'Gain',
  unit: '%',
  sides: 'left_right',
  required: true,
  limits: [],
  ...over,
});
const test = (over: Partial<TestContent['profile']> = {}): TestContent => ({
  name: 'vHIT',
  cpt: '92540',
  description: '',
  testingPrompt: 'vHIT',
  profile: { ...emptyProfile('vHIT', ['h1']), ...over },
});
const problems = (t: TestContent) =>
  testProblems(t, [q('h1')]).map((p) => p.message);
const withLimits = (...limits: AgeLimit[]) =>
  problems(test({ values: [value({ limits })] }));

describe('questionProblems', () => {
  const messages = (...list: Question[]) =>
    questionProblems(list).map((p) => p.message);

  it('accepts a follow-up below the question it follows', () => {
    expect(
      messages(
        q('a', { type: 'single_choice', options: ['Left', 'Right'] }),
        q('b', { showIf: { questionId: 'a', value: 'Left' } }),
        q('c', { showIf: { questionId: 'b', value: 'yes' } }),
      ),
    ).toEqual([]);
  });
  it.each([
    ['missing', [q('b', { showIf: { questionId: 'x', value: 'yes' } })]],
    ['below', [q('b', { showIf: { questionId: 'a', value: 'yes' } }), q('a')]],
    ['itself', [q('a', { showIf: { questionId: 'a', value: 'yes' } })]],
  ])('refuses a follow-up to a question that is %s', (_, list) => {
    expect(messages(...list)).toEqual([
      expect.stringContaining('not above it'),
    ]);
  });
  it('refuses a follow-up to an answer that does not exist, or to free text', () => {
    expect(
      messages(q('a'), q('b', { showIf: { questionId: 'a', value: 'No' } })),
    ).toHaveLength(1);
    expect(
      messages(
        q('a', { type: 'text' }),
        q('b', { showIf: { questionId: 'a', value: 'x' } }),
      ),
    ).toHaveLength(1);
  });
  it('refuses choices that are too few, empty, repeated or hold a "|"', () => {
    for (const options of [
      undefined,
      ['A'],
      ['A', ' '],
      ['A', 'a'],
      ['A', 'B|C'],
    ])
      expect(messages(q('a', { type: 'multi_choice', options }))).toHaveLength(
        1,
      );
  });
  it('refuses an empty question and a repeated id', () => {
    expect(messages(q('a', { prompt: ' ' }), q('a'))).toHaveLength(2);
  });
});

describe('testProblems', () => {
  it('accepts a complete test, with or without values', () => {
    expect(problems(test())).toEqual([]);
    expect(withLimits(limit(0, 17), limit(18, 59), limit(60, null))).toEqual(
      [],
    );
  });
  it('allows a gap between ages, one-sided limits and equal limits', () => {
    expect(
      withLimits(
        limit(0, 5, null, 3),
        limit(10, 10, 2, null),
        limit(11, 20, 2, 2),
      ),
    ).toEqual([]);
  });
  it('refuses ages that share even one year, in any order', () => {
    expect(withLimits(limit(18, 60), limit(0, 18))).toEqual([
      'Gain: two age ranges both include age 18.',
    ]);
    expect(withLimits(limit(0, null), limit(50, 60))).toHaveLength(1);
    // The wide first range reaches past the second one into the third.
    expect(withLimits(limit(0, 50), limit(10, 20), limit(30, 40))).toHaveLength(
      2,
    );
  });
  it('refuses reversed ages, reversed limits and a range with no limit', () => {
    expect(withLimits(limit(20, 10))[0]).toContain('last age is below');
    expect(withLimits(limit(0, 10, 5, 4))[0]).toContain('above the highest');
    expect(withLimits(limit(0, 10, null, null))[0]).toContain('enter a lowest');
  });
  it('refuses a test without a medical history question, or with an unknown one', () => {
    expect(problems(test({ historyQuestionIds: [] }))).toHaveLength(1);
    expect(problems(test({ historyQuestionIds: ['h1', 'zz'] }))).toHaveLength(
      1,
    );
  });
  it('refuses missing details, repeated values and repeated sentences', () => {
    const base = test();
    expect(
      problems({ ...base, name: ' ', cpt: '9254', testingPrompt: '' }),
    ).toHaveLength(3);
    expect(
      problems(
        test({ values: [value(), value({ id: 'v2', label: 'gain ' })] }),
      ),
    ).toEqual(['gain: it is in the list twice.']);
    expect(
      problems(
        test({
          report: { ...base.profile.report, heading: '', phrases: ['A', 'a'] },
        }),
      ),
    ).toHaveLength(2);
  });
});

describe('historyProblems', () => {
  it('names the tests that still need a removed question', () => {
    const out = historyProblems([q('a')], [q('a'), q('b'), q('c')], {
      b: ['Calorics', 'vHIT'],
    });
    expect(out.map((p) => p.message)).toEqual([
      '"Question b" cannot be removed. It is used by: Calorics, vHIT.',
    ]);
  });
  it('refuses an empty list', () => {
    expect(historyProblems([], [], {})).toHaveLength(1);
  });
});

describe('the report layout', () => {
  const { report } = emptyProfile('vHIT', ['h1']);
  const withParts = (change: (parts: ReportPart[]) => ReportPart[]) =>
    problems(
      test({ report: { ...report, parts: change(reportParts(report)) } }),
    );
  const own = (over: Partial<ReportPart> = {}): ReportPart => ({
    id: 'own',
    kind: 'text',
    title: 'Method',
    text: 'Goggles were used.',
    isOn: true,
    ...over,
  });

  it('accepts parts moved, renamed, turned off and added', () => {
    expect(
      withParts((p) => [
        own(),
        ...p.reverse().map((x) => ({
          ...x,
          title: 'Name',
          isOn: x.kind === 'result',
        })),
      ]),
    ).toEqual([]);
  });
  it('accepts an empty text part that is off', () => {
    expect(withParts((p) => [...p, own({ text: ' ', isOn: false })])).toEqual(
      [],
    );
  });
  it.each<[string, (p: ReportPart[]) => ReportPart[], RegExp]>([
    [
      'an empty heading',
      (p) => [...p, own({ kind: 'heading', text: ' ' })],
      /heading/,
    ],
    [
      'an image without a file',
      (p) => [...p, own({ kind: 'image' })],
      /Upload/,
    ],
    [
      'HTML that prints nothing',
      (p) => [...p, own({ kind: 'html', text: '<script>x</script>' })],
      /prints nothing/,
    ],
    ['an empty text part', (p) => [...p, own({ text: ' ' })], /is empty/],
    [
      'the result turned off',
      (p) => p.map((x) => ({ ...x, isOn: x.kind !== 'result' })),
      /must show the result/,
    ],
    ['a missing part', (p) => p.slice(1), /not complete/],
    ['a part twice', (p) => [...p, p[0]], /not complete/],
  ])('refuses %s', (_, change, message) => {
    expect(withParts(change)).toEqual([expect.stringMatching(message)]);
  });
});
