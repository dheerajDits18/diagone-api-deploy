import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import {
  DataSource,
  IsNull,
  QueryFailedError,
  type EntityManager,
} from 'typeorm';
import type { InvitationResult } from '../../contracts/auth';
import type {
  Company,
  CompanyStatus,
  InvitationState,
  PlatformOverview,
} from '../../contracts/domain';
import type { AuthUser } from '../../common/auth-user';
import { conflict, notFound } from '../../common/errors';
import { Paged } from '../../common/interceptors/response.interceptor';
import { newId } from '../../common/utils/ids';
import type { Env } from '../../config/env';
import { AuditService } from '../../core/audit.service';
import { EmailService } from '../../core/email.service';
import { invitationEmail } from '../../core/email-templates';
import {
  AuditEventEntity,
  CompanyEntity,
  PasswordResetTokenEntity,
  RoleEntity,
  UserEntity,
} from '../../database/entities';
import { AuthService } from '../auth/auth.service';
import { issueInvitation } from '../auth/invitation';
import type {
  CreateCompanyDto,
  ListCompaniesQueryDto,
  UpdateCompanyDto,
} from './companies.dto';

/**
 * One row per company with its user count and its owner: the earliest user holding the company_owner role.
 * The invitation is accepted once the owner has set a password or signed in, pending while a link is live,
 * and expired otherwise.
 */
const COMPANY_ROWS = `
  SELECT x.*,
    CASE WHEN x.owner_id IS NULL THEN NULL
         WHEN x.password_changed_at IS NOT NULL OR x.last_login_at IS NOT NULL THEN 'accepted'
         WHEN x.live_until IS NOT NULL THEN 'pending'
         ELSE 'expired' END AS invitation
  FROM (
    SELECT c.id, c.name, c.status, c.created_at, c.version,
      (SELECT count(*)::int FROM app_user u WHERE u.company_id = c.id) AS user_count,
      o.id AS owner_id, o.first_name, o.last_name, o.email, o.password_changed_at, o.last_login_at,
      (SELECT max(t.expires_at) FROM password_reset_token t WHERE t.user_id = o.id AND t.used_at IS NULL AND t.expires_at > now()) AS live_until
    FROM company c
    LEFT JOIN LATERAL (
      SELECT u.id, u.first_name, u.last_name, u.email, u.password_changed_at, u.last_login_at
      FROM app_user u JOIN role r ON r.id = u.role_id
      WHERE u.company_id = c.id AND r.key = 'company_owner'
      ORDER BY u.created_at, u.id LIMIT 1
    ) o ON true
  ) x`;

interface CompanyRow {
  id: string;
  name: string;
  status: CompanyStatus;
  created_at: Date;
  version: number;
  user_count: number;
  owner_id: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  live_until: Date | null;
  invitation: InvitationState | null;
  total?: number;
}

const toCompany = (r: CompanyRow): Company => ({
  id: r.id,
  name: r.name,
  status: r.status,
  userCount: r.user_count,
  createdAt: new Date(r.created_at).toISOString(),
  version: r.version,
  owner: r.owner_id
    ? {
        id: r.owner_id,
        firstName: r.first_name ?? '',
        lastName: r.last_name ?? '',
        email: r.email ?? '',
        invitation: r.invitation ?? 'expired',
        invitationExpiresAt:
          r.invitation === 'pending' && r.live_until
            ? new Date(r.live_until).toISOString()
            : null,
      }
    : null,
});

const nameKey = (name: string) => name.trim().toLowerCase();
const nameTaken = () =>
  conflict('CONFLICT_UNIQUE', 'A company with this name already exists.');

