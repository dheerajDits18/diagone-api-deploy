import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { In, type EntityManager } from 'typeorm';
import type { AppointmentRecord } from '../../../contracts/domain';
import { hasPermission, type AuthUser } from '../../../common/auth-user';
import { conflict, notFound } from '../../../common/errors';
import { CompanyCalendarService } from '../../../core/company-calendar.service';
import { todayISO } from '../../../common/utils/dates';
import { reportDueStatus } from '../../../common/utils/deadline-rules';
import { todayIn } from '../../../common/utils/time-zones';
import { newId } from '../../../common/utils/ids';
import { AccessPolicyService } from '../../../core/access-policy.service';
import { AuditService } from '../../../core/audit.service';
import {
  TestCatalogService,
  type CatalogTest,
} from '../../../core/test-catalog.service';
import {
  AppointmentRecordEntity,
  DiagoneLocationEntity,
  DocumentEntity,
  OrderEntity,
  OrderTestEntity,
  ReportDeliveryEntity,
  ReportFindingEntity,
  ResultRevisionEntity,
  SignatureEntity,
  TestTypeEntity,
  TestVersionEntity,
  UserEntity,
  type SignaturePurpose,
} from '../../../database/entities';
import type { SignatureInputDto } from '../dto/common.dto';
import { nextStepOf } from '../next-step';
import { warningsOf } from '../warnings';
import {
  LIST_DOCUMENT_SELECT,
  LIST_SELECT,
  LIST_TEST_SELECT,
  ORDER_RELATIONS,
  type ListedOrder,
} from '../order.mapper';
import { licenceOf, ranTheTest, signerCheck } from './report-signer';

/** Visits that still hold their time. */
const STANDING = new Set(['requested', 'scheduled', 'in_progress']);

function groupBy<T, K>(rows: T[], keyOf: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return groups;
}

/** Shared loading, locking and history helpers for every order workflow. */
@Injectable()
export class OrderStore {
  constructor(
    private readonly access: AccessPolicyService,
    private readonly catalog: TestCatalogService,
    private readonly audit: AuditService,
    private readonly calendars: CompanyCalendarService,
  ) {}

  /** Loads an order with all children, enforcing the caller's scope (404 outside it). */
  async load(
    m: EntityManager,
    user: AuthUser | null,
    id: string,
    opts: { lock?: boolean } = {},
  ): Promise<OrderEntity> {
    if (opts.lock) {
      // Row lock serialises concurrent writes to the same order.
      const locked = await m
        .getRepository(OrderEntity)
        .createQueryBuilder('o')
        .setLock('pessimistic_write')
        .where('o.id = :id', { id })
        .getOne();
      if (!locked) throw notFound('Order');
    }
    const order = await m
      .getRepository(OrderEntity)
      .findOne({ where: { id }, relations: ORDER_RELATIONS });
    if (user && (!order || !this.access.canSeeOrder(user, order))) {
      // Fix 2: recorded outside the caller's transaction, so it stays when the action rolls back.
      // Inside the caller's company the order is named. Otherwise the record is the same whether the
      // order is missing or another company's, and names no ID, so it never shows that an ID exists.
      const ownCompany = !!order && order.companyId === user.companyId;
      await this.audit.refused(
        user,
        ownCompany
          ? {
              action: 'Access refused',
              detail: `${user.roleLabel} was refused order ${order.id}: outside their scope.`,
              entityId: order.id,
            }
          : {
              action: 'Access refused',
              detail: `${user.roleLabel} was refused an order: not found or outside their company.`,
            },
      );
      throw notFound('Order');
    }
    if (!order) throw notFound('Order');
    await this.addTestDetails(m, [order], true);
    order.corrections = await m
      .getRepository(ResultRevisionEntity)
      .find({ where: { orderId: id }, order: { sentBackAt: 'ASC' } });
    if (order.report)
      order.report.findings = await m
        .getRepository(ReportFindingEntity)
        .findBy({ reportId: order.report.id });
    // A locked load is for a change; what the caller is shown is loaded again afterwards.
    if (!opts.lock) {
      await this.addDateMarks(m, [order]);
      if (user) await this.addNextSteps(m, user, [order], true);
    }
    return order;
  }

  assertVersion(order: OrderEntity, version?: number): void {
    if (version !== undefined && version !== order.version) {
      throw conflict(
        'VERSION_CONFLICT',
        'Someone else changed this order. Reload and try again.',
        { expected: version, actual: order.version },
      );
    }
  }

