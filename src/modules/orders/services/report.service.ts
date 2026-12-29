import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, type EntityManager } from 'typeorm';
import type { SignerLicence, TestFinding } from '../../../contracts/domain';
import type { AuthUser } from '../../../common/auth-user';
import {
  AppException,
  badRequest,
  conflict,
  notFound,
} from '../../../common/errors';
import { todayISO } from '../../../common/utils/dates';
import { newId } from '../../../common/utils/ids';
import { AuditService } from '../../../core/audit.service';
import type { Env } from '../../../config/env';
import { NotifyService } from '../../../core/notify.service';
import { StorageService } from '../../../core/storage.service';
import { TIME_WINDOWS } from '../../../common/utils/scheduling';
import {
  ClinicianDiagnosisEntity,
  CompanyEntity,
  DiagoneLocationEntity,
  DocumentEntity,
  OrderEntity,
  PatientEntity,
  PracticeEntity,
  ReferringProviderEntity,
  ReportDeliveryEntity,
  ReportEntity,
  ReportFindingEntity,
  ResultRevisionEntity,
  TechnicianEntity,
  UserEntity,
} from '../../../database/entities';
import type {
  DiagnosisFormDto,
  FinalizeReportDto,
  SendBackDto,
} from '../dto/testing.dto';
import { recordOf, testInfo, toOrderDto, type OrderDto } from '../order.mapper';
import { assertTransition } from '../order-state';
import {
  mergeFindings,
  missingFields,
  openingLineProblems,
  pickForm,
  refusalMessage,
  signedReport,
  testsWithoutFinding,
} from '../report-form';
import { DeliveryGateway } from './delivery.gateway';
import { OrderStore } from './order-store.service';
import { loadReportImages } from './report-images';
import { assertMaySign, licenceOf, ranTheTest } from './report-signer';
import { buildReportPdf, type PdfSignature } from './report-pdf';
import { orderForSigner } from './signer-view';

