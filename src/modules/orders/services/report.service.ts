import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../../../common/auth-user';
import { badRequest, conflict, notFound } from '../../../common/errors';
import { newId } from '../../../common/utils/ids';
import { AuditService } from '../../../core/audit.service';
import type { Env } from '../../../config/env';
import { NotifyService } from '../../../core/notify.service';
import { StorageService } from '../../../core/storage.service';
import { TIME_WINDOWS } from '../../../common/utils/scheduling';
import {
  CompanyEntity,
  DiagoneLocationEntity,
  DocumentEntity,
  OrderEntity,
  PatientEntity,
  PracticeEntity,
  ReferringProviderEntity,
  ReportDeliveryEntity,
  QuestionSetEntity,
  ReportEntity,
  TechnicianEntity,
  type DiagnosisForm,
} from '../../../database/entities';
import type { DiagnosisFormDto, FinalizeReportDto } from '../dto/testing.dto';
import { toOrderDto, type OrderDto } from '../order.mapper';
import { assertTransition } from '../order-state';
import { DeliveryGateway } from './delivery.gateway';
import { OrderStore } from './order-store.service';
import { buildReportPdf, type PdfSignature } from './report-pdf';

const SEX_LABEL = { F: 'Female', M: 'Male', X: 'Not specified' } as const;
import { EMPTY_DIAGNOSIS } from './testing.service';

function pickForm(dto: DiagnosisFormDto, base: DiagnosisForm): DiagnosisForm {
  const out = { ...EMPTY_DIAGNOSIS, ...base };
  for (const k of Object.keys(EMPTY_DIAGNOSIS) as (keyof DiagnosisForm)[]) {
    if (dto[k] !== undefined) (out as Record<string, unknown>)[k] = dto[k];
  }
  return out;
}

