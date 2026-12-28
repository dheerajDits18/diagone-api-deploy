import { seedId as S } from '../src/common/utils/ids';
import type { TestProfile } from '../src/contracts/domain';
import { PatientEntity, SignatureEntity } from '../src/database/entities';
import { ok, Visits, type ApiOrder, type Who } from './visit';

const limits = (low: number, high: number) => [
  { fromAge: 0, toAge: 59, low, high, note: 'Clinic study' },
  { fromAge: 60, toAge: null, low: 0, high, note: '' },
];
const profile = (low: number, high: number): TestProfile => ({
  questions: [
    { id: 'pain', prompt: 'Neck pain?', type: 'yes_no', required: true },
    {
      id: 'where',
      prompt: 'Which side?',
      type: 'single_choice',
      options: ['Left', 'Right'],
      required: true,
      showIf: { questionId: 'pain', value: 'yes' },
    },
  ],
  values: [
    {
      id: 'gain',
      label: 'Gain',
      unit: '',
      sides: 'left_right',
      required: true,
      limits: limits(low, high),
    },
    {
      id: 'noise',
      label: 'Noise',
      unit: 'dB',
      sides: 'single',
      required: false,
      limits: [],
    },
  ],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: { heading: 'VHIT', text: '', phrases: [], resultRequired: true },
});

