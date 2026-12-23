import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, LessThan } from 'typeorm';
import type { Env } from '../../config/env';
import { AuditService } from '../../core/audit.service';
import { NotifyService } from '../../core/notify.service';
import {
  AppointmentEntity,
  BookingHoldEntity,
  OrderEntity,
} from '../../database/entities';

/**
 * FR-08 hold sweep: an unconfirmed hold is released 1 business day before the
 * visit. The slot is freed, the order stays open and the clinic is told to re-pick.
 * Runs every minute; a Postgres advisory lock keeps it single-instance.
 */
@Injectable()
export class HoldSweeper {
  private readonly logger = new Logger('HoldSweeper');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(): Promise<void> {
    if (!this.config.get('RUN_SCHEDULER', { infer: true })) return;
    await this.releaseExpired().catch((e: Error) =>
      this.logger.error(e.message),
    );
  }

  async releaseExpired(now = new Date()): Promise<string[]> {
    return this.ds.transaction(async (m) => {
      const [{ locked }] = await m.query(
        'SELECT pg_try_advisory_xact_lock(778899) AS locked',
      );
      if (!locked) return [];
      const holds = await m
        .getRepository(BookingHoldEntity)
        .find({ where: { status: 'active', releaseAt: LessThan(now) } });
      if (!holds.length) return [];
      const orders = await m
        .getRepository(OrderEntity)
        .find({
          where: {
            id: In(holds.map((h) => h.orderId)),
            status: In(['new', 'insurance_verified']),
          },
        });
      for (const o of orders) {
        const hold = holds.find((h) => h.orderId === o.id)!;
        await m
          .getRepository(BookingHoldEntity)
          .update(hold.id, { status: 'expired' });
        await m
          .getRepository(AppointmentEntity)
          .update({ orderId: o.id }, { status: 'cancelled' });
        await this.audit.log(
          { system: 'Hold sweeper' },
          {
            category: 'booking',
            action: 'Hold released',
            detail:
              'No decision before the release time. The window was freed; pick a new one.',
            entityId: o.id,
          },
          m,
        );
        await this.notify.notify(
          m,
          ['clinic', 'doctor', 'operations'],
          'Held window released',
          `${o.orderNumber}: the held window was released. Pick a new window.`,
          `order-${o.id}`,
          o.id,
        );
      }
      if (orders.length)
        this.logger.log(`Released ${orders.length} expired hold(s).`);
      return orders.map((o) => o.id);
    });
  }
}
