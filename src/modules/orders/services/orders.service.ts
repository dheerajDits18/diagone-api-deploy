import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, type EntityManager } from 'typeorm';
import {
  companyOf,
  hasPermission,
  type AuthUser,
} from '../../../common/auth-user';
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
} from '../../../common/errors';
import { Paged } from '../../../common/interceptors/response.interceptor';
import { addBusinessDays, usDate } from '../../../common/utils/dates';
import { newId } from '../../../common/utils/ids';
import { bookingNoticeDays } from '../../../common/utils/deadline-rules';
import { todayIn } from '../../../common/utils/time-zones';
import { assertHoldLasts, computeHold } from '../../../common/utils/scheduling';
import { AccessPolicyService } from '../../../core/access-policy.service';
import { AuditService } from '../../../core/audit.service';
import { CompanyCalendarService } from '../../../core/company-calendar.service';
import { CounterService } from '../../../core/counter.service';
import { NotifyService } from '../../../core/notify.service';
import { StorageService } from '../../../core/storage.service';
import {
  AppointmentEntity,
  BookingHoldEntity,
  DiagoneLocationEntity,
  DocumentEntity,
  OrderEntity,
  OrderNoteEntity,
  OrderTestEntity,
  PanelEntryEntity,
  PatientEntity,
  PracticeEntity,
  PracticeLocationEntity,
  ReferringProviderEntity,
  type DocumentKind,
} from '../../../database/entities';
import type {
  CreateOrderDto,
  InsuranceDetailsDto,
  ListOrdersQueryDto,
  OrderNoteDto,
  TestInsuranceDto,
  UpdateOrderDto,
} from '../dto/order.dto';
import type { OrderSummary } from '../../../contracts/domain';
import {
  documentDto,
  toOrderDto,
  toOrderSummary,
  type OrderDto,
} from '../order.mapper';
import {
  CANCELLABLE,
  assertTransition,
  isInsuranceSettled,
  NO_PREPARATION_GIVEN,
} from '../order-state';
import { AvailabilityService } from './availability.service';
import { OrderStore } from './order-store.service';
import { OrderVersionsService } from './order-versions.service';
import { orderForSigner } from './signer-view';
import { SummaryDraftService } from './summary-draft.service';

const EDITABLE_BY_PRACTICE = new Set([
  'draft',
  'received',
  'needs_information',
]);
/** Insurance and the patient call are recorded only before the booking is confirmed. */
const INSURANCE_OPEN = new Set([
  'received',
  'needs_information',
  'new',
  'insurance_verified',
]);
/** Only these can be submitted. A second submit must never undo a booking (B5, B6). */
const SUBMITTABLE = new Set(['draft', 'received', 'needs_information']);