  /** Bumps the order version and updated_at, even when only child rows changed. */
  async touch(
    m: EntityManager,
    order: OrderEntity,
    patch: Partial<OrderEntity> = {},
  ): Promise<void> {
    await m.getRepository(OrderEntity).update(order.id, {
      ...patch,
      version: order.version + 1,
      updatedAt: new Date(),
    } as never);
  }

  async pushHistory(
    m: EntityManager,
    order: OrderEntity,
    status: AppointmentRecord['status'],
    editor: AuthUser,
    appt?: { date: string; windowId: string },
  ): Promise<void> {
    const a = appt ?? order.appointment;
    if (!a) return;
    await m.getRepository(AppointmentRecordEntity).insert({
      id: newId(),
      orderId: order.id,
      date: a.date,
      windowId: a.windowId,
      locationId: order.diagoneLocationId,
      assignedTests: order.tests?.length ?? 0,
      scheduledOn: await this.calendars.today(m, order.diagoneLocationId),
      status,
      editedAt: new Date(),
      editor: editor.name,
      editorId: editor.id,
    });
  }

  /**
   * Orders by id with only what a list shows (`LIST_SELECT`), for a list the caller has already limited
   * to its scope. The number of queries does not grow with the number of orders.
   */
  async loadMany(
    m: EntityManager,
    user: AuthUser,
    ids: string[],
  ): Promise<ListedOrder[]> {
    if (!ids.length) return [];
    const orderId = In(ids);
    const [rows, tests, documents, deliveries] = await Promise.all([
      m.getRepository(OrderEntity).find({
        where: { id: orderId },
        relations: { appointment: true, hold: true, report: true },
        select: LIST_SELECT,
      }),
      m
        .getRepository(OrderTestEntity)
        .find({ where: { orderId }, select: LIST_TEST_SELECT }),
      m
        .getRepository(DocumentEntity)
        .find({ where: { orderId }, select: LIST_DOCUMENT_SELECT }),
      m
        .getRepository(ReportDeliveryEntity)
        .find({ where: { report: { orderId } } }),
    ]);
    const testsOf = groupBy(tests, (t) => t.orderId);
    const documentsOf = groupBy(documents, (d) => d.orderId);
    const deliveriesOf = groupBy(deliveries, (d) => d.reportId);
    const orders: ListedOrder[] = rows.map((o) => ({
      ...o,
      tests: testsOf.get(o.id) ?? [],
      documents: documentsOf.get(o.id) ?? [],
      report: o.report && {
        ...o.report,
        deliveries: deliveriesOf.get(o.report.id) ?? [],
      },
    }));
    await this.addTestDetails(m, orders);
    await this.addDateMarks(m, orders);
    await this.addNextSteps(m, user, orders);
    return orders;
  }

  /** Marks reports that are nearly late or late, and visits whose day was closed after booking. */
  private async addDateMarks(
    m: EntityManager,
    orders: ListedOrder[],
  ): Promise<void> {
    const locations = await m.getRepository(DiagoneLocationEntity).find({
      where: { id: In(orders.map((o) => o.diagoneLocationId)) },
      select: { id: true, timeZone: true },
    });
    const today = new Map(locations.map((l) => [l.id, todayIn(l.timeZone)]));
    const closed = new Map<string, ReadonlySet<string>>();
    for (const o of orders) {
      o.today = today.get(o.diagoneLocationId)!;
      o.reportDueStatus = reportDueStatus(o, o.today);
      const a = o.appointment;
      if (!a || o.status === 'draft' || !STANDING.has(a.status)) continue;
      if (!closed.has(o.companyId))
        closed.set(
          o.companyId,
          (await this.calendars.load(m, o.companyId)).closed,
        );
      o.onClosedDay = closed.get(o.companyId)!.has(a.date);
    }
  }

