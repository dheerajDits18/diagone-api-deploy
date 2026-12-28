import { describe, expect, it } from 'vitest';
import { missingRequired } from './report.service';
import { EMPTY_DIAGNOSIS } from './testing.service';

describe('missingRequired', () => {
  it('asks for history, CST result and recommendation', () => {
    expect(missingRequired(EMPTY_DIAGNOSIS)).toEqual([
      'medicalHistory',
      'cstResult',
      'recommendation',
    ]);
  });
  it('asks for a result only for an interpretation that is switched on', () => {
    const base = {
      ...EMPTY_DIAGNOSIS,
      medicalHistory: 'h',
      cstResult: 'normal',
      recommendation: 'r',
    };
    expect(missingRequired(base)).toEqual([]);
    expect(
      missingRequired({
        ...base,
        ctsibInterpretation: true,
        abrInterpretation: true,
      }),
    ).toEqual(['ctsibResult', 'abrResult']);
    expect(
      missingRequired({
        ...base,
        tympInterpretation: true,
        tympResult: 'normal',
      }),
    ).toEqual([]);
  });
});
