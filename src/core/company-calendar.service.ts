import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ISODate } from '../common/utils/dates';
import { DEFAULT_DEADLINE_RULES } from '../common/utils/deadline-rules';
import { todayIn } from '../common/utils/time-zones';
import type { DeadlineRules } from '../contracts/domain';
import {
  AppSettingEntity,
  CompanyClosedDayEntity,
  CompanyDeadlineEntity,
  DiagoneLocationEntity,
} from '../database/entities';

export interface CompanyCalendar {
  rules: DeadlineRules;
  /** The shared holidays and the company's own closed days. Weekends are always closed. */
  closed: ReadonlySet<ISODate>;
  /** The shared holidays alone. */
  holidays: ISODate[];
}

/** Used until the `holidays` setting is saved. */
const DEFAULT_HOLIDAYS: ISODate[] = ['2026-12-25', '2027-01-01'];

/**
 * A company's deadlines and closed days, and its locations' time zones. Read from the database each
 * time, so a change applies at once on every instance and never reaches another company.
 */
@Injectable()
export class CompanyCalendarService {
  /**
   * `lock` is for booking a time: it waits for an owner who is closing a day, and makes them wait for
   * this booking, so a visit cannot slip onto a day while it is being closed.
   */
  async load(
    m: EntityManager,
    companyId: string,
    opts: { lock?: boolean } = {},
  ): Promise<CompanyCalendar> {
    if (opts.lock)
      await m.query('SELECT 1 FROM "company" WHERE "id" = $1 FOR SHARE', [
        companyId,
      ]);
    const row = await m
      .getRepository(CompanyDeadlineEntity)
      .findOneBy({ companyId });
    const days = await m
      .getRepository(CompanyClosedDayEntity)
      .find({ where: { companyId }, select: { id: true, date: true } });
    const setting = await m
      .getRepository(AppSettingEntity)
      .findOneBy({ key: 'holidays' });
    const holidays = (setting?.value as ISODate[]) ?? DEFAULT_HOLIDAYS;
    const { verifyDays, releaseDays, reportDueDays, reportWarningDays } =
      row ?? DEFAULT_DEADLINE_RULES;
    return {
      rules: { verifyDays, releaseDays, reportDueDays, reportWarningDays },
      closed: new Set([...holidays, ...days.map((d) => d.date)]),
      holidays,
    };
  }

  /** A location's time zone. The caller has already checked that the location is theirs. */
  async timeZone(m: EntityManager, locationId: string): Promise<string> {
    const l = await m.getRepository(DiagoneLocationEntity).findOneOrFail({
      where: { id: locationId },
      select: { id: true, timeZone: true },
    });
    return l.timeZone;
  }

  /** Today's date at a location. */
  async today(m: EntityManager, locationId: string): Promise<ISODate> {
    return todayIn(await this.timeZone(m, locationId));
  }
}
