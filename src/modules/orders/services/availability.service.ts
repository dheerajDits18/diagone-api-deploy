import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, type EntityManager } from 'typeorm';
import type { AuthUser } from '../../../common/auth-user';
import { companyKey } from '../../../core/access-policy.service';
import type { CapacityDay, DiagoneLocation } from '../../../contracts/domain';
import {
  addBusinessDays,
  addDays,
  isBusinessDay,
  type ISODate,
} from '../../../common/utils/dates';
import { TIME_WINDOWS, distanceMiles } from '../../../common/utils/scheduling';
import { bookingNoticeDays } from '../../../common/utils/deadline-rules';
import { todayIn } from '../../../common/utils/time-zones';
import { CompanyCalendarService } from '../../../core/company-calendar.service';
import { badRequest, notFound } from '../../../common/errors';
import { NO_ID } from '../../../common/utils/ids';
import {
  AppointmentEntity,
  BookingHoldEntity,
  DiagoneLocationEntity,
  OrderEntity,
  PracticeLocationEntity,
  TechnicianEntity,
  TechnicianLeaveEntity,
  UserEntity,
} from '../../../database/entities';

export interface WindowAvailability {
  windowId: string;
  start: string;
  end: string;
  /** Free eligible technicians minus unassigned holds. */
  capacity: number;
  available: boolean;
}

export interface DayAvailability {
  date: string;
  /** Inside the portal's minimum lead time (Diagone can still book directly). */
  tooSoon: boolean;
  windows: WindowAvailability[];
}

/** Longest range `capacity` answers in one call: a month view with its edge weeks. */
export const CAPACITY_MAX_DAYS = 62;

export function locationDto(l: DiagoneLocationEntity): DiagoneLocation {
  return {
    id: l.id,
    name: l.name,
    address: {
      line1: l.addressLine1,
      city: l.city,
      state: l.state,
      zip: l.postalCode,
    },
    geo: { lat: l.lat, lng: l.lng },
    phone: l.phone,
    reportSigner: l.reportSigner,
    timeZone: l.timeZone,
  };
}

/**
 * Pooled availability (FR-07): a window is open when at least one technician at
 * the location is free in it and skilled for every ordered test, after
 * subtracting portal holds that have no technician yet. Computed live, never cached.
 */
