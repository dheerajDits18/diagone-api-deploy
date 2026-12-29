import { describe, expect, it } from 'vitest';
import { EMPTY_DIAGNOSIS, missingRequired } from '../report-form';

describe('missingRequired', () => {
  it('asks for history and CST result', () => {
    expect(missingRequired(EMPTY_DIAGNOSIS)).toEqual([
      'medicalHistory',
      'cstResult',
    ]);
  });
  it('asks for a result only for an interpretation that is switched on', () => {
    const base = {
      ...EMPTY_DIAGNOSIS,
      medicalHistory: 'h',
      cstResult: 'normal',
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
