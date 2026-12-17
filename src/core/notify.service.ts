import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { In } from 'typeorm';
import { newId } from '../common/utils/ids';
import { NotificationEntity, TaskEntity } from '../database/entities';

/** In-app notifications and work-queue tasks, addressed to role keys. */
@Injectable()
export class NotifyService {
  async notify(m: EntityManager, audience: string[], title: string, body: string, route?: string, orderId?: string): Promise<void> {
    await m.getRepository(NotificationEntity).insert({ id: newId('n'), audience, userId: null, title, body, route: route ?? null, orderId: orderId ?? null, at: new Date() });
  }

  async addTask(m: EntityManager, audience: string[], title: string, due: string, orderId?: string, kind = 'general'): Promise<void> {
    await m.getRepository(TaskEntity).insert({ id: newId('tk'), audience, assigneeId: null, title, orderId: orderId ?? null, kind, due, done: false, completedAt: null });
  }

  /** Close open tasks for an order, optionally only those whose audience includes a role or whose kind matches. */
  async completeTasks(m: EntityManager, orderId: string, filter: { audience?: string; kind?: string } = {}): Promise<void> {
    const tasks = await m.getRepository(TaskEntity).find({ where: { orderId, done: false, ...(filter.kind ? { kind: filter.kind } : {}) } });
    const ids = tasks.filter((t) => !filter.audience || t.audience.includes(filter.audience)).map((t) => t.id);
    if (ids.length) await m.getRepository(TaskEntity).update({ id: In(ids) }, { done: true, completedAt: new Date() });
  }
}
