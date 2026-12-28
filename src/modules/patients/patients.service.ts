import { NO_ID } from '../../common/utils/ids';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import type { Patient } from '../../contracts/domain';
import type { AuthUser } from '../../common/auth-user';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { Paged } from '../../common/interceptors/response.interceptor';
import {
  AccessPolicyService,
  companyKey,
} from '../../core/access-policy.service';
import { AuditService } from '../../core/audit.service';
import { CounterService } from '../../core/counter.service';
import {
  OrderEntity,
  PatientEntity,
  PracticeEntity,
} from '../../database/entities';
import type {
  CreatePatientDto,
  ListPatientsQueryDto,
  UpdatePatientDto,
} from './patient.dto';
import { createPatientRow, patientDto } from './patient.factory';

@Injectable()
export class PatientsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: AccessPolicyService,
    private readonly audit: AuditService,
    private readonly counters: CounterService,
  ) {}

  async list(user: AuthUser, q: ListPatientsQueryDto): Promise<Paged<Patient>> {
    const qb = this.ds
      .getRepository(PatientEntity)
      .createQueryBuilder('p')
      .where('p.companyId = :company', { company: companyKey(user) });
    if (user.scope === 'practice' && !user.isSuperAdmin)
      qb.andWhere('p.practiceId = :pid', { pid: user.practiceId ?? NO_ID });
    else if (q.practiceId)
      qb.andWhere('p.practiceId = :pid', { pid: q.practiceId });
    if (user.scope === 'assigned' && !user.isSuperAdmin) {
      qb.andWhere(
        'p.id IN (SELECT o.patient_id FROM patient_order o JOIN appointment a ON a.order_id = o.id WHERE a.technician_id = :tech)',
        { tech: user.technicianId ?? NO_ID },
      );
    }
    if (q.q)
      qb.andWhere(
        "(p.lastName ILIKE :q OR p.firstName ILIKE :q OR p.mrn ILIKE :q OR (p.firstName || ' ' || p.lastName) ILIKE :q)",
        { q: `%${q.q}%` },
      );
    const [rows, total] = await qb
      .orderBy('p.lastName')
      .addOrderBy('p.firstName')
      .skip(q.offset)
      .take(q.limit)
      .getManyAndCount();
    return new Paged(
      rows.map((p) => this.access.maskPatient(user, patientDto(p))),
      total,
      q.limit,
      q.offset,
    );
  }

  async get(user: AuthUser, id: string): Promise<Patient> {
    const p = await this.ds
      .getRepository(PatientEntity)
      .findOne({ where: { id } });
    if (!p || !(await this.canSee(this.ds.manager, user, p)))
      throw notFound('Patient');
    await this.audit.log(user, {
      category: 'phi_access',
      action: 'Patient viewed',
      detail: `Patient record ${p.mrn} opened.`,
      entityId: id,
      sensitive: true,
    });
    return this.access.maskPatient(user, patientDto(p));
  }

  /** The same limits as `list`: company, practice and, for a technician, patients of their own visits. */
  private async canSee(
    m: EntityManager,
    user: AuthUser,
    p: PatientEntity,
  ): Promise<boolean> {
    if (
      !this.access.canSeePractice(user, {
        id: p.practiceId,
        companyId: p.companyId,
      })
    )
      return false;
    if (user.scope !== 'assigned' || user.isSuperAdmin) return true;
    return m.getRepository(OrderEntity).exists({
      where: {
        patientId: p.id,
        appointment: { technicianId: user.technicianId ?? NO_ID },
      },
    });
  }

  async create(user: AuthUser, dto: CreatePatientDto): Promise<Patient> {
    const practiceId =
      user.scope === 'practice' && !user.isSuperAdmin
        ? user.practiceId
        : dto.practiceId;
    if (!practiceId)
      throw badRequest('VALIDATION_FAILED', 'practiceId is required.');
    if (dto.practiceId && dto.practiceId !== practiceId)
      throw forbidden('You can only add patients to your own practice.');
    const row = await this.ds.transaction(async (m) => {
      if (
        !(await m
          .getRepository(PracticeEntity)
          .exists({ where: { id: practiceId, companyId: companyKey(user) } }))
      )
        throw notFound('Practice');
      const p = await createPatientRow(m, this.counters, practiceId, dto);
      await this.audit.log(
        user,
        {
          category: 'order',
          action: 'Patient added',
          detail: `Patient ${p.mrn} added.`,
          entityId: p.id,
          sensitive: true,
        },
        m,
      );
      return p;
    });
    return this.access.maskPatient(user, patientDto(row));
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdatePatientDto,
  ): Promise<Patient> {
    await this.ds.transaction(async (m) => {
      const p = await m
        .getRepository(PatientEntity)
        .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!p || !(await this.canSee(m, user, p))) throw notFound('Patient');
      if (dto.version !== undefined && dto.version !== p.version)
        throw conflict(
          'VERSION_CONFLICT',
          'Someone else changed this patient. Reload and try again.',
        );
      const { version: _v, ...patch } = dto;
      void _v;
      Object.assign(p, patch);
      await m.getRepository(PatientEntity).save(p);
      // Field names only: values are PHI and stay out of the audit text.
      await this.audit.log(
        user,
        {
          category: 'order',
          action: 'Patient details updated',
          detail: `Changed: ${Object.keys(patch).join(', ')}.`,
          entityId: id,
          sensitive: true,
        },
        m,
      );
    });
    return this.get(user, id);
  }
}
