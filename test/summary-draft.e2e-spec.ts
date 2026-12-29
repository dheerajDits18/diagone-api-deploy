import { IsNull } from 'typeorm';
import { seedId as S } from '../src/common/utils/ids';
import type {
  SummaryDraft,
  TestFinding,
  TestProfile,
} from '../src/contracts/domain';
import {
  AuditEventEntity,
  OrderEntity,
  RoleEntity,
  RolePermissionEntity,
} from '../src/database/entities';
import type { SentFinding } from '../src/modules/orders/summary-draft/draft-prompt';
import { SummaryWriter } from '../src/modules/orders/summary-draft/summary-writer';
import { ok, Visits, type ApiOrder, type Who } from './visit';

const PROFILE: TestProfile = {
  questions: [],
  values: [
    {
      id: 'gain',
      label: 'Gain',
      unit: 'ratio',
      sides: 'left_right',
      required: true,
      limits: [
        { fromAge: 0, toAge: null, low: 0.8, high: 1.2, note: 'Adults' },
      ],
    },
  ],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: {
    heading: 'Head impulse findings',
    text: '',
    phrases: [],
    resultRequired: true,
  },
};
const NO_DRAFT = 'No draft could be made. Write the summary yourself.';
const DRAFT = {
  summary: [
    { text: 'Head Impulse was abnormal on the left.', findingIds: ['f1'] },
    { text: 'Calorics suggests neuritis.', findingIds: ['f2'] },
  ],
  recommendation: {
    text: 'Correlate with the patient history.',
    findingIds: ['f1'],
  },
};

/** Stands in for the AI. No test makes a paid call. */
class FakeWriter extends SummaryWriter {
  enabled = true;
  sent: SentFinding[][] = [];
  answer: () => unknown = () => DRAFT;
  async write(findings: SentFinding[]): Promise<unknown> {
    this.sent.push(findings);
    return this.answer();
  }
}

