import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, Not } from 'typeorm';
import type { AuthUser } from '../../../common/auth-user';
import { badRequest, notFound } from '../../../common/errors';
import { distanceMiles } from '../../../common/utils/scheduling';
import type { NoFreeTime } from '../../../contracts/domain';
import { companyKey } from '../../../core/access-policy.service';
import { TestCatalogService } from '../../../core/test-catalog.service';
import { DiagoneLocationEntity } from '../../../database/entities';
import { AvailabilityService, locationDto } from './availability.service';

/**
 * Why a location has no free time for a set of tests, and where else to go (O3). Clinic staff read
 * this, so it names tests and locations only: never a technician, and never how many there are.
 */
@Injectable()
export class NoFreeTimeService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly availability: AvailabilityService,
    private readonly catalog: TestCatalogService,
  ) {}

  async explain(
    user: AuthUser,
    locationId: string,
    testIds: string[],
    from: string | undefined,
    days: number,
    excludeOrderId?: string,
  ): Promise<NoFreeTime> {
    const m = this.ds.manager;
    const company = companyKey(user);
    const here = await m
      .getRepository(DiagoneLocationEntity)
      .findOne({ where: { id: locationId, companyId: company } });
    if (!here) throw notFound('Diagone location');
    if (!(await this.catalog.allVisible(m, company, testIds)))
      throw badRequest('VALIDATION_FAILED', 'Choose from the listed tests.');

    /** A time the clinic could pick there, by the same rules as the calendar. */
    const hasTime = async (id: string) =>
      (
        await this.availability.availability(
          user,
          id,
          testIds,
          from,
          days,
          excludeOrderId,
        )
      ).some((d) => !d.tooSoon && d.windows.some((w) => w.available));

    if (await hasTime(here.id))
      return { reason: null, tests: [], suggestion: null };

    const working = await this.availability.eligibleTechnicians(m, here.id, []);
    const untrained = testIds.filter(
      (id) => !working.some((t) => t.skills.includes(id)),
    );
    const canDoAll = working.some((t) =>
      testIds.every((id) => t.skills.includes(id)),
    );
    const names = new Map(
      untrained.length
        ? (await this.catalog.list(m, company)).map((c) => [
            c.test.id,
            c.version.name,
          ])
        : [],
    );

    // Same state first, then the nearest to this location.
    const others = (
      await m.getRepository(DiagoneLocationEntity).find({
        where: { companyId: company, isActive: true, id: Not(here.id) },
      })
    )
      .map((l) => ({
        l,
        sameState: l.state === here.state,
        miles: distanceMiles(here, l),
      }))
      .sort(
        (a, b) =>
          Number(b.sameState) - Number(a.sameState) || a.miles - b.miles,
      );
    let suggestion: NoFreeTime['suggestion'] = null;
    for (const { l } of others) {
      const trained = await this.availability.eligibleTechnicians(
        m,
        l.id,
        testIds,
      );
      if (trained.length && (await hasTime(l.id))) {
        suggestion = locationDto(l);
        break;
      }
    }
    return {
      reason: untrained.length
        ? 'no_trained_technician'
        : canDoAll
          ? 'fully_booked'
          : 'no_technician_for_all',
      tests: untrained.map((id) => names.get(id) ?? 'One of these tests'),
      suggestion,
    };
  }
}