/** P1: the fields a report cannot be signed without (the same ones the screen requires). */
export function missingRequired(f: DiagnosisForm): string[] {
  const out: string[] = [];
  if (!f.medicalHistory?.trim()) out.push('medicalHistory');
  if (!f.cstResult) out.push('cstResult');
  if (!f.recommendation?.trim()) out.push('recommendation');
  if (f.ctsibInterpretation && !f.ctsibResult) out.push('ctsibResult');
  if (f.tympInterpretation && !f.tympResult) out.push('tympResult');
  if (f.abrInterpretation && !f.abrResult) out.push('abrResult');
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
    private readonly storage: StorageService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async saveDraft(
    user: AuthUser,
    id: string,
    dto: DiagnosisFormDto,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      if (!o.report)
        throw conflict(
          'ORDER_INVALID_STATE',
          'Results have not been submitted yet.',
          { from: o.status },
        );
      if (o.report.finalizedAt)
        throw conflict(
          'DOCUMENT_LOCKED',
          'This report is finalized and locked.',
        );
      await m
        .getRepository(ReportEntity)
        .update(o.report.id, {
          form: pickForm(dto, o.report.form),
          savedAt: new Date(),
          version: o.report.version + 1,
        });
      if (o.status === 'pending_result') {
        assertTransition(o.status, 'report_in_progress');
        await this.store.touch(m, o, { status: 'report_in_progress' });
      } else await this.store.touch(m, o);
      await this.audit.log(
        user,
        {
          category: 'report',
          action: 'Diagnosis draft saved',
          detail: `Report v${o.report.reportVersion} draft.`,
          entityId: o.id,
          sensitive: true,
        },
        m,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async finalize(
    user: AuthUser,
    id: string,
    dto: FinalizeReportDto,
  ): Promise<OrderDto> {
    if (!dto.attested)
      throw badRequest(
        'VALIDATION_FAILED',
        'Tick "I have read and confirmed" to finalize.',
      );
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      if (!o.report)
        throw conflict(
          'ORDER_INVALID_STATE',
          'Results have not been submitted yet.',
          { from: o.status },
        );
      if (o.report.finalizedAt)
        throw conflict('DOCUMENT_LOCKED', 'This report is already finalized.');
      assertTransition(o.status, 'result_finalized');
      const practice = await m
        .getRepository(PracticeEntity)
        .findOneByOrFail({ id: o.practiceId });
      const form = pickForm(dto, o.report.form);
      const missing = missingRequired(form);
      if (missing.length)
        throw badRequest(
          'VALIDATION_FAILED',
          'Complete the required fields before finalizing.',
          { fields: missing },
        );
      // P4: the doctor's name comes from the signed-in account, never from the request.
      const sig = await this.store.addSignature(
        m,
        user,
        o.id,
        'final_report',
        {
          ...dto.signature,
          signerName: user.name,
          signerRole: 'doctor',
          device: dto.signature.device ?? 'Web portal',
        },
        { form, version: o.report.reportVersion },
        { locked: true },
      );
      const now = new Date();

      // B3: the PDF is made from the saved data and stored first. If that fails, the transaction rolls
      // back, so a report is never signed without its PDF.
      const [patient, location, provider, codes, company, technician] =
        await Promise.all([
          m.getRepository(PatientEntity).findOneByOrFail({ id: o.patientId }),
          m
            .getRepository(DiagoneLocationEntity)
            .findOneByOrFail({ id: o.diagoneLocationId }),
          m
            .getRepository(ReferringProviderEntity)
            .findOneBy({ id: o.referringProviderId }),
          this.store.testCodes(m),
          m.getRepository(CompanyEntity).findOneByOrFail({ id: o.companyId }),
          o.appointment?.technicianId
            ? m
                .getRepository(TechnicianEntity)
                .findOneBy({ id: o.appointment.technicianId })
            : null,
        ]);
      const history = o.resultsMedicalHistory ?? o.medicalHistoryDraft;
      const questionSet = history
        ? await m
            .getRepository(QuestionSetEntity)
            .findOneBy({ id: history.questionSetId })
        : null;
      // A missing logo file must not stop the doctor signing: the PDF draws the mark instead.
      const logo = company.logoKey
        ? await this.storage.get(company.logoKey).catch(() => null)
        : null;
      const window = TIME_WINDOWS.find((w) => w.id === o.appointment?.windowId);
      const testName = (orderTestId: string | null) => {
        const t = o.tests.find((x) => x.id === orderTestId);
        return t ? (codes.get(t.testId)?.name ?? t.testId) : 'Test';
      };
      const sigs = (o.signatures ?? [])
        .slice()
        .sort((a, b) => +a.signedAt - +b.signedAt);
      const pdfSig = (
        s: (typeof sigs)[number],
        label: string,
      ): PdfSignature => ({
        label,
        role: s.signerRole.charAt(0).toUpperCase() + s.signerRole.slice(1),
        name: s.signerName,
        signedAt: s.signedAt,
        image: s.image,
        device: s.device,
      });
      const signatures: PdfSignature[] = [
        ...sigs
          .filter((s) => s.purpose === 'medical_history')
          .map((s) => pdfSig(s, 'Medical history')),
        ...sigs
          .filter((s) => s.purpose === 'testing_information' && s.locked)
          .map((s) => pdfSig(s, 'Testing information')),
        ...sigs
          .filter((s) => s.purpose === 'declination')
          .map((s) =>
            pdfSig(s, `Declination: ${testName(s.orderTestId)}`),
          ),
      ];
      const pdf = await buildReportPdf({
        company: {
          name: company.name,
          phone: company.phone,
          fax: company.fax,
          email: company.email,
          website: company.website,
          logo,
        },
        orderNumber: o.orderNumber,
        timeZone: location.timeZone,
        reportVersion: o.report.reportVersion,
        practice: {
          name: practice.name,
          phone: practice.phone,
          fax: practice.fax,
        },
        patient: {
          name: `${patient.firstName} ${patient.lastName}`,
          dob: patient.dob,
          mrn: patient.mrn,
          gender: SEX_LABEL[patient.sex],
        },
        visit: {
          date: o.appointment?.date ?? '',
          time: window ? `${window.start}-${window.end}` : '',
          locationName: location.name,
        },
        provider: provider?.name ?? '',
        technician: technician?.name ?? '',
        tests: o.tests.map((t) => ({
          code: codes.get(t.testId)?.code ?? t.testId,
          name: codes.get(t.testId)?.name ?? '',
          cpt: codes.get(t.testId)?.cpt ?? '',
          status: t.status,
          notes: t.notes,
          declineReason: t.declineReason,
          declineExplanation: t.declineExplanation,
          files: t.resultFiles.map((f) => f.fileName),
        })),
        medicalHistory:
          history && questionSet
            ? { questions: questionSet.questions, answers: history.answers }
            : null,
        form,
        signatures,
        signer: {
          name: sig.signerName,
          signedAt: sig.signedAt,
          image: sig.image,
          device: sig.device,
          contentHash: sig.contentHash,
        },
      });
      const fileName = `Final_report_${o.orderNumber}_v${o.report.reportVersion}.pdf`;
      const stored = await this.storage.put(
        `orders/${o.id}/report`,
        fileName,
        pdf,
      );

      await m
        .getRepository(ReportEntity)
        .update(o.report.id, {
          form,
          attested: true,
          savedAt: now,
          finalizedAt: now,
          finalizedBy: user.name,
          finalizedById: user.id,
          signatureId: sig.id,
          version: o.report.version + 1,
        });
      // B10: nothing is sent unless delivery is switched on. Without it no delivery rows exist and the order stays result_finalized.
      if (this.config.get('REPORT_DELIVERY_ENABLED', { infer: true })) {
        await m.getRepository(ReportDeliveryEntity).insert([
          {
            id: newId(),
            reportId: o.report.id,
            channel: 'email',
            destination: practice.reportEmail,
            status: 'queued',
            attemptNo: 1,
            attemptedAt: now,
            error: null,
          },
          {
            id: newId(),
            reportId: o.report.id,
            channel: 'fax',
            destination: practice.fax,
            status: 'queued',
            attemptNo: 1,
            attemptedAt: now,
            error: null,
          },
        ]);
      }
      await m.getRepository(DocumentEntity).insert({
        id: newId(),
        orderId: o.id,
        practiceId: null,
        kind: 'final_report',
        fileName,
        sizeKb: stored.sizeKb,
        storageKey: stored.storageKey,
        sha256: stored.sha256,
        uploadedAt: now,
        uploadedBy: user.name,
        uploadedById: user.id,
        locked: true,
        version: o.report.reportVersion,
      });
      await this.store.touch(m, o, { status: 'result_finalized' });
      await this.notify.completeTasks(m, o.id, { audience: 'doctor' });
      await this.audit.log(
        user,
        {
          category: 'signature',
          action: 'Report e-signed',
          detail: `Attestation recorded as the doctor's signature (${sig.contentHash}).`,
          entityId: o.id,
          sensitive: true,
        },
        m,
      );
      await this.audit.log(
        user,
        {
          category: 'report',
          action: 'Report finalized',
          detail: `Final report v${o.report.reportVersion} saved as a PDF on the portal. Not sent by email or fax.`,
          entityId: o.id,
        },
        m,
      );
      if (!this.config.get('REPORT_DELIVERY_ENABLED', { infer: true }))
        await this.notify.notify(
          m,
          ['clinic'],
          'Final report ready',
          `${o.orderNumber} final report is ready to download from the portal.`,
          `order-${o.id}`,
          o.id,
        );
    });
    // After commit: hand queued deliveries to the gateway. With delivery off there are none, so nothing is sent.
    if (this.config.get('REPORT_DELIVERY_ENABLED', { infer: true }))
      await this.dispatch(id);
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  async resend(
    user: AuthUser,
    id: string,
    deliveryId: string,
    destination?: string,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      const dl = o.report?.deliveries.find((d) => d.id === deliveryId);
      if (!o.report?.finalizedAt || !dl) throw notFound('Delivery');
      await m
        .getRepository(ReportDeliveryEntity)
        .update(dl.id, {
          status: 'queued',
          destination: destination ?? dl.destination,
          attemptNo: dl.attemptNo + 1,
          attemptedAt: new Date(),
          error: null,
        });
      await this.audit.log(
        user,
        {
          category: 'report',
          action: 'Report resend requested',
          detail: `${dl.channel.toUpperCase()} to ${destination ?? dl.destination}.`,
          entityId: o.id,
        },
        m,
      );
    });
    await this.dispatch(id);
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  /** Sends queued deliveries and moves the order to delivered / delivery_failed. */
  async dispatch(orderId: string): Promise<void> {
    const report = await this.ds
      .getRepository(ReportEntity)
      .findOne({ where: { orderId }, relations: { deliveries: true } });
    if (!report) return;
    for (const d of report.deliveries.filter((x) => x.status === 'queued')) {
      const res = await this.gateway
        .send(d.channel, d.destination, {
          orderId,
          reportVersion: report.reportVersion,
        })
        .catch((e: Error) => ({ ok: false, error: e.message }));
      await this.ds.transaction(async (m) => {
        await m
          .getRepository(ReportDeliveryEntity)
          .update(d.id, {
            status: res.ok ? 'delivered' : 'failed',
            attemptedAt: new Date(),
            error: res.ok ? null : (res.error ?? 'Unknown error'),
          });
        const label = d.channel === 'email' ? 'Email' : 'Fax';
        await this.audit.log(
          { system: 'Delivery worker' },
          {
            category: 'report',
            action: res.ok ? `${label} delivered` : `${label} delivery failed`,
            detail: res.ok
              ? `Final report sent to ${d.destination}.`
              : `${res.error} (${d.destination})`,
            entityId: orderId,
          },
          m,
        );
      });
    }
    await this.ds.transaction(async (m) => {
      const order = await m
        .getRepository(OrderEntity)
        .createQueryBuilder('o')
        .setLock('pessimistic_write')
        .where('o.id = :orderId', { orderId })
        .getOneOrFail();
      const deliveries = await m
        .getRepository(ReportDeliveryEntity)
        .find({ where: { reportId: report.id } });
      if (!['result_finalized', 'delivery_failed'].includes(order.status))
        return;
      if (deliveries.every((x) => x.status === 'delivered')) {
        await m
          .getRepository(OrderEntity)
          .update(orderId, { status: 'delivered' });
        await this.notify.notify(
          m,
          ['clinic'],
          'Final report delivered',
          `${order.orderNumber} final report sent by email and fax.`,
          `order-${orderId}`,
          orderId,
        );
      } else if (deliveries.some((x) => x.status === 'failed')) {
        await m
          .getRepository(OrderEntity)
          .update(orderId, { status: 'delivery_failed' });
        await this.notify.notify(
          m,
          ['operations'],
          'Report delivery failed',
          `${order.orderNumber}: resend from the order page.`,
          `order-${orderId}`,
          orderId,
        );
      }
    });
    this.logger.debug(`Dispatched deliveries for ${orderId}`);
  }
}