describe('The AI summary draft (e2e, AI1 to AI9)', () => {
  let v: Visits;
  const ai = new FakeWriter();
  const cal = S('cal');

  const finding = (
    o: ApiOrder,
    testId: string,
    result: TestFinding['result'],
    impression = '',
  ) => ({ orderTestId: v.testOf(o, testId).id, result, impression });
  const save = (o: ApiOrder, body: object) =>
    v.as('doctor').put(`/orders/${o.id}/report`).send(body);
  const ask = (o: ApiOrder, who: Who = 'doctor') =>
    v.as(who).post(`/orders/${o.id}/report/summary-draft`);
  const use = (o: ApiOrder, who: Who = 'doctor') =>
    v.as(who).post(`/orders/${o.id}/report/summary-draft/used`);
  const events = (o: ApiOrder) =>
    v.ds
      .getRepository(AuditEventEntity)
      .find({ where: { entityId: o.id }, order: { at: 'ASC' } })
      .then((list) => list.filter((e) => e.action.startsWith('AI ')));
  const left = async (o: ApiOrder) =>
    (await v.get(o, 'doctor')).summaryDraft?.left;

  /** An order whose results wait for the referring doctor. Calorics can be declined instead. */
  const submitted = async (calorics = 'performed'): Promise<ApiOrder> => {
    const o = await v.visit();
    ok(
      await v.outcome(o, v.test.id, {
        status: 'performed',
        notes: 'TECHNICIAN NOTE',
        values: [
          { valueId: 'gain', side: 'left', value: 0.5 },
          { valueId: 'gain', side: 'right', value: 0.9 },
        ],
      }),
    );
    ok(await v.upload(o));
    if (calorics === 'performed') {
      ok(await v.outcome(o, cal, { status: 'performed' }));
      ok(await v.upload(o, cal));
    } else
      ok(
        await v.outcome(o, cal, {
          status: 'declined',
          declination: {
            reason: 'Declined',
            explanation: 'DECLINE TEXT',
            signature: v.signatures()[0],
          },
        }),
      );
    ok(await v.sign(o));
    ok(await v.submit(o));
    return v.get(o, 'doctor');
  };
  /** The same with a finding saved for each performed test. */
  const withFindings = async (impression = 'Weak on the left.') => {
    const o = await submitted();
    ok(
      await save(o, {
        medicalHistory: 'HISTORY TEXT',
        findings: [
          finding(o, v.test.id, 'abnormal', impression),
          finding(o, cal, 'normal'),
        ],
      }),
    );
    return o;
  };

  beforeAll(async () => {
    v = await Visits.open(PROFILE, (app) =>
      app.overrideProvider(SummaryWriter).useValue(ai),
    );
  });
  beforeEach(() => {
    ai.enabled = true;
    ai.sent = [];
    ai.answer = () => DRAFT;
  });
  afterAll(async () => {
    await v?.app.close();
  });

  it('sends only the findings, returns what passed the checks, and changes nothing', async () => {
    const o = await withFindings();
    const before = await v.get(o, 'doctor');
    expect(before.summaryDraft).toEqual({ left: 5 });
    const draft = ok<SummaryDraft>(await ask(o));

    expect(ai.sent).toEqual([
      [
        {
          id: 'f1',
          test: 'Head Impulse',
          values: [
            { side: 'left', value: 0.5 },
            { side: 'right', value: 0.9 },
          ].map((x) => ({
            ...x,
            label: 'Gain',
            unit: 'ratio',
            lowLimit: 0.8,
            highLimit: 1.2,
          })),
          result: 'abnormal',
          impression: 'Weak on the left.',
        },
        expect.objectContaining({
          id: 'f2',
          values: [],
          result: 'normal',
          impression: '',
        }),
      ],
    ]);
    const head = v.testOf(o).id;
    expect(draft).toEqual({
      summary: [{ text: DRAFT.summary[0].text, orderTestIds: [head] }],
      recommendation: {
        text: DRAFT.recommendation.text,
        orderTestIds: [head],
      },
      notMentioned: [v.testOf(o, cal).id],
      left: 4,
    });

    const after = await v.get(o, 'doctor');
    expect(after.report).toEqual(before.report);
    expect(after.version).toBe(before.version);
    expect(after.summaryDraft).toEqual({ left: 4 });
  });

  it('records that a draft was made and used, and never its text or what was sent', async () => {
    const o = await withFindings('Weak UNIQUEWORD on the left.');
    expect((await use(o)).status).toBe(409);
    ok(await ask(o));
    ok(await use(o));
    const list = await events(o);
    expect(list.map((e) => [e.action, e.category])).toEqual([
      ['AI summary draft made', 'report'],
      ['AI summary draft used', 'report'],
    ]);
    const all = JSON.stringify(
      await v.ds.getRepository(AuditEventEntity).find(),
    );
    for (const text of ['UNIQUEWORD', 'Head Impulse was abnormal', 'neuritis'])
      expect(all).not.toContain(text);
  });

  it('takes out names and numbers found on the order', async () => {
    const o = await withFindings();
    const impression = `Daniel Reyes (LKE-100482, ${o.orderNumber}, born 04/09/1971) of Lakeside ENT, seen by Dr. Patel and Jordan Lee: weak on the left.`;
    ok(
      await save(o, {
        findings: [finding(o, v.test.id, 'abnormal', impression)],
      }),
    );
    ok(await ask(o));
    const sent = JSON.stringify(ai.sent);
    expect(sent).toContain('weak on the left.');
    for (const text of [
      'Daniel',
      'Reyes',
      '100482',
      o.orderNumber,
      '1971',
      'Lakeside',
      'Patel',
      'Jordan',
      o.id,
      v.testOf(o).id,
    ])
      expect(sent, text).not.toContain(text);
  });

  it('sends nothing, and counts nothing, when something identifying may be left', async () => {
    const o = await withFindings('Call her on 512 555 0199.');
    const r = await ask(o);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('DRAFT_IDENTIFIERS');
    expect(r.body.message).toContain('Head Impulse');
    expect(r.body.error.details.orderTestIds).toEqual([v.testOf(o).id]);
    expect(ai.sent).toEqual([]);
    expect(await left(o)).toBe(5);
  });

  it('needs a finding for every performed test, and leaves out a declined one', async () => {
    const o = await submitted();
    ok(await save(o, { findings: [finding(o, v.test.id, 'normal')] }));
    const r = await ask(o);
    expect(r.status).toBe(400);
    expect(r.body.error.details.orderTestIds).toEqual([v.testOf(o, cal).id]);
    expect(ai.sent).toEqual([]);
    expect(await left(o)).toBe(5);

    const declined = await submitted('declined');
    ok(
      await save(declined, {
        findings: [
          finding(declined, v.test.id, 'abnormal', 'Weak on the left.'),
        ],
      }),
    );
    ok(await ask(declined));
    expect(ai.sent[0].map((f) => f.test)).toEqual(['Head Impulse']);
    expect(JSON.stringify(ai.sent)).not.toMatch(
      /DECLINE TEXT|HISTORY TEXT|TECHNICIAN NOTE|result\.pdf/,
    );
  });

  it('says so when no draft could be made, and the report can still be signed', async () => {
    const o = await withFindings();
    const bad = { text: 'Head Impulse was normal.', findingIds: ['f1'] };
    for (const answer of [
      null,
      { wrong: 'shape' },
      { summary: [], recommendation: null },
      { summary: [bad], recommendation: null },
    ]) {
      ai.answer = () => answer;
      const r = await ask(o);
      expect(r.status).toBe(422);
      expect(r.body.message).toBe(NO_DRAFT);
    }
    // Each request that was sent counts.
    expect(await left(o)).toBe(1);
    expect(await events(o)).toEqual([]);
    ok(await v.finalize(o, {}));
  });

  it('allows five for each order, also when two people ask at once', async () => {
    const o = await withFindings();
    for (let i = 0; i < 4; i++) ok(await ask(o));
    const last = await Promise.all([ask(o), ask(o)]);
    expect(last.map((r) => r.status).sort()).toEqual([200, 409]);
    const r = await ask(o);
    expect(r.body.error.code).toBe('DRAFT_LIMIT');
    expect(ai.sent).toHaveLength(5);
    expect(await left(o)).toBe(0);
  });

  it('does not hold the order while the AI writes', async () => {
    const o = await withFindings();
    ai.answer = async () => {
      ok(await save(o, { answer: 'Saved meanwhile' }));
      return DRAFT;
    };
    ok(await ask(o));
    expect((await v.get(o, 'doctor')).report?.answer).toBe('Saved meanwhile');
  });

  it('is off without a key: no button, no request, and signing works', async () => {
    ai.enabled = false;
    const o = await withFindings();
    expect((await v.get(o, 'doctor')).summaryDraft).toBeUndefined();
    for (const r of [await ask(o), await use(o)]) {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('DRAFT_OFF');
    }
    expect(ai.sent).toEqual([]);
    ok(await v.finalize(o, {}));
  });

  it('prints the summary of findings only when it is filled in, and stops at signing', async () => {
    const o = await withFindings();
    const signed = ok(
      await v.finalize(o, { findingsSummary: 'Weak on the left side only.' }),
    );
    expect(signed.report?.findingsSummary).toBe('Weak on the left side only.');
    const text = await v.reportText(signed);
    expect(text).toContain('Summary of findings');
    expect(text).toContain('Weak on the left side only.');
    expect((await ask(o)).body.error.code).toBe('DOCUMENT_LOCKED');
    expect((await v.get(o, 'doctor')).summaryDraft).toBeUndefined();

    const plain = await withFindings();
    const other = ok(await v.finalize(plain, {}));
    expect(await v.reportText(other)).not.toContain('Summary of findings');
  });

  it('is only for the per-test form', async () => {
    const o = await withFindings();
    await v.ds
      .getRepository(OrderEntity)
      .update(o.id, { reportFormat: 'fixed' });
    const r = await ask(o);
    expect(r.status).toBe(409);
    expect(r.body.message).toContain('earlier report form');
    expect((await v.get(o, 'doctor')).summaryDraft).toBeUndefined();
  });

  it('is refused to everyone who may not sign, and to a second company', async () => {
    const o = await withFindings();
    for (const who of [
      'clinic',
      'tech',
      'ops',
      'owner',
      'otherCompany',
      'otherOwner',
    ] as const) {
      expect((await ask(o, who)).status, who).toBe(403);
      expect((await use(o, who)).status, who).toBe(403);
    }
    for (const who of ['clinic', 'ops', 'owner'] as const)
      expect((await v.get(o, who)).summaryDraft, who).toBeUndefined();

    // With the permission, another company's user still cannot reach the order.
    const role = await v.ds
      .getRepository(RoleEntity)
      .findOneByOrFail({ key: 'company_owner', companyId: IsNull() });
    const grant = { roleId: role.id, permissionKey: 'report:diagnose' };
    const grants = v.ds.getRepository(RolePermissionEntity);
    await grants.insert(grant);
    try {
      expect((await ask(o, 'otherOwner')).status).toBe(404);
      expect((await use(o, 'otherOwner')).status).toBe(404);
    } finally {
      await grants.delete(grant);
    }
    expect(ai.sent).toEqual([]);
    expect(await left(o)).toBe(5);
  });

  it("follows the location's signer: not the referring doctor where the lab signs", async () => {
    const at = `/diagone-locations/${S('dl_austin_s')}/report-signer`;
    const set = (reportSigner: string) =>
      v.as('owner').patch(at).send({ reportSigner });
    ok(await set('lab_specialist'));
    try {
      const o = await v.visit();
      ok(
        await v.outcome(o, v.test.id, {
          status: 'performed',
          values: ['left', 'right'].map((side) => ({
            valueId: 'gain',
            side,
            value: 1,
          })),
        }),
      );
      ok(await v.outcome(o, cal, { status: 'performed' }));
      ok(await v.upload(o));
      ok(await v.upload(o, cal));
      ok(await v.sign(o));
      ok(await v.submit(o));
      const r = await ask(o);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('SIGNER_NOT_ALLOWED');
      expect((await v.get(o, 'doctor')).summaryDraft).toBeUndefined();
    } finally {
      ok(await set('referring_doctor'));
    }
  });
});
