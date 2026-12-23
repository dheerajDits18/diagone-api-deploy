import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import type {
  AppNotification,
  MessageThread,
  Task,
} from '../../contracts/domain';
import type { AuthUser } from '../../common/auth-user';
import { forbidden, notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import { AuditService } from '../../core/audit.service';
import {
  MessageItemEntity,
  MessageThreadEntity,
  NotificationEntity,
  NotificationReadEntity,
  OrderEntity,
  TaskEntity,
  ThreadReadEntity,
} from '../../database/entities';
import { AccessPolicyService } from '../../core/access-policy.service';

/** Super Admin sees every queue; everyone else sees items addressed to their role (or to them). */
const visibleTo = (
  user: AuthUser,
  audience: string[],
  userId?: string | null,
) => user.isSuperAdmin || audience.includes(user.roleKey) || userId === user.id;

/** Notifications, tasks and message threads (FR-18). Read state is per user. */
@Injectable()
export class CommsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly access: AccessPolicyService,
  ) {}

  private audienceWhere(user: AuthUser, alias: string) {
    return user.isSuperAdmin
      ? '1=1'
      : `(:role = ANY(${alias}.audience) OR ${alias}.user_id = :uid)`;
  }

  /** Practice users only see items for their own practice's orders. */
  private async orderVisible(
    user: AuthUser,
    orderIds: string[],
  ): Promise<Set<string>> {
    if (!orderIds.length || user.isSuperAdmin || user.scope === 'all')
      return new Set(orderIds);
    const orders = await this.ds
      .getRepository(OrderEntity)
      .find({ where: { id: In(orderIds) }, relations: { appointment: true } });
    return new Set(
      orders.filter((o) => this.access.canSeeOrder(user, o)).map((o) => o.id),
    );
  }

  async notifications(user: AuthUser, limit = 50): Promise<AppNotification[]> {
    const rows = await this.ds
      .getRepository(NotificationEntity)
      .createQueryBuilder('n')
      .leftJoinAndSelect('n.reads', 'r', 'r.user_id = :uid', { uid: user.id })
      .where(this.audienceWhere(user, 'n'), {
        role: user.roleKey,
        uid: user.id,
      })
      .orderBy('n.at', 'DESC')
      .take(Math.min(limit, 200))
      .getMany();
    const ok = await this.orderVisible(
      user,
      rows.map((n) => n.orderId).filter((x): x is string => !!x),
    );
    return rows
      .filter((n) => !n.orderId || ok.has(n.orderId))
      .map((n) => ({
        id: n.id,
        audience: n.audience,
        title: n.title,
        body: n.body,
        at: n.at.toISOString(),
        read: n.reads.length > 0,
        ...(n.route ? { route: n.route } : {}),
      }));
  }

  async markRead(user: AuthUser, id: string): Promise<void> {
    const n = await this.ds
      .getRepository(NotificationEntity)
      .findOne({ where: { id } });
    if (!n || !visibleTo(user, n.audience, n.userId))
      throw notFound('Notification');
    await this.ds
      .getRepository(NotificationReadEntity)
      .upsert({ notificationId: id, userId: user.id }, [
        'notificationId',
        'userId',
      ]);
  }

  async markAllRead(user: AuthUser): Promise<{ marked: number }> {
    const list = (await this.notifications(user, 200)).filter((n) => !n.read);
    if (list.length)
      await this.ds.getRepository(NotificationReadEntity).upsert(
        list.map((n) => ({ notificationId: n.id, userId: user.id })),
        ['notificationId', 'userId'],
      );
    return { marked: list.length };
  }

  async tasks(user: AuthUser, includeDone = true): Promise<Task[]> {
    const qb = this.ds
      .getRepository(TaskEntity)
      .createQueryBuilder('t')
      .where(this.audienceWhere(user, 't').replace('user_id', 'assignee_id'), {
        role: user.roleKey,
        uid: user.id,
      });
    if (!includeDone) qb.andWhere('t.done = false');
    const rows = await qb
      .orderBy('t.done', 'ASC')
      .addOrderBy('t.due', 'ASC')
      .take(300)
      .getMany();
    const ok = await this.orderVisible(
      user,
      rows.map((t) => t.orderId).filter((x): x is string => !!x),
    );
    return rows
      .filter((t) => !t.orderId || ok.has(t.orderId))
      .map((t) => ({
        id: t.id,
        audience: t.audience,
        title: t.title,
        ...(t.orderId ? { orderId: t.orderId } : {}),
        due: t.due,
        done: t.done,
      }));
  }

  async setTaskDone(user: AuthUser, id: string, done?: boolean): Promise<Task> {
    const t = await this.ds
      .getRepository(TaskEntity)
      .findOne({ where: { id } });
    if (!t || !visibleTo(user, t.audience, t.assigneeId))
      throw notFound('Task');
    const next = done ?? !t.done;
    await this.ds
      .getRepository(TaskEntity)
      .update(id, { done: next, completedAt: next ? new Date() : null });
    return {
      id: t.id,
      audience: t.audience,
      title: t.title,
      ...(t.orderId ? { orderId: t.orderId } : {}),
      due: t.due,
      done: next,
    };
  }

  /* --------------------------- messages --------------------------- */

  private async threadDto(
    user: AuthUser,
    t: MessageThreadEntity,
  ): Promise<MessageThread> {
    const read = await this.ds
      .getRepository(ThreadReadEntity)
      .findOne({ where: { threadId: t.id, userId: user.id } });
    const msgs = [...(t.messages ?? [])].sort((a, b) => +a.at - +b.at);
    const mine = (m: MessageItemEntity) =>
      m.fromUserId ? m.fromUserId === user.id : m.fromRole === user.roleKey;
    const last = msgs[msgs.length - 1];
    const unread =
      !!last && !mine(last) && (!read || read.lastReadAt < last.at);
    return {
      id: t.id,
      subject: t.subject,
      counterpart: t.counterpart,
      counterpartKind: t.counterpartKind,
      ...(t.orderId ? { orderId: t.orderId } : {}),
      audience: t.audience,
      unread,
      messages: msgs.map((m) => ({
        id: m.id,
        from: m.fromName,
        body: m.body,
        at: m.at.toISOString(),
        mine: mine(m),
      })),
    };
  }

  async threads(user: AuthUser): Promise<MessageThread[]> {
    const rows = await this.ds
      .getRepository(MessageThreadEntity)
      .createQueryBuilder('t')
      .leftJoinAndSelect('t.messages', 'm')
      .where(user.isSuperAdmin ? '1=1' : ':role = ANY(t.audience)', {
        role: user.roleKey,
      })
      .getMany();
    const ok = await this.orderVisible(
      user,
      rows.map((t) => t.orderId).filter((x): x is string => !!x),
    );
    const visible = rows.filter(
      (t) =>
        !t.orderId ||
        ok.has(t.orderId) ||
        t.counterpartKind !== 'practice' ||
        user.scope !== 'practice',
    );
    const dtos = await Promise.all(visible.map((t) => this.threadDto(user, t)));
    return dtos.sort((a, b) =>
      (b.messages.at(-1)?.at ?? '').localeCompare(a.messages.at(-1)?.at ?? ''),
    );
  }

  private async loadThread(
    user: AuthUser,
    id: string,
  ): Promise<MessageThreadEntity> {
    const t = await this.ds
      .getRepository(MessageThreadEntity)
      .findOne({ where: { id }, relations: { messages: true } });
    if (!t || !(user.isSuperAdmin || t.audience.includes(user.roleKey)))
      throw notFound('Thread');
    return t;
  }

  async thread(user: AuthUser, id: string): Promise<MessageThread> {
    return this.threadDto(user, await this.loadThread(user, id));
  }

  async send(user: AuthUser, id: string, body: string): Promise<MessageThread> {
    const t = await this.loadThread(user, id);
    await this.ds
      .getRepository(MessageItemEntity)
      .insert({
        id: newId(),
        threadId: t.id,
        fromName: user.name,
        fromUserId: user.id,
        fromRole: user.roleKey,
        body,
        at: new Date(),
      });
    await this.markThreadRead(user, id);
    await this.audit.log(user, {
      category: 'order',
      action: 'Message sent',
      detail: `Reply in "${t.subject}".`,
      entityId: t.orderId ?? t.id,
      sensitive: t.counterpartKind === 'patient',
    });
    return this.thread(user, id);
  }

  async start(
    user: AuthUser,
    dto: {
      subject: string;
      counterpart: string;
      counterpartKind: 'practice' | 'patient' | 'team';
      body: string;
      orderId?: string;
      audience?: string[];
    },
  ): Promise<MessageThread> {
    if (
      dto.counterpartKind === 'patient' &&
      user.scope === 'practice' &&
      !user.isSuperAdmin
    )
      throw forbidden('Patient messages are sent by Diagone operations.');
    if (dto.orderId) {
      const ok = await this.orderVisible(user, [dto.orderId]);
      if (!ok.has(dto.orderId)) throw notFound('Order');
    }
    const id = newId();
    const audience = [
      ...new Set([
        ...(dto.audience ?? ['operations', 'clinic', 'doctor', 'technician']),
        user.roleKey,
      ]),
    ];
    await this.ds.transaction(async (m) => {
      await m
        .getRepository(MessageThreadEntity)
        .insert({
          id,
          subject: dto.subject,
          counterpart: dto.counterpart,
          counterpartKind: dto.counterpartKind,
          orderId: dto.orderId ?? null,
          audience,
        });
      await m
        .getRepository(MessageItemEntity)
        .insert({
          id: newId(),
          threadId: id,
          fromName: user.name,
          fromUserId: user.id,
          fromRole: user.roleKey,
          body: dto.body,
          at: new Date(),
        });
      await this.audit.log(
        user,
        {
          category: 'order',
          action: 'Message sent',
          detail: `${dto.subject} to ${dto.counterpartKind === 'patient' ? 'patient' : dto.counterpart}.`,
          entityId: dto.orderId,
          sensitive: dto.counterpartKind === 'patient',
        },
        m,
      );
    });
    await this.markThreadRead(user, id);
    return this.thread(user, id);
  }

  async markThreadRead(user: AuthUser, id: string): Promise<void> {
    await this.loadThread(user, id);
    await this.ds
      .getRepository(ThreadReadEntity)
      .upsert({ threadId: id, userId: user.id, lastReadAt: new Date() }, [
        'threadId',
        'userId',
      ]);
  }
}
