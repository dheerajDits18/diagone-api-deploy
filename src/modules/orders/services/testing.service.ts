import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import type {
  HistoryForm,
  QuestionnaireResponse,
} from '../../../contracts/domain';
import type { AuthUser } from '../../../common/auth-user';
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
} from '../../../common/errors';
import { addBusinessDays, todayISO, usDate } from '../../../common/utils/dates';
import { newId } from '../../../common/utils/ids';
import { CompanyCalendarService } from '../../../core/company-calendar.service';
import { AuditService } from '../../../core/audit.service';
import { NotifyService } from '../../../core/notify.service';
import { StorageService } from '../../../core/storage.service';
import {
  AppointmentEntity,
  DiagoneLocationEntity,
  DocumentEntity,
  OrderEntity,
  OrderTestEntity,
  PatientEntity,
  ReportEntity,
  ResultFileEntity,
  SignatureEntity,
} from '../../../database/entities';
import type {
  QuestionnaireResponseDto,
  SignatureInputDto,
} from '../dto/common.dto';
import type { TestOutcomeDto } from '../dto/testing.dto';
import { toOrderDto, type OrderDto } from '../order.mapper';
import { assertTransition, openCorrection } from '../order-state';
import { EMPTY_DIAGNOSIS } from '../report-form';
import {
  ageOn,
  cleanAnswers,
  hasMissingValues,
  missingAnswers,
  testingContent,
  withLimits,
} from '../test-record';
import { OrderStore } from './order-store.service';

const RESOLVED = ['performed', 'declined', 'skipped'];

type Recorded = Pick<OrderTestEntity, 'status' | 'answers' | 'measuredValues'>;

