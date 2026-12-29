import request from 'supertest';
import { seedId as S } from '../src/common/utils/ids';
import type { TestFinding, TestProfile } from '../src/contracts/domain';
import { AuthService } from '../src/modules/auth/auth.service';
import { ok, Visits, type ApiOrder } from './visit';

/**
 * L1 to L5 on an order placed through the app, so it has the per-test report and "Send back" (TB5).
 * Austin South is switched to the lab's own specialist, and Rachel Stein is given that location.
 */
const PROFILE: TestProfile = {
  questions: [],
  values: [],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: {
    heading: 'Head impulse findings',
    text: 'Tested in six canals.',
    phrases: [],
    resultRequired: true,
  },
};
const LICENCE = {
  profession: 'audiologist',
  number: 'AUD-0000-DEMO',
  state: 'TX',
  expiresOn: '2028-06-30',
};

describe("The lab's own specialist sends back and signs (e2e, L1 to L5)", () => {
  let v: Visits;
  let rachelToken = '';
  const cal = S('cal');
  const rachel = () => {
    const http = request(v.app.getHttpServer());
    const auth = (r: request.Test) =>
      r.set('Authorization', `Bearer ${rachelToken}`);
    return {
      get: (p: string) => auth(http.get(`/api/v1${p}`)),
      post: (p: string) => auth(http.post(`/api/v1${p}`)),
      put: (p: string) => auth(http.put(`/api/v1${p}`)),
    };
  };
  const finding = (
    o: ApiOrder,
    testId: string,
    result: TestFinding['result'],
  ) => ({ orderTestId: v.testOf(o, testId).id, result, impression: '' });
  const correct = (o: ApiOrder) => ({
    orderTestIds: [v.testOf(o).id],
    reason: 'The right side is missing',
  });

  /** An order whose results wait for the lab's specialist. */
  const submitted = async (): Promise<ApiOrder> => {
    const o = await v.visit();
    ok(await v.outcome(o, v.test.id, { status: 'performed', notes: 'First' }));
    ok(await v.outcome(o, cal, { status: 'performed' }));
    ok(await v.upload(o, v.test.id));
    ok(await v.upload(o, cal));
    ok(await v.sign(o));
    ok(await v.submit(o));
    return ok(await rachel().get(`/orders/${o.id}`));
  };

  beforeAll(async () => {
    v = await Visits.open(PROFILE);
    ok(
      await v
        .as('owner')
        .patch(`/diagone-locations/${S('dl_austin_s')}/report-signer`)
        .send({ reportSigner: 'lab_specialist' }),
    );
    ok(
      await v
        .as('owner')
        .patch(`/users/${S('us_stein')}`)
        .send({
          roleKey: 'lab_specialist',
          locationIds: [S('dl_austin_n'), S('dl_austin_s')],
          licence: LICENCE,
        }),
    );
    rachelToken = (
      await v.app
        .get(AuthService)
        .login('rachel.stein@diagone.example', process.env.SEED_PASSWORD!, {})
    ).accessToken;
  });
  afterAll(async () => {
    await v?.app.close();
  });

  it('the specialist sends back, the technician corrects, and the specialist signs', async () => {
    const o = await submitted();
    expect(o.reportSigner).toBe('lab_specialist');
    expect(o.report?.signerKind).toBe('lab_specialist');
    // The referring doctor neither sees the draft nor sends it back.
    expect((await v.get(o, 'doctor')).report).toBeUndefined();
    const byDoctor = await v
      .as('doctor')
      .post(`/orders/${o.id}/report/send-back`)
      .send(correct(o));
    expect(byDoctor.status).toBe(403);
    expect(byDoctor.body.error.code).toBe('SIGNER_NOT_ALLOWED');

    const back = ok(
      await rachel().post(`/orders/${o.id}/report/send-back`).send(correct(o)),
    );
    expect(back.status).toBe('test_in_progress');
    const seen = await v.get(o, 'tech');
    expect(seen.corrections?.[0]).toMatchObject({
      reason: 'The right side is missing',
    });

    ok(await v.outcome(o, v.test.id, { status: 'performed', notes: 'Second' }));
    ok(await v.sign(o, [v.signatures()[1]]));
    const sent = await v.submit(o);
    ok(sent);
    // L1: the technician is told who signs here.
    expect(sent.body.message).toContain("The lab's specialist can now");
    const again = ok<ApiOrder>(await rachel().get(`/orders/${o.id}`));
    expect(again.status).toBe('pending_result');
    // A resubmitted report keeps its signer.
    expect(again.report?.signerKind).toBe('lab_specialist');

    // The same rule as for the referring doctor: every performed test needs a finding.
    const early = await rachel()
      .post(`/orders/${o.id}/report/finalize`)
      .send({
        attested: true,
        medicalHistory: 'Vertigo',
        cstResult: 'normal',
        answer: 'No vestibular loss.',
        recommendation: 'Rest',
        signature: { signerName: 'x', signerRole: 'doctor', image: null },
        findings: [finding(again, v.test.id, 'normal')],
        correctionsSeen: 1,
      });
    expect(early.status).toBe(400);
    expect(early.body.message).toBe(
      'Add a finding for Calorics before signing.',
    );

    // P9: her opening lines are needed too, and the refusal names the empty one.
    const noAnswer = await rachel()
      .post(`/orders/${o.id}/report/finalize`)
      .send({
        attested: true,
        medicalHistory: 'Vertigo',
        cstResult: 'normal',
        recommendation: 'Rest',
        signature: { signerName: 'x', signerRole: 'doctor', image: null },
        findings: [
          finding(again, v.test.id, 'normal'),
          finding(again, cal, 'normal'),
        ],
        correctionsSeen: 1,
      });
    expect(noAnswer.status).toBe(400);
    expect(noAnswer.body.message).toBe('Write the Answer before signing.');

    const signed = ok<ApiOrder>(
      await rachel()
        .post(`/orders/${o.id}/report/finalize`)
        .send({
          attested: true,
          medicalHistory: 'Vertigo',
          cstResult: 'normal',
          answer: 'No vestibular loss.',
          recommendation: 'Rest',
          signature: {
            signerName: 'From the request',
            signerRole: 'doctor',
            image: null,
          },
          findings: [
            finding(again, v.test.id, 'normal'),
            finding(again, cal, 'normal'),
          ],
          correctionsSeen: 1,
        }),
    );
    expect(signed.status).toBe('result_finalized');
    expect(signed.report?.signature?.signerName).toBe('Rachel Stein');
    expect(signed.report?.signature?.signerRole).toBe('specialist');
    expect(signed.report?.signerLicence).toEqual(LICENCE);
    const text = await v.reportText(signed);
    for (const needle of [
      'Answer: ',
      'No vestibular loss.',
      'Next step: ',
      'LAB SPECIALIST',
      'Rachel Stein',
      'Audiologist, licence TX AUD-0000-',
    ])
      expect(text, needle).toContain(needle);
    expect(text).not.toContain('From the request');

    // A signed report is not sent back.
    expect(
      (await rachel().post(`/orders/${o.id}/report/send-back`).send(correct(o)))
        .status,
    ).toBe(409);
  });

  it('sending back is refused outside the company and outside her locations', async () => {
    const o = await submitted();
    // Another company's users hold no report permission: the permission check answers first.
    for (const who of ['otherOwner', 'otherCompany'] as const)
      expect(
        (
          await v
            .as(who)
            .post(`/orders/${o.id}/report/send-back`)
            .send(correct(o))
        ).status,
      ).toBe(403);
    // Without Austin South she cannot reach the order at all.
    ok(
      await v
        .as('owner')
        .patch(`/users/${S('us_stein')}`)
        .send({
          roleKey: 'lab_specialist',
          locationIds: [S('dl_austin_n')],
          licence: LICENCE,
        }),
    );
    expect(
      (await rachel().post(`/orders/${o.id}/report/send-back`).send(correct(o)))
        .status,
    ).toBe(404);
    expect((await rachel().get(`/orders/${o.id}`)).status).toBe(404);
  });
});
