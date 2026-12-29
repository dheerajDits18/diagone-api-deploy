import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, type EntityManager } from 'typeorm';
import {
  AccessPolicyService,
  companyKey,
} from '../../../core/access-policy.service';
import type {
  CalendarSession,
  MoveToTodayOptions,
  SlotConfig,
} from '../../../contracts/domain';
import { isBusinessDay } from '../../../common/utils/dates';
import type { AuthUser } from '../../../common/auth-user';
import { badRequest, conflict, notFound } from '../../../common/errors';
import { Paged } from '../../../common/interceptors/response.interceptor';
import { newId } from '../../../common/utils/ids';
import {
  assertHoldLasts,
  computeHold,
  TIME_WINDOWS,
} from '../../../common/utils/scheduling';
import { AuditService } from '../../../core/audit.service';
import {
  CompanyCalendarService,
  type CompanyCalendar,
} from '../../../core/company-calendar.service';
import { NotifyService } from '../../../core/notify.service';
import {
  AppointmentEntity,
  BookingHoldEntity,
  DiagoneLocationEntity,
  OrderEntity,
  OrderTestEntity,
  PatientEntity,
  PracticeEntity,
  SlotConfigEntity,
  TechnicianEntity,
} from '../../../database/entities';
import type {
  CreateSlotConfigDto,
  ListSlotConfigsQueryDto,
} from '../dto/booking.dto';
import { toOrderDto, type OrderDto } from '../order.mapper';
import {
  assertTransition,
  isInsuranceSettled,
  NO_PREPARATION_GIVEN,
} from '../order-state';
import { AvailabilityService } from './availability.service';
import { OrderStore } from './order-store.service';

