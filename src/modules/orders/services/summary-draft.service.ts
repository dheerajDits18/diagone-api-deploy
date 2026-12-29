import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthUser } from '../../../common/auth-user';
import { AppException, badRequest, conflict } from '../../../common/errors';
import type { DraftSentence, SummaryDraft } from '../../../contracts/domain';
import { AuditService } from '../../../core/audit.service';
import { TestCatalogService } from '../../../core/test-catalog.service';
import {
  CompanyEntity,
  DiagoneLocationEntity,
  OrderEntity,
  PatientEntity,
  PracticeEntity,
  ReferringProviderEntity,
  TechnicianEntity,
} from '../../../database/entities';
import { testInfo, type OrderDto } from '../order.mapper';
import { mergeFindings, testsWithoutFinding } from '../report-form';
import type { Identifiers } from '../summary-draft/deidentify';
import { checkDraft, type CheckedSentence } from '../summary-draft/draft-check';
import type { SentFinding } from '../summary-draft/draft-prompt';
import { findingsToSend } from '../summary-draft/sent-findings';
import { SummaryWriter } from '../summary-draft/summary-writer';
import { assertSigner } from './assert-signer';
import { OrderStore } from './order-store.service';

/** AI8: for each order. Every request sent counts, also one that gives no draft. */
export const DRAFTS_PER_ORDER = 5;
export const NO_DRAFT = 'No draft could be made. Write the summary yourself.';

/** What is sent, and the ordered test behind each finding's short id. */
interface Prepared {
  findings: SentFinding[];
  testIdOf: Map<string, string>;
  testNames: string[];
  left: number;
}

/**
 * The AI summary draft (AI1 to AI9). It only reads findings a person saved, and changes nothing in
 * the report. Neither what is sent nor the draft is stored or logged.
 */
