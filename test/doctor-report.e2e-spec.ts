import { newId, seedId as S } from '../src/common/utils/ids';
import { reportParts } from '../src/common/utils/report-parts';
import type { TestFinding, TestProfile } from '../src/contracts/domain';
import {
  AuditEventEntity,
  CompanyEntity,
  OrderEntity,
  ResultFileEntity,
  RolePermissionEntity,
  StoredFileEntity,
  TaskEntity,
  UserEntity,
} from '../src/database/entities';
import { reportImageKey } from '../src/modules/orders/services/report-images';
import { ok, Visits, type ApiOrder, type Who } from './visit';

const limit = { fromAge: 0, toAge: null, low: 0.8, high: 1.2, note: '' };
const PROFILE: TestProfile = {
  questions: [
    { id: 'pain', prompt: 'Neck pain?', type: 'yes_no', required: true },
  ],
  values: [
    {
      id: 'gain',
      label: 'Gain',
      unit: '',
      sides: 'single',
      required: true,
      limits: [limit],
    },
  ],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: {
    heading: 'Head impulse findings',
    text: 'Tested in six canals.',
    phrases: ['Gain reduced on the left.'],
    resultRequired: true,
  },
};
const recorded = (value: number, notes = '') => ({
  status: 'performed',
  notes,
  answers: [{ questionId: 'pain', value: 'no' }],
  values: [{ valueId: 'gain', side: null, value }],
});

