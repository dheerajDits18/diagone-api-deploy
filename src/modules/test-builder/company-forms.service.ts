import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import type { HistoryQuestions, ReportSettings } from '../../contracts/domain';
import { companyOf, type AuthUser } from '../../common/auth-user';
import { badRequest, conflict, notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import { AuditService } from '../../core/audit.service';
import { TestCatalogService } from '../../core/test-catalog.service';
import { CompanyEntity, QuestionSetEntity } from '../../database/entities';
import { assertSameDraft } from './company-tests.service';
import { historyProblems } from './draft-rules';
import type { SaveHistoryDraftDto } from './test-builder.dto';

/** What a company sets for all its tests together: the medical history questions and the CST section. */
@Injectable()
export class CompanyFormsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly catalog: TestCatalogService,
    private readonly audit: AuditService,
  ) {}

  async history(user: AuthUser): Promise<HistoryQuestions> {
    return this.openHistory(this.ds.manager, companyOf(user));
  }

  /** Saves the draft list, complete or not. It changes nothing for orders until it is published. */
  async saveHistory(
    user: AuthUser,
    dto: SaveHistoryDraftDto,
  ): Promise<HistoryQuestions> {
    const companyId = companyOf(user);
    return this.ds.transaction(async (m) => {
      await this.catalog.lockHistory(m, companyId);
      const repo = m.getRepository(QuestionSetEntity);
      const draft = await this.draft(m, companyId);
      assertSameDraft(draft?.createdAt, dto.savedAt);
      // The row has no "updated" time, so each save replaces it.
      if (draft) await repo.delete(draft.id);
      const current = await this.catalog.historySet(m, companyId);
      await repo.insert({
        id: newId(),
        companyId,
        name: current?.name ?? 'Medical History Information',
        version: (current?.version ?? 0) + 1,
        scope: 'medical_history',
        testId: null,
        questions: dto.questions as never,
        publishedAt: null,
      });
      await this.log(m, user, 'Medical history draft saved', dto.questions);
      return this.openHistory(m, companyId);
    });
  }

  /** Makes the draft the company's list. Orders already submitted keep the questions they have. */
  async publishHistory(
    user: AuthUser,
    savedAt: string | null,
  ): Promise<HistoryQuestions> {
    const companyId = companyOf(user);
    return this.ds.transaction(async (m) => {
      await this.catalog.lockHistory(m, companyId);
      const draft = await this.draft(m, companyId);
      assertSameDraft(draft?.createdAt, savedAt);
      if (!draft)
        throw conflict(
          'IN_USE',
          'There is no draft to publish. Save one first.',
        );
      const { draft: shown, versionNo } = await this.openHistory(m, companyId);
      if (shown?.problems.length)
        throw badRequest('VALIDATION_FAILED', shown.problems[0].message, {
          problems: shown.problems,
        });
      await m.getRepository(QuestionSetEntity).update(draft.id, {
        version: versionNo + 1,
        publishedAt: new Date(),
      });
      await this.log(
        m,
        user,
        `Medical history version ${versionNo + 1} published`,
        draft.questions,
      );
      return this.openHistory(m, companyId);
    });
  }

  async reportSettings(user: AuthUser): Promise<ReportSettings> {
    const c = await this.ds
      .getRepository(CompanyEntity)
      .findOneBy({ id: companyOf(user) });
    if (!c) throw notFound('Company');
    return { cstSection: c.cstSection };
  }

  /** For orders submitted from now on. An open order keeps the setting it was submitted with. */
  async setReportSettings(
    user: AuthUser,
    { cstSection }: ReportSettings,
  ): Promise<ReportSettings> {
    const companyId = companyOf(user);
    await this.ds.transaction(async (m) => {
      await m.getRepository(CompanyEntity).update(companyId, { cstSection });
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Report settings updated',
          detail: `CST section ${cstSection ? 'on' : 'off'}.`,
          entityId: companyId,
        },
        m,
      );
    });
    return { cstSection };
  }

  private draft(m: EntityManager, companyId: string) {
    return m
      .getRepository(QuestionSetEntity)
      .createQueryBuilder('q')
      .where(
        "q.companyId = :companyId AND q.scope = 'medical_history' AND q.publishedAt IS NULL",
        { companyId },
      )
      .getOne();
  }

  private async openHistory(
    m: EntityManager,
    companyId: string,
  ): Promise<HistoryQuestions> {
    const [current, tests, draft] = await Promise.all([
      this.catalog.historySet(m, companyId),
      this.catalog.list(m, companyId),
      this.draft(m, companyId),
    ]);
    if (!current) throw notFound('Medical history');
    // A test that is off counts too: it can be turned on again.
    const usedBy: Record<string, string[]> = {};
    for (const { test, version } of tests)
      if (test.isActive)
        for (const id of version.profile.historyQuestionIds)
          (usedBy[id] ??= []).push(version.name);
    return {
      versionNo: current.version,
      isStandard: !current.companyId,
      questions: current.questions,
      usedBy,
      draft: draft && {
        questions: draft.questions,
        savedAt: draft.createdAt.toISOString(),
        problems: historyProblems(draft.questions, current.questions, usedBy),
      },
    };
  }

  private log(
    m: EntityManager,
    user: AuthUser,
    action: string,
    questions: unknown[],
  ): Promise<void> {
    return this.audit.log(
      user,
      {
        category: 'admin',
        action,
        detail: `${questions.length} question(s).`,
      },
      m,
    );
  }
}
