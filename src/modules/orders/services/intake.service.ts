import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, Not } from 'typeorm';
import type { IntakeItem } from '../../../contracts/domain';
import { companyOf, type AuthUser } from '../../../common/auth-user';
import { badRequest, conflict, notFound } from '../../../common/errors';
import { Paged } from '../../../common/interceptors/response.interceptor';
import { newId } from '../../../common/utils/ids';
import { AuditService } from '../../../core/audit.service';
import { CounterService } from '../../../core/counter.service';
import { NotifyService } from '../../../core/notify.service';
import { StorageService } from '../../../core/storage.service';
import {
  AppointmentEntity,
  CallerIdEntity,
  DocumentEntity,
  IntakeItemEntity,
  OrderEntity,
  OrderTestEntity,
  PatientEntity,
  PracticeEntity,
  PracticeLocationEntity,
  ReferringProviderEntity,
  TechnicianEntity,
} from '../../../database/entities';
import { createPatientRow } from '../../patients/patient.factory';
import type {
  ConvertIntakeDto,
  CreateIntakeDto,
  ListIntakeQueryDto,
  UpdateIntakeDto,
} from '../dto/intake.dto';
import { toOrderDto, type OrderDto } from '../order.mapper';
import { AvailabilityService } from './availability.service';
import { OrderStore } from './order-store.service';

export function intakeDto(i: IntakeItemEntity): IntakeItem {
  return {
    id: i.id,
    channel: i.channel,
    from: i.fromAddress,
    ...(i.matchedPracticeId ? { matchedPracticeId: i.matchedPracticeId } : {}),
    receivedAt: i.receivedAt.toISOString(),
    pages: i.pages,
    subject: i.subject,
    tag: i.tag,
    status: i.status,
    extracted: i.extracted,
    ...(i.orderId ? { orderId: i.orderId } : {}),
  };
}