@Injectable()
export class OrdersService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
    private readonly calendars: CompanyCalendarService,
    private readonly access: AccessPolicyService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly counters: CounterService,
    private readonly storage: StorageService,
    private readonly availability: AvailabilityService,
    private readonly versions: OrderVersionsService,
    private readonly drafts: SummaryDraftService,
  ) {}

  async list(
    user: AuthUser,
    q: ListOrdersQueryDto,
  ): Promise<Paged<OrderSummary>> {
    const qb = this.ds
      .getRepository(OrderEntity)
      .createQueryBuilder('o')
      .leftJoin('o.appointment', 'appt')
      .select('o.id', 'id')
      .addSelect('o.createdAt', 'created_at');
    this.access.scopeOrders(qb, user);
    if (q.status)
      qb.andWhere('o.status IN (:...statuses)', {
        statuses: q.status.split(',').map((s) => s.trim()),
      });
    // Drafts belong to the practice that wrote them.
    if (!q.status?.includes('draft') && user.scope !== 'practice')
      qb.andWhere("o.status <> 'draft'");
    if (q.practiceId) qb.andWhere('o.practiceId = :pid', { pid: q.practiceId });
    if (q.patientId)
      qb.andWhere('o.patientId = :patientId', { patientId: q.patientId });
    if (q.diagoneLocationId)
      qb.andWhere('o.diagoneLocationId = :dl', { dl: q.diagoneLocationId });
    if (q.technicianId)
      qb.andWhere('appt.technicianId = :tech', { tech: q.technicianId });
    if (q.source) qb.andWhere('o.source = :source', { source: q.source });
    if (q.q) {
      qb.leftJoin(PatientEntity, 'p', 'p.id = o.patientId').andWhere(
        "(o.orderNumber ILIKE :q OR p.lastName ILIKE :q OR p.firstName ILIKE :q OR (p.firstName || ' ' || p.lastName) ILIKE :q)",
        { q: `%${q.q}%` },
      );
    }
    const total = await qb.getCount();
    const rows = await qb
      .orderBy('o.createdAt', 'DESC')
      .offset(q.offset)
      .limit(q.limit)
      .getRawMany<{ id: string }>();
    const ids = rows.map((r) => r.id);
    const orders = await this.store.loadMany(this.ds.manager, user, ids);
    const byId = new Map(orders.map((o) => [o.id, o]));
    return new Paged(
      ids.map((id) => toOrderSummary(byId.get(id)!)),
      total,
      q.limit,
      q.offset,
    );
  }

  async get(user: AuthUser, id: string): Promise<OrderDto> {
    const order = await this.store.load(this.ds.manager, user, id);
    await this.audit.log(user, {
      category: 'phi_access',
      action: 'Order viewed',
      detail: `${id} opened.`,
      entityId: id,
      sensitive: true,
    });
    return this.drafts.withDrafts(user, order, orderForSigner(order));
  }

  async create(user: AuthUser, dto: CreateOrderDto): Promise<OrderDto> {
    const id = await this.ds.transaction(async (m) => {
      const practiceId = this.resolvePracticeId(user, dto.practiceId);
      const companyId = companyOf(user);
      await this.validateRefs(m, companyId, practiceId, dto);
      await this.versions.orderable(m, { companyId, practiceId }, dto.testIds);
      const orderId = newId();
      const orderNumber = await this.counters.nextOrderNumber(
        m,
        companyOf(user),
      );
      await m.getRepository(OrderEntity).insert({
        id: orderId,
        orderNumber,
        companyId: companyOf(user),
        source: 'portal',
        status: 'draft',
        practiceId,
        practiceLocationId: dto.practiceLocationId,
        referringProviderId: dto.referringProviderId,
        patientId: dto.patientId,
        createdBy: user.name,
        createdById: user.id,
        diagoneLocationId: dto.diagoneLocationId,
        diagnosisCodes: dto.diagnosisCodes ?? [],
        clinicalNote: dto.clinicalNote ?? '',
        technicianNote: dto.technicianNote ?? '',
        insurancePaymentType: dto.insurancePaymentType ?? 'insurance',
        patientCallConfirmed: false,
      });
      await this.replaceTests(m, orderId, dto.testIds);
      if (dto.appointment) {
        await m.getRepository(AppointmentEntity).insert({
          id: newId(),
          orderId,
          date: dto.appointment.date,
          windowId: dto.appointment.windowId,
          technicianId: null,
          status: 'requested',
          startedAt: null,
        });
      }
      await this.audit.log(
        user,
        {
          category: 'order',
          action: 'Draft saved',
          detail: `Order draft ${orderNumber} saved.`,
          entityId: orderId,
        },
        m,
      );
      return orderId;
    });
    if (dto.submit) return this.submit(user, id);
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdateOrderDto,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id, { lock: true });
      this.store.assertVersion(order, dto.version);
      const isOps =
        hasPermission(user, 'intake:manage') ||
        hasPermission(user, 'booking:confirm');
      if (!isOps && !EDITABLE_BY_PRACTICE.has(order.status)) {
        throw conflict(
          'ORDER_INVALID_STATE',
          'This order can no longer be edited. Ask Diagone operations to change it.',
          { from: order.status },
        );
      }
      if (!isOps && !hasPermission(user, 'order:create')) throw forbidden();
      if (dto.practiceId && dto.practiceId !== order.practiceId)
        throw badRequest(
          'VALIDATION_FAILED',
          'An order cannot move to another practice.',
        );
      await this.validateRefs(m, order.companyId, order.practiceId, dto);
      // Only added tests are checked, so an open order can change after one of its tests is turned off.
      const added = await this.versions.orderable(
        m,
        order,
        (dto.testIds ?? []).filter(
          (testId) => !order.tests.some((t) => t.testId === testId),
        ),
      );

      const patch: Partial<OrderEntity> = {};
      const fields = [
        'practiceLocationId',
        'referringProviderId',
        'patientId',
        'diagoneLocationId',
        'diagnosisCodes',
        'clinicalNote',
        'technicianNote',
        'insurancePaymentType',
        'missingInfo',
      ] as const;
      for (const f of fields)
        if (dto[f] !== undefined)
          (patch as Record<string, unknown>)[f] = dto[f];
      // NS13: the sheet was for other tests, another patient or another place.
      const current = new Set(order.tests.map((t) => t.testId));
      const wanted = new Set(dto.testIds ?? current);
      if (
        added.length ||
        [...current].some((testId) => !wanted.has(testId)) ||
        (dto.patientId && dto.patientId !== order.patientId) ||
        (dto.diagoneLocationId &&
          dto.diagoneLocationId !== order.diagoneLocationId)
      )
        Object.assign(patch, NO_PREPARATION_GIVEN);
      await this.store.touch(m, order, patch);
      if (dto.testIds) {
        if (
          !EDITABLE_BY_PRACTICE.has(order.status) &&
          !['new', 'insurance_verified'].includes(order.status)
        ) {
          throw conflict(
            'ORDER_INVALID_STATE',
            'Tests can only change before the booking is confirmed.',
          );
        }
        await this.replaceTests(m, order.id, dto.testIds);
        // Submitting fixes the versions, so before that there is nothing to keep.
        if (!SUBMITTABLE.has(order.status))
          await this.versions.refit(m, order, dto.testIds, added);
        // An added test is unchecked, so the order may have to go back to `new` (F1).
        await this.reconcileInsuranceStatus(m, user, order);
      }
      if (dto.appointment && order.status === 'draft') {
        await m.getRepository(AppointmentEntity).upsert(
          {
            id: order.appointment?.id ?? newId(),
            orderId: order.id,
            date: dto.appointment.date,
            windowId: dto.appointment.windowId,
            status: 'requested',
            technicianId: null,
          },
          ['orderId'],
        );
      }
      const action =
        dto.action ??
        (order.status === 'draft' ? 'Draft saved' : 'Order updated');
      await this.audit.log(
        user,
        {
          category: 'order',
          action,
          detail: `${order.id} updated.`,
          entityId: order.id,
        },
        m,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  /** Portal submit: validates the window, places the hold and queues insurance verification (LLD §5.1). */
  async submit(user: AuthUser, id: string): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id, { lock: true });
      if (!SUBMITTABLE.has(order.status)) {
        throw conflict(
          'ORDER_INVALID_STATE',
          'This order was already submitted.',
          { from: order.status },
        );
      }
      assertTransition(order.status, 'new');
      if (!order.tests.length)
        throw badRequest(
          'VALIDATION_FAILED',
          'Add at least one test before submitting.',
        );
      if (!order.diagnosisCodes?.length)
        throw badRequest(
          'VALIDATION_FAILED',
          'Add at least one diagnosis code before submitting.',
        );
      const appt = order.appointment;
      if (!appt)
        throw badRequest(
          'VALIDATION_FAILED',
          'Pick a date and time window before submitting.',
        );
      const calendar = await this.calendars.load(m, order.companyId, {
        lock: true,
      });
      const timeZone = await this.calendars.timeZone(
        m,
        order.diagoneLocationId,
      );
      const notice = bookingNoticeDays(calendar.rules);
      const earliest = addBusinessDays(
        todayIn(timeZone),
        notice,
        calendar.closed,
      );
      if (appt.date < earliest && !hasPermission(user, 'booking:direct_book')) {
        throw badRequest(
          'WINDOW_TOO_SOON',
          `Portal windows start ${notice} business days out (${usDate(earliest)} or later). Call Diagone for urgent cases.`,
          { earliest },
        );
      }
      const hold = computeHold(appt.date, { ...calendar, timeZone });
      assertHoldLasts(hold);
      await this.versions.fix(m, order);
      // Serialise holds on this location/date/window, then check pooled capacity.
      await this.availability.lockWindow(
        m,
        order.diagoneLocationId,
        appt.date,
        appt.windowId,
      );
      const cap = await this.availability.windowCapacity(
        m,
        order.diagoneLocationId,
        order.tests.map((t) => t.testId),
        appt.date,
        appt.windowId,
        calendar.closed,
        order.id,
      );
      if (cap <= 0)
        throw conflict(
          'SLOT_UNAVAILABLE',
          'No technician is free in the selected window any more. Pick another window.',
          { date: appt.date, windowId: appt.windowId },
        );

      await m.getRepository(BookingHoldEntity).upsert(
        {
          id: order.hold?.id ?? newId(),
          orderId: order.id,
          status: 'active',
          ...hold,
        },
        ['orderId'],
      );
      await m
        .getRepository(AppointmentEntity)
        .update(appt.id, { status: 'requested', technicianId: null });
      await this.store.touch(m, order, {
        status: 'new',
        submittedAt: new Date(),
      });
      await this.store.pushHistory(m, order, 'new', user);
      const verifyBy = todayIn(timeZone, hold.verifyBy);
      await this.audit.log(
        user,
        {
          category: 'order',
          action: 'Order submitted',
          detail: `${order.tests.length} test(s) requested. Window held pending insurance verification.`,
          entityId: order.id,
        },
        m,
      );
      await this.notify.notify(
        m,
        ['operations'],
        'New portal order',
        `${order.orderNumber} requested a window. Verify insurance by ${verifyBy}.`,
        `order-${order.id}`,
        order.id,
      );
      await this.notify.addTask(
        m,
        ['operations'],
        `Verify insurance for ${order.orderNumber}`,
        verifyBy,
        order.id,
        'verify_insurance',
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async cancel(user: AuthUser, id: string, reason: string): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id, { lock: true });
      if (!CANCELLABLE.includes(order.status))
        assertTransition(order.status, 'cancelled');
      if (
        order.status === 'draft' &&
        order.createdById !== user.id &&
        !hasPermission(user, 'order:view_all')
      ) {
        if (user.scope !== 'practice') throw forbidden();
      }
      if (order.appointment) {
        await m
          .getRepository(AppointmentEntity)
          .update(order.appointment.id, { status: 'cancelled' });
        await this.store.pushHistory(m, order, 'cancelled', user);
      }
      if (order.hold?.status === 'active')
        await m
          .getRepository(BookingHoldEntity)
          .update(order.hold.id, { status: 'released' });
      await this.store.touch(m, order, {
        status: 'cancelled',
        cancelReason: reason,
      });
      await this.notify.completeTasks(m, order.id);
      await this.audit.log(
        user,
        {
          category: 'order',
          action: 'Order cancelled',
          detail: reason,
          entityId: order.id,
        },
        m,
      );
      await this.notify.notify(
        m,
        ['clinic', 'doctor'],
        'Order cancelled',
        `${order.orderNumber}: ${reason}`,
        `order-${order.id}`,
        order.id,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async addNote(
    user: AuthUser,
    id: string,
    dto: OrderNoteDto,
  ): Promise<OrderDto> {
    if (
      dto.kind === 'technician' &&
      !hasPermission(user, 'testing:perform') &&
      !hasPermission(user, 'order:view_all')
    )
      throw forbidden('Only technicians can add technician notes.');
    if (dto.kind === 'operation' && !hasPermission(user, 'order:view_all'))
      throw forbidden('Only Diagone operations can add operation notes.');
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id);
      await m.getRepository(OrderNoteEntity).insert({
        id: newId(),
        orderId: order.id,
        kind: dto.kind,
        author: user.name,
        authorId: user.id,
        text: dto.text,
        at: new Date(),
      });
      await this.store.touch(m, order);
      await this.audit.log(
        user,
        {
          category: 'order',
          action:
            dto.kind === 'technician'
              ? 'Technician note added'
              : 'Operation note added',
          detail: dto.text.slice(0, 120),
          entityId: order.id,
        },
        m,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async addDocument(
    user: AuthUser,
    id: string,
    kind: DocumentKind,
    file: Express.Multer.File,
  ): Promise<OrderDto> {
    const order = await this.store.load(this.ds.manager, user, id);
    if (['cancelled', 'closed'].includes(order.status))
      throw conflict(
        'ORDER_INVALID_STATE',
        'Documents cannot be added to a closed order.',
      );
    const stored = await this.storage.put(
      `orders/${order.id}`,
      file.originalname,
      file.buffer,
    );
    await this.ds.transaction(async (m) => {
      await m.getRepository(DocumentEntity).insert({
        id: newId(),
        orderId: order.id,
        practiceId: null,
        kind,
        fileName: file.originalname.slice(0, 255),
        sizeKb: stored.sizeKb,
        storageKey: stored.storageKey,
        sha256: stored.sha256,
        uploadedAt: new Date(),
        uploadedBy: user.name,
        uploadedById: user.id,
        locked: false,
        version: null,
      });
      await this.store.touch(m, order);
      await this.audit.log(
        user,
        {
          category: 'order',
          action: 'Document uploaded',
          detail: file.originalname,
          entityId: order.id,
        },
        m,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async removeDocument(
    user: AuthUser,
    id: string,
    docId: string,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id);
      const doc = order.documents.find((d) => d.id === docId);
      if (!doc) throw notFound('Document');
      if (doc.locked)
        throw conflict(
          'DOCUMENT_LOCKED',
          'Signed documents are locked and cannot be removed.',
        );
      await m.getRepository(DocumentEntity).delete(doc.id);
      await this.store.touch(m, order);
      await this.audit.log(
        user,
        {
          category: 'order',
          action: 'Document removed',
          detail: doc.fileName,
          entityId: order.id,
        },
        m,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async downloadDocument(
    user: AuthUser,
    id: string,
    docId: string,
  ): Promise<{
    fileName: string;
    data: Buffer;
    meta: ReturnType<typeof documentDto>;
  }> {
    const order = await this.store.load(this.ds.manager, user, id);
    const doc = order.documents.find((d) => d.id === docId);
    if (!doc) throw notFound('Document');
    if (!doc.storageKey) throw notFound('File');
    await this.audit.log(user, {
      category: 'phi_access',
      action: 'Document downloaded',
      detail: doc.fileName,
      entityId: order.id,
      sensitive: true,
    });
    return {
      fileName: doc.fileName,
      data: await this.storage.get(doc.storageKey),
      meta: documentDto(doc),
    };
  }

  /** Result PDFs open for anyone who may see the order (A2). A missing file is "not found", never a server error. */
  async downloadResultFile(
    user: AuthUser,
    id: string,
    orderTestId: string,
    fileId: string,
  ): Promise<{ fileName: string; data: Buffer }> {
    const order = await this.store.load(this.ds.manager, user, id);
    const file = order.tests
      .find((t) => t.id === orderTestId)
      ?.resultFiles.find((f) => f.id === fileId);
    if (!file?.storageKey) throw notFound('File');
    let data: Buffer;
    try {
      data = await this.storage.get(file.storageKey);
    } catch {
      throw notFound('File');
    }
    await this.audit.log(user, {
      category: 'phi_access',
      action: 'Result file downloaded',
      detail: file.id,
      entityId: order.id,
      sensitive: true,
    });
    return { fileName: file.fileName, data };
  }

  /** Per-test insurance result (LLD 4.4.6). The order becomes insurance_verified when every test is covered or self-pay. */
  async setTestInsurance(
    user: AuthUser,
    id: string,
    orderTestId: string,
    dto: TestInsuranceDto,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id, { lock: true });
      this.assertInsuranceOpen(order);
      const t = order.tests.find((x) => x.id === orderTestId);
      if (!t) throw notFound('Order test');
      await m.getRepository(OrderTestEntity).update(t.id, {
        insuranceResult: dto.result,
        ...(dto.amountOwed !== undefined ? { amountOwed: dto.amountOwed } : {}),
        ...(dto.priorAuthRequired !== undefined
          ? { priorAuthRequired: dto.priorAuthRequired }
          : {}),
        ...(dto.priorAuthNote !== undefined
          ? { priorAuthNote: dto.priorAuthNote }
          : {}),
        verifiedBy: user.name,
        verifiedById: user.id,
        verifiedAt: new Date(),
      });
      t.insuranceResult = dto.result;
      await this.audit.log(
        user,
        {
          category: 'insurance',
          action: 'Insurance updated',
          detail: `${t.test.code} marked ${dto.result.replace('_', '-')}.`,
          entityId: order.id,
          sensitive: true,
        },
        m,
      );
      await this.reconcileInsuranceStatus(m, user, order);
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  /** The operator's insurance panel: payer, payment type and which tests are verified. */
  async setInsuranceDetails(
    user: AuthUser,
    id: string,
    dto: InsuranceDetailsDto,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id, { lock: true });
      this.assertInsuranceOpen(order);
      const denied = dto.deniedTestIds ?? [];
      const known = new Set(order.tests.map((t) => t.id));
      if ([...dto.verifiedTestIds, ...denied].some((tid) => !known.has(tid)))
        throw badRequest(
          'VALIDATION_FAILED',
          'A test in the list is not on this order.',
        );
      if (denied.some((tid) => dto.verifiedTestIds.includes(tid)))
        throw badRequest(
          'VALIDATION_FAILED',
          'A test cannot be both verified and denied.',
        );
      const share = order.tests.length
        ? Math.round(dto.amountOwed / order.tests.length)
        : 0;
      for (const t of order.tests) {
        const verified = dto.verifiedTestIds.includes(t.id);
        const isDenied = denied.includes(t.id);
        t.insuranceResult = isDenied
          ? 'denied'
          : verified
            ? dto.paymentType === 'self_pay'
              ? 'self_pay'
              : 'covered'
            : 'checking';
        await m.getRepository(OrderTestEntity).update(t.id, {
          insuranceResult: t.insuranceResult,
          amountOwed: isDenied ? 0 : share,
          ...(verified || isDenied
            ? {
                verifiedBy: user.name,
                verifiedById: user.id,
                verifiedAt: new Date(),
              }
            : {}),
        });
      }
      await this.store.touch(m, order, {
        insuranceProvider: dto.provider,
        insurancePaymentType: dto.paymentType,
        testCode: dto.testCode,
      });
      order.version += 1;
      const all = order.tests.every((t) => dto.verifiedTestIds.includes(t.id));
      await this.audit.log(
        user,
        {
          category: 'insurance',
          action: all ? 'Insurance verified' : 'Insurance updated',
          detail: `${dto.verifiedTestIds.length} of ${order.tests.length} tests verified. ${dto.paymentType === 'self_pay' ? 'Self-pay' : dto.provider}. Owing $${(dto.amountOwed / 100).toFixed(2)}.`,
          entityId: order.id,
          sensitive: true,
        },
        m,
      );
      await this.reconcileInsuranceStatus(m, user, order, true);
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  /** Deadline decision: the patient agrees to self-pay for the open tests. */
  async switchToSelfPay(user: AuthUser, id: string): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id, { lock: true });
      this.assertInsuranceOpen(order);
      const panel = await m
        .getRepository(PanelEntryEntity)
        .find({ where: { practiceId: order.practiceId } });
      for (const t of order.tests) {
        if (
          t.insuranceResult === 'checking' ||
          t.insuranceResult === 'denied'
        ) {
          t.insuranceResult = 'self_pay';
          await m.getRepository(OrderTestEntity).update(t.id, {
            insuranceResult: 'self_pay',
            amountOwed: panel.find((p) => p.testId === t.testId)?.price ?? 0,
            verifiedBy: user.name,
            verifiedById: user.id,
            verifiedAt: new Date(),
          });
        }
      }
      await this.store.touch(m, order, { insurancePaymentType: 'self_pay' });
      order.version += 1;
      await this.audit.log(
        user,
        {
          category: 'insurance',
          action: 'Switched to self-pay',
          detail: 'Patient agreed to self-pay for the open tests.',
          entityId: order.id,
          sensitive: true,
        },
        m,
      );
      await this.reconcileInsuranceStatus(m, user, order);
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async setCallConfirmed(
    user: AuthUser,
    id: string,
    value: boolean,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const order = await this.store.load(m, user, id, { lock: true });
      if (!['new', 'insurance_verified'].includes(order.status)) {
        throw conflict(
          'ORDER_INVALID_STATE',
          'The patient call is recorded before the booking is confirmed.',
          { from: order.status },
        );
      }
      await this.store.touch(m, order, { patientCallConfirmed: value });
      if (value)
        await this.audit.log(
          user,
          {
            category: 'booking',
            action: 'Patient called',
            detail: 'Patient confirmed the appointment by phone.',
            entityId: order.id,
          },
          m,
        );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  private assertInsuranceOpen(order: OrderEntity): void {
    if (!INSURANCE_OPEN.has(order.status)) {
      throw conflict(
        'ORDER_INVALID_STATE',
        'Insurance can only be recorded before the booking is confirmed.',
        { from: order.status },
      );
    }
  }

  private async reconcileInsuranceStatus(
    m: EntityManager,
    user: AuthUser,
    order: OrderEntity,
    fromDetails = false,
  ): Promise<void> {
    const fresh = await m
      .getRepository(OrderTestEntity)
      .find({ where: { orderId: order.id } });
    const all = fresh.length > 0 && fresh.every(isInsuranceSettled);
    const current = await m
      .getRepository(OrderEntity)
      .findOneByOrFail({ id: order.id });
    if (all && current.status === 'new') {
      await m
        .getRepository(OrderEntity)
        .update(order.id, { status: 'insurance_verified' });
      if (!fromDetails)
        await this.audit.log(
          user,
          {
            category: 'insurance',
            action: 'Insurance verified',
            detail: 'Every test is covered or agreed as self-pay.',
            entityId: order.id,
            sensitive: true,
          },
          m,
        );
      await this.notify.completeTasks(m, order.id, {
        kind: 'verify_insurance',
      });
      await this.notify.addTask(
        m,
        ['operations'],
        `Call patient and confirm ${order.id}`,
        await this.calendars.today(m, order.diagoneLocationId),
        order.id,
        'call_patient',
      );
    } else if (!all && current.status === 'insurance_verified') {
      await m.getRepository(OrderEntity).update(order.id, { status: 'new' });
    }
  }

  private resolvePracticeId(user: AuthUser, requested?: string): string {
    if (user.scope === 'practice' && !user.isSuperAdmin) {
      if (!user.practiceId)
        throw forbidden('Your account is not linked to a practice.');
      if (requested && requested !== user.practiceId)
        throw forbidden('You can only order for your own practice.');
      return user.practiceId;
    }
    if (!requested)
      throw badRequest('VALIDATION_FAILED', 'practiceId is required.');
    return requested;
  }

  /**
   * Every referenced record must exist, belong to the order's company and, for practice records,
   * to the order's practice. Another company's records answer like missing ones.
   */
  private async validateRefs(
    m: EntityManager,
    companyId: string,
    practiceId: string,
    dto: CreateOrderDto | UpdateOrderDto,
  ): Promise<void> {
    if (
      !(await m
        .getRepository(PracticeEntity)
        .exists({ where: { id: practiceId, companyId } }))
    )
      throw notFound('Practice');
    const checks: Promise<void>[] = [];
    const must = async (p: Promise<boolean>, msg: string) => {
      if (!(await p)) throw badRequest('VALIDATION_FAILED', msg);
    };
    if (dto.practiceLocationId)
      checks.push(
        must(
          m
            .getRepository(PracticeLocationEntity)
            .exists({ where: { id: dto.practiceLocationId, practiceId } }),
          'Practice location not found for this practice.',
        ),
      );
    if (dto.referringProviderId)
      checks.push(
        must(
          m
            .getRepository(ReferringProviderEntity)
            .exists({ where: { id: dto.referringProviderId, practiceId } }),
          'Referring provider not found for this practice.',
        ),
      );
    if (dto.patientId)
      checks.push(
        must(
          m
            .getRepository(PatientEntity)
            .exists({ where: { id: dto.patientId, practiceId } }),
          'Patient not found for this practice.',
        ),
      );
    if (dto.diagoneLocationId)
      checks.push(
        must(
          m.getRepository(DiagoneLocationEntity).exists({
            where: { id: dto.diagoneLocationId, companyId, isActive: true },
          }),
          'Diagone location not found.',
        ),
      );
    await Promise.all(checks);
  }

  private async replaceTests(
    m: EntityManager,
    orderId: string,
    testIds: string[],
  ): Promise<void> {
    const repo = m.getRepository(OrderTestEntity);
    const existing = await repo.find({ where: { orderId } });
    const keep = new Set(testIds);
    const remove = existing.filter((t) => !keep.has(t.testId));
    if (remove.length) await repo.delete({ id: In(remove.map((t) => t.id)) });
    const have = new Set(existing.map((t) => t.testId));
    const unique = [...new Set(testIds)];
    for (const [i, testId] of unique.entries()) {
      if (have.has(testId))
        await repo.update({ orderId, testId }, { position: i });
      else
        await repo.insert({
          id: newId(),
          orderId,
          testId,
          position: i,
          status: 'pending',
          notes: '',
          priorAuthRequired: false,
          priorAuthNote: 'Not required',
          insuranceResult: 'checking',
          amountOwed: 0,
        });
    }
  }
}