@Injectable()
export class BookingService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
    private readonly availability: AvailabilityService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly access: AccessPolicyService,
    private readonly calendars: CompanyCalendarService,
  ) {}

  /** Free, skilled technicians for an order's requested window (operator confirm screen). */
  async eligibleForOrder(
    user: AuthUser,
    orderId: string,
    date?: string,
    windowId?: string,
  ) {
    const order = await this.store.load(this.ds.manager, user, orderId);
    const d = date ?? order.appointment?.date;
    const w = windowId ?? order.appointment?.windowId;
    if (!d || !w)
      throw badRequest(
        'VALIDATION_FAILED',
        'The order has no requested window; pass date and windowId.',
      );
    const testIds = order.tests.map((t) => t.testId);
    const free = await this.availability.freeTechnicians(
      this.ds.manager,
      order.diagoneLocationId,
      testIds,
      d,
      w,
      order.id,
    );
    return {
      date: d,
      windowId: w,
      technicians: free.map((t) => ({
        id: t.id,
        name: t.name,
        locationId: t.locationId,
        skills: t.skills,
      })),
    };
  }

  /** LLD 4.4.7: confirm the hold and assign a technician. Requires verified insurance. */
  async confirm(
    user: AuthUser,
    orderId: string,
    technicianId: string,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, orderId, { lock: true });
      const appt = order.appointment;
      if (!appt)
        throw conflict(
          'ORDER_INVALID_STATE',
          'This order has no requested window.',
        );
      if (order.hold && ['released', 'expired'].includes(order.hold.status))
        throw conflict(
          'HOLD_EXPIRED',
          'The hold was released. Move the order to a new window first.',
        );
      // F1: asked of the tests too, because the status alone once missed a test added later.
      if (
        order.status !== 'insurance_verified' ||
        !order.tests.length ||
        !order.tests.every(isInsuranceSettled)
      ) {
        throw conflict(
          'INSURANCE_NOT_VERIFIED',
          'Verify insurance (or agree self-pay) for every test before confirming.',
          { from: order.status },
        );
      }
      if (!order.patientCallConfirmed) {
        throw conflict(
          'ORDER_INVALID_STATE',
          'Call the patient and record the call before confirming.',
          { missing: 'patient_call' },
        );
      }
      assertTransition(order.status, 'scheduled');
      await this.availability.lockWindow(
        m,
        order.diagoneLocationId,
        appt.date,
        appt.windowId,
      );
      await this.assertTechnicianFree(
        m,
        order,
        technicianId,
        appt.date,
        appt.windowId,
      );

      await m
        .getRepository(AppointmentEntity)
        .update(appt.id, { technicianId, status: 'scheduled' });
      if (order.hold)
        await m
          .getRepository(BookingHoldEntity)
          .update(order.hold.id, { status: 'confirmed' });
      await this.store.touch(m, order, { status: 'scheduled' });
      await this.store.pushHistory(m, order, 'confirmed', user);
      await this.notify.completeTasks(m, order.id, { audience: 'operations' });
      const tech = await m
        .getRepository(TechnicianEntity)
        .findOneByOrFail({ id: technicianId });
      await this.audit.log(
        user,
        {
          category: 'booking',
          action: 'Booking confirmed',
          detail: `Technician ${tech.name} assigned for ${appt.date} ${appt.windowId}.`,
          entityId: order.id,
        },
        m,
      );
      await this.notify.notify(
        m,
        ['clinic', 'doctor'],
        'Booking confirmed',
        `${order.orderNumber} confirmed for ${appt.date}.`,
        `order-${order.id}`,
        order.id,
      );
      await this.notify.notify(
        m,
        ['technician'],
        'New session assigned',
        `${order.orderNumber} on ${appt.date}.`,
        `order-${order.id}`,
        order.id,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, orderId));
  }

  /** Deadline decision "move to a later window", or a reschedule: new window, hold recalculated. */
  async move(
    user: AuthUser,
    orderId: string,
    date: string,
    windowId: string,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, orderId, { lock: true });
      if (
        !['new', 'insurance_verified', 'scheduled', 'no_show'].includes(
          order.status,
        )
      ) {
        throw conflict(
          'ORDER_INVALID_STATE',
          'Only open bookings can move to another window.',
          { from: order.status },
        );
      }
      const calendar = await this.calendars.load(m, order.companyId, {
        lock: true,
      });
      const hold = computeHold(date, {
        ...calendar,
        timeZone: await this.calendars.timeZone(m, order.diagoneLocationId),
      });
      assertHoldLasts(hold);
      await this.availability.lockWindow(
        m,
        order.diagoneLocationId,
        date,
        windowId,
      );
      const cap = await this.availability.windowCapacity(
        m,
        order.diagoneLocationId,
        order.tests.map((t) => t.testId),
        date,
        windowId,
        calendar.closed,
        order.id,
      );
      if (cap <= 0)
        throw conflict(
          'SLOT_UNAVAILABLE',
          'No technician is free in that window.',
          { date, windowId },
        );

      const allVerified = order.tests.every(isInsuranceSettled);
      const nextStatus = allVerified ? 'insurance_verified' : 'new';
      assertTransition(order.status, nextStatus);
      await m.getRepository(AppointmentEntity).upsert(
        {
          id: order.appointment?.id ?? newId(),
          orderId: order.id,
          date,
          windowId,
          technicianId: null,
          status: 'requested',
          startedAt: null,
        },
        ['orderId'],
      );
      await m.getRepository(BookingHoldEntity).upsert(
        {
          id: order.hold?.id ?? newId(),
          orderId: order.id,
          status: 'active',
          ...hold,
        },
        ['orderId'],
      );
      await this.store.touch(m, order, {
        status: nextStatus,
        patientCallConfirmed: false,
        ...NO_PREPARATION_GIVEN,
      });
      await this.store.pushHistory(m, order, 'rescheduled', user, {
        date,
        windowId,
      });
      await this.audit.log(
        user,
        {
          category: 'booking',
          action: 'Moved to a later window',
          detail: `New window ${date} ${windowId}. Hold recalculated.`,
          entityId: order.id,
        },
        m,
      );
      await this.notify.notify(
        m,
        ['clinic', 'doctor'],
        'Appointment moved',
        `${order.orderNumber} moved to ${date}.`,
        `order-${order.id}`,
        order.id,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, orderId));
  }

  /** Who is free today in each window, for a confirmed visit booked on another day (NS11). */
  async moveToTodayOptions(
    user: AuthUser,
    orderId: string,
  ): Promise<MoveToTodayOptions> {
    const m = this.ds.manager;
    const order = await this.store.load(m, user, orderId);
    const calendar = await this.calendars.load(m, order.companyId);
    const { appt, today } = await this.assertMovableToToday(m, order, calendar);
    const windows = await Promise.all(
      TIME_WINDOWS.map(async (w) => ({
        windowId: w.id,
        technicians: (
          await this.availability.freeTechnicians(
            m,
            order.diagoneLocationId,
            order.tests.map((t) => t.testId),
            today,
            w.id,
            order.id,
          )
        ).map(({ id, name }) => ({ id, name })),
      })),
    );
    return {
      date: today,
      windowId: appt.windowId,
      technicianId: appt.technicianId,
      windows,
    };
  }

  /**
   * NS11: the patient is here on another day than the booked one. The visit stays confirmed, and the
   * patient call, the preparation given, the time and the technician are kept, unless another time or
   * technician is given.
   */
  async moveToToday(
    user: AuthUser,
    orderId: string,
    pick: { windowId?: string; technicianId?: string },
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, orderId, { lock: true });
      const calendar = await this.calendars.load(m, order.companyId, {
        lock: true,
      });
      const { appt, today } = await this.assertMovableToToday(
        m,
        order,
        calendar,
      );
      const windowId = pick.windowId ?? appt.windowId;
      const technicianId = pick.technicianId ?? appt.technicianId!;
      await this.availability.lockWindow(
        m,
        order.diagoneLocationId,
        today,
        windowId,
      );
      await this.assertTechnicianFree(m, order, technicianId, today, windowId);
      await m
        .getRepository(AppointmentEntity)
        .update(appt.id, { date: today, windowId, technicianId });
      await this.store.touch(m, order);
      await this.store.pushHistory(m, order, 'rescheduled', user, {
        date: today,
        windowId,
      });
      await this.audit.log(
        user,
        {
          category: 'booking',
          action: 'Moved to today',
          detail: `From ${appt.date} ${appt.windowId} to ${today} ${windowId}. ${technicianId === appt.technicianId ? 'Same technician.' : 'Another technician assigned.'}`,
          entityId: order.id,
        },
        m,
      );
      await this.notify.notify(
        m,
        ['clinic', 'doctor', 'technician'],
        'Appointment moved to today',
        `${order.orderNumber} moved to ${today}.`,
        `order-${order.id}`,
        order.id,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, orderId));
  }

  private async assertMovableToToday(
    m: EntityManager,
    order: OrderEntity,
    calendar: CompanyCalendar,
  ): Promise<{ appt: AppointmentEntity; today: string }> {
    const appt = order.appointment;
    if (order.status !== 'scheduled' || !appt)
      throw conflict(
        'ORDER_INVALID_STATE',
        'Only a confirmed visit that has not started can move to today.',
        { from: order.status },
      );
    const today = await this.calendars.today(m, order.diagoneLocationId);
    if (appt.date === today)
      throw conflict('ORDER_INVALID_STATE', 'This visit is already today.');
    if (!isBusinessDay(today, calendar.closed))
      throw conflict(
        'ORDER_INVALID_STATE',
        'Today is a closed day, so no visit can be moved to it.',
        { today },
      );
    return { appt, today };
  }

  /**
   * Technician sessions (assigned appointments) for a location and date range. Scoped like the
   * order list: practice users see their practice's sessions, technicians their own (A2, SA4).
   */
  async calendar(
    user: AuthUser,
    locationId: string | undefined,
    from: string,
    to: string,
    technicianId?: string,
  ): Promise<CalendarSession[]> {
    // Names are never masked (only contact details and identifiers are), and every row is
    // already in the caller's scope, so this shows nothing GET /orders and /patients do not.
    const qb = this.ds
      .getRepository(AppointmentEntity)
      .createQueryBuilder('a')
      .innerJoin(OrderEntity, 'o', 'o.id = a.orderId')
      .innerJoin(PatientEntity, 'p', 'p.id = o.patientId')
      .innerJoin(PracticeEntity, 'pr', 'pr.id = o.practiceId')
      .select([
        'a.id AS id',
        'a.order_id AS "orderId"',
        'o.order_number AS "orderNumber"',
        'a.date AS date',
        'a.window_id AS "windowId"',
        'a.technician_id AS "technicianId"',
        'a.status AS status',
        'o.diagone_location_id AS "locationId"',
        'o.patient_id AS "patientId"',
        `p.first_name || ' ' || p.last_name AS "patientName"`,
        'o.practice_id AS "practiceId"',
        'pr.name AS "practiceName"',
        'o.status AS "orderStatus"',
        'o.patient_call_confirmed AS "patientCallConfirmed"',
      ])
      .addSelect(
        (sq) =>
          sq
            .select('COUNT(*)::int')
            .from(OrderTestEntity, 'ot')
            .where('ot.order_id = o.id'),
        'testCount',
      )
      .where('a.date BETWEEN :from AND :to', { from, to })
      .andWhere("o.status NOT IN ('draft', 'cancelled')");
    this.access.scopeOrders(qb, user, 'o', 'a');
    if (locationId)
      qb.andWhere('o.diagone_location_id = :locationId', { locationId });
    if (technicianId)
      qb.andWhere('a.technician_id = :technicianId', { technicianId });
    const rows = await qb
      .orderBy('a.date')
      .addOrderBy('a.window_id')
      .addOrderBy('o.order_number')
      .getRawMany<Omit<CalendarSession, 'nextStep' | 'warnings'>>();
    // NS12: from the loader the orders list uses, so both say the same.
    const orders = await this.store.loadMany(
      this.ds.manager,
      user,
      rows.map((r) => r.orderId),
    );
    const byId = new Map(orders.map((o) => [o.id, o]));
    return rows.map((r) => {
      const { nextStep, warnings } = byId.get(r.orderId)!;
      return { ...r, nextStep: nextStep!, warnings: warnings! };
    });
  }

  async listSlotConfigs(
    user: AuthUser,
    q: ListSlotConfigsQueryDto,
  ): Promise<Paged<SlotConfig>> {
    const own = (
      await this.ds
        .getRepository(DiagoneLocationEntity)
        .find({ where: { companyId: companyKey(user) }, select: { id: true } })
    ).map((l) => l.id);
    const ids = q.locationId ? own.filter((id) => id === q.locationId) : own;
    const [rows, total] = ids.length
      ? await this.ds.getRepository(SlotConfigEntity).findAndCount({
          where: { locationId: In(ids) },
          order: { createdAt: 'DESC', id: 'DESC' },
          skip: q.offset,
          take: q.limit,
        })
      : [[], 0];
    const items = rows.map((c) => ({
      id: c.id,
      locationId: c.locationId,
      occurrence: c.occurrence,
      startDate: c.startDate,
      endDate: c.endDate,
      windows: c.windows,
      createdAt: c.createdAt.toISOString(),
    }));
    return new Paged(items, total, q.limit, q.offset);
  }

  async addSlotConfig(
    user: AuthUser,
    dto: CreateSlotConfigDto,
  ): Promise<SlotConfig> {
    if (dto.endDate < dto.startDate)
      throw badRequest(
        'VALIDATION_FAILED',
        'endDate must be on or after startDate.',
      );
    if (
      !(await this.ds
        .getRepository(DiagoneLocationEntity)
        .exists({ where: { id: dto.locationId, companyId: companyKey(user) } }))
    )
      throw notFound('Diagone location');
    const row = { id: newId(), ...dto, createdAt: new Date() };
    await this.ds.transaction(async (m) => {
      await m.getRepository(SlotConfigEntity).insert(row);
      await this.audit.log(
        user,
        {
          category: 'booking',
          action: 'Open slots generated',
          detail: `${dto.occurrence} from ${dto.startDate} to ${dto.endDate}, ${dto.windows.length} slots a day.`,
          entityId: dto.locationId,
        },
        m,
      );
    });
    return { ...row, createdAt: row.createdAt.toISOString() };
  }

  private async assertTechnicianFree(
    m: EntityManager,
    order: OrderEntity,
    technicianId: string,
    date: string,
    windowId: string,
  ): Promise<void> {
    const testIds = order.tests.map((t) => t.testId);
    const free = await this.availability.freeTechnicians(
      m,
      order.diagoneLocationId,
      testIds,
      date,
      windowId,
      order.id,
    );
    if (!free.some((t) => t.id === technicianId)) {
      throw conflict(
        'TECHNICIAN_NOT_ELIGIBLE',
        'That technician is busy, on leave, at another location or not skilled for every test.',
        { technicianId },
      );
    }
  }
}
