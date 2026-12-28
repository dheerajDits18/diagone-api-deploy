import { Injectable } from '@nestjs/common';
import { In, IsNull, type EntityManager } from 'typeorm';
import type { TestProfile } from '../contracts/domain';
import {
  CompanyEntity,
  CompanyTestEntity,
  QuestionSetEntity,
  TestTypeEntity,
  TestVersionEntity,
} from '../database/entities';

/** A test as one company sees it: the version it would use on a new order, and whether it is offered. */
export interface CatalogTest {
  test: TestTypeEntity;
  version: TestVersionEntity;
  /** On for the company, and not retired by Diagone. */
  isOn: boolean;
}

/** `where` for tests a company may use: the standard ones and its own. */
export const visibleTo = (companyId: string) => [
  { companyId: IsNull() },
  { companyId },
];

/** A test starts with every current medical history question, and no values, limits or wording. */
export function emptyProfile(
  heading: string,
  historyQuestionIds: string[],
): TestProfile {
  return {
    questions: [],
    values: [],
    historyQuestionIds,
    preparation: '',
    report: { heading, text: '', phrases: [], resultRequired: true },
  };
}

/**
 * Which tests a company has. Every use of a test goes through here, so that one company never sees
 * or uses another's: standard tests plus its own, each at the company's latest published version
 * (or Diagone's, when the company has none).
 */
@Injectable()
export class TestCatalogService {
  /** The company's tests that have a published version, standard ones first, in the order they were added. */
  async list(m: EntityManager, companyId: string): Promise<CatalogTest[]> {
    const tests = await m
      .getRepository(TestTypeEntity)
      .find({ where: visibleTo(companyId), order: { createdAt: 'ASC' } });
    if (!tests.length) return [];
    const [versions, settings] = await Promise.all([
      // The latest published version of each test: Diagone's, and the company's if it has one.
      m
        .getRepository(TestVersionEntity)
        .createQueryBuilder('v')
        .distinctOn(['v.testId', 'v.companyId'])
        .where("v.status = 'published' AND v.testId IN (:...testIds)", {
          testIds: tests.map((t) => t.id),
        })
        .andWhere('(v.companyId IS NULL OR v.companyId = :companyId)', {
          companyId,
        })
        .orderBy('v.testId')
        .addOrderBy('v.companyId')
        .addOrderBy('v.versionNo', 'DESC')
        .getMany(),
      m.getRepository(CompanyTestEntity).find({ where: { companyId } }),
    ]);
    const off = new Set(settings.filter((s) => !s.isOn).map((s) => s.testId));
    return tests
      .flatMap((test) => {
        const own = versions.filter((v) => v.testId === test.id);
        const version = own.find((v) => v.companyId) ?? own[0];
        return version
          ? [{ test, version, isOn: test.isActive && !off.has(test.id) }]
          : [];
      })
      .sort((a, b) => Number(!!a.test.companyId) - Number(!!b.test.companyId));
  }

  /** Whether every id is a standard test or one of the company's own. */
  async allVisible(
    m: EntityManager,
    companyId: string,
    testIds: string[],
  ): Promise<boolean> {
    const ids = [...new Set(testIds)];
    if (!ids.length) return true;
    const known = await m.getRepository(TestTypeEntity).count({
      where: visibleTo(companyId).map((w) => ({ ...w, id: In(ids) })),
    });
    return known === ids.length;
  }

  /**
   * Makes changes to a company's history list, and publishing a test that uses it, run one after the
   * other, so a question is never removed while a test that needs it is being published.
   */
  async lockHistory(m: EntityManager, companyId: string): Promise<void> {
    await m.getRepository(CompanyEntity).findOneOrFail({
      select: { id: true },
      where: { id: companyId },
      lock: { mode: 'for_no_key_update' },
    });
  }

  /** The medical history questions a company uses: its own latest published list, or Diagone's. */
  async historySet(
    m: EntityManager,
    companyId: string | null,
  ): Promise<QuestionSetEntity | null> {
    const sets = await m
      .getRepository(QuestionSetEntity)
      .createQueryBuilder('q')
      .where("q.scope = 'medical_history' AND q.publishedAt IS NOT NULL")
      .andWhere('(q.companyId IS NULL OR q.companyId = :companyId)', {
        companyId,
      })
      .orderBy('q.version', 'DESC')
      .getMany();
    return sets.find((s) => s.companyId) ?? sets[0] ?? null;
  }
}
