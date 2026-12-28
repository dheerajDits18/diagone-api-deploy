import { seedId as S } from '../src/common/utils/ids';
import type { TestProfile } from '../src/contracts/domain';
import { AuditEventEntity, TestVersionEntity } from '../src/database/entities';
import { ok, shownText, Visits, type ApiOrder, type Who } from './visit';

const profile = (preparation: string): TestProfile => ({
  questions: [],
  values: [],
  historyQuestionIds: ['q1'],
  preparation,
  report: { heading: 'VHIT', text: '', phrases: [], resultRequired: true },
});

describe('The preparation sheet (e2e, TB3, TB4)', () => {
  let v: Visits;
  const at = (o: ApiOrder) => `/orders/${o.id}/preparation-sheet`;
  const words = async (o: ApiOrder, who: Who = 'clinic') =>
    shownText(await v.file(at(o), who)).replace(/\s+/g, ' ');
  const status = async (o: ApiOrder, who: Who = 'clinic') =>
    (await v.as(who).get(at(o))).status;

  beforeAll(async () => {
    v = await Visits.open(profile('Do not drink alcohol for 48 hours.'));
  });
  afterAll(async () => {
    await v?.app.close();
  });

  it("shows only the ordered tests, on the order's own versions", async () => {
    const o = await v.order();
    expect(o.hasPreparation).toBe(true);
    const text = await words(o);
    for (const needle of [
      'How to Prepare for Your Visit',
      o.orderNumber,
      'Daniel Reyes',
      'not confirmed yet',
      'HEAD IMPULSE',
      'Do not drink alcohol for 48 hours.',
      'CALORICS',
      'No instructions were added for this test.',
    ])
      expect(text, needle).toContain(needle);
    expect(text).not.toContain('CTSIB');

    await v.publish(profile('Stop caffeine.'));
    expect(await words(o)).toContain('alcohol');
    const later = await words(await v.order());
    expect(later).toContain('Stop caffeine.');
    expect(later).not.toContain('alcohol');
  });

  it('is there from submit until the visit starts', async () => {
    const o = await v.order();
    for (const who of ['clinic', 'ops', 'doctor'] as const)
      expect(await status(o, who)).toBe(200);
    const started = await v.visit(o);
    expect(started.hasPreparation).toBeUndefined();
    expect(await status(o)).toBe(409);
  });

  it('does not exist when no ordered test has instructions', async () => {
    const o = await v.order([S('cal')]);
    expect(o.hasPreparation).toBeUndefined();
    expect(await status(o)).toBe(409);
  });

  it('is not for another company, and every opening is logged without its text', async () => {
    const o = await v.order();
    expect(await status(o, 'otherOwner')).toBe(404);
    expect(await status(o)).toBe(200);
    const log = await v.ds
      .getRepository(AuditEventEntity)
      .findBy({ entityId: o.id, action: 'Preparation sheet opened' });
    expect(log).toHaveLength(1);
    expect(JSON.stringify(log)).not.toContain('caffeine');
  });

  it('a long text runs over the page and stays complete', async () => {
    const long = `${'Rest well. '.repeat(700)}THE END`;
    await v.publish(profile(long));
    const o = await v.order();
    const text = await words(o);
    expect(text).toContain('THE END');
    expect(text).toContain('Page 1 of 3');
    expect(
      await v.ds
        .getRepository(TestVersionEntity)
        .countBy({ testId: v.test.id, status: 'published' }),
    ).toBe(3);
  });
});
