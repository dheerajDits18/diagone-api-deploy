import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, Not, type EntityManager } from 'typeorm';
import type { QuestionSet, Technician, TestType } from '../../contracts/domain';
import {
  assertPlatformAdmin,
  companyOf,
  type AuthUser,
} from '../../common/auth-user';
import { companyKey } from '../../core/access-policy.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import {
  bookingNoticeDays,
  decisionDays,
} from '../../common/utils/deadline-rules';
import { timeZoneOfState } from '../../common/utils/time-zones';
import { newId } from '../../common/utils/ids';
import { TIME_WINDOWS } from '../../common/utils/scheduling';
import { AuditService } from '../../core/audit.service';
import { CompanyCalendarService } from '../../core/company-calendar.service';
import { SettingsService } from '../../core/settings.service';
import {
  TestCatalogService,
  emptyProfile,
  visibleTo,
  type CatalogTest,
} from '../../core/test-catalog.service';
import {
  DiagoneLocationEntity,
  IcdCodeEntity,
  QuestionSetEntity,
  TechnicianEntity,
  TechnicianLeaveEntity,
  TestTypeEntity,
  TestVersionEntity,
} from '../../database/entities';
import { locationDto } from '../orders/services/availability.service';
import { questionProblems } from '../test-builder/draft-rules';
import type {
  DiagoneLocationDto,
  IcdCodeDto,
  QuestionSetDto,
  TestTypeDto,
  UpdateTestTypeDto,
} from './reference.dto';