describe("The doctor's report and Send back (e2e, TB5, TB6)", () => {
  let v: Visits;
  const cal = S('cal');
  const finding = (
    o: ApiOrder,
    testId: string,
    result: TestFinding['result'],
    impression = '',
  ) => ({ orderTestId: v.testOf(o, testId).id, result, impression });
  const both = (o: ApiOrder, result: TestFinding['result'] = 'normal') => [
    finding(o, v.test.id, result),
    finding(o, cal, result),
  ];
  const found = (o: ApiOrder, testId: string) =>
    o.report!.findings!.find((f) => f.orderTestId === v.testOf(o, testId).id);
  const save = (o: ApiOrder, body: object) =>
    v.as('doctor').put(`/orders/${o.id}/report`).send(body);
  const sendBack = (o: ApiOrder, body: object, who: Who = 'doctor') =>
    v.as(who).post(`/orders/${o.id}/report/send-back`).send(body);
  const correct = (o: ApiOrder, testId = v.test.id) => ({
    orderTestIds: [v.testOf(o, testId).id],
    reason: 'Left and right look swapped',
  });
  const refused = async (
    r: ReturnType<typeof save>,
    status: number,
    text = '',
  ) => {
    const res = await r;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    expect(res.body.message).toContain(text);
    return res.body.error.details;
  };

  /** An order whose results wait for the doctor. The own test was measured far outside its limits. */
  const submitted = async (order?: ApiOrder): Promise<ApiOrder> => {
    const o = await v.visit(order);
    ok(await v.outcome(o, v.test.id, recorded(-500, 'First try')));
    ok(await v.outcome(o, cal, { status: 'performed' }));
    ok(await v.upload(o, v.test.id, 'first.pdf'));
    ok(await v.upload(o, cal));
    ok(await v.sign(o));
    ok(await v.submit(o));
    return v.get(o, 'doctor');
  };
  /** An order placed before the per-test form. */
  const older = async (testIds?: string[]) => {
    const o = await v.order(testIds);
    await v.ds
      .getRepository(OrderEntity)
      .update(o.id, { reportFormat: 'fixed' });
    return o;
  };

  beforeAll(async () => {
    v = await Visits.open(PROFILE);
  });
  afterAll(async () => {
    await v?.app.close();
  });

  describe('one finding for each test', () => {
    it('stays empty until the doctor chooses, and is needed to sign', async () => {
      const o = await submitted();
      expect(o.reportForm).toEqual({ format: 'by_test', cstSection: true });
      expect(v.testOf(o).record!.wording).toEqual(PROFILE.report);
      // A value far outside the limits changes nothing by itself (TB6).
      expect(o.report!.findings).toEqual([]);
      expect(await refused(v.finalize(o, {}), 400)).toEqual({
        fields: [],
        orderTestIds: expect.arrayContaining(o.tests.map((t) => t.id)),
      });

      const first = ok(
        await save(o, {
          findings: [finding(o, v.test.id, 'abnormal', 'Reduced gain')],
          ctsibResult: 'normal',
        }),
      );
      expect(found(first, v.test.id)?.result).toBe('abnormal');
      expect(found(first, cal)?.result).toBeNull();
      expect(first.report!.ctsibResult).toBe('');
      const second = ok(
        await save(o, { findings: [finding(o, cal, 'normal')] }),
      );
      expect(found(second, v.test.id)?.impression).toBe('Reduced gain');
      for (const who of ['clinic', 'tech', 'ops'] as const)
        expect((await v.get(o, who)).report).toBeUndefined();

      const signed = ok(await v.finalize(o, {}));
      expect(signed.report!.findings).toHaveLength(2);
      const text = await v.reportText(signed);
      for (const needle of [
        'HEAD IMPULSE',
        'Head impulse findings',
        'Tested in six canals.',
        '-500',
        '0.8 to 1.2',
        'Neck pain?',
        'first.pdf',
        'Reduced gain',
      ])
        expect(text, needle).toContain(needle);
      expect(text).not.toContain('Gain reduced on the left.');
      expect(text).toContain('CST result');
      expect(text).not.toContain('CTSIB');
      await refused(save(o, { findings: both(o) }), 409);
      await refused(sendBack(o, correct(o)), 409);
    });

    it("refuses another order's test, a wrong result and a test given twice", async () => {
      const o = await submitted();
      const other = await v.order();
      const bad = (findings: object[]) => refused(save(o, { findings }), 400);
      await bad([finding(other, cal, 'normal')]);
      await bad([finding(o, cal, 'normal'), finding(o, cal, 'abnormal')]);
      await bad([{ ...finding(o, cal, null), result: 'maybe' }]);
      await bad([{ orderTestId: 'x', result: null, impression: '' }]);
      expect((await v.get(o, 'doctor')).report!.findings).toEqual([]);
    });

    it('a signed report stays the same file after the test and the company change', async () => {
      const o = await submitted();
      const signed = ok(await v.finalize(o, { findings: both(o) }));
      const before = await v.reportFile(signed);
      const { report } = PROFILE;
      await v.publish({ ...PROFILE, report: { ...report, text: 'New text.' } });
      await v.ds
        .getRepository(CompanyEntity)
        .update(S('co_default'), { phone: '(512) 555-0199' });
      const later = await v.get(o, 'clinic');
      expect((await v.reportFile(later)).equals(before)).toBe(true);
      expect(v.testOf(later).record!.wording.text).toBe(report.text);
      await v.publish(PROFILE);
    });

    it("prints the order's own layout, and drops an impression it leaves out", async () => {
      const { report } = PROFILE;
      const arranged = reportParts(report)
        .reverse()
        .map((p) => ({ ...p, isOn: p.kind !== 'impression' }));
      const method = {
        id: 'm',
        kind: 'text' as const,
        title: 'Method',
        text: 'Goggles were used.',
        isOn: true,
      };
      const imageId = newId();
      const data = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64',
      );
      const key = reportImageKey(S('co_default'), imageId);
      await v.ds
        .getRepository(StoredFileEntity)
        .insert({ key, data, sizeBytes: data.length });
      const html = {
        ...method,
        id: 'h',
        kind: 'html' as const,
        text: `<p>See <b>chart</b></p><img src="image:${imageId}">`,
      };
      await v.publish({
        ...PROFILE,
        report: { ...report, parts: [...arranged, method, html] },
      });
      const o = await submitted();
      await v.publish(PROFILE);
      const later = await submitted();
      const given = (x: ApiOrder) => ({
        findings: [
          finding(x, v.test.id, 'abnormal', 'Not printed'),
          finding(x, cal, 'normal'),
        ],
      });
      const signed = ok(await v.finalize(o, given(o)));
      expect(found(signed, v.test.id)?.impression).toBe('');
      const text = await v.reportText(signed);
      expect(text).toContain('Goggles were used.');
      expect(text).toContain('chart');
      expect(text).not.toContain('Image not available');
      expect(text).not.toContain('Not printed');
      // The layout was turned round, so the result comes before the values.
      expect(text.indexOf('Abnormal')).toBeLessThan(text.indexOf('0.8 to 1.2'));

      const standard = ok(await v.finalize(later, given(later)));
      const usual = await v.reportText(standard);
      expect(usual).toContain('Not printed');
      expect(usual).not.toContain('Goggles were used.');
    });

    it('a declined test needs no result, and takes none', async () => {
      const o = await v.visit();
      ok(await v.outcome(o, v.test.id, recorded(1)));
      ok(
        await v.outcome(o, cal, {
          status: 'declined',
          declination: {
            reason: 'Patient refused',
            explanation: 'Dizzy',
            signature: v.signatures()[0],
          },
        }),
      );
      ok(await v.upload(o));
      ok(await v.sign(o));
      ok(await v.submit(o));
      await refused(save(o, { findings: [finding(o, cal, 'normal')] }), 400);
      await refused(sendBack(o, correct(o, cal)), 400, 'performed');
      ok(
        await v.finalize(o, { findings: [finding(o, v.test.id, 'abnormal')] }),
      );
    });

    it('without the CST section it is not asked for and not printed', async () => {
      const companies = v.ds.getRepository(CompanyEntity);
      const id = S('co_default');
      await companies.update(id, { cstSection: false });
      const o = await submitted();
      await companies.update(id, { cstSection: true });
      expect(o.reportForm?.cstSection).toBe(false);
      const signed = ok(
        await v.finalize(o, { cstResult: '', findings: both(o) }),
      );
      expect(await v.reportText(signed)).not.toContain('CST result');
    });
  });

  describe('the report opens with the Answer and the Next step (P9)', () => {
    const LONG = 'x'.repeat(412);
    /** Refused with the line named, and nothing is signed. */
    const refusedLines = async (o: ApiOrder, findings: object[]) => {
      const lines = async (body: object, message: string, fields: string[]) =>
        expect(
          await refused(v.finalize(o, { findings, ...body }), 400, message),
        ).toEqual({ fields });
      await lines({ answer: '' }, 'Write the Answer before', ['answer']);
      await lines({ recommendation: '  ' }, 'Write the Next step before', [
        'recommendation',
      ]);
      await lines(
        { answer: '', recommendation: '' },
        'Write the Answer and the Next step before signing.',
        ['answer', 'recommendation'],
      );
      await lines(
        { recommendation: LONG },
        'Shorten the Next step to 300 characters before signing. It has 412.',
        ['recommendation'],
      );
      const after = await v.get(o, 'doctor');
      expect(after.report!.finalizedAt).toBeUndefined();
      expect(after.documents.some((d) => d.kind === 'final_report')).toBe(
        false,
      );
    };
    const opensWithLines = async (o: ApiOrder) => {
      const text = (await v.reportText(o)).replace(/\s+/g, ' ');
      const at = [
        `Order ${o.orderNumber}`,
        'Answer: Left vestibular loss.',
        'Next step: Rest',
        'PATIENT AND VISIT',
      ].map((needle) => text.indexOf(needle));
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(text).not.toContain('Recommendation');
    };

    it('needs both to sign, on the per-test form', async () => {
      const o = await submitted();
      await refusedLines(o, both(o));
      await opensWithLines(ok(await v.finalize(o, { findings: both(o) })));
    });

    it('needs both to sign, on the form of an order placed earlier', async () => {
      const o = await submitted(await older());
      await refusedLines(o, both(o));
      await opensWithLines(ok(await v.finalize(o, { findings: both(o) })));
    });

    it('a draft saves with them empty or too long, whole, and only the signer sees it', async () => {
      const o = await submitted();
      const empty = ok(await save(o, { answer: '', recommendation: '' }));
      expect(empty.report).toMatchObject({ answer: '', recommendation: '' });
      const long = ok(await save(o, { recommendation: LONG }));
      expect(long.report!.recommendation).toBe(LONG);
      for (const who of ['clinic', 'tech', 'ops'] as const)
        expect((await v.get(o, who)).report).toBeUndefined();
      // Never filled in from the results.
      expect(long.report!.answer).toBe('');
    });

    it('a report signed before them opens as it was, with the same file', async () => {
      const o = await submitted();
      const signed = ok(await v.finalize(o, { findings: both(o) }));
      const before = await v.reportFile(signed);
      await v.ds.query(
        `UPDATE report SET form = form - 'answer' WHERE order_id = $1`,
        [o.id],
      );
      const later = await v.get(o, 'clinic');
      expect(later.report!.finalizedAt).toBe(signed.report!.finalizedAt);
      expect(later.report!.answer).toBeUndefined();
      expect((await v.reportFile(later)).equals(before)).toBe(true);
      await refused(save(o, { answer: 'Added later' }), 409);
    });
  });

  describe('every performed test needs a finding before signing', () => {
    const optional = {
      ...PROFILE,
      report: { ...PROFILE.report, resultRequired: false },
    };
    /** An order whose company test may be signed without choosing normal or abnormal. */
    const unticked = async (profile: TestProfile = optional) => {
      await v.publish(profile);
      const o = await submitted();
      await v.publish(PROFILE);
      return o;
    };

    it('names the test without one, and signs once it is filled in', async () => {
      const o = await submitted();
      const filled = [finding(o, v.test.id, 'normal')];
      expect(
        await refused(
          v.finalize(o, { findings: filled }),
          400,
          'Add a finding for Calorics before signing.',
        ),
      ).toEqual({ fields: [], orderTestIds: [v.testOf(o, cal).id] });
      await refused(
        v.finalize(o, { medicalHistory: '' }),
        400,
        'Add a finding for Head Impulse and Calorics before signing. Complete',
      );
      // Writing is not enough where a choice is required.
      const written = finding(o, cal, null, 'Looks fine');
      await refused(
        v.finalize(o, { findings: [...filled, written] }),
        400,
        'Calorics',
      );
      // A draft with an empty finding still saves.
      ok(await save(o, { findings: [...filled, finding(o, cal, null)] }));
      ok(await v.finalize(o, { findings: [finding(o, cal, 'abnormal')] }));
    });

    it('without a required choice, a written impression will do but nothing will not', async () => {
      const o = await unticked();
      const cals = finding(o, cal, 'normal');
      const name = 'Add a finding for Head Impulse before signing.';
      // The report's own fixed wording is not a finding.
      expect(v.testOf(o).record!.wording.text).toBe('Tested in six canals.');
      await refused(v.finalize(o, { findings: [cals] }), 400, name);
      const blank = finding(o, v.test.id, null, '  ');
      await refused(v.finalize(o, { findings: [cals, blank] }), 400, name);
      const written = finding(o, v.test.id, null, 'Reduced gain');
      const signed = ok(await v.finalize(o, { findings: [cals, written] }));
      expect(await v.reportText(signed)).toContain('Reduced gain');
    });

    it('needs the choice when the report leaves the impression out', async () => {
      const parts = reportParts(PROFILE.report).map((p) => ({
        ...p,
        isOn: p.kind !== 'impression',
      }));
      const o = await unticked({
        ...optional,
        report: { ...optional.report, parts },
      });
      const given = (result: TestFinding['result']) => ({
        findings: [
          finding(o, cal, 'normal'),
          finding(o, v.test.id, result, 'Never printed'),
        ],
      });
      await refused(v.finalize(o, given(null)), 400, 'Head Impulse');
      ok(await v.finalize(o, given('normal')));
    });

    it('a test that was not performed needs a reason, not a finding', async () => {
      const o = await v.visit();
      ok(await v.outcome(o, v.test.id, recorded(1)));
      await refused(v.outcome(o, cal, { status: 'skipped' }), 400, 'reason');
      ok(
        await v.outcome(o, cal, {
          status: 'declined',
          declination: {
            reason: 'Patient refused',
            explanation: 'Dizzy',
            signature: v.signatures()[0],
          },
        }),
      );
      // Skipping a declined test keeps the reason and the patient's signature.
      const skipped = ok(await v.outcome(o, cal, { status: 'skipped' }));
      expect(v.testOf(skipped, cal)).toMatchObject({
        status: 'skipped',
        declination: { reason: 'Patient refused', explanation: 'Dizzy' },
      });
      ok(await v.upload(o));
      ok(await v.sign(o));
      ok(await v.submit(o));
      await refused(v.finalize(o, {}), 400, 'for Head Impulse before');
      const signed = ok(
        await v.finalize(o, { findings: [finding(o, v.test.id, 'normal')] }),
      );
      expect(await v.reportText(signed)).toContain('Patient refused. Dizzy');
    });
  });

  describe('orders placed before the per-test form', () => {
    /** An old order with every one of these tests performed, except the skipped one. */
    const performedOld = async (ids: string[], skipped?: string) => {
      // The seeded clinic does not offer every standard test.
      for (const id of ids.filter((x) => x !== cal))
        ok(
          await v
            .as('owner')
            .put(`/company/tests/${id}/availability`)
            .send({
              clinics: [{ practiceId: S('pr_lakeside'), price: 10000 }],
              technicianIds: [S('t_jordan')],
            }),
        );
      const o = await v.visit(await older(ids));
      for (const id of ids) {
        ok(
          await v.outcome(
            o,
            id,
            id === skipped
              ? {
                  status: 'skipped',
                  declination: {
                    reason: 'Patient refused',
                    explanation: 'Dizzy',
                    signature: v.signatures()[0],
                  },
                }
              : { status: 'performed' },
          ),
        );
        if (id !== skipped) ok(await v.upload(o, id));
      }
      ok(await v.sign(o));
      ok(await v.submit(o));
      return v.get(o, 'doctor');
    };

    it('need a finding for each performed test, in its field or its own entry', async () => {
      const [tymp, oae] = [S('tymp'), S('oae')];
      const o = await performedOld([cal, tymp, oae]);
      expect(o.reportForm?.format).toBe('fixed');
      const cals = finding(o, cal, 'abnormal', 'Weak on the left');
      // Tympanometry has a field, so it takes no entry; an OAE tick is not a finding.
      await refused(save(o, { findings: [finding(o, tymp, 'normal')] }), 400);
      expect(
        await refused(
          v.finalize(o, { oaeInterpretation: true, findings: [cals] }),
          400,
          'Add a finding for Tympanometry & Reflexes and Otoacoustic Emissions before signing.',
        ),
      ).toEqual({
        fields: [],
        orderTestIds: expect.arrayContaining([
          v.testOf(o, tymp).id,
          v.testOf(o, oae).id,
        ]),
      });
      const draft = ok(
        await save(o, { findings: [cals, finding(o, oae, null)] }),
      );
      expect(found(draft, cal)?.impression).toBe('Weak on the left');
      const signed = ok(
        await v.finalize(o, {
          tympInterpretation: true,
          tympResult: 'normal',
          findings: [finding(o, oae, 'normal')],
        }),
      );
      const text = await v.reportText(signed);
      for (const needle of ['Calorics result', 'Weak on the left'])
        expect(text, needle).toContain(needle);
    });

    it('show why a skipped test was not performed, and sign without it', async () => {
      const oae = S('oae');
      const o = await performedOld([cal, oae], oae);
      const signed = ok(
        await v.finalize(o, { findings: [finding(o, cal, 'normal')] }),
      );
      expect(await v.reportText(signed)).toContain(
        'Skipped: Patient refused (Dizzy)',
      );
    });

    it('keep the fixed form and have no Send back', async () => {
      const o = await submitted(await older());
      expect(o.reportForm?.format).toBe('fixed');
      await refused(sendBack(o, correct(o)), 409, 'earlier report form');
      const findings = both(o);
      const missing = await refused(
        v.finalize(o, { ctsibInterpretation: true, findings }),
        400,
      );
      expect(missing).toEqual({ fields: ['ctsibResult'] });
      const signed = ok(
        await v.finalize(o, { ctsibResult: 'abnormal', findings }),
      );
      expect(signed.report!.ctsibResult).toBe('abnormal');
      const text = await v.reportText(signed);
      expect(text).toContain('CTSIB result');
      expect(text).toContain('Electrocochleography');
      expect(text).not.toContain('HEAD IMPULSE');
    });

    it("move to the per-test form when a company's own test is added", async () => {
      const o = await older([cal]);
      const edit = async (...testIds: string[]) =>
        ok(await v.as('ops').patch(`/orders/${o.id}`).send({ testIds }))
          .reportForm?.format;
      expect(await edit(cal, S('aht'))).toBe('fixed');
      expect(await edit(cal, v.test.id)).toBe('by_test');
    });
  });

  describe('Send back', () => {
    it('is corrected by the technician, signed again, and keeps both numbers', async () => {
      const o = await submitted();
      const due = o.results!.dueDate;
      ok(
        await save(o, {
          findings: [
            finding(o, v.test.id, 'abnormal', 'Check'),
            finding(o, cal, 'normal'),
          ],
        }),
      );
      const back = ok(await sendBack(o, correct(o)));
      expect(back.status).toBe('test_in_progress');
      // Only the result of the test that was sent back is cleared (A7).
      expect(found(back, v.test.id)).toMatchObject({
        result: null,
        impression: 'Check',
      });
      expect(found(back, cal)?.result).toBe('normal');
      await refused(save(o, { recommendation: 'x' }), 409);
      await refused(v.finalize(o, { findings: both(o) }), 409);
      await refused(sendBack(o, correct(o)), 409);

      const seen = await v.get(o, 'tech');
      expect(seen.report).toBeUndefined();
      expect(seen.corrections).toHaveLength(1);
      expect(seen.corrections![0]).toMatchObject({
        reason: 'Left and right look swapped',
        tests: [
          {
            orderTestId: v.testOf(o).id,
            notes: 'First try',
            values: [{ valueId: 'gain', side: null, value: -500, limit }],
            files: ['first.pdf'],
          },
        ],
      });

      // Nothing else can change.
      const stays = 'did not send this test back';
      await refused(
        v.outcome(o, cal, { status: 'performed', notes: 'x' }),
        409,
        stays,
      );
      await refused(v.upload(o, cal), 409, stays);
      const calFile = v.testOf(o, cal).resultFiles[0].id;
      await refused(
        v
          .as('tech')
          .delete(
            `/orders/${o.id}/tests/${v.testOf(o, cal).id}/result-files/${calFile}`,
          ),
        409,
        stays,
      );
      await refused(v.saveHistory(o), 409);
      await refused(v.outcome(o, v.test.id, { status: 'skipped' }), 409);
      await refused(v.as('tech').post(`/orders/${o.id}/skip-undone`), 409);
      await refused(v.as('tech').post(`/orders/${o.id}/start`), 409);

      // The signature from before the correction is not enough, and the patient does not sign again.
      ok(await v.outcome(o, v.test.id, recorded(0.9, 'Second try')));
      const file = v.testOf(o).resultFiles[0];
      ok(
        await v
          .as('tech')
          .delete(
            `/orders/${o.id}/tests/${v.testOf(o).id}/result-files/${file.id}`,
          ),
      );
      await refused(v.submit(o), 409, 'result PDF');
      ok(await v.upload(o, v.test.id, 'second.pdf'));
      await refused(v.submit(o), 409, 'Sign the corrected');
      await refused(v.sign(o), 400, 'role is not allowed');
      ok(await v.sign(o, [v.signatures()[1]]));
      ok(await v.submit(o));

      const again = await v.get(o, 'doctor');
      expect(again.status).toBe('pending_result');
      expect(again.results!.dueDate).toBe(due);
      expect(v.testOf(again).record!.values[0].value).toBe(0.9);
      expect(again.corrections![0].tests[0].values[0].value).toBe(-500);
      const signatures = again.results!.testingInfoSignatures;
      expect(signatures.map((s) => s.signerRole).sort()).toEqual([
        'patient',
        'technician',
        'technician',
      ]);
      // The visit itself is not recorded twice.
      expect(
        again.appointmentHistory!.filter((h) => h.status === 'done'),
      ).toHaveLength(1);
      // The replaced file is still stored.
      expect(
        await v.ds
          .getRepository(ResultFileEntity)
          .countBy({ orderTestId: v.testOf(o).id }),
      ).toBe(1);
      const stored = await v.ds.getRepository(OrderEntity).findOneOrFail({
        where: { id: o.id },
        relations: { corrections: true },
      });
      const key = stored.corrections[0].before[0].files[0].storageKey!;
      expect(await v.ds.getRepository(StoredFileEntity).countBy({ key })).toBe(
        1,
      );

      expect(await refused(v.finalize(o, { findings: [] }), 400)).toMatchObject(
        { orderTestIds: [v.testOf(o).id] },
      );
      // A page opened before the correction still shows the old numbers.
      const stale = { findings: both(o), correctionsSeen: 0 };
      await refused(save(o, stale), 409, 'corrected these results');
      await refused(v.finalize(o, stale), 409, 'corrected these results');
      const signed = ok(
        await v.finalize(o, {
          findings: [finding(o, v.test.id, 'normal')],
          correctionsSeen: 1,
        }),
      );
      expect(signed.report!.findings).toHaveLength(2);
      expect((await v.get(o, 'clinic')).corrections).toBeUndefined();
    });

    it('can happen more than once', async () => {
      const o = await submitted();
      for (const value of [1, 2]) {
        ok(await sendBack(o, correct(o)));
        ok(await v.outcome(o, v.test.id, recorded(value)));
        ok(await v.sign(o, [v.signatures()[1]]));
        ok(await v.submit(o));
      }
      const done = await v.get(o, 'doctor');
      expect(done.corrections!.map((c) => c.tests[0].values[0].value)).toEqual([
        -500, 1,
      ]);
      expect(
        done.documents
          .filter((d) => d.kind === 'testing_information')
          .map((d) => d.version),
      ).toEqual([1, 2, 3]);
      const open = await v.ds
        .getRepository(TaskEntity)
        .findBy({ orderId: o.id, done: false });
      expect(open.map((t) => t.kind)).toEqual(['diagnose']);
    });

    it('needs a reason, and a performed test of this order', async () => {
      const o = await submitted();
      const other = await v.order();
      await refused(sendBack(o, { ...correct(o), reason: '  ' }), 400);
      await refused(sendBack(o, { ...correct(o), orderTestIds: [] }), 400);
      await refused(sendBack(o, correct(other)), 400);
      await refused(sendBack(other, correct(other)), 409);
      expect((await v.get(o, 'doctor')).status).toBe('pending_result');
    });

    it('is for the doctor of the same company only', async () => {
      const o = await submitted();
      for (const who of ['clinic', 'tech', 'ops'] as const)
        await refused(sendBack(o, correct(o), who), 403);
      // No one in the other company can diagnose, so its owner is given that for a moment.
      const users = v.ds.getRepository(UserEntity);
      const permissions = v.ds.getRepository(RolePermissionEntity);
      const { roleId } = await users.findOneByOrFail({
        email: 'owner@northwind-balance.example',
      });
      const given = { roleId, permissionKey: 'report:diagnose' };
      await permissions.insert(given);
      await refused(sendBack(o, correct(o), 'otherOwner'), 404);
      await refused(
        v.as('otherOwner').put(`/orders/${o.id}/report`).send({}),
        404,
      );
      await permissions.delete(given);
    });

    it('keeps the reason and the numbers out of the audit log', async () => {
      const o = await submitted();
      ok(await sendBack(o, correct(o)));
      const events = await v.ds
        .getRepository(AuditEventEntity)
        .findBy({ entityId: o.id });
      // Only the texts: a random request id can contain "-500".
      const log = events.map((e) => `${e.action}: ${e.detail}`).join(' ');
      expect(log).toContain('Results sent back');
      expect(log).not.toContain('swapped');
      expect(log).not.toContain('-500');
    });
  });
});