@Injectable()
export class SummaryDraftService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
    private readonly audit: AuditService,
    private readonly catalog: TestCatalogService,
    private readonly writer: SummaryWriter,
  ) {}

  async draft(user: AuthUser, id: string): Promise<SummaryDraft> {
    this.assertOn();
    // The order is locked only while the request is prepared and counted, never while the AI writes.
    const p = await this.ds.transaction((m) => this.prepare(m, user, id));
    const checked = checkDraft(
      await this.writer.write(p.findings),
      p.findings,
      p.testNames,
    );
    if (!checked || (!checked.summary.length && !checked.recommendation))
      throw new AppException(
        'DRAFT_NOT_MADE',
        NO_DRAFT,
        HttpStatus.UNPROCESSABLE_ENTITY,
        { left: p.left },
      );
    await this.audit.log(user, {
      category: 'report',
      action: 'AI summary draft made',
      detail: 'An AI draft of the summary was made for the signer.',
      entityId: id,
    });
    const linked = (s: CheckedSentence): DraftSentence => ({
      text: s.text,
      orderTestIds: s.findingIds.map((f) => p.testIdOf.get(f)!),
    });
    const { summary, recommendation } = checked;
    const cited = new Set(
      [...summary, ...(recommendation ? [recommendation] : [])].flatMap(
        (s) => s.findingIds,
      ),
    );
    return {
      summary: summary.map(linked),
      recommendation: recommendation && linked(recommendation),
      notMentioned: p.findings
        .filter((f) => !cited.has(f.id))
        .map((f) => p.testIdOf.get(f.id)!),
      left: p.left,
    };
  }

  /** The signer copied a sentence into the report. Records only that, never the text. */
  async markUsed(user: AuthUser, id: string): Promise<void> {
    this.assertOn();
    await this.ds.transaction(async (m) => {
      const o = await this.loadOpen(m, user, id);
      if ((await this.countOf(m, o)) === 0)
        throw conflict(
          'ORDER_INVALID_STATE',
          'No AI draft was made for this order.',
        );
      await this.audit.log(
        user,
        {
          category: 'report',
          action: 'AI summary draft used',
          detail: 'The signer copied text from an AI draft into the report.',
          entityId: o.id,
        },
        m,
      );
    });
  }

  /** The order with `summaryDraft`, when the caller may ask for a draft on it. */
  async withDrafts(
    user: AuthUser,
    order: OrderEntity,
    dto: OrderDto,
  ): Promise<OrderDto> {
    if (!this.writer.enabled || !isOpen(order)) return dto;
    const m = this.ds.manager;
    try {
      await assertSigner(m, user, order, true);
    } catch (e) {
      if (e instanceof AppException) return dto;
      throw e;
    }
    const left = Math.max(0, DRAFTS_PER_ORDER - (await this.countOf(m, order)));
    return { ...dto, summaryDraft: { left } };
  }

  private assertOn(): void {
    if (!this.writer.enabled)
      throw conflict('DRAFT_OFF', 'AI drafts are switched off.');
  }

  /** The order, locked, if its report is open and the caller may sign it (AI2). */
  private async loadOpen(
    m: EntityManager,
    user: AuthUser,
    id: string,
  ): Promise<OrderEntity> {
    const o = await this.store.load(m, user, id, { lock: true });
    if (!o.report)
      throw conflict(
        'ORDER_INVALID_STATE',
        'Results have not been submitted yet.',
        { from: o.status },
      );
    // Before anything about the report's state, so that only its signer learns it.
    await assertSigner(m, user, o, true);
    if (o.report.finalizedAt)
      throw conflict('DOCUMENT_LOCKED', 'This report is finalized and locked.');
    if (!isOpen(o))
      throw conflict(
        'ORDER_INVALID_STATE',
        o.reportFormat === 'fixed'
          ? 'This order uses the earlier report form, which has no AI draft.'
          : 'The report cannot be changed now. Reload the page.',
        { from: o.status },
      );
    return o;
  }

  private async prepare(
    m: EntityManager,
    user: AuthUser,
    id: string,
  ): Promise<Prepared> {
    const o = await this.loadOpen(m, user, id);
    const saved = mergeFindings(o, o.report!.findings, []) ?? [];
    const open = testsWithoutFinding(o, o.report!.form, saved);
    if (!saved.length || open.length)
      throw badRequest(
        'VALIDATION_FAILED',
        open.length
          ? `Save a finding for ${open.map((t) => testInfo(t).name).join(', ')} before asking for a draft.`
          : 'No test was performed, so there are no findings to draft from.',
        { orderTestIds: open.map((t) => t.id) },
      );

    const ids = await this.identifiersOf(m, user, o);
    const { findings, testIdOf, unsafe } = findingsToSend(o.tests, saved, ids);
    if (unsafe.length) {
      const names = o.tests
        .filter((t) => unsafe.includes(t.id))
        .map((t) => testInfo(t).name);
      throw badRequest(
        'DRAFT_IDENTIFIERS',
        `Nothing was sent. The finding for ${names.join(', ')} may hold a name, date, phone number, email or record number. Take it out, save, and ask again.`,
        { orderTestIds: unsafe },
      );
    }

    const used = await this.countOf(m, o);
    if (used >= DRAFTS_PER_ORDER)
      throw conflict(
        'DRAFT_LIMIT',
        `All ${DRAFTS_PER_ORDER} drafts for this order are used. Write the summary yourself.`,
        { left: 0 },
      );
    // The order is locked, so two requests cannot both take the last one.
    await m.query(`UPDATE "report" SET "summary_drafts" = $1 WHERE "id" = $2`, [
      used + 1,
      o.report!.id,
    ]);
    const known = await this.catalog.list(m, o.companyId);
    return {
      findings,
      testIdOf,
      testNames: [
        ...known.flatMap((t) => [t.test.code, t.version.name]),
        ...o.tests.flatMap((t) => [t.test.code, testInfo(t).name]),
      ],
      left: DRAFTS_PER_ORDER - used - 1,
    };
  }

  private async countOf(m: EntityManager, o: OrderEntity): Promise<number> {
    const [row] = await m.query<{ summary_drafts: number | null }[]>(
      `SELECT "summary_drafts" FROM "report" WHERE "id" = $1`,
      [o.report!.id],
    );
    return row?.summary_drafts ?? 0;
  }

  /** AI3: every name, number and date on the order that could say whose it is, or who worked on it. */
  private async identifiersOf(
    m: EntityManager,
    user: AuthUser,
    o: OrderEntity,
  ): Promise<Identifiers> {
    const technicianId = o.appointment?.technicianId;
    const [patient, practice, company, location, provider, technician] =
      await Promise.all([
        m.getRepository(PatientEntity).findOneByOrFail({ id: o.patientId }),
        m.getRepository(PracticeEntity).findOneOrFail({
          where: { id: o.practiceId },
          relations: { locations: true },
        }),
        m.getRepository(CompanyEntity).findOneByOrFail({ id: o.companyId }),
        m
          .getRepository(DiagoneLocationEntity)
          .findOneByOrFail({ id: o.diagoneLocationId }),
        m
          .getRepository(ReferringProviderEntity)
          .findOneBy({ id: o.referringProviderId }),
        technicianId
          ? m.getRepository(TechnicianEntity).findOneBy({ id: technicianId })
          : null,
      ]);
    const given = (list: (string | null | undefined)[]) => [
      ...new Set(list.filter((x): x is string => !!x?.trim())),
    ];
    return {
      people: given([
        patient.firstName,
        patient.lastName,
        `${patient.firstName} ${patient.lastName}`,
        provider?.name,
        technician?.name,
        user.name,
        o.createdBy,
        o.resultsSubmittedBy,
        o.preparationGivenBy,
        ...o.tests.map((t) => t.verifiedBy),
        ...o.notes.map((n) => n.author),
        ...o.documents.map((d) => d.uploadedBy),
        ...o.signatures.map((s) => s.signerName),
        ...o.corrections.map((c) => c.sentBackBy),
        ...o.appointmentHistory.map((h) => h.editor),
      ]),
      places: given([
        company.name,
        practice.name,
        location.name,
        ...practice.locations.map((l) => l.name),
      ]),
      numbers: given([
        patient.mrn,
        patient.phone,
        patient.insurance?.memberId,
        o.orderNumber,
        o.id,
        patient.id,
      ]),
      birthDate: patient.dob,
    };
  }
}

/** A per-test report that its signer may still change. */
const isOpen = (o: OrderEntity) =>
  o.reportFormat === 'by_test' &&
  !!o.report &&
  !o.report.finalizedAt &&
  ['pending_result', 'report_in_progress'].includes(o.status);
