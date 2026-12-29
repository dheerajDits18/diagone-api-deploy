import type { TestFinding } from '../../../contracts/domain';
import type { OrderTestEntity } from '../../../database/entities';
import { mayIdentify, removeIdentifiers, type Identifiers } from './deidentify';
import type { SentFinding } from './draft-prompt';

type SentTest = Pick<OrderTestEntity, 'id' | 'measuredValues'> & {
  testVersion: {
    name: string;
    profile: { values: { id: string; label: string; unit: string }[] };
  } | null;
};

export interface FindingsToSend {
  findings: SentFinding[];
  /** The ordered test behind each finding's short id. */
  testIdOf: Map<string, string>;
  /** Ordered tests whose finding may still identify someone. If there is one, nothing may be sent. */
  unsafe: string[];
}

/** AI3: exactly what is sent for an order's findings, with identifying details taken out. */
export function findingsToSend(
  tests: SentTest[],
  saved: TestFinding[],
  ids: Identifiers,
): FindingsToSend {
  const clean = (text: string) => removeIdentifiers(text, ids);
  const testIdOf = new Map<string, string>();
  const findings = saved.map((f, i): SentFinding => {
    const t = tests.find((x) => x.id === f.orderTestId)!;
    const { name, profile } = t.testVersion!;
    testIdOf.set(`f${i + 1}`, t.id);
    return {
      id: `f${i + 1}`,
      test: clean(name),
      values: t.measuredValues.map((v) => {
        const field = profile.values.find((x) => x.id === v.valueId);
        return {
          label: clean(field?.label ?? ''),
          side: v.side,
          value: v.value,
          unit: clean(field?.unit ?? ''),
          lowLimit: v.limit?.low ?? null,
          highLimit: v.limit?.high ?? null,
        };
      }),
      result: f.result,
      impression: clean(f.impression),
    };
  });
  const unsafe = findings
    .filter((f) =>
      [
        f.test,
        f.impression,
        ...f.values.flatMap((v) => [v.label, v.unit]),
      ].some((text) => mayIdentify(text, ids)),
    )
    .map((f) => testIdOf.get(f.id)!);
  return { findings, testIdOf, unsafe };
}