@Injectable()
export class AvailabilityService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly calendar: CompanyCalendarService,
  ) {}

  /** Transaction-scoped advisory lock on one location/date/window so two holds cannot take the last seat. */
  async lockWindow(
    m: EntityManager,
    locationId: string,
    date: string,
    windowId: string,
  ): Promise<void> {
    await m.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `slot:${locationId}:${date}:${windowId}`,
    ]);
  }

  /** Technicians at the location, active, skilled for every test and not on leave that day. */
  async eligibleTechnicians(
    m: EntityManager,
    locationId: string,
    testIds: string[],
    date?: string,
  ): Promise<TechnicianEntity[]> {
    const techs = await m
      .getRepository(TechnicianEntity)
      .find({ where: { locationId } });
    const inactive = new Set(
      (
        await m.getRepository(UserEntity).find({
          where: {
            technicianId: In(techs.map((t) => t.id)),
            status: 'inactive',
          },
          select: { technicianId: true },
        })
      ).map((u) => u.technicianId),
    );
    const leave = date
      ? new Set(
          (
            await m
              .getRepository(TechnicianLeaveEntity)
              .find({ where: { date } })
          ).map((l) => l.technicianId),
        )
      : new Set<string>();
    return techs.filter(
      (t) =>
        !inactive.has(t.id) &&
        !leave.has(t.id) &&
        testIds.every((id) => t.skills.includes(id)),
    );
  }

  /** Booked technician sessions and unassigned holds for the given dates at a location. */
  private async occupancy(
    m: EntityManager,
    locationId: string,
    dates: string[],
    excludeOrderId?: string,
  ) {
    const rows = await m
      .getRepository(AppointmentEntity)
      .createQueryBuilder('a')
      .innerJoin(OrderEntity, 'o', 'o.id = a.orderId')
      .leftJoin(BookingHoldEntity, 'h', 'h.orderId = a.orderId')
      .select([
        'a.date AS date',
        'a.window_id AS "windowId"',
        'a.technician_id AS "technicianId"',
        'o.diagone_location_id AS "locationId"',
        'o.id AS "orderId"',
        'h.status AS "holdStatus"',
        'o.status AS "orderStatus"',
      ])
      .where('a.date IN (:...dates)', {
        dates: dates.length ? dates : ['0000-00-00'],
      })
      .andWhere("a.status NOT IN ('cancelled', 'no_show')")
      .andWhere("o.status NOT IN ('cancelled', 'draft')")
      .getRawMany<{
        date: string;
        windowId: string;
        technicianId: string | null;
        locationId: string;
        orderId: string;
        holdStatus: string | null;
      }>();
    const booked = new Set<string>(); // tech|date|window
    const holds = new Map<string, number>(); // date|window at this location
    for (const r of rows) {
      if (r.orderId === excludeOrderId) continue;
      if (r.holdStatus === 'released' || r.holdStatus === 'expired') continue;
      if (r.technicianId)
        booked.add(`${r.technicianId}|${r.date}|${r.windowId}`);
      else if (r.locationId === locationId)
        holds.set(
          `${r.date}|${r.windowId}`,
          (holds.get(`${r.date}|${r.windowId}`) ?? 0) + 1,
        );
    }
    return { booked, holds };
  }

  async windowCapacity(
    m: EntityManager,
    locationId: string,
    testIds: string[],
    date: string,
    windowId: string,
    closed: ReadonlySet<ISODate>,
    excludeOrderId?: string,
  ): Promise<number> {
    if (!isBusinessDay(date, closed)) return 0;
    const techs = await this.eligibleTechnicians(m, locationId, testIds, date);
    const occ = await this.occupancy(m, locationId, [date], excludeOrderId);
    const free = techs.filter(
      (t) => !occ.booked.has(`${t.id}|${date}|${windowId}`),
    ).length;
    return Math.max(0, free - (occ.holds.get(`${date}|${windowId}`) ?? 0));
  }

  /** Free, eligible technicians for one window (operator confirm / direct booking). */
  async freeTechnicians(
    m: EntityManager,
    locationId: string,
    testIds: string[],
    date: string,
    windowId: string,
    excludeOrderId?: string,
  ): Promise<TechnicianEntity[]> {
    const techs = await this.eligibleTechnicians(m, locationId, testIds, date);
    const occ = await this.occupancy(m, locationId, [date], excludeOrderId);
    return techs.filter((t) => !occ.booked.has(`${t.id}|${date}|${windowId}`));
  }

  async availability(
    user: AuthUser,
    locationId: string,
    testIds: string[],
    fromDate: string | undefined,
    days: number,
    excludeOrderId?: string,
  ): Promise<DayAvailability[]> {
    const m = this.ds.manager;
    // Another company's location is not found; its technicians are never counted.
    const company = companyKey(user);
    const location = await m
      .getRepository(DiagoneLocationEntity)
      .findOne({ where: { id: locationId, companyId: company } });
    if (!location) throw notFound('Diagone location');
    const { rules, closed } = await this.calendar.load(m, company);
    const today = todayIn(location.timeZone);
    const from = fromDate ?? today;
    const dates: string[] = [];
    let cur = isBusinessDay(from, closed)
      ? from
      : addBusinessDays(from, 1, closed);
    while (dates.length < days) {
      dates.push(cur);
      cur = addBusinessDays(cur, 1, closed);
    }
    const earliest = addBusinessDays(today, bookingNoticeDays(rules), closed);
    const occ = await this.occupancy(m, locationId, dates, excludeOrderId);
    const out: DayAvailability[] = [];
    for (const date of dates) {
      const techs = await this.eligibleTechnicians(
        m,
        locationId,
        testIds,
        date,
      );
      out.push({
        date,
        tooSoon: date < earliest,
        windows: TIME_WINDOWS.map((w) => {
          const free = techs.filter(
            (t) => !occ.booked.has(`${t.id}|${date}|${w.id}`),
          ).length;
          const capacity = Math.max(
            0,
            free - (occ.holds.get(`${date}|${w.id}`) ?? 0),
          );
          return {
            windowId: w.id,
            start: w.start,
            end: w.end,
            capacity,
            available: capacity > 0,
          };
        }),
      });
    }
    return out;
  }

  /**
   * Sessions per business day (and closed day that still has visits), location and window for the operations schedule: every active
   * technician who is not on leave, whatever their skills. `booked` counts assigned sessions plus
   * holds without a technician, as `windowCapacity` does when booking.
   */
  async capacity(
    user: AuthUser,
    from: string,
    to: string,
    locationId?: string,
  ): Promise<CapacityDay[]> {
    if (to < from)
      throw badRequest(
        'VALIDATION_FAILED',
        'The end date must not be before the start date.',
      );
    if (addDays(from, CAPACITY_MAX_DAYS - 1) < to)
      throw badRequest(
        'VALIDATION_FAILED',
        `Ask for at most ${CAPACITY_MAX_DAYS} days at a time.`,
      );
    const m = this.ds.manager;
    const company = companyKey(user);
    const locations = await m.getRepository(DiagoneLocationEntity).find({
      where: locationId
        ? { id: locationId, companyId: company }
        : { companyId: company, isActive: true },
      order: { name: 'ASC' },
    });
    if (locationId && !locations.length) throw notFound('Diagone location');
    const { closed } = await this.calendar.load(m, company);
    const dates: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1))
      // Weekends never have visits; a holiday or closed day can, when it was closed after booking.
      if (isBusinessDay(d, new Set())) dates.push(d);
    if (!dates.length || !locations.length)
      return dates
        .filter((d) => !closed.has(d))
        .map((date) => ({ date, closed: false, locations: [] }));

    const techs = await m
      .getRepository(TechnicianEntity)
      .find({ where: { locationId: In(locations.map((l) => l.id)) } });
    const techIds = techs.length ? techs.map((t) => t.id) : [NO_ID];
    const inactive = new Set(
      (
        await m.getRepository(UserEntity).find({
          where: { technicianId: In(techIds), status: 'inactive' },
          select: { technicianId: true },
        })
      ).map((u) => u.technicianId),
    );
    const onLeave = new Set(
      (
        await m
          .getRepository(TechnicianLeaveEntity)
          .find({ where: { technicianId: In(techIds), date: In(dates) } })
      ).map((l) => `${l.technicianId}|${l.date}`),
    );
    const occ = new Map<
      string,
      Awaited<ReturnType<AvailabilityService['occupancy']>>
    >();
    for (const l of locations)
      occ.set(l.id, await this.occupancy(m, l.id, dates));

    const days = dates.map((date) => ({
      date,
      closed: closed.has(date),
      locations: locations.map((l) => {
        const working = techs.filter(
          (t) =>
            t.locationId === l.id &&
            !inactive.has(t.id) &&
            !onLeave.has(`${t.id}|${date}`),
        );
        const { booked, holds } = occ.get(l.id)!;
        return {
          locationId: l.id,
          windows: TIME_WINDOWS.map((w) => {
            if (closed.has(date)) {
              // Only the visits that are still there: nothing is free.
              const visits =
                techs.filter(
                  (t) =>
                    t.locationId === l.id &&
                    booked.has(`${t.id}|${date}|${w.id}`),
                ).length + (holds.get(`${date}|${w.id}`) ?? 0);
              return {
                windowId: w.id,
                start: w.start,
                end: w.end,
                capacity: visits,
                booked: visits,
                free: 0,
              };
            }
            const busy = working.filter((t) =>
              booked.has(`${t.id}|${date}|${w.id}`),
            ).length;
            const free = Math.max(
              0,
              working.length - busy - (holds.get(`${date}|${w.id}`) ?? 0),
            );
            return {
              windowId: w.id,
              start: w.start,
              end: w.end,
              capacity: working.length,
              booked: working.length - free,
              free,
            };
          }),
        };
      }),
    }));
    return days.filter(
      (d) =>
        !d.closed ||
        d.locations.some((l) => l.windows.some((w) => w.booked > 0)),
    );
  }

  /** FR-06: same-state Diagone locations nearest first; if none in that state, the nearest anywhere. */
  async suggestions(user: AuthUser, practiceLocationId: string, limit = 5) {
    const company = companyKey(user);
    const pl = await this.ds.getRepository(PracticeLocationEntity).findOne({
      where: { id: practiceLocationId, practice: { companyId: company } },
    });
    if (!pl) throw notFound('Practice location');
    const locs = await this.ds
      .getRepository(DiagoneLocationEntity)
      .find({ where: { isActive: true, companyId: company } });
    const all = locs
      .map((l) => ({
        location: locationDto(l),
        miles:
          Math.round(
            distanceMiles(
              { lat: pl.lat, lng: pl.lng },
              { lat: l.lat, lng: l.lng },
            ) * 10,
          ) / 10,
        sameState: l.state === pl.state,
      }))
      .sort((a, b) => a.miles - b.miles);
    const same = all.filter((s) => s.sameState);
    return {
      practiceLocationId,
      practiceId: pl.practiceId,
      items: (same.length ? same : all).slice(0, limit),
    };
  }
}
