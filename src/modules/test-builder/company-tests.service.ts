import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, IsNull, type EntityManager } from 'typeorm';
import type {
  CompanyTest,
  CompanyTestSummary,
  PublishedTestVersion,
  TestContent,
  TestDraft,
} from '../../contracts/domain';
import { companyOf, type AuthUser } from '../../common/auth-user';
import type { PageQueryDto } from '../../common/dto/pagination.dto';
import { badRequest, conflict, notFound } from '../../common/errors';
import { Paged } from '../../common/interceptors/response.interceptor';
import { newId } from '../../common/utils/ids';
import { AuditService } from '../../core/audit.service';
import {
  TestCatalogService,
  emptyProfile,
  visibleTo,
} from '../../core/test-catalog.service';
import {
  CompanyTestEntity,
  PanelEntryEntity,
  PracticeEntity,
  TechnicianEntity,
  TestTypeEntity,
  TestVersionEntity,
} from '../../database/entities';
import { testProblems } from './draft-rules';
import type {
  AvailabilityDto,
  NewTestDto,
  SaveTestDraftDto,
} from './test-builder.dto';

/** Refuses to replace or publish a draft that changed after the caller loaded it. */
export function assertSameDraft(
  current: Date | null | undefined,
  seen: string | null,
): void {
  const now = current?.toISOString() ?? null;
  if (now !== (seen && new Date(seen).toISOString()))
    throw conflict(
      'VERSION_CONFLICT',
      'Someone else changed this draft. Reload and try again.',
    );
}

const content = (v: TestContent): TestContent => ({
  name: v.name,
  cpt: v.cpt,
  description: v.description,
  testingPrompt: v.testingPrompt,
  profile: v.profile,
});

const published = (v: TestVersionEntity): PublishedTestVersion => ({
  id: v.id,
  versionNo: v.versionNo,
  isStandard: !v.companyId,
  publishedAt: v.publishedAt!.toISOString(),
  publishedBy: v.publishedBy ?? '',
  ...content(v),
});

/** Names of the parts that differ, for the activity log. The log never holds the content itself. */
function changedParts(before: TestContent | undefined, after: TestContent) {
  const flat = ({ profile, ...rest }: TestContent) => ({ ...rest, ...profile });
  if (!before) return 'first version';
  const [a, b] = [flat(before), flat(after)];
  // Of both: a setting that is off may be left out.
  const parts = (Object.keys({ ...a, ...b }) as (keyof typeof b)[]).filter(
    // jsonb does not keep the order of keys, so compare with the keys sorted.
    (k) => stable(a[k]) !== stable(b[k]),
  );
  return parts.length ? parts.join(', ') : 'no changes';
}
const stable = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([x], [y]) => x.localeCompare(y)),
        )
      : v,
  );