const testDto = ({
  test,
  version,
  isOn,
}: CatalogTest): TestType & { isActive: boolean } => ({
  id: test.id,
  code: test.code,
  name: version.name,
  cpt: version.cpt,
  description: version.description,
  testingPrompt: version.testingPrompt,
  isActive: isOn,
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
    private readonly catalog: TestCatalogService,
    private readonly calendars: CompanyCalendarService,
  ) {}

  /** The company's tests and question lists, the shared catalog, and its own locations, technicians and leave. */
  async bundle(user: AuthUser) {
    const company = companyKey(user);
    const [
      tests,
      locations,
      technicians,
      leave,
      questionSets,
      historySet,
      icd,
      declineReasons,
      cstOptions,
      calendar,
    ] = await Promise.all([
      this.catalog.list(this.ds.manager, company),
      this.ds.getRepository(DiagoneLocationEntity).find({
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
      this.ds.getRepository(QuestionSetEntity).find({
        where: visibleTo(company).map((w) => ({
          ...w,
          publishedAt: Not(IsNull()),
        })),
        order: { name: 'ASC', version: 'DESC' },
      }),
      this.catalog.historySet(this.ds.manager, company),
      this.ds.getRepository(IcdCodeEntity).find({ order: { code: 'ASC' } }),
      this.settings.get<string[]>('declineReasons'),
      this.settings.get<string[]>('cstOptions'),
      this.calendars.load(this.ds.manager, company),
    ]);
    const { rules } = calendar;
    return {
      testCatalog: tests.map(testDto),
      diagoneLocations: locations.map(locationDto),
      technicians: technicians.map(techDto),
      technicianLeave: leave.map((l) => ({
        technicianId: l.technicianId,
        date: l.date,
        reason: l.reason,
      })),
      medicalHistorySet: historySet ? qsDto(historySet) : null,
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
      holdRules: {
        verifyWithinBusinessDays: rules.verifyDays,
        decisionDeadlineBusinessDaysBefore: decisionDays(rules),
        releaseBusinessDaysBefore: rules.releaseDays,
        portalMinLeadBusinessDays: bookingNoticeDays(rules),
        reportDueBusinessDays: rules.reportDueDays,
      },
      holidays: [...calendar.closed].sort(),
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

  /** A new standard test, with its version 1. Every company gets it; each clinic's panel decides who orders it. */
  async createTest(user: AuthUser, dto: TestTypeDto) {
    assertPlatformAdmin(user);
    const id = newId();
    return this.ds.transaction(async (m) => {
      if (
        await m
          .getRepository(TestTypeEntity)
          .exists({ where: { code: dto.code, companyId: IsNull() } })
      )
        throw conflict('CONFLICT_UNIQUE', `Test ${dto.code} already exists.`);
      await m
        .getRepository(TestTypeEntity)
        .insert({ ...dto, id, companyId: null, isActive: true });
      const history = await this.catalog.historySet(m, null);
      await this.publishStandard(m, user, id, 1, {
        name: dto.name,
        cpt: dto.cpt,
        description: dto.description,
        testingPrompt: dto.testingPrompt,
        profile: emptyProfile(
          dto.name,
          (history?.questions ?? []).map((q) => q.id),
        ),
      });
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Test added',
          detail: `${dto.code} (${dto.cpt})`,
          entityId: id,
        },
        m,
      );
      return this.standardTest(m, id);
    });
  }

  /**
   * Changes a standard test. New details are published as a new version, so orders already submitted
   * keep theirs. Retiring a test (`isActive: false`) takes it off new orders in every company.
   */
  async updateTest(user: AuthUser, id: string, dto: UpdateTestTypeDto) {
    assertPlatformAdmin(user);
    if (Object.values(dto).some((v) => v === null))
      throw badRequest('VALIDATION_FAILED', 'A test field cannot be empty.');
    return this.ds.transaction(async (m) => {
      // The row lock keeps two changes at once from taking the same version number.
      const test = await m.getRepository(TestTypeEntity).findOne({
        where: { id, companyId: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!test) throw notFound('Test');
      if (Object.keys(dto).length)
        await m.getRepository(TestTypeEntity).update(id, dto);
      const latest = await m.getRepository(TestVersionEntity).findOneOrFail({
        where: { testId: id, companyId: IsNull(), status: 'published' },
        order: { versionNo: 'DESC' },
      });
      const next = {
        name: dto.name ?? latest.name,
        cpt: dto.cpt ?? latest.cpt,
        description: dto.description ?? latest.description,
        testingPrompt: dto.testingPrompt ?? latest.testingPrompt,
      };
      if (
        (Object.keys(next) as (keyof typeof next)[]).some(
          (k) => next[k] !== latest[k],
        )
      )
        await this.publishStandard(m, user, id, latest.versionNo + 1, {
          ...next,
          profile: latest.profile,
        });
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Test updated',
          detail: `${id}: ${Object.keys(dto).join(', ')}`,
          entityId: id,
        },
        m,
      );
      return this.standardTest(m, id);
    });
  }

  private async publishStandard(
    m: EntityManager,
    user: AuthUser,
    testId: string,
    versionNo: number,
    content: Pick<
      TestVersionEntity,
      'name' | 'cpt' | 'description' | 'testingPrompt' | 'profile'
    >,
  ): Promise<void> {
    await m.getRepository(TestVersionEntity).insert({
      ...content,
      id: newId(),
      testId,
      companyId: null,
      versionNo,
      status: 'published',
      publishedAt: new Date(),
      publishedBy: user.name,
      publishedById: user.id,
    } as never);
  }

  private async standardTest(m: EntityManager, id: string) {
    const [test, version] = await Promise.all([
      m.getRepository(TestTypeEntity).findOneByOrFail({ id }),
      m.getRepository(TestVersionEntity).findOneOrFail({
        where: { testId: id, companyId: IsNull(), status: 'published' },
        order: { versionNo: 'DESC' },
      }),
    ]);
    return testDto({ test, version, isOn: test.isActive });
  }

  async setSkills(user: AuthUser, technicianId: string, skills: string[]) {
    const t = await this.ds
      .getRepository(TechnicianEntity)
      .findOne({ where: { id: technicianId, companyId: companyKey(user) } });
    if (!t) throw notFound('Technician');
    const unique = [...new Set(skills)];
    if (
      !(await this.catalog.allVisible(
        this.ds.manager,
        companyKey(user),
        unique,
      ))
    )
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
        .findOne({ where: { id: dto.basedOn, companyId: IsNull() } });
      if (!base) throw notFound('Question set');
      const latest = await this.ds
        .getRepository(QuestionSetEntity)
        .createQueryBuilder('q')
        .where('q.name = :n AND q.companyId IS NULL', { n: base.name })
        .select('MAX(q.version)', 'v')
        .getRawOne<{ v: number }>();
      version = (latest?.v ?? base.version) + 1;
    }
    if (dto.scope === 'test' && !dto.testId)
      throw badRequest(
        'VALIDATION_FAILED',
        'A test question set needs testId.',
      );
    const problems =
      dto.scope === 'medical_history' ? questionProblems(dto.questions) : [];
    if (problems.length)
      throw badRequest('VALIDATION_FAILED', problems[0].message, { problems });
    // A shared set may only point at a standard test, never at a company's own.
    if (
      dto.testId &&
      !(await this.ds
        .getRepository(TestTypeEntity)
        .exists({ where: { id: dto.testId, companyId: IsNull() } }))
    )
      throw notFound('Test');
    const row = this.ds.getRepository(QuestionSetEntity).create({
      id: newId(),
      companyId: null,
      name: dto.name,
      version,
      scope: dto.scope,
      testId: dto.testId ?? null,
      questions: dto.questions as never,
      publishedAt: new Date(),
    });
    await this.ds.transaction(async (m) => {
      const before = await this.catalog.historySet(m, null);
      await m.getRepository(QuestionSetEntity).insert(row);
      if ((await this.catalog.historySet(m, null))?.id === row.id)
        await this.askInStandardTests(
          m,
          user,
          row.questions
            .map((q) => q.id)
            .filter((id) => !before?.questions.some((q) => q.id === id)),
        );
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Question set published',
          detail: `${dto.name} v${version}, ${dto.questions.length} questions.`,
          entityId: row.id,
        },
        m,
      );
    });
    return qsDto(row);
  }

  /** New medical history questions are asked for every standard test, through a new version of each. */
  private async askInStandardTests(
    m: EntityManager,
    user: AuthUser,
    questionIds: string[],
  ): Promise<void> {
    if (!questionIds.length) return;
    const tests = await m.getRepository(TestTypeEntity).find({
      where: { companyId: IsNull() },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    for (const { id } of tests) {
      const { versionNo, name, cpt, description, testingPrompt, profile } =
        await m.getRepository(TestVersionEntity).findOneOrFail({
          where: { testId: id, companyId: IsNull(), status: 'published' },
          order: { versionNo: 'DESC' },
        });
      await this.publishStandard(m, user, id, versionNo + 1, {
        name,
        cpt,
        description,
        testingPrompt,
        profile: {
          ...profile,
          historyQuestionIds: [
            ...new Set([...profile.historyQuestionIds, ...questionIds]),
          ],
        },
      });
    }
  }

  async createLocation(user: AuthUser, dto: DiagoneLocationDto) {
    const id = newId();
    await this.ds.getRepository(DiagoneLocationEntity).insert({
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
      timeZone: timeZoneOfState(dto.state),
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

  /** L1: who signs a location's reports. Reports already started keep the signer they had. */
  async setReportSigner(
    user: AuthUser,
    id: string,
    reportSigner: DiagoneLocationEntity['reportSigner'],
  ) {
    const repo = this.ds.getRepository(DiagoneLocationEntity);
    const location = await repo.findOneBy({ id, companyId: companyKey(user) });
    if (!location) throw notFound('Location');
    if (location.reportSigner !== reportSigner) {
      await repo.update(location.id, { reportSigner });
      await this.audit.log(user, {
        category: 'admin',
        action: 'Report signer changed',
        detail: `${location.name}: reports are now signed by the ${reportSigner === 'lab_specialist' ? "lab's specialist" : 'referring doctor'}.`,
        entityId: location.id,
      });
    }
    return locationDto(await repo.findOneByOrFail({ id: location.id }));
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
