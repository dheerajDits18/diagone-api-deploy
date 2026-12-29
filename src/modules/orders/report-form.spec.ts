import { describe, expect, it } from 'vitest';
import type { OrderEntity } from '../../database/entities';
import {
  EMPTY_DIAGNOSIS,
  mergeFindings,
  missingFields,
  pickForm,
  refusalMessage,
  signedReport,
  testsWithoutFinding,
} from './report-form';

const test = (id: string, status = 'performed', resultRequired = true) => ({
  id,
  status,
  test: { code: id },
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
  });

  const open = (o: OrderEntity, ...findings: ReturnType<typeof finding>[]) =>
    testsWithoutFinding(o, EMPTY_DIAGNOSIS, findings).map((t) => t.id);

  it('asks for a finding for every performed test, and a choice where the company requires one', () => {
    // a: the choice may be left out. b: it may not. c: declined.
    expect(open(order(), finding('a'), finding('b'))).toEqual(['a', 'b']);
    expect(open(order())).toEqual(['a', 'b']);
    const written = [finding('a', null, 'Text'), finding('b', null, 'Text')];
    expect(open(order(), ...written)).toEqual(['b']);
    const chosen = [finding('a', 'normal'), finding('b', 'abnormal')];
    expect(open(order(), ...chosen)).toEqual([]);
    expect(
      open(order(), finding('a', null, ' \n '), finding('b', 'normal')),
    ).toEqual(['a']);
  });

  describe('on the fixed form', () => {
    const coded = (code: string, status = 'performed') => ({
      ...test(code, status),
      test: { code },
    });
    const fixed = (...tests: object[]) =>
      order({ reportFormat: 'fixed', tests });

    it('reads the finding of a test from its field, when it has one', () => {
      const fields = {
        CTSIB: 'ctsibResult',
        Tymp: 'tympResult',
        ABR: 'abrResult',
        oVEMP: 'ovempResult',
        ECochG: 'ecochgImpression',
      };
      for (const [code, field] of Object.entries(fields)) {
        const o = fixed(coded(code));
        expect(open(o), code).toEqual([code]);
        const form = { ...EMPTY_DIAGNOSIS, [field]: 'normal' };
        expect(testsWithoutFinding(o, form, []), code).toEqual([]);
        expect(mergeFindings(o, [], []), code).toEqual([]);
        expect(mergeFindings(o, [], [finding(code)]), code).toBeNull();
      }
    });

    it('gives every other test an entry of its own. A tick is not a finding', () => {
      for (const code of ['Calorics', 'cVEMP', 'AHR', 'OAE']) {
        const o = fixed(coded(code), coded('x', 'skipped'));
        expect(mergeFindings(o, [], []), code).toEqual([finding(code)]);
        const ticked = { ...EMPTY_DIAGNOSIS, oaeInterpretation: true };
        expect(testsWithoutFinding(o, ticked, []), code).toHaveLength(1);
        expect(open(o, finding(code, 'normal')), code).toEqual([]);
      }
    });

    it('names a performed test once, not its field as well', () => {
      const form = { ...EMPTY_DIAGNOSIS, ctsibInterpretation: true };
      expect(missingFields(fixed(coded('CTSIB')), form)).not.toContain(
        'ctsibResult',
      );
      expect(missingFields(fixed(coded('OAE')), form)).toContain('ctsibResult');
    });
  });

  it('names every test in the refusal', () => {
    expect(refusalMessage(['Calorics'], false)).toBe(
      'Add a finding for Calorics before signing.',
    );
    expect(refusalMessage(['A', 'B', 'C'], true)).toBe(
      'Add a finding for A, B and C before signing. Complete the other required fields too.',
    );
    expect(refusalMessage([], true)).toContain('required fields');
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
    // The fixed form also signs the findings of the tests it has no field for.
    expect(JSON.parse(signed({}, 'normal', 'fixed'))).toEqual({
      form: EMPTY_DIAGNOSIS,
      version: 1,
      findings: [finding('a', 'normal')],
    });
    const o = order({ reportFormat: 'fixed' });
    expect(signedReport(o, 1, EMPTY_DIAGNOSIS, [])).toEqual({
      form: EMPTY_DIAGNOSIS,
      version: 1,
    });
  });
});
