import { describe, expect, it } from 'vitest';
import type { OrderEntity } from '../../database/entities';
import {
  EMPTY_DIAGNOSIS,
  mergeFindings,
  missingFields,
  missingResults,
  pickForm,
  signedReport,
} from './report-form';

const test = (id: string, status = 'performed', resultRequired = true) => ({
  id,
  status,
  position: id.charCodeAt(0),
  testVersion: { profile: { report: { resultRequired } } },
});
const order = (over: object = {}) =>
  ({
    reportFormat: 'by_test',
    cstSection: true,
    tests: [test('b'), test('c', 'declined'), test('a', 'performed', false)],
    ...over,
  }) as unknown as OrderEntity;
const finding = (
  orderTestId: string,
  result: 'normal' | 'abnormal' | null = null,
  impression = '',
) => ({ orderTestId, result, impression });

describe('the per-test report form', () => {
  it('leaves out the fields that are not on the form', () => {
    const given = { cstResult: 'normal', ctsibResult: 'normal' };
    const pick = (over: object) =>
      pickForm(order(over), given, EMPTY_DIAGNOSIS);
    expect(pick({})).toMatchObject({ cstResult: 'normal', ctsibResult: '' });
    expect(pick({ cstSection: false }).cstResult).toBe('');
    expect(pick({ reportFormat: 'fixed' }).ctsibResult).toBe('normal');
  });

  it('asks for a CST result only when the order has the section', () => {
    const missing = (over: object) =>
      missingFields(order(over), EMPTY_DIAGNOSIS);
    expect(missing({})).toEqual([
      'medicalHistory',
      'cstResult',
      'recommendation',
    ]);
    expect(missing({ cstSection: false })).toEqual([
      'medicalHistory',
      'recommendation',
    ]);
  });

  it('has one finding for each performed test, in the order of the tests', () => {
    expect(mergeFindings(order(), [], [])).toEqual([
      finding('a'),
      finding('b'),
    ]);
    const saved = [finding('a', 'normal', 'Old'), finding('b', 'normal')];
    expect(mergeFindings(order(), saved, [finding('a', null, 'New')])).toEqual([
      finding('a', null, 'New'),
      finding('b', 'normal'),
    ]);
  });

  it('refuses a finding for another test, a declined one, or one given twice', () => {
    expect(mergeFindings(order(), [], [finding('x')])).toBeNull();
    expect(mergeFindings(order(), [], [finding('c')])).toBeNull();
    expect(mergeFindings(order(), [], [finding('a'), finding('a')])).toBeNull();
    const fixed = order({ reportFormat: 'fixed' });
    expect(mergeFindings(fixed, [], [finding('a')])).toBeNull();
    expect(mergeFindings(fixed, [], [])).toEqual([]);
  });

  it('asks for a result only where the company requires one', () => {
    expect(missingResults(order(), [finding('a'), finding('b')])).toEqual([
      'b',
    ]);
    expect(
      missingResults(order(), [finding('a'), finding('b', 'abnormal')]),
    ).toEqual([]);
  });

  it('the signature covers values, limits, test versions, findings and corrections', () => {
    const limit = { fromAge: 0, toAge: null, low: 1, high: 2, note: '' };
    const value = { valueId: 'v', side: null, value: 1, limit };
    const signed = (
      { versionId = 'v1', values = [value], corrections = [] as object[] } = {},
      result: 'normal' | 'abnormal' = 'normal',
      reportFormat = 'by_test',
    ) => {
      const t = { ...test('a'), testVersionId: versionId, answers: [] };
      const o = order({
        reportFormat,
        corrections,
        tests: [{ ...t, measuredValues: values }],
      });
      return JSON.stringify(
        signedReport(o, 1, EMPTY_DIAGNOSIS, [finding('a', result)]),
      );
    };
    const all = [
      signed(),
      signed({ versionId: 'v2' }),
      signed({ values: [{ ...value, value: 2 }] }),
      signed({ values: [{ ...value, limit: { ...limit, high: 3 } }] }),
      signed({ corrections: [{ id: 'c' }] }),
      signed({}, 'abnormal'),
    ];
    expect(new Set(all).size).toBe(all.length);
    // The fixed form signs what it always did.
    expect(JSON.parse(signed({}, 'normal', 'fixed'))).toEqual({
      form: EMPTY_DIAGNOSIS,
      version: 1,
    });
  });
});
