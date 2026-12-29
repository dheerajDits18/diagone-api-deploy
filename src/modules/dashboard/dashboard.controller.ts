import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { hasPermission, type AuthUser } from '../../common/auth-user';
import { CurrentUser } from '../../common/decorators';
import { UNSIGNED_REPORT } from '../../common/utils/deadline-rules';
import { addDays, todayISO } from '../../common/utils/dates';
import { AccessPolicyService } from '../../core/access-policy.service';
import { AuditService } from '../../core/audit.service';
import {
  AuditEventEntity,
  IntakeItemEntity,
  InvoiceEntity,
  OrderEntity,
} from '../../database/entities';

/** Role dashboards: KPI counts in the caller's scope, today's sessions and recent activity. */
@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: AccessPolicyService,
  ) {}

  @Get('summary')
  @ApiOperation({
    summary:
      'KPIs for the caller’s role and scope, today’s sessions and recent activity.',
  })
  async summary(@CurrentUser() user: AuthUser) {
    const today = todayISO();
    const base = () =>
      this.access.scopeOrders(
        this.ds
          .getRepository(OrderEntity)
          .createQueryBuilder('o')
          .leftJoin('o.appointment', 'appt'),
        user,
      );

    const statusRows = await base()
      .select('o.status', 'status')
      .addSelect('COUNT(*)::int', 'n')
      .groupBy('o.status')
      .getRawMany<{ status: string; n: number }>();
    const statusCounts = Object.fromEntries(
      statusRows.map((r) => [r.status, r.n]),
    );
    const count = (...s: string[]) =>
      s.reduce((sum, k) => sum + (statusCounts[k] ?? 0), 0);

    const sessions = await base()
      .andWhere('appt.date = :today', { today })
      .andWhere("appt.status IN ('scheduled', 'in_progress', 'completed')")
      .select([
        'o.id AS "orderId"',
        'o.patient_id AS "patientId"',
        'appt.window_id AS "windowId"',
        'appt.technician_id AS "technicianId"',
        'appt.status AS status',
      ])
      .orderBy('appt.window_id')
      .getRawMany();

    const overdueReports = await base()
      .andWhere('o.status IN (:...unsigned)', { unsigned: UNSIGNED_REPORT })
      .andWhere('o.reportDueDate < :today', { today })
      .getCount();
    const holdsAtDeadline = await base()
      .innerJoin('o.hold', 'h')
      .andWhere("h.status = 'active'")
      .andWhere('h.decisionDeadline < :soon', {
        soon: new Date(`${addDays(today, 1)}T23:59:59Z`),
      })
      .getCount();

    const kpis: Record<string, number> = {
      openOrders: count(
        'received',
        'needs_information',
        'new',
        'insurance_verified',
        'scheduled',
        'no_show',
        'test_in_progress',
      ),
      awaitingInsurance: count('new'),
      readyToConfirm: count('insurance_verified'),
      needsInformation: count('needs_information', 'received'),
      scheduled: count('scheduled'),
      awaitingDiagnosis: count('pending_result', 'report_in_progress'),
      overdueReports,
      holdsAtDeadline,
      deliveryFailed: count('delivery_failed'),
      finalized: count('result_finalized', 'delivered', 'closed'),
      sessionsToday: sessions.length,
    };
    if (hasPermission(user, 'intake:manage'))
      kpis.intakeInbox = await this.ds
        .getRepository(IntakeItemEntity)
        .count({ where: { status: In(['new', 'in_review']) } });

    let revenue: Record<string, number> | undefined;
    if (hasPermission(user, 'billing:manage')) {
      const rows = await this.ds
        .getRepository(InvoiceEntity)
        .createQueryBuilder('i')
        .innerJoin('i.lines', 'l')
        .select('i.status', 'status')
        .addSelect('SUM(l.amount)::int', 'cents')
        .groupBy('i.status')
        .getRawMany<{ status: string; cents: number }>();
      revenue = Object.fromEntries(rows.map((r) => [r.status, r.cents]));
    }

    const aq = this.ds
      .getRepository(AuditEventEntity)
      .createQueryBuilder('e')
      .where("e.category <> 'phi_access'")
      .orderBy('e.at', 'DESC')
      .take(10);
    if (!hasPermission(user, 'audit:view')) {
      const ids = (
        await base()
          .select('o.id', 'id')
          .orderBy('o.updatedAt', 'DESC')
          .limit(100)
          .getRawMany<{ id: string }>()
      ).map((r) => r.id);
      aq.andWhere('(e.entityId IN (:...ids) OR e.actorUserId = :uid)', {
        ids: ids.length ? ids : ['__none__'],
        uid: user.id,
      });
    }
    const recentActivity = (await aq.getMany()).map(AuditService.toDto);

    return {
      role: user.roleKey,
      today,
      statusCounts,
      kpis,
      ...(revenue ? { revenueByInvoiceStatus: revenue } : {}),
      sessionsToday: sessions,
      recentActivity,
    };
  }
}
