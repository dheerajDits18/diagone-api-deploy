import { Injectable } from '@nestjs/common';
import { In, type EntityManager } from 'typeorm';
import { badRequest } from '../../../common/errors';
import {
  TestCatalogService,
  type CatalogTest,
} from '../../../core/test-catalog.service';
import {
  CompanyEntity,
  OrderEntity,
  OrderTestEntity,
  PanelEntryEntity,
  TestVersionEntity,
} from '../../../database/entities';
import { buildHistoryForm, changeHistoryForm } from '../history-form';

type Scope = Pick<OrderEntity, 'companyId' | 'practiceId'>;
const needs = (v: TestVersionEntity) => v.profile.historyQuestionIds;

/**
 * Which tests an order may have, and the versions it keeps (TB3). A draft follows the latest
 * versions. Submitting fixes them, with the medical history form and the CST setting.
 */
@Injectable()
export class OrderVersionsService {
  constructor(private readonly catalog: TestCatalogService) {}

  /** The tests, if this clinic can order all of them now. Another company's test answers like a missing one. */
  async orderable(
    m: EntityManager,
    { companyId, practiceId }: Scope,
    testIds: string[],
  ): Promise<CatalogTest[]> {
    if (!testIds.length) return [];
    const [catalog, panel] = await Promise.all([
      this.catalog.list(m, companyId),
      m
        .getRepository(PanelEntryEntity)
        .find({ where: { practiceId, inPanel: true } }),
    ]);
    const tests = [...new Set(testIds)].map((id) => {
      const found = catalog.find((c) => c.test.id === id);
      if (!found)
        throw badRequest(
          'VALIDATION_FAILED',
          'One or more tests are unknown or inactive.',
        );
      return found;
    });
    const refuse = (bad: CatalogTest[], reason: string) => {
      if (bad.length)
        throw badRequest(
          'VALIDATION_FAILED',
          `${bad.map((t) => t.version.name).join(', ')}: ${reason} Remove ${bad.length > 1 ? 'them' : 'it'} from the order.`,
          { testIds: bad.map((t) => t.test.id) },
        );
    };
    refuse(
      tests.filter((t) => !t.isOn),
      'no longer offered.',
    );
    refuse(
      tests.filter((t) => !panel.some((p) => p.testId === t.test.id)),
      "not on this clinic's list of tests.",
    );
    return tests;
  }

  /** Fixes the latest version of every test, the medical history form, the CST setting and the report form. */
  async fix(m: EntityManager, order: OrderEntity): Promise<void> {
    const tests = await this.orderable(
      m,
      order,
      order.tests.map((t) => t.testId),
    );
    await this.setVersions(m, order.id, tests);
    const [list, company] = await Promise.all([
      this.catalog.historySet(m, order.companyId),
      m.getRepository(CompanyEntity).findOneByOrFail({ id: order.companyId }),
    ]);
    await m.getRepository(OrderEntity).update(order.id, {
      historyForm:
        list &&
        buildHistoryForm(
          list,
          tests.map((t) => needs(t.version)),
        ),
      cstSection: company.cstSection,
      reportFormat: 'by_test',
    } as never);
  }

  /**
   * After the tests of a submitted order changed: an added test gets its latest version, the others
   * keep theirs, and the history form follows. `before` is the order as it was loaded.
   */
  async refit(
    m: EntityManager,
    before: OrderEntity,
    testIds: string[],
    added: CatalogTest[],
  ): Promise<void> {
    await this.setVersions(m, before.id, added);
    // The fixed form has no place for a test a company added itself.
    if (added.some((t) => t.test.companyId))
      await m
        .getRepository(OrderEntity)
        .update(before.id, { reportFormat: 'by_test' });
    const list = await this.catalog.historySet(m, before.companyId);
    if (!before.historyForm || !list) return;
    const versions = await m.getRepository(TestVersionEntity).find({
      where: { id: In(before.tests.flatMap((t) => t.testVersionId ?? [])) },
    });
    const isKept = (v: TestVersionEntity) => testIds.includes(v.testId);
    await m.getRepository(OrderEntity).update(before.id, {
      historyForm: changeHistoryForm(before.historyForm, list, {
        kept: versions.filter(isKept).map(needs),
        added: added.map((t) => needs(t.version)),
        removed: versions.filter((v) => !isKept(v)).map(needs),
      }),
    } as never);
  }

  private async setVersions(
    m: EntityManager,
    orderId: string,
    tests: CatalogTest[],
  ): Promise<void> {
    for (const { test, version } of tests)
      await m
        .getRepository(OrderTestEntity)
        .update({ orderId, testId: test.id }, { testVersionId: version.id });
  }
}