const SEX_LABEL = { F: 'Female', M: 'Male', X: 'Not specified' } as const;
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
      if (!['pending_result', 'report_in_progress'].includes(o.status))
        throw conflict(
          'ORDER_INVALID_STATE',
          'The report cannot be changed now. Reload the page.',
          { from: o.status },
        );
      await this.assertSigner(m, user, o, false);
      await this.saveFindings(m, o, dto);
      await m.getRepository(ReportEntity).update(o.report.id, {
        form: pickForm(o, dto, o.report.form),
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
    // L3: with the licence check, as when the order is opened, so the page keeps its warning.
    const m = this.ds.manager;
    return orderForSigner(await this.store.load(m, user, id));
  }

  async finalize(
    user: AuthUser,
    id: string,
    dto: FinalizeReportDto,
  ): Promise<OrderDto> {
    try {
      await this.sign(user, id, dto);
    } catch (e) {
      // Fix 2: a refused signature is recorded after the rollback, so the record stays. A record
      // outside the caller's scope is already recorded by OrderStore.
      if (e instanceof AppException && e.code !== 'NOT_FOUND')
        await this.audit.refused(user, {
          action: 'Signing refused',
          detail: `${user.roleLabel} was refused signing the report (${e.code}): ${e.message}`,
          entityId: id,
        });
      throw e;
    }
    // After commit: hand queued deliveries to the gateway. With delivery off there are none, so nothing is sent.
    if (this.config.get('REPORT_DELIVERY_ENABLED', { infer: true }))
      await this.dispatch(id);
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  /** Checks, signs, makes the PDF and finalizes, all in one transaction. */
  private async sign(
    user: AuthUser,
    id: string,
    dto: FinalizeReportDto,
  ): Promise<void> {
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
      // L1 to L4: the location's signer, a valid licence, and not the person who ran the test.
      const kind = o.report.signerKind;
      const licence = await this.assertSigner(m, user, o, true);
      const practice = await m
        .getRepository(PracticeEntity)
        .findOneByOrFail({ id: o.practiceId });
      const tests = [...o.tests].sort((a, b) => a.position - b.position);
      const form = pickForm(o, dto, o.report.form);
      const findings = await this.saveFindings(m, o, dto);
      const fields = missingFields(o, form);
      const open = testsWithoutFinding(o, form, findings);
      const lines = openingLineProblems(form);
      if (fields.length || open.length || lines.fields.length)
        throw badRequest(
          'VALIDATION_FAILED',
          refusalMessage(
            open.map((t) => testInfo(t).name),
            fields.length > 0,
            lines.message,
          ),
          {
            fields: [...lines.fields, ...fields],
            ...(open.length ? { orderTestIds: open.map((t) => t.id) } : {}),
          },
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
          signerRole: kind === 'lab_specialist' ? 'specialist' : 'doctor',
          device: dto.signature.device ?? 'Web portal',
        },
        // L3: a specialist's licence is part of what they sign.
        {
          ...signedReport(o, o.report.reportVersion, form, findings),
          ...(licence ? { licence } : {}),
        },
        { locked: true },
      );
      const now = new Date();

      // B3: the PDF is made from the saved data and stored first. If that fails, the transaction rolls
      // back, so a report is never signed without its PDF.
      const [patient, location, provider, company, technician] =
        await Promise.all([
          m.getRepository(PatientEntity).findOneByOrFail({ id: o.patientId }),
          m
            .getRepository(DiagoneLocationEntity)
            .findOneByOrFail({ id: o.diagoneLocationId }),
          m
            .getRepository(ReferringProviderEntity)
            .findOneBy({ id: o.referringProviderId }),
          m.getRepository(CompanyEntity).findOneByOrFail({ id: o.companyId }),
          o.appointment?.technicianId
            ? m
                .getRepository(TechnicianEntity)
                .findOneBy({ id: o.appointment.technicianId })
            : null,
        ]);
      const history = o.resultsMedicalHistory ?? o.medicalHistoryDraft;
      // A missing logo file must not stop the doctor signing: the PDF draws the mark instead.
      const logo = company.logoKey
        ? await this.storage.get(company.logoKey).catch(() => null)
        : null;
      const images = await loadReportImages(
        this.storage,
        o.companyId,
        tests.map((t) => recordOf(t)?.wording),
      );
      const window = TIME_WINDOWS.find((w) => w.id === o.appointment?.windowId);
      const sigs = (o.signatures ?? [])
        .slice()
        .sort((a, b) => +a.signedAt - +b.signedAt);
      // One patient and one technician signature go on the report: the ones that closed the testing
      // package, or the medical history ones when that is all there is.
      const latest = (role: 'patient' | 'technician'): PdfSignature | null => {
        const pick = (purpose: string) =>
          sigs
            .filter(
              (s) =>
                s.signerRole === role &&
                s.purpose === purpose &&
                (purpose !== 'testing_information' || s.locked),
            )
            .pop();
        const s = pick('testing_information') ?? pick('medical_history');
        return s
          ? {
              role,
              name: s.signerName,
              signedAt: s.signedAt,
              image: s.image,
              device: s.device,
            }
          : null;
      };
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
        tests: tests.map((t) => ({
          ...testInfo(t),
          ...(o.reportFormat === 'by_test' ? { record: recordOf(t) } : {}),
          finding: findings.find((f) => f.orderTestId === t.id),
          status: t.status,
          notes: t.notes,
          declineReason: t.declineReason,
          declineExplanation: t.declineExplanation,
          files: t.resultFiles.map((f) => f.fileName),
        })),
        medicalHistory:
          history && o.historyForm
            ? { questions: o.historyForm.questions, answers: history.answers }
            : null,
        form,
        images,
        byTest:
          o.reportFormat === 'by_test' ? { cstSection: o.cstSection } : null,
        patientSignature: latest('patient'),
        technicianSignature: latest('technician'),
        signer: {
          name: sig.signerName,
          signedAt: sig.signedAt,
          image: sig.image,
          device: sig.device,
          licence,
        },
      });
      const fileName = `Final_report_${o.orderNumber}_v${o.report.reportVersion}.pdf`;
      const stored = await this.storage.put(
        `orders/${o.id}/report`,
        fileName,
        pdf,
      );

      await m.getRepository(ReportEntity).update(o.report.id, {
        form,
        attested: true,
        savedAt: now,
        finalizedAt: now,
        finalizedBy: user.name,
        finalizedById: user.id,
        signatureId: sig.id,
        signerLicence: licence,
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
      await this.notify.completeTasks(m, o.id, {
        audience: kind === 'lab_specialist' ? 'lab_specialist' : 'doctor',
      });
      await this.audit.log(
        user,
        {
          category: 'signature',
          action: 'Report e-signed',
          detail: `Attestation recorded as the ${kind === 'lab_specialist' ? "lab specialist's" : "doctor's"} signature (${sig.contentHash}).`,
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
      // L6: the referring doctor sees the signed report and may add their own diagnosis.
      if (kind === 'lab_specialist')
        await this.notify.notify(
          m,
          ['doctor'],
          'Signed report ready',
          `${o.orderNumber}: the lab's specialist signed the report. You can add your own diagnosis.`,
          `order-${o.id}`,
          o.id,
        );
    });
  }

  /**
   * TB5: before signing, the doctor returns performed tests to the technician with a reason. What was
   * recorded is kept, and the doctor's result for those tests is cleared so that it is chosen again.
   * L5: where the lab signs, its specialist sends back instead, under the same signer rules.
   */
  async sendBack(
    user: AuthUser,
    id: string,
    dto: SendBackDto,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      if (
        !o.report ||
        !['pending_result', 'report_in_progress'].includes(o.status)
      )
        throw conflict(
          'ORDER_INVALID_STATE',
          'Results can be sent back only while the report is waiting for the doctor.',
          { from: o.status },
        );
      if (o.reportFormat !== 'by_test')
        throw conflict(
          'ORDER_INVALID_STATE',
          'This order uses the earlier report form, which has no "Send back".',
        );
      await this.assertSigner(m, user, o, false);
      const lab = o.report.signerKind === 'lab_specialist';
      assertTransition(o.status, 'test_in_progress');
      const tests = o.tests.filter((t) => dto.orderTestIds.includes(t.id));
      if (
        tests.length !== dto.orderTestIds.length ||
        tests.some((t) => t.status !== 'performed')
      )
        throw badRequest(
          'VALIDATION_FAILED',
          "Choose from this order's performed tests.",
        );
      await m.getRepository(ResultRevisionEntity).insert({
        id: newId(),
        orderId: o.id,
        reason: dto.reason.trim(),
        before: tests.map((t) => ({
          orderTestId: t.id,
          notes: t.notes,
          answers: t.answers,
          measuredValues: t.measuredValues,
          files: t.resultFiles.map((f) => ({
            fileName: f.fileName,
            storageKey: f.storageKey,
            sha256: f.sha256,
          })),
        })),
        sentBackBy: user.name,
        sentBackById: user.id,
        sentBackAt: new Date(),
      });
      await m
        .getRepository(ReportFindingEntity)
        .update(
          { reportId: o.report.id, orderTestId: In(tests.map((t) => t.id)) },
          { result: null },
        );
      await this.store.touch(m, o, { status: 'test_in_progress' });
      await this.notify.completeTasks(m, o.id, {
        audience: lab ? 'lab_specialist' : 'doctor',
      });
      await this.notify.notify(
        m,
        ['technician'],
        'Results sent back',
        `${o.orderNumber}: the ${lab ? "lab's specialist" : 'doctor'} asked for a correction.`,
        `test-${o.id}`,
        o.id,
      );
      await this.notify.addTask(
        m,
        ['technician'],
        `Correct results ${o.orderNumber}`,
        todayISO(),
        o.id,
        'correct',
      );
      await this.audit.log(
        user,
        {
          category: 'report',
          action: 'Results sent back',
          detail: `${tests.map((t) => t.test.code).join(', ')} returned to the technician.`,
          entityId: o.id,
        },
        m,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  /**
   * L6: the referring doctor adds their own diagnosis once the lab's specialist has signed. The
   * signed report and its PDF never change; each diagnosis is a separate entry, never edited.
   */
  async addClinicianDiagnosis(
    user: AuthUser,
    id: string,
    text: string,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      if (!o.report?.finalizedAt)
        throw conflict(
          'ORDER_INVALID_STATE',
          "Add your diagnosis once the lab's specialist has signed the report.",
          { from: o.status },
        );
      if (o.report.signerKind !== 'lab_specialist')
        throw conflict(
          'DOCUMENT_LOCKED',
          'You signed this report yourself, and a signed report never changes.',
        );
      await m.getRepository(ClinicianDiagnosisEntity).insert({
        id: newId(),
        orderId: o.id,
        authorId: user.id,
        authorName: user.name,
        text: text.trim(),
      });
      await this.store.touch(m, o);
      await this.audit.log(
        user,
        {
          category: 'report',
          action: 'Diagnosis added',
          detail:
            "Referring doctor's diagnosis added beside the signed report.",
          entityId: o.id,
          sensitive: true,
        },
        m,
      );
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }

  /**
   * L1 to L4: the report's signer kind decides who may write, send back and sign it. Returns the
   * specialist's licence (null for referring doctor reports), read from their account, never from
   * the request.
   */
  private async assertSigner(
    m: EntityManager,
    user: AuthUser,
    o: OrderEntity,
    signing: boolean,
  ): Promise<SignerLicence | null> {
    const kind = o.report!.signerKind;
    const licence =
      kind === 'lab_specialist'
        ? licenceOf(
            await m.getRepository(UserEntity).findOneByOrFail({ id: user.id }),
          )
        : null;
    assertMaySign(user, kind, {
      signing,
      ranTest: ranTheTest(user, o),
      licence,
      today: todayISO(),
    });
    return licence;
  }

  /** Saves the given findings and returns every finding the order's form has. */
  private async saveFindings(
    m: EntityManager,
    o: OrderEntity,
    dto: DiagnosisFormDto,
  ): Promise<TestFinding[]> {
    if ((dto.correctionsSeen ?? o.corrections.length) !== o.corrections.length)
      throw conflict(
        'VERSION_CONFLICT',
        'The technician corrected these results after you opened them. Reload the page to see the new values.',
      );
    const saved = o.report!.findings;
    const findings = mergeFindings(o, saved, dto.findings ?? []);
    if (!findings)
      throw badRequest(
        'VALIDATION_FAILED',
        "These are not this order's performed tests. Reload the page and try again.",
      );
    if (dto.findings?.length)
      await m.getRepository(ReportFindingEntity).upsert(
        findings.map((f) => ({
          id: saved.find((s) => s.orderTestId === f.orderTestId)?.id ?? newId(),
          reportId: o.report!.id,
          ...f,
        })),
        ['reportId', 'orderTestId'],
      );
    return findings;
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
      await m.getRepository(ReportDeliveryEntity).update(dl.id, {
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
        await m.getRepository(ReportDeliveryEntity).update(d.id, {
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
