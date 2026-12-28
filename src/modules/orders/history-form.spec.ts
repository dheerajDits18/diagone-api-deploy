import { describe, expect, it } from 'vitest';
import type { Question } from '../../contracts/domain';
import { buildHistoryForm, changeHistoryForm } from './history-form';

const q = (id: string, parent?: string, prompt = id): Question => ({
  id,
  prompt,
  type: 'yes_no',
  required: true,
  ...(parent ? { showIf: { questionId: parent, value: 'yes' } } : {}),
});
const list = {
  id: 'set',
  version: 2,
  questions: [q('a'), q('b'), q('b1', 'b'), q('c'), q('d')],
};
const ids = (form: { questions: Question[] }) =>
  form.questions.map((x) => x.id);

describe('buildHistoryForm', () => {
  it('asks a question two tests need once, in the order of the list', () => {
    expect(ids(buildHistoryForm(list, [['c', 'a'], ['a']]))).toEqual([
      'a',
      'c',
    ]);
  });
  it('keeps a follow-up question together with its parent', () => {
    expect(ids(buildHistoryForm(list, [['b']]))).toEqual(['b', 'b1']);
    expect(ids(buildHistoryForm(list, [['b1']]))).toEqual(['b', 'b1']);
  });
  it('leaves out an id that is not in the list', () => {
    expect(ids(buildHistoryForm(list, [['a', 'gone']]))).toEqual(['a']);
  });
});

describe('changeHistoryForm', () => {
  const form = buildHistoryForm(list, [
    ['a', 'b'],
    ['a', 'c'],
  ]);

  it('drops only what no remaining test needs', () => {
    const after = changeHistoryForm(form, list, {
      kept: [['a', 'c']],
      added: [],
      removed: [['a', 'b']],
    });
    expect(ids(after)).toEqual(['a', 'c']);
  });
  it('adds what a new test needs and keeps the old wording of the rest', () => {
    const newer = {
      id: 'set2',
      version: 3,
      questions: [q('a', undefined, 'New wording'), q('e')],
    };
    const after = changeHistoryForm(form, newer, {
      kept: [
        ['a', 'b'],
        ['a', 'c'],
      ],
      added: [['a', 'e']],
      removed: [],
    });
    expect(ids(after)).toEqual(['a', 'b', 'b1', 'c', 'e']);
    expect(after.questions[0].prompt).toBe('a');
    expect(after.questionSetVersion).toBe(2);
  });
  it('keeps a question that no test names', () => {
    const after = changeHistoryForm(
      { ...form, questions: [...form.questions, q('old')] },
      list,
      { kept: [['a', 'c']], added: [], removed: [['a', 'b']] },
    );
    expect(ids(after)).toEqual(['a', 'c', 'old']);
  });
});