describe('What the technician records for a test (e2e, TB5, TB6)', () => {
  let v: Visits;
  const recordOf = (o: ApiOrder) => v.testOf(o).record!;
  const gain = (left: number, right: number) => [
    { valueId: 'gain', side: 'left', value: left },
    { valueId: 'gain', side: 'right', value: right },
  ];
  const noPain = [{ questionId: 'pain', value: 'no' }];

  beforeAll(async () => {
    v = await Visits.open(profile(0.8, 1.2));
  });
  afterAll(async () => {
    await v?.app.close();
  });

  it('from the visit to the signed report', async () => {
    const o = await v.visit();
    expect(recordOf(o)).toMatchObject({ answers: [], values: [] });
    // The technician is not sent the limits before entering a number.
    expect(JSON.stringify(recordOf(o).valueFields)).not.toContain('limits');
    ok(await v.outcome(o, S('cal'), { status: 'performed' }));

    // Saved unfinished, but not submitted unfinished.
    ok(
      await v.outcome(o, v.test.id, {
        status: 'performed',
        answers: [{ questionId: 'pain', value: 'yes' }],
        values: gain(1, 1),
      }),
    );
    ok(await v.upload(o, S('cal')));
    ok(await v.upload(o, v.test.id));
    ok(await v.sign(o));
    const left = async () => {
      const r = await v.submit(o);
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.message).toContain('Head Impulse');
      expect(r.body.error.details.orderTestIds).toEqual([v.testOf(o).id]);
    };
    await left();
    ok(
      await v.outcome(o, v.test.id, {
        status: 'performed',
        answers: noPain,
        values: gain(1, 1).slice(0, 1),
      }),
    );
    await left();

    // Far outside the limits: stored as entered beside the limits for the age, with no verdict.
    const saved = ok(
      await v.outcome(o, v.test.id, {
        status: 'performed',
        answers: noPain,
        values: gain(-500, 0),
      }),
    );
    const limit = limits(0.8, 1.2)[0];
    const values = [
      { valueId: 'gain', side: 'left', value: -500, limit },
      { valueId: 'gain', side: 'right', value: 0, limit },
    ];
    expect(recordOf(saved)).toMatchObject({ answers: noPain, values });
    expect(Object.keys(recordOf(saved).values[0]).sort()).toEqual(
      ['limit', 'side', 'value', 'valueId'].sort(),
    );

    // New limits are for new orders.
    await v.publish(profile(5, 9));
    ok(await v.sign(o));
    const done = ok(await v.submit(o));
    expect(recordOf(done).values).toEqual(values);
    expect(done.report).toBeUndefined();

    // The doctor sees them at once. Clinic staff see them once the report is signed (A6).
    expect(recordOf(await v.get(o, 'doctor')).values).toEqual(values);
    expect((await v.get(o, 'clinic')).tests.every((t) => !t.record)).toBe(true);
    const list = ok<ApiOrder[]>(await v.as('doctor').get('/orders?limit=100'));
    expect(list.every((x) => x.tests.every((t) => !t.record))).toBe(true);
    const findings = done.tests.map((t) => ({
      orderTestId: t.id,
      result: 'normal',
      impression: '',
    }));
    ok(await v.finalize(o, { findings }));
    expect(recordOf(await v.get(o, 'clinic')).values).toEqual(values);
    expect(
      (await v.outcome(o, v.test.id, { status: 'performed' })).status,
    ).toBe(409);
  });

  it('a declined test needs no answers or values, and keeps none', async () => {
    const o = await v.visit();
    ok(
      await v.outcome(o, v.test.id, {
        status: 'performed',
        answers: noPain,
        values: gain(1, 1),
      }),
    );
    const declined = ok(
      await v.outcome(o, v.test.id, {
        status: 'declined',
        declination: {
          reason: 'Patient refused',
          explanation: 'Dizzy',
          signature: v.signatures()[0],
        },
      }),
    );
    expect(recordOf(declined)).toMatchObject({ answers: [], values: [] });
    ok(await v.outcome(o, S('cal'), { status: 'performed' }));
    ok(await v.upload(o, S('cal')));
    ok(await v.sign(o));
    ok(await v.submit(o));
  });

  it('refuses anything that is not a question or value of this test', async () => {
    const o = await v.visit();
    const refused = async (body: object, testId = v.test.id) => {
      const r = await v.outcome(o, testId, { status: 'performed', ...body });
      expect(r.status, JSON.stringify(r.body)).toBe(400);
    };
    await refused({ answers: [{ questionId: 'q1', value: 'yes' }] });
    await refused({ answers: [{ questionId: 'pain', value: 'maybe' }] });
    await refused({ answers: [...noPain, ...noPain] });
    await refused({ values: [{ valueId: 'x', side: null, value: 1 }] });
    await refused({ values: [{ valueId: 'gain', side: null, value: 1 }] });
    await refused({ values: [{ valueId: 'gain', value: 1 }] });
    await refused({ values: [{ valueId: 'gain', side: 'left', value: '1' }] });
    await refused({ values: [{ valueId: 'gain', side: 'left', value: 1e12 }] });
    await refused({ values: [...gain(1, 1), ...gain(1, 1)] });
    // Calorics has none of its own.
    await refused({ values: gain(1, 1) }, S('cal'));
    expect(recordOf(await v.get(o, 'tech'))).toMatchObject({
      answers: [],
      values: [],
    });
  });

  it('is refused to others', async () => {
    const o = await v.visit();
    const body = { status: 'performed', values: gain(1, 1) };
    const status = async (who: Who) =>
      (await v.outcome(o, v.test.id, body, who)).status;
    expect(await status('clinic')).toBe(403);
    expect(await status('doctor')).toBe(403);
    expect(await status('otherCompany')).toBe(404);
    expect([403, 404]).toContain(await status('otherTech'));
  });

  it('a change after signing needs new signatures; saving the same again does not', async () => {
    const o = await v.visit();
    const same = { status: 'performed', answers: noPain, values: gain(1, 1) };
    ok(await v.outcome(o, v.test.id, same));
    ok(await v.outcome(o, S('cal'), { status: 'performed' }));
    ok(await v.upload(o, S('cal')));
    ok(await v.upload(o, v.test.id));
    ok(await v.sign(o));
    const hash = async () =>
      (
        await v.ds
          .getRepository(SignatureEntity)
          .findOneByOrFail({ orderId: o.id, purpose: 'testing_information' })
      ).contentHash;
    const first = await hash();
    expect(
      ok(await v.outcome(o, v.test.id, same)).testingSignatures,
    ).toHaveLength(2);

    const changed = ok(
      await v.outcome(o, v.test.id, { ...same, values: gain(1, 1.1) }),
    );
    expect(changed.testingSignatures).toBeUndefined();
    const r = await v.submit(o);
    expect(r.body.error.code).toBe('SIGNATURES_MISSING');
    ok(await v.sign(o));
    expect(await hash()).not.toBe(first);
    ok(await v.submit(o));
  });

  it('uses the age on the day of the visit, also after the date of birth is corrected', async () => {
    const o = await v.visit();
    const patients = v.ds.getRepository(PatientEntity);
    const { dob } = await patients.findOneByOrFail({ id: S('p_reyes') });
    const [year, ...day] = o.appointment!.date.split('-');
    const born = (age: number) =>
      patients.update(S('p_reyes'), {
        dob: [Number(year) - age, ...day].join('-'),
      });
    const save = async () =>
      recordOf(
        ok(
          await v.outcome(o, v.test.id, {
            status: 'performed',
            answers: noPain,
            values: gain(1, 1),
          }),
        ),
      ).values[0].limit?.fromAge;
    // The visit is on the 60th birthday.
    await born(60);
    expect(await save()).toBe(60);
    await born(59);
    expect(await save()).toBe(0);

    ok(await v.outcome(o, S('cal'), { status: 'performed' }));
    ok(await v.upload(o, S('cal')));
    ok(await v.upload(o, v.test.id));
    ok(await v.sign(o));
    await born(75);
    expect(recordOf(ok(await v.submit(o))).values[0].limit?.fromAge).toBe(60);
    await patients.update(S('p_reyes'), { dob });
  });
});
