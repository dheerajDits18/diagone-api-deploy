import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, MoreThanOrEqual, type EntityManager } from 'typeorm';
import { companyOf, type AuthUser } from '../../common/auth-user';
import type { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { Paged } from '../../common/interceptors/response.interceptor';
import { addDays, isBusinessDay, usDate } from '../../common/utils/dates';
import {
  DEADLINE_LIMITS,
  DEFAULT_DEADLINE_RULES,
  bookingNoticeDays,
  deadlineProblem,
  decisionDays,
  describeDeadlineChange,
} from '../../common/utils/deadline-rules';
import {
  DEFAULT_TIME_ZONE,
  US_TIME_ZONES,
  todayIn,
} from '../../common/utils/time-zones';
import { newId } from '../../common/utils/ids';
import type {
  ClosedDayVisit,
  DeadlineRules,
  DeadlineSettings,
} from '../../contracts/domain';
import { AuditService } from '../../core/audit.service';
import { CompanyCalendarService } from '../../core/company-calendar.service';
import {
  AppointmentEntity,
  AuditEventEntity,
  CompanyClosedDayEntity,
  CompanyDeadlineEntity,
  CompanyEntity,
  DiagoneLocationEntity,
  OrderEntity,
} from '../../database/entities';
import type { ClosedDayDto, DeadlineRulesDto } from './deadline-settings.dto';

/** Upcoming closed days a company may have. Keeps business-day counting within a sensible range. */
export const MAX_CLOSED_DAYS = 60;
/** How far ahead a day can be closed. */
export const CLOSED_DAY_MAX_AHEAD = 730;

const CHANGED = 'Deadlines changed';
const CLOSED = 'Closed day added';
const REOPENED = 'Closed day removed';
const ZONE = 'Time zone changed';

const toRules = (r: DeadlineRules): DeadlineRules => ({
  verifyDays: r.verifyDays,
  releaseDays: r.releaseDays,
  reportDueDays: r.reportDueDays,
  reportWarningDays: r.reportWarningDays,
});

/** What the owner sets on the Settings tab of the company profile. */
@Injectable()
export class DeadlineSettingsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly calendars: CompanyCalendarService,
  ) {}

  async get(user: AuthUser): Promise<DeadlineSettings> {
    return this.read(this.ds.manager, await this.ownerCompany(user));
  }

  /** Applies to dates set from now on. Orders keep the dates they have. */
  async save(user: AuthUser, dto: DeadlineRulesDto): Promise<DeadlineSettings> {
    const companyId = await this.ownerCompany(user);
    const next = toRules(dto);
    const problem = deadlineProblem(next);
    if (problem) throw badRequest('VALIDATION_FAILED', problem);
    return this.ds.transaction(async (m) => {
      await this.lock(m, companyId);
      const repo = m.getRepository(CompanyDeadlineEntity);
      const row = await repo.findOneBy({ companyId });
      if ((row?.version ?? 0) !== dto.version)
        throw conflict(
          'VERSION_CONFLICT',
          'Someone else changed these settings. Check the latest values and try again.',
        );
      const detail = describeDeadlineChange(
        toRules(row ?? DEFAULT_DEADLINE_RULES),
        next,
      );
      if (detail) {
        await repo.save(repo.merge(row ?? repo.create({ companyId }), next));
        await this.log(m, user, companyId, CHANGED, detail);
      }
      return this.read(m, companyId);
    });
  }

  /** The day takes no new bookings. Visits already on it stay booked. */
  async closeDay(user: AuthUser, dto: ClosedDayDto): Promise<DeadlineSettings> {
    const companyId = await this.ownerCompany(user);
    const { date } = dto;
    const today = await this.today(this.ds.manager, companyId);
    if (date < today || date > addDays(today, CLOSED_DAY_MAX_AHEAD))
      throw badRequest(
        'VALIDATION_FAILED',
        'Choose a day from today up to two years ahead.',
      );
    const { holidays } = await this.calendars.load(this.ds.manager, companyId);
    if (!isBusinessDay(date, new Set(holidays)))
      throw badRequest(
        'VALIDATION_FAILED',
        `${usDate(date)} is a weekend or a holiday, so it is closed already.`,
      );
    return this.ds.transaction(async (m) => {
      await this.lock(m, companyId);
      const repo = m.getRepository(CompanyClosedDayEntity);
      if (await repo.existsBy({ companyId, date }))
        throw conflict(
          'CONFLICT_UNIQUE',
          `${usDate(date)} is already a closed day.`,
        );
      const upcoming = await repo.countBy({
        companyId,
        date: MoreThanOrEqual(today),
      });
      if (upcoming >= MAX_CLOSED_DAYS)
        throw badRequest(
          'VALIDATION_FAILED',
          `A company can have up to ${MAX_CLOSED_DAYS} upcoming closed days.`,
        );
      const visits = await this.visitsOn(m, companyId, date);
      if (visits.length && !dto.confirmVisits)
        throw conflict(
          'CLOSED_DAY_HAS_VISITS',
          `${visits.length} visit(s) are booked on ${usDate(date)}. They stay booked if you close it.`,
          { visits },
        );
      await repo.insert({
        id: newId(),
        companyId,
        date,
        reason: dto.reason.trim(),
      });
      // The reason is free text, so it stays out of the audit log.
      await this.log(
        m,
        user,
        companyId,
        CLOSED,
        `${usDate(date)} closed. Visits already booked on it: ${visits.length}.`,
      );
      return this.read(m, companyId);
    });
  }

  async reopenDay(user: AuthUser, id: string): Promise<DeadlineSettings> {
    const companyId = await this.ownerCompany(user);
    return this.ds.transaction(async (m) => {
      await this.lock(m, companyId);
      const repo = m.getRepository(CompanyClosedDayEntity);
      const day = await repo.findOneBy({ id, companyId });
      if (!day) throw notFound('Closed day');
      if (day.date < (await this.today(m, companyId)))
        throw badRequest(
          'VALIDATION_FAILED',
          'A closed day in the past stays on record.',
        );
      await repo.delete({ id, companyId });
      await this.log(
        m,
        user,
        companyId,
        REOPENED,
        `${usDate(day.date)} is open again.`,
      );
      return this.read(m, companyId);
    });
  }

  /** For deadlines set from now on. Orders keep the dates and times they have. */
  async setTimeZone(
    user: AuthUser,
    locationId: string,
    timeZone: string,
  ): Promise<DeadlineSettings> {
    const companyId = await this.ownerCompany(user);
    return this.ds.transaction(async (m) => {
      await this.lock(m, companyId);
      const repo = m.getRepository(DiagoneLocationEntity);
      const location = await repo.findOneBy({ id: locationId, companyId });
      if (!location) throw notFound('Location');
      if (location.timeZone !== timeZone) {
        await repo.update(location.id, { timeZone });
        await this.log(
          m,
          user,
          companyId,
          ZONE,
          `${location.name}: ${location.timeZone} to ${timeZone}.`,
        );
      }
      return this.read(m, companyId);
    });
  }

  async history(user: AuthUser, q: PaginationQueryDto) {
    const companyId = await this.ownerCompany(user);
    const [rows, total] = await this.ds
      .getRepository(AuditEventEntity)
      .findAndCount({
        where: {
          companyId,
          entityId: companyId,
          action: In([CHANGED, CLOSED, REOPENED, ZONE]),
        },
        order: { at: 'DESC', id: 'DESC' },
        skip: q.offset,
        take: q.limit,
      });
    return new Paged(
      await this.audit.toDtos(rows, companyId),
      total,
      q.limit,
      q.offset,
    );
  }

  private async read(
    m: EntityManager,
    companyId: string,
  ): Promise<DeadlineSettings> {
    const today = await this.today(m, companyId);
    const { holidays } = await this.calendars.load(m, companyId);
    const locations = await m.getRepository(DiagoneLocationEntity).find({
      where: { companyId, isActive: true },
      order: { name: 'ASC' },
    });
    const row = await m
      .getRepository(CompanyDeadlineEntity)
      .findOneBy({ companyId });
    const days = await m.getRepository(CompanyClosedDayEntity).find({
      where: { companyId, date: MoreThanOrEqual(today) },
      order: { date: 'ASC' },
    });
    const rules = toRules(row ?? DEFAULT_DEADLINE_RULES);
    return {
      rules,
      defaults: { ...DEFAULT_DEADLINE_RULES },
      limits: DEADLINE_LIMITS,
      decisionDays: decisionDays(rules),
      bookingNoticeDays: bookingNoticeDays(rules),
      version: row?.version ?? 0,
      closedDays: days.map(({ id, date, reason }) => ({ id, date, reason })),
      holidays: holidays.filter((d) => d >= today).sort(),
      locations: locations.map(({ id, name, state, timeZone }) => ({
        id,
        name,
        state,
        timeZone,
      })),
      timeZones: [...US_TIME_ZONES],
    };
  }

  /** The earliest date it is now at any of the company's locations. */
  private async today(m: EntityManager, companyId: string): Promise<string> {
    const locations = await m.getRepository(DiagoneLocationEntity).find({
      where: { companyId },
      select: { id: true, timeZone: true },
    });
    const zones = locations.map((l) => l.timeZone);
    return (zones.length ? zones : [DEFAULT_TIME_ZONE])
      .map((z) => todayIn(z))
      .sort()[0];
  }

  /** Visits that still hold their time on this day, in this company. */
  private visitsOn(
    m: EntityManager,
    companyId: string,
    date: string,
  ): Promise<ClosedDayVisit[]> {
    return m
      .getRepository(AppointmentEntity)
      .createQueryBuilder('a')
      .innerJoin(OrderEntity, 'o', 'o.id = a.orderId')
      .select(['o.id AS "orderId"', 'o.order_number AS "orderNumber"'])
      .where('o.company_id = :companyId AND a.date = :date', {
        companyId,
        date,
      })
      .andWhere("a.status IN ('requested', 'scheduled', 'in_progress')")
      .andWhere("o.status NOT IN ('draft', 'cancelled')")
      .orderBy('o.order_number')
      .getRawMany<ClosedDayVisit>();
  }

  /** Only the owner role. A custom role holding the same permission is refused, and recorded. */
  private async ownerCompany(user: AuthUser): Promise<string> {
    const companyId = companyOf(user);
    if (user.roleKey !== 'company_owner') {
      await this.audit.refused(user, {
        action: 'Access refused',
        detail:
          "Refused the company's deadlines: only the built-in Company Owner role may use them.",
      });
      throw forbidden('Only the company owner can open these settings.');
    }
    return companyId;
  }

  /** One change to a company's settings at a time. */
  private async lock(m: EntityManager, companyId: string): Promise<void> {
    await m
      .getRepository(CompanyEntity)
      .createQueryBuilder('c')
      .select('c.id')
      .setLock('pessimistic_write')
      .where('c.id = :companyId', { companyId })
      .getOneOrFail();
  }

  private log(
    m: EntityManager,
    user: AuthUser,
    companyId: string,
    action: string,
    detail: string,
  ): Promise<void> {
    return this.audit.log(
      user,
      { category: 'admin', action, detail, entityId: companyId },
      m,
    );
  }
}