/** Technician workspace (LLD §5.4): session start, history, outcomes, result PDFs, submit. */
@Injectable()
export class TestingService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
    private readonly calendars: CompanyCalendarService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly storage: StorageService,
  ) {}

  /**
   * B7: a signature is a drawn image, never a typed name. The technician's name comes from the
   * signed-in account, not from the request. Only the patient and the technician sign testing records.
   */
  private checkedSignature(
    user: AuthUser,
    s: SignatureInputDto,
    allowed: SignatureInputDto['signerRole'][] = ['patient', 'technician'],
  ): SignatureInputDto {
    if (!allowed.includes(s.signerRole))
      throw badRequest(
        'VALIDATION_FAILED',
        'This signature role is not allowed here.',
      );
    if (!s.image)
      throw badRequest('VALIDATION_FAILED', 'A drawn signature is required.');
    return s.signerRole === 'technician' ? { ...s, signerName: user.name } : s;
  }

  /** The order's own medical history form. It never changes to a newer list (TB3). */
  private historyForm(o: OrderEntity): HistoryForm {
    if (!o.historyForm)
      throw conflict(
        'ORDER_INVALID_STATE',
        'This order has no medical history questions.',
      );
    return o.historyForm;
  }

  async start(user: AuthUser, id: string): Promise<OrderDto> {
    return this.mutate(user, id, async (m, o) => {
      assertTransition(o.status, 'test_in_progress');
      if (o.status !== 'scheduled')
        throw conflict(
          'ORDER_INVALID_STATE',
          'Only a scheduled session can start.',
          { from: o.status },
        );
      const { date } = o.appointment!;
      const today = await this.calendars.today(m, o.diagoneLocationId);
      if (date !== today)
        throw conflict(
          'VISIT_NOT_TODAY',
          `This visit is booked for ${usDate(date)}, so it cannot start today. Ask operations to move it to today.`,
          { date, today },
        );
      await m.getRepository(AppointmentEntity).update(o.appointment!.id, {
        status: 'in_progress',
        startedAt: new Date(),
      });
      await this.store.touch(m, o, { status: 'test_in_progress' });
      await this.audit.log(
        user,
        {
          category: 'testing',
          action: 'Session started',
          detail: 'Patient checked in. Session timer started.',
          entityId: o.id,
        },
        m,
      );
    });
  }

  async noShow(user: AuthUser, id: string): Promise<OrderDto> {
    return this.mutate(user, id, async (m, o) => {
      assertTransition(o.status, 'no_show');
      const date = o.appointment?.date;
      const today = await this.calendars.today(m, o.diagoneLocationId);
      if (date && date > today)
        throw conflict(
          'VISIT_NOT_TODAY',
          `This visit is booked for ${usDate(date)}. A no-show can be recorded from that day.`,
          { date, today },
        );
      if (o.appointment)
        await m
          .getRepository(AppointmentEntity)
          .update(o.appointment.id, { status: 'no_show' });
      await this.store.touch(m, o, { status: 'no_show' });
      await this.store.pushHistory(m, o, 'no_show', user);
      await this.audit.log(
        user,
        {
          category: 'testing',
          action: 'No show',
          detail:
            'Patient did not attend. Operations will reschedule or cancel.',
          entityId: o.id,
        },
        m,
      );
      await this.notify.notify(
        m,
        ['operations', 'clinic'],
        'Patient no-show',
        `${o.id}: reschedule or cancel.`,
        `order-${o.id}`,
        o.id,
      );
    });
  }

  /** Saves the medical history draft and (optionally) replaces its pad signatures. */
  async saveMedicalHistory(
    user: AuthUser,
    id: string,
    response: QuestionnaireResponseDto,
    signatures?: SignatureInputDto[],
  ): Promise<OrderDto> {
    return this.mutate(user, id, async (m, o) => {
      this.assertFirstVisit(o);
      const form = this.historyForm(o);
      const known = new Set(form.questions.map((q) => q.id));
      const answered = response.answers.map((a) => a.questionId);
      if (
        response.questionSetId !== form.questionSetId ||
        response.questionSetVersion !== form.questionSetVersion ||
        new Set(answered).size !== answered.length ||
        answered.some((q) => !known.has(q))
      )
        throw badRequest(
          'VALIDATION_FAILED',
          "These are not this order's medical history questions. Reload the page and try again.",
        );
      const value: QuestionnaireResponse = {
        questionSetId: response.questionSetId,
        questionSetVersion: response.questionSetVersion,
        answers: response.answers,
        answeredBy: user.id,
        answeredAt: new Date().toISOString(),
      };
      await this.store.touch(m, o, {
        medicalHistoryDraft: value,
        resultsMedicalHistory: value,
      });
      if (signatures) {
        await m
          .getRepository(SignatureEntity)
          .delete({ orderId: o.id, purpose: 'medical_history', locked: false });
        for (const s of signatures)
          await this.store.addSignature(
            m,
            user,
            o.id,
            'medical_history',
            this.checkedSignature(user, s),
            value,
          );
      }
      await this.audit.log(
        user,
        {
          category: 'testing',
          action: 'Medical history saved',
          detail: `${value.answers.filter((a) => a.value).length} answers, ${signatures?.length ?? 0} signature(s).`,
          entityId: o.id,
          sensitive: true,
        },
        m,
      );
    });
  }

  async saveTestingSignatures(
    user: AuthUser,
    id: string,
    signatures: SignatureInputDto[],
  ): Promise<OrderDto> {
    return this.mutate(user, id, async (m, o) => {
      this.assertInSession(o);
      const checked = signatures.map((s) =>
        this.checkedSignature(user, s, this.signers(o)),
      );
      await m.getRepository(SignatureEntity).delete({
        orderId: o.id,
        purpose: 'testing_information',
        locked: false,
      });
      const content = testingContent(o.tests);
      for (const s of checked)
        await this.store.addSignature(
          m,
          user,
          o.id,
          'testing_information',
          s,
          content,
        );
      await this.audit.log(
        user,
        {
          category: 'signature',
          action: 'Testing information signed',
          detail: `${signatures.length} signature(s) captured.`,
          entityId: o.id,
          sensitive: true,
        },
        m,
      );
    });
  }

  async setOutcome(
    user: AuthUser,
    id: string,
    orderTestId: string,
    dto: TestOutcomeDto,
  ): Promise<OrderDto> {
    return this.mutate(user, id, async (m, o) => {
      const t = this.openTest(o, orderTestId);
      if (openCorrection(o) && dto.status !== 'performed')
        throw conflict(
          'ORDER_INVALID_STATE',
          'A test that was sent back stays performed. Correct what was recorded.',
        );
      if (dto.status === 'declined' && !dto.declination)
        throw badRequest(
          'VALIDATION_FAILED',
          'A declined test needs a reason, explanation and the patient’s signature.',
        );
      // The report shows why a test was not performed, so a skipped one keeps the reason it was declined for.
      const keepsReason =
        dto.status === 'skipped' && !dto.declination && !!t.declineReason;
      if (dto.status === 'skipped' && !dto.declination && !keepsReason)
        throw badRequest(
          'VALIDATION_FAILED',
          'A skipped test needs a reason, explanation and the patient’s signature.',
        );
      const { code } = t.test;
      const recorded = await this.recorded(m, o, t, dto);
      if (!keepsReason)
        await m.getRepository(SignatureEntity).delete({
          orderId: o.id,
          orderTestId: t.id,
          purpose: 'declination',
          locked: false,
        });
      await m.getRepository(OrderTestEntity).update(t.id, {
        ...recorded,
        notes: dto.notes ?? t.notes,
        ...(keepsReason
          ? {}
          : {
              declineReason: dto.declination?.reason ?? null,
              declineExplanation: dto.declination?.explanation ?? null,
            }),
        resolvedAt: dto.status === 'pending' ? null : new Date(),
      } as never);
      // Signatures cover what was recorded, so a change to it needs new ones.
      const after = o.tests.map((x) =>
        x.id === t.id ? { ...x, ...recorded } : x,
      );
      if (
        JSON.stringify(testingContent(after)) !==
        JSON.stringify(testingContent(o.tests))
      )
        await m.getRepository(SignatureEntity).delete({
          orderId: o.id,
          purpose: 'testing_information',
          locked: false,
        });
      if (dto.declination) {
        await this.store.addSignature(
          m,
          user,
          o.id,
          'declination',
          this.checkedSignature(user, dto.declination.signature, ['patient']),
          {
            testId: t.testId,
            reason: dto.declination.reason,
            explanation: dto.declination.explanation,
          },
          { orderTestId: t.id },
        );
      }
      await this.store.touch(m, o);
      const action =
        dto.status === 'declined'
          ? 'Test declined'
          : dto.status === 'pending'
            ? 'Test outcome reset'
            : dto.status === 'skipped'
              ? 'Test skipped'
              : 'Test performed';
      await this.audit.log(
        user,
        {
          category: 'testing',
          action,
          detail: dto.declination
            ? `${code}: ${dto.declination.reason}`
            : `${code}: ${recorded.answers.length} answer(s), ${recorded.measuredValues.length} value(s).`,
          entityId: o.id,
        },
        m,
      );
      if (dto.declination)
        await this.audit.log(
          user,
          {
            category: 'signature',
            action: 'Declination signed',
            detail: `Patient signed the ${code} declination report.`,
            entityId: o.id,
            sensitive: true,
          },
          m,
        );
    });
  }

  /** The status, answers and values to store. Only a performed test has answers and values. */
  private async recorded(
    m: EntityManager,
    o: OrderEntity,
    t: OrderTestEntity,
    dto: TestOutcomeDto,
  ): Promise<Recorded> {
    const { status } = dto;
    if (status === 'declined' || status === 'skipped')
      return { status, answers: [], measuredValues: [] };
    if (status === 'pending')
      return { status, answers: t.answers, measuredValues: t.measuredValues };
    const { questions, values } = t.testVersion!.profile;
    const answers = dto.answers
      ? cleanAnswers(questions, dto.answers)
      : t.answers;
    const measuredValues = dto.values
      ? withLimits(values, dto.values, await this.ageAtVisit(m, o))
      : t.measuredValues;
    if (!answers || !measuredValues)
      throw badRequest(
        'VALIDATION_FAILED',
        "These are not this test's questions and values. Reload the page and try again.",
      );
    return { status, answers, measuredValues };
  }

  /** The normal limits follow the patient's age on the day of the visit. */
  private async ageAtVisit(m: EntityManager, o: OrderEntity): Promise<number> {
    const patient = await m
      .getRepository(PatientEntity)
      .findOneByOrFail({ id: o.patientId });
    return ageOn(patient.dob, o.appointment?.date ?? todayISO());
  }

  /** PDF only (FR-13), for a test marked performed. */
  async addResultFile(
    user: AuthUser,
    id: string,
    orderTestId: string,
    file: Express.Multer.File,
  ): Promise<OrderDto> {
    const order = await this.store.load(this.ds.manager, user, id);
    this.assertTechnicianOwns(user, order);
    const t = this.openTest(order, orderTestId);
    if (t.status !== 'performed')
      throw conflict(
        'TESTS_NOT_RESOLVED',
        'Mark the test as performed before uploading its results.',
      );
    const stored = await this.storage.put(
      `orders/${order.id}/results`,
      file.originalname,
      file.buffer,
    );
    return this.mutate(user, id, async (m, o) => {
      // The results may have been submitted while the file was being stored.
      this.openTest(o, orderTestId);
      await m.getRepository(ResultFileEntity).insert({
        id: newId(),
        orderTestId: t.id,
        fileName: file.originalname.slice(0, 255),
        sizeKb: stored.sizeKb,
        contentType: 'application/pdf',
        storageKey: stored.storageKey,
        sha256: stored.sha256,
        uploadedAt: new Date(),
        uploadedBy: user.name,
        uploadedById: user.id,
      });
      await this.store.touch(m, o);
      await this.audit.log(
        user,
        {
          category: 'testing',
          action: 'Result uploaded',
          detail: file.originalname,
          entityId: o.id,
        },
        m,
      );
    });
  }

  async removeResultFile(
    user: AuthUser,
    id: string,
    orderTestId: string,
    fileId: string,
  ): Promise<OrderDto> {
    return this.mutate(user, id, async (m, o) => {
      const t = this.openTest(o, orderTestId);
      const f = t.resultFiles.find((x) => x.id === fileId);
      if (!f) throw notFound('Result file');
      await m.getRepository(ResultFileEntity).delete(f.id);
      await this.store.touch(m, o);
      await this.audit.log(
        user,
        {
          category: 'testing',
          action: 'Result removed',
          detail: f.fileName,
          entityId: o.id,
        },
        m,
      );
    });
  }

  /** FR-14: declined tests will not be rebooked. */
  async skipUndone(user: AuthUser, id: string): Promise<OrderDto> {
    return this.mutate(user, id, async (m, o) => {
      this.assertFirstVisit(o);
      for (const t of o.tests.filter((x) => x.status === 'declined'))
        await m
          .getRepository(OrderTestEntity)
          .update(t.id, { status: 'skipped' });
      await this.store.touch(m, o);
      await this.audit.log(
        user,
        {
          category: 'testing',
          action: 'Undone tests skipped',
          detail: 'Declined tests will not be rebooked.',
          entityId: o.id,
        },
        m,
      );
    });
  }

  /** LLD 4.4.20: every test resolved, results for each performed test, signatures captured; locks the package. */
  async submitResults(
    user: AuthUser,
    id: string,
    signatures?: SignatureInputDto[],
  ): Promise<OrderDto> {
    return this.mutate(user, id, async (m, o) => {
      if (o.status !== 'test_in_progress')
        throw conflict(
          'ORDER_INVALID_STATE',
          'Start the session before submitting results.',
          { from: o.status },
        );
      const correction = openCorrection(o);
      const unresolved = o.tests.filter((t) => !RESOLVED.includes(t.status));
      if (unresolved.length)
        throw conflict(
          'TESTS_NOT_RESOLVED',
          'Mark every test as performed or declined first.',
          { orderTestIds: unresolved.map((t) => t.id) },
        );
      const unfinished = o.tests.filter((t) => {
        if (t.status !== 'performed') return false;
        const { questions, values } = t.testVersion!.profile;
        return (
          missingAnswers(questions, t.answers).length > 0 ||
          hasMissingValues(values, t.measuredValues)
        );
      });
      if (unfinished.length)
        throw badRequest(
          'VALIDATION_FAILED',
          `Answer every required question and enter every required value for: ${unfinished.map((t) => t.testVersion!.name).join(', ')}.`,
          { orderTestIds: unfinished.map((t) => t.id) },
        );
      const missingFiles = o.tests.filter(
        (t) => t.status === 'performed' && !t.resultFiles.length,
      );
      if (missingFiles.length)
        throw conflict(
          'TESTS_NOT_RESOLVED',
          'Upload the result PDF for every performed test.',
          { orderTestIds: missingFiles.map((t) => t.id) },
        );
      const history = o.medicalHistoryDraft ?? o.resultsMedicalHistory;
      if (!history)
        throw conflict(
          'SIGNATURES_MISSING',
          'Record the medical history before submitting.',
        );
      const unanswered = missingAnswers(
        this.historyForm(o).questions,
        history.answers,
      );
      if (unanswered.length)
        throw badRequest(
          'VALIDATION_FAILED',
          'Answer every required medical history question before submitting.',
          { questionIds: unanswered },
        );

      if (signatures?.length) {
        await m.getRepository(SignatureEntity).delete({
          orderId: o.id,
          purpose: 'testing_information',
          locked: false,
        });
        const content = testingContent(o.tests);
        for (const s of signatures)
          await this.store.addSignature(
            m,
            user,
            o.id,
            'testing_information',
            this.checkedSignature(user, s, this.signers(o)),
            content,
          );
      }
      const testingSigs = await m
        .getRepository(SignatureEntity)
        .find({ where: { orderId: o.id, purpose: 'testing_information' } });
      // Submitting locks the signatures, so after "Send back" the technician's has to be a new one.
      const roles = new Set(
        testingSigs.filter((s) => !s.locked).map((s) => s.signerRole),
      );
      if (!this.signers(o).every((role) => roles.has(role)))
        throw conflict(
          'SIGNATURES_MISSING',
          correction
            ? 'Sign the corrected testing information before submitting.'
            : 'The patient and the technician must both sign the testing information.',
        );

      // test_in_progress -> test_performed -> pending_result in one transaction.
      assertTransition(o.status, 'test_performed');
      assertTransition('test_performed', 'pending_result');
      // The date of birth may have been corrected since the values were entered.
      const age = await this.ageAtVisit(m, o);
      for (const t of o.tests)
        if (t.measuredValues.length && this.isOpen(o, t.id))
          await m.getRepository(OrderTestEntity).update(t.id, {
            measuredValues: withLimits(
              t.testVersion!.profile.values,
              t.measuredValues,
              age,
            )!,
          } as never);
      const now = new Date();
      // A correction does not give the report a later due date.
      const calendar = await this.calendars.load(m, o.companyId);
      const due =
        (correction && o.reportDueDate) ??
        addBusinessDays(
          await this.calendars.today(m, o.diagoneLocationId),
          calendar.rules.reportDueDays,
          calendar.closed,
        );
      const { reportWarningDays } = calendar.rules;
      const warning = correction
        ? o.reportWarningDate
        : reportWarningDays
          ? addBusinessDays(due, -reportWarningDays, calendar.closed)
          : null;
      const packageNo = o.corrections.length + 1;
      await m
        .getRepository(SignatureEntity)
        .update({ orderId: o.id }, { locked: true });
      if (!correction) {
        if (o.appointment)
          await m
            .getRepository(AppointmentEntity)
            .update(o.appointment.id, { status: 'completed' });
        await this.store.pushHistory(m, o, 'done', user);
      }
      await this.store.touch(m, o, {
        status: 'pending_result',
        resultsSubmittedAt: now,
        resultsSubmittedBy: user.name,
        resultsSubmittedById: user.id,
        resultsMedicalHistory: history,
        reportDueDate: due,
        reportWarningDate: warning,
      });
      // L1: the location's setting, read now, decides who signs this report. A report sent back and
      // resubmitted keeps its signer.
      const signerKind =
        o.report?.signerKind ??
        (
          await m
            .getRepository(DiagoneLocationEntity)
            .findOneByOrFail({ id: o.diagoneLocationId })
        ).reportSigner;
      if (!o.report) {
        await m.getRepository(ReportEntity).insert({
          id: newId(),
          orderId: o.id,
          reportVersion: 1,
          signerKind,
          form: { ...EMPTY_DIAGNOSIS },
          attested: false,
          savedAt: null,
          finalizedAt: null,
          finalizedBy: null,
          signatureId: null,
        });
      }
      const docs: Partial<DocumentEntity>[] = [
        {
          kind: 'testing_information',
          fileName: `Testing_information_${o.orderNumber}_v${packageNo}.pdf`,
          sizeKb: 210,
          locked: true,
          version: packageNo,
        },
        ...o.tests
          .filter(
            (t) => !correction && (t.status === 'declined' || t.declineReason),
          )
          .map((t) => ({
            kind: 'declination_report' as const,
            fileName: `Declination_${t.test.code}_${o.orderNumber}_v1.pdf`,
            sizeKb: 96,
            locked: true,
            version: 1,
          })),
      ];
      for (const d of docs) {
        await m.getRepository(DocumentEntity).insert({
          id: newId(),
          orderId: o.id,
          practiceId: null,
          uploadedAt: now,
          uploadedBy: user.name,
          uploadedById: user.id,
          storageKey: null,
          sha256: null,
          ...d,
        } as DocumentEntity);
      }
      const performed = o.tests.filter((t) => t.status === 'performed').length;
      await this.audit.log(
        user,
        {
          category: 'signature',
          action: 'Testing information signed',
          detail: `${correction ? 'Technician signature' : 'Patient and technician signatures'} captured. Document v${packageNo} locked.`,
          entityId: o.id,
          sensitive: true,
        },
        m,
      );
      await this.audit.log(
        user,
        {
          category: 'testing',
          action: correction
            ? 'Corrected results submitted'
            : 'Results submitted',
          detail: correction
            ? `${correction.before.length} of ${o.tests.length} tests corrected.`
            : `${performed} of ${o.tests.length} tests performed.`,
          entityId: o.id,
        },
        m,
      );
      await this.notify.completeTasks(m, o.id, { kind: 'correct' });
      const signer =
        signerKind === 'lab_specialist' ? 'lab_specialist' : 'doctor';
      await this.notify.notify(
        m,
        [signer],
        correction
          ? 'Corrected results ready'
          : signerKind === 'lab_specialist'
            ? 'Results ready to read and sign'
            : 'Results ready for diagnosis',
        `${o.orderNumber} results submitted. Due ${due}.`,
        `diagnosis-${o.id}`,
        o.id,
      );
      await this.notify.addTask(
        m,
        [signer],
        `${signerKind === 'lab_specialist' ? 'Sign' : 'Diagnose'} ${o.orderNumber}`,
        due,
        o.id,
        'diagnose',
      );
    });
  }

  /** NS11: only after `start`, which checks the day. A session that runs past midnight stays open. */
  private assertInSession(o: OrderEntity): void {
    if (o.status !== 'test_in_progress') {
      throw conflict(
        'ORDER_INVALID_STATE',
        o.status === 'scheduled'
          ? 'Start the visit before recording anything.'
          : 'Testing can only be recorded during a session.',
        { from: o.status },
      );
    }
  }

  private isOpen(o: OrderEntity, orderTestId: string): boolean {
    const correction = openCorrection(o);
    return (
      !correction ||
      correction.before.some((b) => b.orderTestId === orderTestId)
    );
  }

  /** The test, if the technician may record it now: after "Send back", only the tests the doctor chose. */
  private openTest(o: OrderEntity, orderTestId: string): OrderTestEntity {
    this.assertInSession(o);
    const t = o.tests.find((x) => x.id === orderTestId);
    if (!t) throw notFound('Order test');
    if (!this.isOpen(o, t.id))
      throw conflict(
        'ORDER_INVALID_STATE',
        'The doctor did not send this test back, so it stays as it was.',
      );
    return t;
  }

  /** For what the patient takes part in, which a correction leaves as it was. */
  private assertFirstVisit(o: OrderEntity): void {
    this.assertInSession(o);
    if (openCorrection(o))
      throw conflict(
        'ORDER_INVALID_STATE',
        'Only the tests the doctor sent back can be corrected.',
      );
  }

  /** The patient does not sign again after a correction. */
  private signers(o: OrderEntity): ('patient' | 'technician')[] {
    return openCorrection(o) ? ['technician'] : ['patient', 'technician'];
  }

  /** Technicians only work on sessions assigned to them; staff with wider scope may help. */
  private assertTechnicianOwns(user: AuthUser, o: OrderEntity): void {
    if (user.isSuperAdmin || user.scope !== 'assigned') return;
    if (o.appointment?.technicianId !== user.technicianId)
      throw forbidden('This session is assigned to another technician.');
  }

  private async mutate(
    user: AuthUser,
    id: string,
    fn: (m: EntityManager, o: OrderEntity) => Promise<void>,
  ): Promise<OrderDto> {
    await this.ds.transaction(async (m) => {
      const o = await this.store.load(m, user, id, { lock: true });
      this.assertTechnicianOwns(user, o);
      await fn(m, o);
    });
    return toOrderDto(await this.store.load(this.ds.manager, user, id));
  }
}
