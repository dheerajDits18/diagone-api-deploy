import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import type { AppointmentRecord } from '../../../contracts/domain';
import type { AuthUser } from '../../../common/auth-user';
import { conflict, notFound } from '../../../common/errors';
import { todayISO } from '../../../common/utils/dates';
import { newId } from '../../../common/utils/ids';
import { AccessPolicyService } from '../../../core/access-policy.service';
import {
  AppointmentRecordEntity,
  OrderEntity,
  SignatureEntity,
  TestTypeEntity,
  type SignaturePurpose,
} from '../../../database/entities';
import type { SignatureInputDto } from '../dto/common.dto';
import { ORDER_RELATIONS } from '../order.mapper';

/** Shared loading, locking and history helpers for every order workflow. */
@Injectable()
export class OrderStore {
  constructor(private readonly access: AccessPolicyService) {}

  /** Loads an order with all children, enforcing the caller's scope (404 outside it). */
  async load(
    m: EntityManager,
    user: AuthUser | null,
    id: string,
    opts: { lock?: boolean } = {},
  ): Promise<OrderEntity> {
    if (opts.lock) {
      // Row lock serialises concurrent writes to the same order.
      const locked = await m
        .getRepository(OrderEntity)
        .createQueryBuilder('o')
        .setLock('pessimistic_write')
        .where('o.id = :id', { id })
        .getOne();
      if (!locked) throw notFound('Order');
    }
    const order = await m
      .getRepository(OrderEntity)
      .findOne({ where: { id }, relations: ORDER_RELATIONS });
    if (!order) throw notFound('Order');
    if (user) this.access.assertOrder(user, order);
    return order;
  }

  assertVersion(order: OrderEntity, version?: number): void {
    if (version !== undefined && version !== order.version) {
      throw conflict(
        'VERSION_CONFLICT',
        'Someone else changed this order. Reload and try again.',
        { expected: version, actual: order.version },
      );
    }
  }

  /** Bumps the order version and updated_at, even when only child rows changed. */
  async touch(
    m: EntityManager,
    order: OrderEntity,
    patch: Partial<OrderEntity> = {},
  ): Promise<void> {
    await m
      .getRepository(OrderEntity)
      .update(order.id, {
        ...patch,
        version: order.version + 1,
        updatedAt: new Date(),
      } as never);
  }

  async pushHistory(
    m: EntityManager,
    order: OrderEntity,
    status: AppointmentRecord['status'],
    editor: AuthUser,
    appt?: { date: string; windowId: string },
  ): Promise<void> {
    const a = appt ?? order.appointment;
    if (!a) return;
    await m.getRepository(AppointmentRecordEntity).insert({
      id: newId(),
      orderId: order.id,
      date: a.date,
      windowId: a.windowId,
      locationId: order.diagoneLocationId,
      assignedTests: order.tests?.length ?? 0,
      scheduledOn: todayISO(),
      status,
      editedAt: new Date(),
      editor: editor.name,
      editorId: editor.id,
    });
  }

  async testCodes(m: EntityManager): Promise<Map<string, TestTypeEntity>> {
    const tests = await m.getRepository(TestTypeEntity).find();
    return new Map(tests.map((t) => [t.id, t]));
  }

  /** Stores a pad signature with server-side time, IP and a content hash over what was signed. */
  async addSignature(
    m: EntityManager,
    user: AuthUser,
    orderId: string,
    purpose: SignaturePurpose,
    input: SignatureInputDto,
    content: unknown,
    opts: { orderTestId?: string; locked?: boolean } = {},
  ): Promise<SignatureEntity> {
    const signedAt = new Date();
    const contentHash =
      'sha256:' +
      createHash('sha256')
        .update(
          JSON.stringify({
            orderId,
            purpose,
            orderTestId: opts.orderTestId ?? null,
            content,
          }),
        )
        .digest('hex');
    const row: SignatureEntity = m.getRepository(SignatureEntity).create({
      id: newId(),
      orderId,
      orderTestId: opts.orderTestId ?? null,
      purpose,
      signerName: input.signerName,
      signerRole: input.signerRole,
      image: input.image ?? null,
      signedAt,
      device: input.device ?? 'Web portal',
      contentHash,
      capturedById: user.id,
      ipAddress: user.ip ?? null,
      locked: opts.locked ?? false,
    });
    await m.getRepository(SignatureEntity).insert(row);
    return row;
  }
}
