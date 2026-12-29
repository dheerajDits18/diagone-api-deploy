import { In } from 'typeorm';
import { addBusinessDays, todayISO } from '../src/common/utils/dates';
import { newId, seedId as S } from '../src/common/utils/ids';
import type { NoFreeTime, TestProfile } from '../src/contracts/domain';
import {
  TechnicianEntity,
  TechnicianLeaveEntity,
} from '../src/database/entities';
import { ok, Visits, type Who } from './visit';

const PROFILE: TestProfile = {
  questions: [],
  values: [],
  historyQuestionIds: ['q1'],
  preparation: '',
  report: { heading: 'Findings', text: '', phrases: [], resultRequired: true },
};

/** O3: a clinic that finds no free time is told why, and where else to go. */
describe('Why no time is free (e2e)', () => {
  let v: Visits;
  const ask = (
    location: string,
    tests: string[],
    who: Who = 'clinic',
    days = 60,
  ) =>
    v
      .as(who)
      .get(
        `/scheduling/no-free-time?locationId=${S(location)}&testIds=${tests.join(',')}&days=${days}`,
      );
  const why = async (location: string, tests: string[]) =>
    ok<NoFreeTime>(await ask(location, tests));

  /** Puts everyone at a location on leave for longer than the clinic can look ahead, and undoes it. */
  const away = async (location: string, work: () => Promise<void>) => {
    const techs = await v.ds
      .getRepository(TechnicianEntity)
      .findBy({ locationId: S(location) });
    const leave = v.ds.getRepository(TechnicianLeaveEntity);
    const start = addBusinessDays(todayISO(), -2, new Set());
    const rows = techs.flatMap((t) =>
      Array.from({ length: 90 }, (_, i) => ({
        id: newId(),
        technicianId: t.id,
        date: addBusinessDays(start, i, new Set()),
        reason: 'Made-up leave',
      })),
    );
    const before = await leave.findBy({
      technicianId: In(techs.map((t) => t.id)),
    });
    await leave.delete({ technicianId: In(techs.map((t) => t.id)) });
    await leave.insert(rows);
    try {
      await work();
    } finally {
      await leave.delete({ technicianId: In(techs.map((t) => t.id)) });
      if (before.length) await leave.insert(before);
    }
  };

  beforeAll(async () => {
    v = await Visits.open(PROFILE);
  });
  afterAll(async () => {
    await v?.app.close();
  });

  it('names each test nobody there is trained in, and the nearest location that can do them', async () => {
    const one = await why('dl_austin_n', [S('abr'), S('cal')]);
    expect(one).toMatchObject({
      reason: 'no_trained_technician',
      tests: ['Auditory Brain Response'],
      suggestion: { id: S('dl_austin_s'), name: 'Diagone Austin South' },
    });
    // Houston has nobody for either test.
    const two = await why('dl_houston', [S('abr'), S('ecochg')]);
    expect(two.tests).toHaveLength(2);
    expect(two.tests[0]).toBe('Auditory Brain Response');
    // From another state the suggestion is still in the same company.
    expect((await why('dl_okc', [S('abr')])).suggestion?.id).toBe(
      S('dl_austin_s'),
    );
  });

  it('says so when each test has someone but nobody can do them all', async () => {
    expect(await why('dl_austin_n', [S('ovemp'), S('ctsib')])).toMatchObject({
      reason: 'no_technician_for_all',
      tests: [],
      suggestion: { id: S('dl_austin_s') },
    });
  });

  it('says so when the trained people are booked or away, and never suggests a full location', async () => {
    await away('dl_austin_n', async () => {
      expect(await why('dl_austin_n', [S('cal')])).toMatchObject({
        reason: 'fully_booked',
        tests: [],
        suggestion: { id: S('dl_austin_s') },
      });
    });
    await away('dl_austin_s', async () => {
      // Only Austin South is trained in it, and it has no time.
      expect(await why('dl_austin_n', [S('abr')])).toMatchObject({
        reason: 'no_trained_technician',
        suggestion: null,
      });
    });
  });

  it('gives no suggestion when no location can do them, and no reason when a time is free', async () => {
    // Only Jordan does the company's own test, and Jordan is not trained in ABR.
    expect(await why('dl_austin_n', [v.test.id, S('abr')])).toMatchObject({
      reason: 'no_trained_technician',
      tests: ['Head Impulse', 'Auditory Brain Response'],
      suggestion: null,
    });
    expect(await why('dl_austin_s', [S('cal')])).toEqual({
      reason: null,
      tests: [],
      suggestion: null,
    });
  });

  it('never sends a technician or a count to the clinic', async () => {
    const body = JSON.stringify(
      (await ask('dl_austin_n', [S('abr'), S('cal')])).body,
    );
    for (const t of await v.ds.getRepository(TechnicianEntity).find()) {
      expect(body).not.toContain(t.name);
      expect(body).not.toContain(t.id);
    }
    expect(body).not.toContain('capacity');
  });

  it("is refused for another company's location or test, and for someone who does not book", async () => {
    expect((await ask('dl_austin_n', [S('abr')], 'otherOwner')).status).toBe(
      404,
    );
    // The company's own test is unknown to the other company.
    expect((await ask('dl_nb_tulsa', [v.test.id], 'otherOwner')).status).toBe(
      400,
    );
    expect((await ask('dl_austin_n', [S('abr')], 'tech')).status).toBe(403);
    expect((await ask('dl_austin_n', [S('abr')], 'clinic', 61)).status).toBe(
      400,
    );
  });
});
