import type { HistoryForm, Question } from '../../contracts/domain';

type QuestionList = { id: string; version: number; questions: Question[] };

/**
 * The listed questions, in the order of `questions`. A follow-up question comes with the question it
 * depends on, and the other way round, so a form never holds only half of the pair.
 */
export function neededQuestions(
  questions: Question[],
  ids: Iterable<string>,
): Question[] {
  const needed = new Set(ids);
  for (let grew = true; grew;) {
    grew = false;
    for (const q of questions) {
      const parent = q.showIf?.questionId;
      if (parent && needed.has(parent) !== needed.has(q.id)) {
        needed.add(parent).add(q.id);
        grew = true;
      }
    }
  }
  return questions.filter((q) => needed.has(q.id));
}

/** One medical history form for every test on the order. Each question is asked once. */
export function buildHistoryForm(
  list: QuestionList,
  neededByTests: string[][],
): HistoryForm {
  return {
    questionSetId: list.id,
    questionSetVersion: list.version,
    questions: neededQuestions(list.questions, neededByTests.flat()),
  };
}

/**
 * The form after the tests of a submitted order change. Questions the order already has keep their
 * wording. Only those that nothing but a removed test needed are dropped, and only those an added
 * test needs are added, from the company's current list.
 */
export function changeHistoryForm(
  form: HistoryForm,
  list: QuestionList,
  tests: { kept: string[][]; added: string[][]; removed: string[][] },
): HistoryForm {
  const inForm = (ids: string[][]) =>
    new Set(neededQuestions(form.questions, ids.flat()).map((q) => q.id));
  const stillNeeded = inForm([...tests.kept, ...tests.added]);
  const dropped = [...inForm(tests.removed)].filter(
    (id) => !stillNeeded.has(id),
  );
  const questions = form.questions.filter((q) => !dropped.includes(q.id));
  const have = new Set(questions.map((q) => q.id));
  return {
    ...form,
    questions: [
      ...questions,
      ...neededQuestions(list.questions, tests.added.flat()).filter(
        (q) => !have.has(q.id),
      ),
    ],
  };
}
