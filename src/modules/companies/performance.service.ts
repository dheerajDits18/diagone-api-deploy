import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type SelectQueryBuilder } from 'typeorm';
import { companyOf, type AuthUser } from '../../common/auth-user';
import { forbidden } from '../../common/errors';
import { addDays } from '../../common/utils/dates';
import {
  reportDueStatus,
  UNSIGNED_REPORT,
} from '../../common/utils/deadline-rules';
import { todayIn } from '../../common/utils/time-zones';
import type {
  CompanyPerformance,
  OrderStatus,
  PerformanceDays,
} from '../../contracts/domain';
import { AccessPolicyService } from '../../core/access-policy.service';
import { AuditService } from '../../core/audit.service';
import { OrderEntity } from '../../database/entities';

const DAY_MS = 86_400_000;
const LATEST = 10;
const ELAPSED_MINUTES =
  'EXTRACT(EPOCH FROM (r.finalized_at - o.submitted_at)) / 60';

/** The figures on the owner's dashboard. Counted in the database; no patient column is ever selected. */
@Injectable()
export class PerformanceService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: AccessPolicyService,
    private readonly audit: AuditService,
  ) {}

  async get(
    user: AuthUser,
    days: PerformanceDays,
  ): Promise<CompanyPerformance> {
    await this.assertOwner(user);
    const now = new Date();
    const from = new Date(now.getTime() - days * DAY_MS);
    const [orderToSigned, latestSigned, waiting, overdueList, late, clinics] =
      await Promise.all([
        this.orderToSigned(user, from),
        this.latestSigned(user, from),
        this.unsigned(user).getCount(),
        this.overdue(user, now),
        this.signed(user, from)
          .innerJoin('o.diagoneLocation', 'l')
          .andWhere(
            '(r.finalized_at AT TIME ZONE l.time_zone)::date > o.report_due_date',
          )
          .getCount(),
        this.ordersByClinic(user, from),
      ]);
    return {
      days,
      orderToSigned,
      latestSigned,
      reports: {
        waiting,
        overdue: overdueList.length,
        overdueList,
        signedLate: late,
      },
      ordersByClinic: clinics,
    };
  }

  private async orderToSigned(
    user: AuthUser,
    from: Date,
  ): Promise<CompanyPerformance['orderToSigned']> {
    const row = await this.signed(user, from)
      .andWhere('o.submitted_at IS NOT NULL')
      .select('COUNT(*)::int', 'count')
      .addSelect(`ROUND(AVG(${ELAPSED_MINUTES}))::int`, 'averageMinutes')
      .addSelect(
        `ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY ${ELAPSED_MINUTES}))::numeric)::int`,
        'medianMinutes',
      )
      .getRawOne<CompanyPerformance['orderToSigned']>();
    return row!;
  }

  private async latestSigned(
    user: AuthUser,
    from: Date,
  ): Promise<CompanyPerformance['latestSigned']> {
    const rows = await this.signed(user, from)
      .innerJoin('o.practice', 'p')
      .andWhere('o.submitted_at IS NOT NULL')
      .select('o.id', 'orderId')
      .addSelect('o.order_number', 'orderNumber')
      .addSelect('p.name', 'clinic')
      .addSelect('o.submitted_at', 'submittedAt')
      .addSelect('r.finalized_at', 'signedAt')
      .addSelect(`ROUND(${ELAPSED_MINUTES})::int`, 'elapsedMinutes')
      .orderBy('r.finalized_at', 'DESC')
      .addOrderBy('o.id', 'DESC')
      .limit(LATEST)
      .getRawMany<{
        orderId: string;
        orderNumber: string;
        clinic: string;
        submittedAt: Date;
        signedAt: Date;
        elapsedMinutes: number;
      }>();
    return rows.map((r) => ({
      ...r,
      submittedAt: r.submittedAt.toISOString(),
      signedAt: r.signedAt.toISOString(),
    }));
  }

  /**
   * The database narrows the list to due dates that have passed somewhere; `reportDueStatus` then
   * decides with the date at each order's location, as it does on the orders list.
   */
  private async overdue(
    user: AuthUser,
    now: Date,
  ): Promise<CompanyPerformance['reports']['overdueList']> {
    const rows = await this.unsigned(user)
      .innerJoin('o.practice', 'p')
      .innerJoin('o.diagoneLocation', 'l')
      .andWhere('o.report_due_date < :latest', {
        latest: addDays(now.toISOString().slice(0, 10), 1),
      })
      .select('o.id', 'orderId')
      .addSelect('o.order_number', 'orderNumber')
      .addSelect('p.name', 'clinic')
      .addSelect('o.report_due_date', 'dueDate')
      .addSelect('o.status', 'status')
      .addSelect('l.time_zone', 'timeZone')
      .orderBy('o.report_due_date', 'ASC')
      .addOrderBy('o.order_number', 'ASC')
      .getRawMany<{
        orderId: string;
        orderNumber: string;
        clinic: string;
        dueDate: string;
        status: OrderStatus;
        timeZone: string;
      }>();
    return rows
      .filter(
        (r) =>
          reportDueStatus(
            {
              status: r.status,
              reportDueDate: r.dueDate,
              reportWarningDate: null,
            },
            todayIn(r.timeZone, now),
          ) === 'overdue',
      )
      .map(({ orderId, orderNumber, clinic, dueDate }) => ({
        orderId,
        orderNumber,
        clinic,
        dueDate,
      }));
  }

  /** A draft has no submitted time, so it is never counted. */
  private ordersByClinic(
    user: AuthUser,
    from: Date,
  ): Promise<CompanyPerformance['ordersByClinic']> {
    return this.orders(user)
      .innerJoin('o.practice', 'p')
      .andWhere('o.submitted_at >= :from', { from })
      .andWhere("o.status <> 'draft'")
      .select('p.id', 'clinicId')
      .addSelect('p.name', 'clinic')
      .addSelect('COUNT(*)::int', 'orders')
      .groupBy('p.id')
      .addGroupBy('p.name')
      .orderBy('COUNT(*)', 'DESC')
      .addOrderBy('p.name', 'ASC')
      .getRawMany<CompanyPerformance['ordersByClinic'][number]>();
  }

  private orders(user: AuthUser): SelectQueryBuilder<OrderEntity> {
    return this.access.scopeOrders(
      this.ds
        .getRepository(OrderEntity)
        .createQueryBuilder('o')
        .leftJoin('o.appointment', 'appt'),
      user,
    );
  }

  /** Reports still to be signed, also while the technician corrects results that were sent back (OP4). */
  private unsigned(user: AuthUser): SelectQueryBuilder<OrderEntity> {
    return this.orders(user)
      .andWhere('o.status IN (:...unsigned)', { unsigned: UNSIGNED_REPORT })
      .andWhere('o.results_submitted_at IS NOT NULL');
  }

  private signed(user: AuthUser, from: Date): SelectQueryBuilder<OrderEntity> {
    return this.orders(user)
      .innerJoin('o.report', 'r')
      .andWhere('r.finalized_at >= :from', { from });
  }

  /** Only the owner role. A custom role holding the same permission is refused, and recorded. */
  private async assertOwner(user: AuthUser): Promise<void> {
    companyOf(user);
    if (user.roleKey === 'company_owner') return;
    await this.audit.refused(user, {
      action: 'Access refused',
      detail:
        "Refused the company's performance figures: only the built-in Company Owner role may see them.",
    });
    throw forbidden('Only the company owner can see these figures.');
  }
}