  /**
   * NS1, NS8: the next step and the warnings of each order, for this caller. Runs after `addDateMarks`. At most one query,
   * whatever the number of orders: the caller's own licence, for reports the lab signs (L3, L4).
   */
  private async addNextSteps(
    m: EntityManager,
    user: AuthUser,
    orders: ListedOrder[],
    isOpened = false,
  ): Promise<void> {
    const toSign = hasPermission(user, 'report:sign_lab')
      ? orders.filter(
          ({ report: r }) =>
            r && !r.finalizedAt && r.signerKind === 'lab_specialist',
        )
      : [];
    if (toSign.length) {
      const licence = licenceOf(
        await m.getRepository(UserEntity).findOneByOrFail({ id: user.id }),
      );
      for (const o of toSign)
        o.signerCheck = signerCheck(user, 'lab_specialist', {
          ranTest: ranTheTest(user, o),
          licence,
          today: todayISO(),
        });
    }
    const now = new Date();
    for (const o of orders) {
      const ctx = { user, now, today: o.today!, signerCheck: o.signerCheck };
      o.nextStep = nextStepOf(o, ctx);
      o.warnings = warningsOf(o, { ...ctx, isOpened });
    }
  }

  /**
   * Puts the test and its version on every ordered test: the version the order keeps, or the latest
   * one while it has none (`testVersionId` stays null). Loaded apart from the order, because joining
   * them would repeat each version's content on every row. The version's profile (its questions and
   * values) comes only when asked for.
   */
  private async addTestDetails(
    m: EntityManager,
    orders: ListedOrder[],
    withProfile = false,
  ): Promise<void> {
    const all = orders.flatMap((o) => o.tests);
    if (!all.length) return;
    const fixed = all.flatMap((t) => t.testVersionId ?? []);
    const [tests, versions, needs] = await Promise.all([
      m
        .getRepository(TestTypeEntity)
        .find({ where: { id: In(all.map((t) => t.testId)) } }),
      m.getRepository(TestVersionEntity).find({
        where: { id: In(fixed) },
        select: {
          id: true,
          versionNo: true,
          name: true,
          cpt: true,
          testingPrompt: true,
          profile: withProfile,
        },
      }),
      // Asked in the database, so that a list knows both without loading the profiles.
      m
        .getRepository(TestVersionEntity)
        .createQueryBuilder('v')
        .select('v.id', 'id')
        .addSelect(`v.profile ->> 'preparation' ~ '\\S'`, 'hasInstructions')
        .addSelect(
          `v.profile ->> 'needsHearingTest' = 'true'`,
          'needsHearingTest',
        )
        .where('v.id = ANY(:fixed)', { fixed })
        .getRawMany<{
          id: string;
          hasInstructions: boolean | null;
          needsHearingTest: boolean | null;
        }>(),
    ]);
    const testById = new Map(tests.map((t) => [t.id, t]));
    const versionById = new Map(versions.map((v) => [v.id, v]));
    const needsById = new Map(needs.map((v) => [v.id, v]));
    const latest = new Map<string, CatalogTest[]>();
    for (const o of orders) {
      const { companyId } = o;
      if (!latest.has(companyId) && o.tests.some((t) => !t.testVersionId))
        latest.set(companyId, await this.catalog.list(m, companyId));
      const its = o.tests.map((t) => needsById.get(t.testVersionId ?? ''));
      o.hasInstructions = its.some((v) => v?.hasInstructions);
      o.needsHearingTest = its.some((v) => v?.needsHearingTest);
      for (const t of o.tests) {
        t.test = testById.get(t.testId)!;
        t.testVersion = t.testVersionId
          ? versionById.get(t.testVersionId)!
          : latest.get(companyId)!.find((c) => c.test.id === t.testId)!.version;
      }
    }
  }

  /** Stores a pad signature with server-side time, IP and a content hash over what was signed. */
  async addSignature(
    m: EntityManager,
    user: AuthUser,
    orderId: string,
    purpose: SignaturePurpose,
    input: SignatureInputDto,
    content: unknown,
    opts: { orderTestId?: string; locked?: boolean } = {},
  ): Promise<SignatureEntity> {
    const signedAt = new Date();
    const contentHash =
      'sha256:' +
      createHash('sha256')
        .update(
          JSON.stringify({
            orderId,
            purpose,
            orderTestId: opts.orderTestId ?? null,
            content,
          }),
        )
        .digest('hex');
    const row: SignatureEntity = m.getRepository(SignatureEntity).create({
      id: newId(),
      orderId,
      orderTestId: opts.orderTestId ?? null,
      purpose,
      signerName: input.signerName,
      signerRole: input.signerRole,
      image: input.image ?? null,
      signedAt,
      device: input.device ?? 'Web portal',
      contentHash,
      capturedById: user.id,
      ipAddress: user.ip ?? null,
      locked: opts.locked ?? false,
    });
    await m.getRepository(SignatureEntity).insert(row);
    return row;
  }
}
