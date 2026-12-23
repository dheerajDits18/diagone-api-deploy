import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import type { QuestionSet, Technician, TestType } from '../../contracts/domain';
import {
  assertPlatformAdmin,
  companyOf,
  type AuthUser,
} from '../../common/auth-user';
import { companyKey } from '../../core/access-policy.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { getHolidays } from '../../common/utils/dates';
import { newId } from '../../common/utils/ids';
import { HOLD_RULES, TIME_WINDOWS } from '../../common/utils/scheduling';
import { AuditService } from '../../core/audit.service';
import { SettingsService } from '../../core/settings.service';
import {
  DiagoneLocationEntity,
  IcdCodeEntity,
  QuestionSetEntity,
  TechnicianEntity,
  TechnicianLeaveEntity,
  TestTypeEntity,
} from '../../database/entities';
import { locationDto } from '../orders/services/availability.service';
import type {
  DiagoneLocationDto,
  IcdCodeDto,
  QuestionSetDto,
  TestTypeDto,
  UpdateTestTypeDto,
} from './reference.dto';

const testDto = (t: TestTypeEntity): TestType & { isActive: boolean } => ({
  id: t.id,
  code: t.code,
  name: t.name,
  cpt: t.cpt,
  description: t.description,
  testingPrompt: t.testingPrompt,
  isActive: t.isActive,
});
const techDto = (t: TechnicianEntity): Technician => ({
  id: t.id,
  name: t.name,
  locationId: t.locationId,
  skills: t.skills,
});
const qsDto = (
  q: QuestionSetEntity,
): QuestionSet & { publishedAt?: string } => ({
  id: q.id,
  name: q.name,
  version: q.version,
  scope: q.scope,
  ...(q.testId ? { testId: q.testId } : {}),
  questions: q.questions,
  ...(q.publishedAt ? { publishedAt: q.publishedAt.toISOString() } : {}),
});

