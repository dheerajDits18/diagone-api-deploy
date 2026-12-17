import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../../../common/auth-user';
import { badRequest, conflict, notFound } from '../../../common/errors';
import { newId } from '../../../common/utils/ids';
import { AuditService } from '../../../core/audit.service';
import { NotifyService } from '../../../core/notify.service';
import {
  DocumentEntity,
  OrderEntity,
  PracticeEntity,
  ReportDeliveryEntity,
  ReportEntity,
  type DiagnosisForm,
} from '../../../database/entities';
import type { DiagnosisFormDto, FinalizeReportDto } from '../dto/testing.dto';
import { toOrderDto, type OrderDto } from '../order.mapper';
import { assertTransition } from '../order-state';
import { DeliveryGateway } from './delivery.gateway';
import { OrderStore } from './order-store.service';
import { EMPTY_DIAGNOSIS } from './testing.service';

function pickForm(dto: DiagnosisFormDto, base: DiagnosisForm): DiagnosisForm {
  const out = { ...EMPTY_DIAGNOSIS, ...base };
  for (const k of Object.keys(EMPTY_DIAGNOSIS) as (keyof DiagnosisForm)[]) {
    if (dto[k] !== undefined) (out as Record<string, unknown>)[k] = dto[k];
  }
  return out;
}

