import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type EntityManager, type Repository } from 'typeorm';
import type { AuditCategory, AuditEvent } from '../contracts/domain';
import type { AuthUser } from '../common/auth-user';
import { newId } from '../common/utils/ids';
import {
  AuditEventEntity,
  CompanyEntity,
  UserEntity,
} from '../database/entities';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** What a refused attempt records: what was tried, never the request's content. */
export interface RefusalInput {
  action: string;
  detail: string;
  entityId?: string;
}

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
  private readonly logger = new Logger('Audit');

  constructor(
    @InjectRepository(AuditEventEntity)
    private readonly repo: Repository<AuditEventEntity>,
    @InjectRepository(CompanyEntity)
    private readonly companies: Repository<CompanyEntity>,
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
  ) {}

  /**
   * Records a refused attempt (Fix 2). It is written on its own connection, never in the caller's
   * transaction, so it stays when the action itself is rolled back. A failure to record is logged
   * and does not replace the refusal the caller is about to send.
   */
  async refused(actor: Actor, input: RefusalInput): Promise<void> {
    try {
      await this.log(actor, { ...input, category: 'access_refused' });
    } catch (e) {
      this.logger.warn(
        `Could not record a refused attempt (${(e as Error).message})`,
      );
    }
  }

  /**
   * Events as the activity lists show them: company and user IDs in the text are replaced by
   * names, and each event carries its company's name. A company viewer only gets names from its
   * own company; a Super Admin (viewer null) gets every name.
   */
  async toDtos(
    events: AuditEventEntity[],
    viewerCompanyId: string | null,
  ): Promise<AuditEvent[]> {
    const ids = new Set<string>();
    for (const e of events) {
      for (const m of e.detail.match(UUID) ?? []) ids.add(m.toLowerCase());
      if (e.companyId) ids.add(e.companyId);
    }
    if (!ids.size) return events.map((e) => AuditService.toDto(e));
    const list = [...ids];
    const [companies, users] = await Promise.all([
      this.companies.find({
        where: viewerCompanyId
          ? { id: In(list.filter((i) => i === viewerCompanyId)) }
          : { id: In(list) },
        select: { id: true, name: true },
      }),
      this.users.find({
        where: viewerCompanyId
          ? { id: In(list), companyId: viewerCompanyId }
          : { id: In(list) },
        select: { id: true, firstName: true, lastName: true },
      }),
    ]);
    const names = new Map<string, string>([
      ...companies.map((c): [string, string] => [c.id, c.name]),
      ...users.map((u): [string, string] => [
        u.id,
        `${u.firstName} ${u.lastName}`.trim(),
      ]),
    ]);
    return events.map((e) => {
      const dto = AuditService.toDto(e);
      dto.detail = e.detail.replace(
        UUID,
        (m) => names.get(m.toLowerCase()) ?? m,
      );
      const company = e.companyId ? names.get(e.companyId) : undefined;
      if (company) dto.companyName = company;
      return dto;
    });
  }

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