/** The tests of the caller's company: its own, and Diagone's standard ones as it uses them (TB4). */
@Injectable()
export class CompanyTestsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly catalog: TestCatalogService,
    private readonly audit: AuditService,
  ) {}

  /** Every test of the company, the never published ones included. Diagone's standard ones come first. */
  async list(
    user: AuthUser,
    q: PageQueryDto,
  ): Promise<Paged<CompanyTestSummary>> {
    const companyId = companyOf(user);
    const [tests, total] = await this.ds
      .getRepository(TestTypeEntity)
      .findAndCount({
        where: visibleTo(companyId),
        order: {
          companyId: { direction: 'ASC', nulls: 'FIRST' },
          createdAt: 'ASC',
          id: 'ASC',
        },
        skip: q.offset,
        take: q.limit,
      });
    const items = await this.summaries(this.ds.manager, companyId, tests);
    return new Paged(items, total, q.limit, q.offset);
  }

  async get(user: AuthUser, id: string): Promise<CompanyTest> {
    return this.open(this.ds.manager, companyOf(user), id);
  }

  /** Adds the company's own test as a draft. Nobody can order it until it is published. */
  async create(user: AuthUser, dto: NewTestDto): Promise<CompanyTest> {
    const companyId = companyOf(user);
    return this.ds.transaction(async (m) => {
      const taken = await m
        .getRepository(TestTypeEntity)
        .createQueryBuilder('t')
        .where('LOWER(t.code) = LOWER(:code)', { code: dto.code })
        .andWhere('(t.companyId IS NULL OR t.companyId = :companyId)', {
          companyId,
        })
        .getExists();
      if (taken)
        throw conflict(
          'CONFLICT_UNIQUE',
          `You already have a test with the code ${dto.code}.`,
        );
      const id = newId();
      const name = dto.name.trim();
      const details = { name, cpt: '', description: '', testingPrompt: name };
      await m
        .getRepository(TestTypeEntity)
        .insert({ id, companyId, code: dto.code, ...details, isActive: true });
      await this.insertDraft(m, companyId, id, {
        ...details,
        profile: emptyProfile(name, []),
      });
      await this.log(m, user, id, 'Test added', dto.code);
      return this.open(m, companyId, id);
    });
  }

  /** Turns a test on or off for new orders of this company only. Orders already submitted keep it. */
  async turn(user: AuthUser, id: string, isOn: boolean): Promise<CompanyTest> {
    const companyId = companyOf(user);
    return this.ds.transaction(async (m) => {
      const test = await this.lock(m, companyId, id);
      if (isOn && !test.isActive)
        throw conflict('IN_USE', 'Diagone no longer offers this test.');
      const repo = m.getRepository(CompanyTestEntity);
      const row = await repo.findOneBy({ companyId, testId: id });
      if (row) await repo.update(row.id, { isOn });
      else await repo.insert({ id: newId(), companyId, testId: id, isOn });
      await this.log(
        m,
        user,
        id,
        isOn ? 'Test turned on' : 'Test turned off',
        test.code,
      );
      return this.open(m, companyId, id);
    });
  }

  /** Saves the draft, complete or not. It changes nothing for orders until it is published. */
  async saveDraft(
    user: AuthUser,
    id: string,
    { savedAt, ...dto }: SaveTestDraftDto,
  ): Promise<CompanyTest> {
    const companyId = companyOf(user);
    return this.ds.transaction(async (m) => {
      const test = await this.lock(m, companyId, id);
      const draft = await this.draft(m, companyId, id);
      assertSameDraft(draft?.updatedAt, savedAt);
      if (draft)
        await m
          .getRepository(TestVersionEntity)
          .update(draft.id, content(dto) as never);
      else await this.insertDraft(m, companyId, id, dto);
      await this.log(m, user, id, 'Test draft saved', test.code);
      return this.open(m, companyId, id);
    });
  }

  /** Makes the draft the version that new orders use. A published version can't be changed. */
  async publish(
    user: AuthUser,
    id: string,
    savedAt: string | null,
  ): Promise<CompanyTest> {
    const companyId = companyOf(user);
    return this.ds.transaction(async (m) => {
      // The history list can't lose a question between the check and the publish.
      await this.catalog.lockHistory(m, companyId);
      const test = await this.lock(m, companyId, id);
      const draft = await this.draft(m, companyId, id);
      assertSameDraft(draft?.updatedAt, savedAt);
      if (!draft)
        throw conflict(
          'IN_USE',
          'There is no draft to publish. Save one first.',
        );
      const history = await this.catalog.historySet(m, companyId);
      const problems = testProblems(draft, history?.questions ?? []);
      if (problems.length)
        throw badRequest('VALIDATION_FAILED', problems[0].message, {
          problems,
        });
      const before = (await this.catalog.list(m, companyId)).find(
        (t) => t.test.id === id,
      )?.version;
      const versionNo = await this.nextVersionNo(m, companyId, id);
      await m.getRepository(TestVersionEntity).update(draft.id, {
        versionNo,
        status: 'published',
        publishedAt: new Date(),
        publishedBy: user.name,
        publishedById: user.id,
      });
      // The test's own row repeats the details for screens that need no version.
      if (test.companyId)
        await m.getRepository(TestTypeEntity).update(id, {
          name: draft.name,
          cpt: draft.cpt,
          description: draft.description,
          testingPrompt: draft.testingPrompt,
        });
      await this.log(
        m,
        user,
        id,
        'Test published',
        `${test.code} version ${versionNo}: ${changedParts(before && content(before), content(draft))}.`,
      );
      return this.open(m, companyId, id);
    });
  }

  /** Sets which clinics may order the test, at what price, and which technicians perform it. */
  async setAvailability(
    user: AuthUser,
    id: string,
    dto: AvailabilityDto,
  ): Promise<CompanyTest> {
    const companyId = companyOf(user);
    return this.ds.transaction(async (m) => {
      const test = await this.lock(m, companyId, id);
      const clinics = await m
        .getRepository(PracticeEntity)
        .find({ select: { id: true }, where: { companyId } });
      if (dto.clinics.some((c) => !clinics.some((x) => x.id === c.practiceId)))
        throw notFound('Clinic');
      const technicians = await m.getRepository(TechnicianEntity).find({
        where: { companyId },
        order: { id: 'ASC' },
        lock: { mode: 'for_no_key_update' },
      });
      if (dto.technicianIds.some((t) => !technicians.some((x) => x.id === t)))
        throw notFound('Technician');

      const panel = m.getRepository(PanelEntryEntity);
      const entries = await panel.find({
        where: { testId: id, practiceId: In(clinics.map((c) => c.id)) },
      });
      for (const e of entries) {
        const price = dto.clinics.find(
          (c) => c.practiceId === e.practiceId,
        )?.price;
        // A clinic that loses the test keeps its last price, in case it gets the test back.
        await panel.update(
          e.id,
          price === undefined ? { inPanel: false } : { inPanel: true, price },
        );
      }
      for (const { practiceId, price } of dto.clinics)
        if (!entries.some((e) => e.practiceId === practiceId))
          await panel.insert({
            id: newId(),
            practiceId,
            testId: id,
            price,
            inPanel: true,
            defaultSelected: false,
          });
      for (const t of technicians) {
        const can = dto.technicianIds.includes(t.id);
        if (can !== t.skills.includes(id))
          await m.getRepository(TechnicianEntity).update(t.id, {
            skills: can
              ? [...t.skills, id]
              : t.skills.filter((skill) => skill !== id),
          });
      }
      await this.log(
        m,
        user,
        id,
        'Test availability updated',
        `${test.code}: ${dto.clinics.length} clinic(s), ${dto.technicianIds.length} technician(s).`,
      );
      return this.open(m, companyId, id);
    });
  }

  /** The test, locked so two changes to it run one after the other. 404 for another company's. */
  private async lock(
    m: EntityManager,
    companyId: string,
    id: string,
  ): Promise<TestTypeEntity> {
    const test = await m.getRepository(TestTypeEntity).findOne({
      where: visibleTo(companyId).map((w) => ({ ...w, id })),
      // Unlike FOR UPDATE, this does not hold up orders that point at the test.
      lock: { mode: 'for_no_key_update' },
    });
    if (!test) throw notFound('Test');
    return test;
  }

  private draft(m: EntityManager, companyId: string, testId: string) {
    return m
      .getRepository(TestVersionEntity)
      .findOneBy({ companyId, testId, status: 'draft' });
  }

  private async insertDraft(
    m: EntityManager,
    companyId: string,
    testId: string,
    draft: TestContent,
  ): Promise<void> {
    await m.getRepository(TestVersionEntity).insert({
      ...content(draft),
      id: newId(),
      testId,
      companyId,
      versionNo: await this.nextVersionNo(m, companyId, testId),
      status: 'draft',
    } as never);
  }

  /** Follows every published version the company has seen, Diagone's included, so numbers only go up. */
  private async nextVersionNo(
    m: EntityManager,
    companyId: string,
    testId: string,
  ): Promise<number> {
    const last = await m.getRepository(TestVersionEntity).findOne({
      select: { id: true, versionNo: true },
      where: [
        { testId, companyId, status: 'published' },
        { testId, companyId: IsNull(), status: 'published' },
      ],
      order: { versionNo: 'DESC' },
    });
    return (last?.versionNo ?? 0) + 1;
  }

  private async summaries(
    m: EntityManager,
    companyId: string,
    tests: TestTypeEntity[],
  ): Promise<CompanyTestSummary[]> {
    const [offered, drafts, settings, panel, technicians] = await Promise.all([
      this.catalog.list(m, companyId),
      m.getRepository(TestVersionEntity).findBy({ companyId, status: 'draft' }),
      m.getRepository(CompanyTestEntity).findBy({ companyId }),
      m
        .getRepository(PanelEntryEntity)
        .findBy({ inPanel: true, practice: { companyId } }),
      m.getRepository(TechnicianEntity).findBy({ companyId }),
    ]);
    return tests.map((t) => {
      const version = offered.find((o) => o.test.id === t.id)?.version;
      const draft = drafts.find((d) => d.testId === t.id);
      const shown = version ?? draft ?? t;
      return {
        id: t.id,
        code: t.code,
        name: shown.name,
        cpt: shown.cpt,
        isStandard: !t.companyId,
        isOn:
          t.isActive && settings.find((s) => s.testId === t.id)?.isOn !== false,
        isRetired: !t.isActive,
        versionNo: version?.versionNo ?? null,
        hasDraft: !!draft,
        clinicCount: panel.filter((p) => p.testId === t.id).length,
        technicianCount: technicians.filter((x) => x.skills.includes(t.id))
          .length,
      };
    });
  }

  private async open(
    m: EntityManager,
    companyId: string,
    id: string,
  ): Promise<CompanyTest> {
    const test = await m
      .getRepository(TestTypeEntity)
      .findOneBy(visibleTo(companyId).map((w) => ({ ...w, id })));
    if (!test) throw notFound('Test');
    const [summary] = await this.summaries(m, companyId, [test]);
    const [versions, history, clinics, entries, technicians] =
      await Promise.all([
        m.getRepository(TestVersionEntity).find({
          where: visibleTo(companyId).map((w) => ({ ...w, testId: id })),
          order: { versionNo: 'DESC' },
        }),
        this.catalog.historySet(m, companyId),
        m
          .getRepository(PracticeEntity)
          .find({ where: { companyId }, order: { name: 'ASC' } }),
        m
          .getRepository(PanelEntryEntity)
          .findBy({ testId: id, practice: { companyId } }),
        m
          .getRepository(TechnicianEntity)
          .find({ where: { companyId }, order: { name: 'ASC' } }),
      ]);
    const draft = versions.find((v) => v.status === 'draft');
    return {
      ...summary,
      draft: draft ? this.draftDto(draft, history?.questions ?? []) : null,
      // The company's own versions come first: the newest of them is the one in use.
      versions: versions
        .filter((v) => v.status === 'published')
        .sort((a, b) => Number(!a.companyId) - Number(!b.companyId))
        .map(published),
      availability: {
        clinics: clinics.map((c) => {
          const entry = entries.find((e) => e.practiceId === c.id);
          return {
            practiceId: c.id,
            name: c.name,
            isListed: !!entry?.inPanel,
            price: entry?.price ?? 0,
          };
        }),
        technicians: technicians.map((t) => ({
          technicianId: t.id,
          name: t.name,
          canPerform: t.skills.includes(id),
        })),
      },
    };
  }

  private draftDto(
    draft: TestVersionEntity,
    history: Parameters<typeof testProblems>[1],
  ): TestDraft {
    return {
      ...content(draft),
      savedAt: draft.updatedAt.toISOString(),
      problems: testProblems(draft, history),
    };
  }

  private log(
    m: EntityManager,
    user: AuthUser,
    entityId: string,
    action: string,
    detail: string,
  ): Promise<void> {
    return this.audit.log(
      user,
      { category: 'admin', action, detail, entityId },
      m,
    );
  }
}
