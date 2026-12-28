import type {
  AgeLimit,
  MeasuredValue,
  Question,
  QuestionAnswer,
  RecordedValue,
} from '../../contracts/domain';
import type { OrderTestEntity } from '../../database/entities';

/**
 * What the technician records for one test: answers to its own questions, and measured values. Nothing
 * here compares a value with its limits (TB6).
 */
export type ValueInput = Pick<RecordedValue, 'valueId' | 'side' | 'value'>;

/** Whole years on that day. The birthday itself counts. */
export function ageOn(dob: string, on: string): number {
  const years = Number(on.slice(0, 4)) - Number(dob.slice(0, 4));
  return on.slice(5) < dob.slice(5) ? years - 1 : years;
}

export function limitFor(limits: AgeLimit[], age: number): AgeLimit | null {
  return (
    limits.find(
      (l) => age >= l.fromAge && (l.toAge === null || age <= l.toAge),
    ) ?? null
  );
}

/** The questions these answers lead to. A follow-up comes below its parent, so one pass is enough. */
function asked(questions: Question[], answers: QuestionAnswer[]): Question[] {
  const byId = new Map(answers.map((a) => [a.questionId, a.value]));
  const open = new Set<string>();
  return questions.filter((q) => {
    const parent = q.showIf?.questionId;
    const isAsked =
      !parent ||
      (open.has(parent) &&
        (byId.get(parent) ?? '').split('|').includes(q.showIf!.value));
    if (isAsked) open.add(q.id);
    return isAsked;
  });
}

/** Ids of the required questions left open, a missing explanation included. */
export function missingAnswers(
  questions: Question[],
  answers: QuestionAnswer[],
): string[] {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  return asked(questions, answers)
    .filter((q) => {
      const a = byId.get(q.id);
      if (!q.required) return false;
      if (!a?.value.trim()) return true;
      return q.explainWhenYes && a.value === 'yes' && !a.explanation?.trim();
    })
    .map((q) => q.id);
}

function fits(q: Question, value: string): boolean {
  if (!value || q.type === 'text') return true;
  if (q.type === 'yes_no') return value === 'yes' || value === 'no';
  const chosen = q.type === 'multi_choice' ? value.split('|') : [value];
  return chosen.every((c) => q.options?.includes(c));
}

/**
 * The answers in the order of the questions, without those to questions that were not asked. Null when
 * one is not an answer to this test's questions.
 */
export function cleanAnswers(
  questions: Question[],
  given: QuestionAnswer[],
): QuestionAnswer[] | null {
  const byId = new Map(given.map((a) => [a.questionId, a]));
  const isKnown = (a: QuestionAnswer) => {
    const q = questions.find((x) => x.id === a.questionId);
    return !!q && fits(q, a.value);
  };
  if (byId.size !== given.length || !given.every(isKnown)) return null;
  return asked(questions, given).flatMap((q) => {
    const a = byId.get(q.id);
    if (!a?.value.trim()) return [];
    const explanation =
      q.explainWhenYes && a.value === 'yes' ? a.explanation?.trim() : '';
    return [
      {
        questionId: q.id,
        value: a.value,
        ...(explanation ? { explanation } : {}),
      },
    ];
  });
}

const sidesOf = (v: MeasuredValue): RecordedValue['side'][] =>
  v.sides === 'left_right' ? ['left', 'right'] : [null];

/**
 * The values in the order of the test's list, each with the limits for this age. Null when one is not
 * a value of this test, has the wrong side, or comes twice.
 */
export function withLimits(
  fields: MeasuredValue[],
  given: ValueInput[],
  age: number,
): RecordedValue[] | null {
  const out = fields.flatMap((f) =>
    sidesOf(f).flatMap((side) => {
      const v = given.find((x) => x.valueId === f.id && x.side === side);
      return v
        ? [
            {
              valueId: f.id,
              side,
              value: v.value,
              limit: limitFor(f.limits, age),
            },
          ]
        : [];
    }),
  );
  return out.length === given.length ? out : null;
}

export function hasMissingValues(
  fields: MeasuredValue[],
  values: ValueInput[],
): boolean {
  return fields.some(
    (f) =>
      f.required &&
      sidesOf(f).some(
        (side) => !values.some((v) => v.valueId === f.id && v.side === side),
      ),
  );
}

/** What the patient and the technician sign on the testing information. */
export const testingContent = (
  tests: Pick<
    OrderTestEntity,
    'id' | 'testVersionId' | 'status' | 'answers' | 'measuredValues'
  >[],
) => ({
  tests: tests.map((t) => ({
    id: t.id,
    versionId: t.testVersionId,
    status: t.status,
    answers: t.answers.map((a) => ({
      questionId: a.questionId,
      value: a.value,
      explanation: a.explanation ?? null,
    })),
    values: t.measuredValues.map((v) => ({
      valueId: v.valueId,
      side: v.side,
      value: v.value,
    })),
  })),
});