/** Fax / email / EMR intake inbox (FR-10) and direct booking (FR-09). */
@Injectable()
export class IntakeService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
    private readonly availability: AvailabilityService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly counters: CounterService,
    private readonly storage: StorageService,
  ) {}

  async list(q: ListIntakeQueryDto): Promise<Paged<IntakeItem>> {
    const statuses = q.status?.split(',').map((s) => s.trim());
    const where = {
      ...(statuses ? { status: In(statuses) } : { status: Not('deleted') }),
      ...(q.channel ? { channel: q.channel } : {}),
    } as const;
    const [rows, total] = await this.ds
      .getRepository(IntakeItemEntity)
      .findAndCount({
        where: where as never,
        order: { receivedAt: 'DESC' },
        skip: q.offset,
        take: q.limit,
      });
    return new Paged(rows.map(intakeDto), total, q.limit, q.offset);
  }

  async get(id: string): Promise<IntakeItem> {
    const row = await this.ds
      .getRepository(IntakeItemEntity)
      .findOne({ where: { id } });
    if (!row) throw notFound('Intake item');
    return intakeDto(row);
  }

  /** Manual entry / Upload EMR: a document lands in the same inbox. */
  async create(
    user: AuthUser,
    dto: CreateIntakeDto,
    file?: Express.Multer.File,
  ): Promise<IntakeItem> {
    const caller = await this.ds
      .getRepository(CallerIdEntity)
      .findOne({ where: { companyId: companyOf(user), faxNumber: dto.from } });
    const id = newId();
    const stored = file
      ? await this.storage.put(`intake/${id}`, file.originalname, file.buffer)
      : null;
    const row = this.ds.getRepository(IntakeItemEntity).create({
      companyId: companyOf(user),
      id,
      channel: dto.channel,
      fromAddress: dto.from,
      matchedPracticeId: caller?.practiceId ?? null,
      receivedAt: new Date(),
      pages: Number(dto.pages ?? 1) || 1,
      subject: dto.subject,
      tag: 'referral',
      status: 'new',
      extracted: {
        patientName: dto.patientName ?? '',
        dob: dto.dob ?? '',
        tests: dto.tests
          ? dto.tests
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        referringProvider: dto.referringProvider ?? '',
        diagnosis: dto.diagnosis ?? '',
      },
      orderId: null,
      deletedReason: null,
      originalKey: stored?.storageKey ?? null,
    });
    await this.ds.transaction(async (m) => {
      await m.getRepository(IntakeItemEntity).insert(row);
      await this.audit.log(
        user,
        {
          category: 'intake',
          action: dto.channel === 'fax' ? 'Fax received' : 'Email received',
          detail: `${row.pages} page(s) from ${dto.from}.`,
          entityId: id,
        },
        m,
      );
      await this.notify.notify(
        m,
        ['operations'],
        `New ${dto.channel} referral`,
        `${row.pages} page(s) from ${dto.from}.`,
        'fax',
      );
    });
    return intakeDto(row);
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdateIntakeDto,
  ): Promise<IntakeItem> {
    await this.ds.transaction(async (m) => {
      const it = await m
        .getRepository(IntakeItemEntity)
        .findOne({ where: { id } });
      if (!it) throw notFound('Intake item');
      if (it.status === 'deleted' || it.status === 'converted')
        throw conflict('ORDER_INVALID_STATE', 'This intake item is closed.');
      if (dto.matchedPracticeId) {
        if (
          !(await m
            .getRepository(PracticeEntity)
            .exists({ where: { id: dto.matchedPracticeId } }))
        )
          throw notFound('Practice');
        if (it.channel === 'fax') {
          await m
            .getRepository(CallerIdEntity)
            .upsert(
              {
                id: newId(),
                companyId: it.companyId,
                faxNumber: it.fromAddress,
                practiceId: dto.matchedPracticeId,
                assignedBy: user.id,
              },
              ['companyId', 'faxNumber'],
            );
        }
        await this.audit.log(
          user,
          {
            category: 'intake',
            action: 'Caller ID assigned',
            detail: `${it.fromAddress} assigned to a practice.`,
            entityId: id,
          },
          m,
        );
      }
      if (dto.tag)
        await this.audit.log(
          user,
          {
            category: 'intake',
            action: 'Intake tagged',
            detail: `${id} tagged ${dto.tag}.`,
            entityId: id,
          },
          m,
        );
      await m
        .getRepository(IntakeItemEntity)
        .update(id, {
          ...(dto.tag ? { tag: dto.tag } : {}),
          ...(dto.status ? { status: dto.status } : {}),
          ...(dto.matchedPracticeId
            ? { matchedPracticeId: dto.matchedPracticeId }
            : {}),
        });
    });
    return this.get(id);
  }

  async remove(
    user: AuthUser,
    id: string,
    reason?: string,
  ): Promise<IntakeItem> {
    await this.ds.transaction(async (m) => {
      const it = await m
        .getRepository(IntakeItemEntity)
        .findOne({ where: { id } });
      if (!it) throw notFound('Intake item');
      if (it.status === 'converted')
        throw conflict(
          'ORDER_INVALID_STATE',
          'This item already became an order.',
        );
      await m
        .getRepository(IntakeItemEntity)
        .update(id, {
          status: 'deleted',
          deletedReason: reason ?? 'Removed from inbox',
        });
      await this.audit.log(
        user,
        {
          category: 'intake',
          action: 'Intake item deleted',
          detail: `${id} removed from the inbox.`,
          entityId: id,
        },
        m,
      );
    });
    return this.get(id);
  }

  /**
   * Places an order from an intake item. With `booking`, the operator books a
   * technician directly (no hold). Without it, the order waits for missing information.
   */
  async convert(
    user: AuthUser,
    intakeId: string,
    dto: ConvertIntakeDto,
  ): Promise<OrderDto> {
    if (!dto.booking && !dto.missingInfo)
      throw badRequest(
        'VALIDATION_FAILED',
        'Book a window, or say what information is missing.',
      );
    if (!dto.patientId && !dto.patient)
      throw badRequest(
        'VALIDATION_FAILED',
        'Pick an existing patient or add a new one.',
      );
    const orderId = await this.ds.transaction(async (m) => {
      const it = await m
        .getRepository(IntakeItemEntity)
        .createQueryBuilder('i')
        .setLock('pessimistic_write')
        .where('i.id = :intakeId', { intakeId })
        .getOne();
      if (!it) throw notFound('Intake item');
      if (it.status === 'converted' || it.status === 'deleted')
        throw conflict(
          'ORDER_INVALID_STATE',
          'This intake item is already closed.',
        );
      const refsOk = await Promise.all([
        m
          .getRepository(PracticeLocationEntity)
          .exists({
            where: { id: dto.practiceLocationId, practiceId: dto.practiceId },
          }),
        m
          .getRepository(ReferringProviderEntity)
          .exists({
            where: { id: dto.referringProviderId, practiceId: dto.practiceId },
          }),
      ]);
      if (refsOk.includes(false))
        throw badRequest(
          'VALIDATION_FAILED',
          'Practice location or provider does not belong to this practice.',
        );

      let patientId = dto.patientId;
      if (patientId) {
        if (
          !(await m
            .getRepository(PatientEntity)
            .exists({ where: { id: patientId, practiceId: dto.practiceId } }))
        )
          throw badRequest(
            'VALIDATION_FAILED',
            'Patient not found for this practice.',
          );
      } else {
        patientId = (
          await createPatientRow(m, this.counters, dto.practiceId, dto.patient!)
        ).id;
      }

      // De-duplication: same patient with an open order for the same tests.
      if (!dto.force) {
        const open = await m
          .getRepository(OrderEntity)
          .find({
            where: {
              patientId,
              status: Not(In(['cancelled', 'closed', 'delivered', 'draft'])),
            },
            relations: { tests: true },
          });
        const wanted = [...dto.testIds].sort().join(',');
        const dup = open.find(
          (o) =>
            o.tests
              .map((t) => t.testId)
              .sort()
              .join(',') === wanted,
        );
        if (dup)
          throw conflict(
            'DUPLICATE_ORDER',
            `${dup.orderNumber} is already open for this patient and these tests.`,
            { orderId: dup.id },
          );
      }

      const id = newId();
      const orderNumber = await this.counters.nextOrderNumber(
        m,
        companyOf(user),
      );
      const booked = !!dto.booking;
      await m.getRepository(OrderEntity).insert({
        id,
        orderNumber,
        companyId: companyOf(user),
        source: it.channel,
        status: booked ? 'scheduled' : 'needs_information',
        practiceId: dto.practiceId,
        practiceLocationId: dto.practiceLocationId,
        referringProviderId: dto.referringProviderId,
        patientId,
        createdBy: user.name,
        createdById: user.id,
        submittedAt: booked ? new Date() : null,
        diagoneLocationId: dto.diagoneLocationId,
        diagnosisCodes: dto.diagnosisCodes ?? [],
        clinicalNote: dto.clinicalNote ?? '',
        technicianNote: dto.technicianNote ?? '',
        insurancePaymentType: dto.insurancePaymentType ?? 'insurance',
        patientCallConfirmed: booked,
        intakeItemId: it.id,
        missingInfo: booked ? null : (dto.missingInfo ?? null),
      });
      for (const [i, testId] of [...new Set(dto.testIds)].entries()) {
        await m
          .getRepository(OrderTestEntity)
          .insert({
            id: newId(),
            orderId: id,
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
      await m.getRepository(DocumentEntity).insert({
        id: newId(),
        orderId: id,
        practiceId: null,
        kind: 'referral',
        fileName: `${it.channel === 'fax' ? 'Fax' : 'Email'}_referral_${it.receivedAt.toISOString().slice(0, 10)}.pdf`,
        sizeKb: Math.max(40, it.pages * 60),
        storageKey: it.originalKey,
        sha256: null,
        uploadedAt: it.receivedAt,
        uploadedBy: it.channel === 'fax' ? 'Fax intake' : 'Email intake',
        locked: false,
        version: null,
      });

      if (dto.booking) {
        const b = dto.booking;
        await this.availability.lockWindow(
          m,
          dto.diagoneLocationId,
          b.date,
          b.windowId,
        );
        const free = await this.availability.freeTechnicians(
          m,
          dto.diagoneLocationId,
          dto.testIds,
          b.date,
          b.windowId,
          id,
        );
        if (!free.some((t) => t.id === b.technicianId))
          throw conflict(
            'TECHNICIAN_NOT_ELIGIBLE',
            'That technician is busy, on leave, at another location or not skilled for every test.',
            { technicianId: b.technicianId },
          );
        await m
          .getRepository(AppointmentEntity)
          .insert({
            id: newId(),
            orderId: id,
            date: b.date,
            windowId: b.windowId,
            technicianId: b.technicianId,
            status: 'scheduled',
            startedAt: null,
          });
        const order = await m
          .getRepository(OrderEntity)
          .findOneOrFail({
            where: { id },
            relations: { tests: true, appointment: true },
          });
        await this.store.pushHistory(m, order, 'confirmed', user);
      }

      await m
        .getRepository(IntakeItemEntity)
        .update(it.id, {
          status: booked ? 'converted' : 'needs_information',
          orderId: id,
        });
      const tech = dto.booking
        ? await m
            .getRepository(TechnicianEntity)
            .findOneBy({ id: dto.booking.technicianId })
        : null;
      await this.audit.log(
        user,
        {
          category: 'intake',
          action: booked
            ? 'Order placed from referral'
            : 'Held for missing information',
          detail: booked
            ? `Booked directly for ${dto.booking!.date} ${dto.booking!.windowId}, technician ${tech?.name ?? dto.booking!.technicianId}.`
            : dto.missingInfo!,
          entityId: id,
        },
        m,
      );
      if (booked) {
        await this.notify.notify(
          m,
          ['clinic', 'doctor'],
          'Referral received and booked',
          `${orderNumber} booked for ${dto.booking!.date}.`,
          `order-${id}`,
          id,
        );
        await this.notify.notify(
          m,
          ['technician'],
          'New session assigned',
          `${orderNumber} on ${dto.booking!.date}.`,
          `order-${id}`,
          id,
        );
      } else {
        await this.notify.notify(
          m,
          ['clinic'],
          'Information needed',
          `${orderNumber}: ${dto.missingInfo}`,
          `order-${id}`,
          id,
        );
      }
      return id;
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, orderId));
  }
}