/** Catalogs the web app loads at start: tests, locations, technicians, question sets, codes and scheduling rules. */
@Injectable()
export class ReferenceService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /** The shared catalog, plus the caller's own company's locations, technicians and leave. */
  async bundle(user: AuthUser) {
    const company = companyKey(user);
    const [
      tests,
      locations,
      technicians,
      leave,
      questionSets,
      icd,
      declineReasons,
      cstOptions,
    ] = await Promise.all([
      this.ds
        .getRepository(TestTypeEntity)
        .find({ order: { createdAt: 'ASC' } }),
      this.ds
        .getRepository(DiagoneLocationEntity)
        .find({
          where: { isActive: true, companyId: company },
          order: { name: 'ASC' },
        }),
      this.ds
        .getRepository(TechnicianEntity)
        .find({ where: { companyId: company }, order: { name: 'ASC' } }),
      this.ds
        .getRepository(TechnicianLeaveEntity)
        .createQueryBuilder('l')
        .innerJoin(TechnicianEntity, 't', 't.id = l.technicianId')
        .where('t.companyId = :company', { company })
        .orderBy('l.date', 'ASC')
        .getMany(),
      this.ds
        .getRepository(QuestionSetEntity)
        .find({ order: { name: 'ASC', version: 'DESC' } }),
      this.ds.getRepository(IcdCodeEntity).find({ order: { code: 'ASC' } }),
      this.settings.get<string[]>('declineReasons'),
      this.settings.get<string[]>('cstOptions'),
    ]);
    const latestMedHist = questionSets
      .filter((q) => q.scope === 'medical_history')
      .sort((a, b) => b.version - a.version)[0];
    return {
      testCatalog: tests.map(testDto),
      diagoneLocations: locations.map(locationDto),
      technicians: technicians.map(techDto),
      technicianLeave: leave.map((l) => ({
        technicianId: l.technicianId,
        date: l.date,
        reason: l.reason,
      })),
      medicalHistorySet: latestMedHist ? qsDto(latestMedHist) : null,
      questionSets: questionSets.map(qsDto),
      icd10Library: icd
        .filter((c) => !c.custom)
        .map((c) => ({ code: c.code, description: c.description })),
      customIcd: icd
        .filter((c) => c.custom)
        .map((c) => ({ code: c.code, description: c.description })),
      declineReasons: declineReasons ?? [],
      cstOptions: cstOptions ?? [],
      timeWindows: TIME_WINDOWS,
      holdRules: HOLD_RULES,
      holidays: getHolidays(),
    };
  }

  async addIcd(user: AuthUser, dto: IcdCodeDto) {
    if (
      await this.ds
        .getRepository(IcdCodeEntity)
        .exists({ where: { code: dto.code } })
    )
      throw conflict(
        'CONFLICT_UNIQUE',
        `${dto.code} is already in the library.`,
      );
    await this.ds
      .getRepository(IcdCodeEntity)
      .insert({ code: dto.code, description: dto.description, custom: true });
    await this.audit.log(user, {
      category: 'admin',
      action: 'Diagnostic code added',
      detail: `${dto.code} ${dto.description}`,
    });
    return { code: dto.code, description: dto.description };
  }

  async createTest(user: AuthUser, dto: TestTypeDto) {
    assertPlatformAdmin(user);
    if (
      await this.ds
        .getRepository(TestTypeEntity)
        .exists({ where: { code: dto.code } })
    )
      throw conflict('CONFLICT_UNIQUE', `Test ${dto.code} already exists.`);
    const id = newId();
    await this.ds
      .getRepository(TestTypeEntity)
      .insert({ ...dto, id, isActive: true });
    await this.audit.log(user, {
      category: 'admin',
      action: 'Test added',
      detail: `${dto.code} (${dto.cpt})`,
      entityId: id,
    });
    return testDto(
      await this.ds.getRepository(TestTypeEntity).findOneByOrFail({ id }),
    );
  }

  /** Deactivating a test hides it from panels; existing orders are unaffected. */
  async updateTest(user: AuthUser, id: string, dto: UpdateTestTypeDto) {
    assertPlatformAdmin(user);
    const res = await this.ds.getRepository(TestTypeEntity).update(id, dto);
    if (!res.affected) throw notFound('Test');
    await this.audit.log(user, {
      category: 'admin',
      action: 'Test updated',
      detail: `${id}: ${Object.keys(dto).join(', ')}`,
      entityId: id,
    });
    return testDto(
      await this.ds.getRepository(TestTypeEntity).findOneByOrFail({ id }),
    );
  }

  async setSkills(user: AuthUser, technicianId: string, skills: string[]) {
    const t = await this.ds
      .getRepository(TechnicianEntity)
      .findOne({ where: { id: technicianId, companyId: companyKey(user) } });
    if (!t) throw notFound('Technician');
    const unique = [...new Set(skills)];
    const known = await this.ds
      .getRepository(TestTypeEntity)
      .count({ where: { id: In(unique) } });
    if (known !== unique.length)
      throw badRequest(
        'VALIDATION_FAILED',
        'One or more skills are not tests in the catalog.',
      );
    await this.ds
      .getRepository(TechnicianEntity)
      .update(technicianId, { skills: [...new Set(skills)] });
    await this.audit.log(user, {
      category: 'admin',
      action: 'Technician skills updated',
      detail: `${t.name}: ${skills.join(', ')}`,
      entityId: technicianId,
    });
    return techDto(
      await this.ds
        .getRepository(TechnicianEntity)
        .findOneByOrFail({ id: technicianId }),
    );
  }

  async addLeave(
    user: AuthUser,
    technicianId: string,
    date: string,
    reason: string,
  ) {
    if (
      !(await this.ds
        .getRepository(TechnicianEntity)
        .exists({ where: { id: technicianId, companyId: companyKey(user) } }))
    )
      throw notFound('Technician');
    await this.ds
      .getRepository(TechnicianLeaveEntity)
      .upsert({ id: newId(), technicianId, date, reason }, [
        'technicianId',
        'date',
      ]);
    await this.audit.log(user, {
      category: 'booking',
      action: 'Technician unavailable',
      detail: `${date}: ${reason}`,
      entityId: technicianId,
    });
    return { technicianId, date, reason };
  }

  async removeLeave(user: AuthUser, technicianId: string, date: string) {
    if (
      !(await this.ds
        .getRepository(TechnicianEntity)
        .exists({ where: { id: technicianId, companyId: companyKey(user) } }))
    )
      throw notFound('Technician');
    await this.ds
      .getRepository(TechnicianLeaveEntity)
      .delete({ technicianId, date });
    await this.audit.log(user, {
      category: 'booking',
      action: 'Technician available again',
      detail: date,
      entityId: technicianId,
    });
    return null;
  }

  /** Question sets are versioned: a new version is a new row; published versions never change. */
  async createQuestionSet(user: AuthUser, dto: QuestionSetDto) {
    assertPlatformAdmin(user);
    let version = 1;
    if (dto.basedOn) {
      const base = await this.ds
        .getRepository(QuestionSetEntity)
        .findOne({ where: { id: dto.basedOn } });
      if (!base) throw notFound('Question set');
      const latest = await this.ds
        .getRepository(QuestionSetEntity)
        .createQueryBuilder('q')
        .where('q.name = :n', { n: base.name })
        .select('MAX(q.version)', 'v')
        .getRawOne<{ v: number }>();
      version = (latest?.v ?? base.version) + 1;
    }
    if (dto.scope === 'test' && !dto.testId)
      throw badRequest(
        'VALIDATION_FAILED',
        'A test question set needs testId.',
      );
    const row = this.ds
      .getRepository(QuestionSetEntity)
      .create({
        id: newId(),
        name: dto.name,
        version,
        scope: dto.scope,
        testId: dto.testId ?? null,
        questions: dto.questions as never,
        publishedAt: new Date(),
      });
    await this.ds.getRepository(QuestionSetEntity).insert(row);
    await this.audit.log(user, {
      category: 'admin',
      action: 'Question set published',
      detail: `${dto.name} v${version}, ${dto.questions.length} questions.`,
      entityId: row.id,
    });
    return qsDto(row);
  }

  async createLocation(user: AuthUser, dto: DiagoneLocationDto) {
    const id = newId();
    await this.ds
      .getRepository(DiagoneLocationEntity)
      .insert({
        id,
        companyId: companyOf(user),
        name: dto.name,
        addressLine1: dto.line1,
        city: dto.city,
        state: dto.state,
        postalCode: dto.zip,
        lat: dto.lat,
        lng: dto.lng,
        phone: dto.phone,
        region: dto.region ?? '',
      });
    await this.audit.log(user, {
      category: 'admin',
      action: 'Diagone location added',
      detail: dto.name,
      entityId: id,
    });
    return locationDto(
      await this.ds
        .getRepository(DiagoneLocationEntity)
        .findOneByOrFail({ id }),
    );
  }

  async setSetting(user: AuthUser, key: string, value: unknown) {
    assertPlatformAdmin(user);
    const allowed = ['holidays', 'declineReasons', 'cstOptions'];
    if (!allowed.includes(key))
      throw badRequest(
        'VALIDATION_FAILED',
        `Unknown setting. Use one of: ${allowed.join(', ')}.`,
      );
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string'))
      throw badRequest('VALIDATION_FAILED', 'Value must be a list of strings.');
    await this.settings.set(key, value);
    await this.audit.log(user, {
      category: 'admin',
      action: 'Setting changed',
      detail: key,
    });
    return { key, value };
  }
}
