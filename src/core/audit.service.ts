import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';
import type { AuditCategory, AuditEvent } from '../contracts/domain';
import type { AuthUser } from '../common/auth-user';
import { newId } from '../common/utils/ids';
import { AuditEventEntity } from '../database/entities';

export interface AuditInput {
  category: AuditCategory;
  action: string;
  detail: string;
  entityId?: string;
  sensitive?: boolean;
}

/** A system actor may name the company the event belongs to; with none it is a platform event. */
export type Actor =
  | Pick<
      AuthUser,
      | 'id'
      | 'name'
      | 'companyId'
      | 'roleLabel'
      | 'ip'
      | 'requestId'
      | 'impersonatorId'
    >
  | { system: string; companyId?: string | null };

/** Append-only audit trail. Writes join the caller's transaction when a manager is passed. */
@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditEventEntity)
    private readonly repo: Repository<AuditEventEntity>,
  ) {}

  async log(
    actor: Actor,
    input: AuditInput,
    manager?: EntityManager,
  ): Promise<void> {
    const repo = manager ? manager.getRepository(AuditEventEntity) : this.repo;
    const isSystem = 'system' in actor;
    const detail =
      !isSystem && actor.impersonatorId
        ? `${input.detail} (impersonated by ${actor.impersonatorId})`
        : input.detail;
    await repo.insert({
      id: newId(),
      at: new Date(),
      companyId: actor.companyId ?? null,
      actorUserId: isSystem ? null : actor.id,
      actorName: isSystem ? actor.system : actor.name,
      actorRole: isSystem ? 'System' : actor.roleLabel,
      category: input.category,
      action: input.action,
      entityId: input.entityId ?? null,
      detail,
      sensitive: input.sensitive ?? false,
      ipAddress: isSystem ? null : (actor.ip ?? null),
      requestId: isSystem ? null : (actor.requestId ?? null),
    });
  }

  static toDto(e: AuditEventEntity): AuditEvent {
    return {
      id: e.id,
      at: e.at.toISOString(),
      actorName: e.actorName,
      actorRole: e.actorRole,
      category: e.category,
      action: e.action,
      entityId: e.entityId ?? undefined,
      detail: e.detail,
      sensitive: e.sensitive,
    };
  }
}
