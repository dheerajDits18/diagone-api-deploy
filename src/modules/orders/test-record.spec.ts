import { describe, expect, it } from 'vitest';
import type { MeasuredValue, Question } from '../../contracts/domain';
import {
  ageOn,
  cleanAnswers,
  hasMissingValues,
  limitFor,
  missingAnswers,
  withLimits,
} from './test-record';

const limit = (fromAge: number, toAge: number | null) => ({
  fromAge,
  toAge,
  low: fromAge,
  high: null,
  note: '',
});
const questions: Question[] = [
  {
    id: 'a',
    prompt: 'Pain?',
    type: 'yes_no',
    required: true,
    explainWhenYes: true,
  },
  {
    id: 'b',
    prompt: 'Where?',
    type: 'multi_choice',
    options: ['Neck', 'Ear'],
    required: true,
    showIf: { questionId: 'a', value: 'yes' },
  },
  {
    id: 'c',
    prompt: 'Which ear?',
    type: 'text',
    required: true,
    showIf: { questionId: 'b', value: 'Ear' },
  },
  { id: 'd', prompt: 'Note', type: 'text', required: false },
];
const values: MeasuredValue[] = [
  {
    id: 'gain',
    label: 'Gain',
    unit: '',
    sides: 'left_right',
    required: true,
    limits: [limit(18, 64), limit(65, null)],
  },
  {
    id: 'peak',
    label: 'Peak',
    unit: '%',
    sides: 'single',
    required: false,
    limits: [],
  },
];
const yes = { questionId: 'a', value: 'yes', explanation: 'Since May' };

describe('age and limits', () => {
  it('counts whole years, and the birthday itself', () => {
    expect(ageOn('1970-06-15', '2026-06-14')).toBe(55);
    expect(ageOn('1970-06-15', '2026-06-15')).toBe(56);
    expect(ageOn('2008-02-29', '2026-02-28')).toBe(17);
    expect(ageOn('2008-02-29', '2026-03-01')).toBe(18);
  });

  it('includes the first and last age of a range, and finds none outside', () => {
    const { limits } = values[0];
    expect(limitFor(limits, 17)).toBeNull();
    expect(limitFor(limits, 18)?.fromAge).toBe(18);
    expect(limitFor(limits, 64)?.fromAge).toBe(18);
    expect(limitFor(limits, 65)?.fromAge).toBe(65);
    expect(limitFor(limits, 110)?.fromAge).toBe(65);
  });
});

describe('answers', () => {
  it('asks a follow-up only after its answer, all the way down', () => {
    expect(missingAnswers(questions, [])).toEqual(['a']);
    expect(
      missingAnswers(questions, [{ questionId: 'a', value: 'no' }]),
    ).toEqual([]);
    expect(missingAnswers(questions, [yes])).toEqual(['b']);
    expect(
      missingAnswers(questions, [yes, { questionId: 'b', value: 'Neck|Ear' }]),
    ).toEqual(['c']);
  });

  it('needs the explanation of a yes', () => {
    expect(
      missingAnswers(questions.slice(0, 1), [
        { questionId: 'a', value: 'yes' },
      ]),
    ).toEqual(['a']);
  });

  it('drops answers to questions that were not asked', () => {
    expect(
      cleanAnswers(questions, [
        { questionId: 'c', value: 'Left' },
        { questionId: 'b', value: 'Ear' },
        { questionId: 'a', value: 'no', explanation: 'old text' },
      ]),
    ).toEqual([{ questionId: 'a', value: 'no' }]);
  });

  it('refuses an unknown question, a repeat and a choice that is not offered', () => {
    expect(
      cleanAnswers(questions, [{ questionId: 'z', value: 'x' }]),
    ).toBeNull();
    expect(cleanAnswers(questions, [yes, yes])).toBeNull();
    expect(
      cleanAnswers(questions, [yes, { questionId: 'b', value: 'Neck|Toe' }]),
    ).toBeNull();
    expect(
      cleanAnswers(questions, [{ questionId: 'a', value: 'maybe' }]),
    ).toBeNull();
  });
});

describe('measured values', () => {
  const left = { valueId: 'gain', side: 'left' as const, value: 0 };
  const right = { valueId: 'gain', side: 'right' as const, value: -9999 };

  it('keeps the number and the limits for the age, and says nothing about them', () => {
    expect(withLimits(values, [right, left], 70)).toEqual([
      { ...left, limit: limit(65, null) },
      { ...right, limit: limit(65, null) },
    ]);
    expect(withLimits(values, [left], 5)).toEqual([{ ...left, limit: null }]);
  });

  it('refuses an unknown value, a wrong side and a repeat', () => {
    expect(withLimits(values, [{ ...left, valueId: 'x' }], 30)).toBeNull();
    expect(withLimits(values, [{ ...left, side: null }], 30)).toBeNull();
    expect(withLimits(values, [left, left], 30)).toBeNull();
  });

  it('needs both sides of a required value. Zero is a value', () => {
    expect(hasMissingValues(values, [left])).toBe(true);
    expect(hasMissingValues(values, [left, right])).toBe(false);
  });
});