/** Companies, for Super Admins only (the controller is @PlatformAdmin). Never reads patients or orders (D2). */
@Injectable()
export class CompaniesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
    private readonly email: EmailService,
  ) {}

  async list(q: ListCompaniesQueryDto): Promise<Paged<Company>> {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (q.status) add('status = ?', q.status);
    if (q.invitation) add('invitation = ?', q.invitation);
    if (q.q) add('name ILIKE ?', `%${q.q}%`);
    params.push(q.limit, q.offset);
    const rows: CompanyRow[] = await this.ds.query(
      `SELECT *, count(*) OVER ()::int AS total FROM (${COMPANY_ROWS}) y
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY created_at DESC, id LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const total =
      rows[0]?.total ??
      (q.offset ? await this.count(where, params.slice(0, -2)) : 0);
    return new Paged(rows.map(toCompany), total, q.limit, q.offset);
  }

  async get(id: string, m: EntityManager = this.ds.manager): Promise<Company> {
    const [row] = (await m.query(
      `SELECT * FROM (${COMPANY_ROWS}) y WHERE id = $1`,
      [id],
    )) as CompanyRow[];
    if (!row) throw notFound('Company');
    return toCompany(row);
  }

  /** Creates the company and its owner, who holds the shared built-in owner role, in one transaction (SA7). */
  async create(
    actor: AuthUser,
    dto: CreateCompanyDto,
  ): Promise<{ company: Company; invitation: InvitationResult }> {
    const companyId = newId('co');
    const ownerId = newId('us');
    const passwordHash = await AuthService.hashPassword(
      randomBytes(32).toString('base64url'),
    );
    const issued = await this.unique(() =>
      this.ds.transaction(async (m) => {
        const name = dto.name.trim();
        if (
          await m
            .getRepository(CompanyEntity)
            .exists({ where: { nameKey: nameKey(name) } })
        )
          throw nameTaken();
        await this.assertEmailFree(m, dto.owner.email);
        await m
          .getRepository(CompanyEntity)
          .insert({
            id: companyId,
            name,
            nameKey: nameKey(name),
            status: 'active',
            createdBy: actor.id,
          });
        const role = await m
          .getRepository(RoleEntity)
          .findOneOrFail({
            where: { key: 'company_owner', companyId: IsNull() },
          });
        await m.getRepository(UserEntity).insert({
          id: ownerId,
          companyId,
          email: dto.owner.email.toLowerCase(),
          passwordHash,
          firstName: dto.owner.firstName.trim(),
          lastName: dto.owner.lastName.trim(),
          roleId: role.id,
          staffRole: 'Admin',
          title: 'Company owner',
          status: 'active',
          locationIds: [],
          mfaRequired: role.scope !== 'practice',
        });
        await this.audit.log(
          actor,
          {
            category: 'admin',
            action: 'Company created',
            detail: `Company ${companyId} created with owner ${ownerId}.`,
            entityId: companyId,
          },
          m,
        );
        const link = await issueInvitation(
          m.getRepository(PasswordResetTokenEntity),
          ownerId,
          this.appUrl(),
        );
        await this.audit.log(
          actor,
          {
            category: 'admin',
            action: 'Owner invited',
            detail: `Set-password link created for owner ${ownerId} of company ${companyId}.`,
            entityId: companyId,
          },
          m,
        );
        return link;
      }),
    );
    const company = await this.get(companyId);
    return {
      company,
      invitation: await this.emailOwner(actor, company, issued),
    };
  }

  /** Renames, suspends or reactivates. Suspending ends every session of the company's users. */
  async update(
    actor: AuthUser,
    id: string,
    dto: UpdateCompanyDto,
  ): Promise<Company> {
    return this.unique(() =>
      this.ds.transaction(async (m) => {
        const repo = m.getRepository(CompanyEntity);
        const c = await repo
          .createQueryBuilder('c')
          .setLock('pessimistic_write')
          .where('c.id = :id', { id })
          .getOne();
        if (!c) throw notFound('Company');
        if (dto.version !== c.version)
          throw conflict(
            'VERSION_CONFLICT',
            'Someone else changed this company. Reload and try again.',
          );
        const actions: string[] = [];
        if (dto.name !== undefined && dto.name.trim() !== c.name) {
          const key = nameKey(dto.name);
          if (
            key !== c.nameKey &&
            (await repo.exists({ where: { nameKey: key } }))
          )
            throw nameTaken();
          c.name = dto.name.trim();
          c.nameKey = key;
          actions.push('Company renamed');
        }
        if (dto.status && dto.status !== c.status) {
          c.status = dto.status;
          actions.push(
            dto.status === 'suspended'
              ? 'Company suspended'
              : 'Company reactivated',
          );
        }
        if (!actions.length) return this.get(id, m);
        await repo.save(c);
        if (c.status === 'suspended' && actions.includes('Company suspended')) {
          await m.query(
            `UPDATE refresh_token SET revoked_at = now() WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM app_user WHERE company_id = $1)`,
            [id],
          );
        }
        for (const action of actions) {
          const detail =
            action === 'Company suspended'
              ? `Company ${id} suspended; its users' sessions ended.`
              : `${action.replace('Company', 'Company ' + id)}.`;
          await this.audit.log(
            actor,
            { category: 'admin', action, detail, entityId: id },
            m,
          );
        }
        return this.get(id, m);
      }),
    );
  }

  /** A new set-password link for an owner who has not set a password yet. It ends the earlier links (SA8). */
  async inviteOwner(actor: AuthUser, id: string): Promise<InvitationResult> {
    const company = await this.get(id);
    if (!company.owner) throw notFound('Owner');
    if (company.owner.invitation === 'accepted')
      throw conflict(
        'IN_USE',
        'The owner has already set a password. They can use Forgot password instead.',
      );
    const ownerId = company.owner.id;
    const issued = await this.ds.transaction(async (m) => {
      const link = await issueInvitation(
        m.getRepository(PasswordResetTokenEntity),
        ownerId,
        this.appUrl(),
      );
      await this.audit.log(
        actor,
        {
          category: 'admin',
          action: 'Owner invited',
          detail: `Set-password link created for owner ${ownerId} of company ${id}.`,
          entityId: id,
        },
        m,
      );
      return link;
    });
    return this.emailOwner(actor, company, issued);
  }

  /**
   * Emails the owner their set-password link, after the transaction so a slow provider holds no locks.
   * The link is returned either way: the Super Admin sees it once, as a backup, and `delivered` says
   * whether the email went out.
   */
  private async emailOwner(
    actor: AuthUser,
    company: Company,
    issued: { link: string; expiresAt: Date },
  ): Promise<InvitationResult> {
    const owner = company.owner;
    const delivered = owner
      ? await this.email.send(
          invitationEmail({
            to: owner.email,
            firstName: owner.firstName,
            company: company.name,
            link: issued.link,
            expiresAt: issued.expiresAt,
          }),
        )
      : false;
    if (delivered && owner)
      await this.audit.log(actor, {
        category: 'admin',
        action: 'Owner invitation emailed',
        detail: `Set-password link emailed to owner ${owner.id} of company ${company.id}.`,
        entityId: company.id,
      });
    return {
      delivered,
      expiresAt: issued.expiresAt.toISOString(),
      link: issued.link,
    };
  }

  /** Dashboard figures. Counts and platform events only: no patient or order data (D2). */
  async overview(): Promise<PlatformOverview> {
    const [counts] = (await this.ds.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'active')::int AS active,
              count(*) FILTER (WHERE status = 'suspended')::int AS suspended,
              count(*) FILTER (WHERE invitation = 'pending')::int AS pending
       FROM (${COMPANY_ROWS}) y`,
    )) as {
      total: number;
      active: number;
      suspended: number;
      pending: number;
    }[];
    const recent = (await this.ds.query(
      `SELECT * FROM (${COMPANY_ROWS}) y ORDER BY created_at DESC, id LIMIT 5`,
    )) as CompanyRow[];
    const events = await this.ds
      .getRepository(AuditEventEntity)
      .find({
        where: { companyId: IsNull() },
        order: { at: 'DESC' },
        take: 10,
      });
    return {
      companies: {
        total: counts.total,
        active: counts.active,
        suspended: counts.suspended,
      },
      ownerInvitationsPending: counts.pending,
      recentCompanies: recent.map(toCompany),
      activity: events.map(AuditService.toDto),
    };
  }

  private async count(where: string[], params: unknown[]): Promise<number> {
    const [r] = (await this.ds.query(
      `SELECT count(*)::int AS n FROM (${COMPANY_ROWS}) y ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`,
      params,
    )) as { n: number }[];
    return r.n;
  }

  private async assertEmailFree(
    m: EntityManager,
    email: string,
  ): Promise<void> {
    if (
      await m
        .getRepository(UserEntity)
        .createQueryBuilder('u')
        .where('lower(u.email) = lower(:e)', { e: email })
        .getExists()
    ) {
      throw conflict(
        'CONFLICT_UNIQUE',
        'A user with this email already exists.',
      );
    }
  }

  /** Two requests racing for one name or email: the unique index wins, and the loser gets 409, not 500. */
  private async unique<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (
        e instanceof QueryFailedError &&
        (e.driverError as { code?: string } | undefined)?.code === '23505'
      ) {
        throw conflict(
          'CONFLICT_UNIQUE',
          'That company name or email is already taken.',
        );
      }
      throw e;
    }
  }

  private appUrl(): string {
    return this.config.get('APP_URL', { infer: true });
  }
}