/** Doctor's diagnosis, attestation, finalisation and report delivery (LLD §5.5). */
@Injectable()
export class ReportService {
  private readonly logger = new Logger('Reports');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly gateway: DeliveryGateway,
  ) {}

  async saveDraft(user: AuthUser, id: string, dto: DiagnosisFormDto): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      if (!o.report) throw conflict('ORDER_INVALID_STATE', 'Results have not been submitted yet.', { from: o.status });
      if (o.report.finalizedAt) throw conflict('DOCUMENT_LOCKED', 'This report is finalized and locked.');
      await m.getRepository(ReportEntity).update(o.report.id, { form: pickForm(dto, o.report.form), savedAt: new Date(), version: o.report.version + 1 });
      if (o.status === 'pending_result') {
        assertTransition(o.status, 'report_in_progress');
        await this.store.touch(m, o, { status: 'report_in_progress' });
      } else await this.store.touch(m, o);
      await this.audit.log(user, { category: 'report', action: 'Diagnosis draft saved', detail: `Report v${o.report.reportVersion} draft.`, entityId: o.id, sensitive: true }, m);
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async finalize(user: AuthUser, id: string, dto: FinalizeReportDto): Promise<OrderDto> {
    if (!dto.attested) throw badRequest('VALIDATION_FAILED', 'Tick "I have read and confirmed" to finalize.');
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      if (!o.report) throw conflict('ORDER_INVALID_STATE', 'Results have not been submitted yet.', { from: o.status });
      if (o.report.finalizedAt) throw conflict('DOCUMENT_LOCKED', 'This report is already finalized.');
      assertTransition(o.status, 'result_finalized');
      const practice = await m.getRepository(PracticeEntity).findOneByOrFail({ id: o.practiceId });
      const form = pickForm(dto, o.report.form);
      const sig = await this.store.addSignature(m, user, o.id, 'final_report', { ...dto.signature, signerRole: 'doctor', device: dto.signature.device ?? 'Web portal' }, { form, version: o.report.reportVersion }, { locked: true });
      const now = new Date();
      await m.getRepository(ReportEntity).update(o.report.id, { form, attested: true, savedAt: now, finalizedAt: now, finalizedBy: user.name, signatureId: sig.id, version: o.report.version + 1 });
      await m.getRepository(ReportDeliveryEntity).insert([
        { id: newId('dlv'), reportId: o.report.id, channel: 'email', destination: practice.reportEmail, status: 'queued', attemptNo: 1, attemptedAt: now, error: null },
        { id: newId('dlv'), reportId: o.report.id, channel: 'fax', destination: practice.fax, status: 'queued', attemptNo: 1, attemptedAt: now, error: null },
      ]);
      await m.getRepository(DocumentEntity).insert({
        id: newId('doc'),
        orderId: o.id,
        practiceId: null,
        kind: 'final_report',
        fileName: `Final_report_${o.id}_v${o.report.reportVersion}.pdf`,
        sizeKb: 340,
        storageKey: null,
        sha256: null,
        uploadedAt: now,
        uploadedBy: user.name,
        locked: true,
        version: o.report.reportVersion,
      });
      await this.store.touch(m, o, { status: 'result_finalized' });
      await this.notify.completeTasks(m, o.id, { audience: 'doctor' });
      await this.audit.log(user, { category: 'signature', action: 'Report e-signed', detail: `Attestation recorded as the doctor's signature (${sig.contentHash}).`, entityId: o.id, sensitive: true }, m);
      await this.audit.log(user, { category: 'report', action: 'Report finalized', detail: `Final report v${o.report.reportVersion} published to the portal.`, entityId: o.id }, m);
    });
    // After commit: hand queued deliveries to the gateway (a queue worker in production).
    await this.dispatch(id);
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async resend(user: AuthUser, id: string, deliveryId: string, destination?: string): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      const dl = o.report?.deliveries.find((d) => d.id === deliveryId);
      if (!o.report?.finalizedAt || !dl) throw notFound('Delivery');
      await m.getRepository(ReportDeliveryEntity).update(dl.id, { status: 'queued', destination: destination ?? dl.destination, attemptNo: dl.attemptNo + 1, attemptedAt: new Date(), error: null });
      await this.audit.log(user, { category: 'report', action: 'Report resend requested', detail: `${dl.channel.toUpperCase()} to ${destination ?? dl.destination}.`, entityId: o.id }, m);
    });
    await this.dispatch(id);
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  /** Sends queued deliveries and moves the order to delivered / delivery_failed. */
  async dispatch(orderId: string): Promise<void> {
    const report = await this.ds.getRepository(ReportEntity).findOne({ where: { orderId }, relations: { deliveries: true } });
    if (!report) return;
    for (const d of report.deliveries.filter((x) => x.status === 'queued')) {
      const res = await this.gateway.send(d.channel, d.destination, { orderId, reportVersion: report.reportVersion }).catch((e: Error) => ({ ok: false, error: e.message }));
      await this.ds.transaction(async (m) => {
        await m.getRepository(ReportDeliveryEntity).update(d.id, { status: res.ok ? 'delivered' : 'failed', attemptedAt: new Date(), error: res.ok ? null : (res.error ?? 'Unknown error') });
        const label = d.channel === 'email' ? 'Email' : 'Fax';
        await this.audit.log({ system: 'Delivery worker' }, { category: 'report', action: res.ok ? `${label} delivered` : `${label} delivery failed`, detail: res.ok ? `Final report sent to ${d.destination}.` : `${res.error} (${d.destination})`, entityId: orderId }, m);
      });
    }
    await this.ds.transaction(async (m) => {
      const order = await m.getRepository(OrderEntity).createQueryBuilder('o').setLock('pessimistic_write').where('o.id = :orderId', { orderId }).getOneOrFail();
      const deliveries = await m.getRepository(ReportDeliveryEntity).find({ where: { reportId: report.id } });
      if (!['result_finalized', 'delivery_failed'].includes(order.status)) return;
      if (deliveries.every((x) => x.status === 'delivered')) {
        await m.getRepository(OrderEntity).update(orderId, { status: 'delivered' });
        await this.notify.notify(m, ['clinic'], 'Final report delivered', `${orderId} final report sent by email and fax.`, `order-${orderId}`, orderId);
      } else if (deliveries.some((x) => x.status === 'failed')) {
        await m.getRepository(OrderEntity).update(orderId, { status: 'delivery_failed' });
        await this.notify.notify(m, ['operations'], 'Report delivery failed', `${orderId}: resend from the order page.`, `order-${orderId}`, orderId);
      }
    });
    this.logger.debug(`Dispatched deliveries for ${orderId}`);
  }
}
