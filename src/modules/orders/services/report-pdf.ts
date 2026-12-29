import type {
  AgeLimit,
  Question,
  QuestionAnswer,
  ReportPartKind,
  SignerLicence,
  TestFinding,
  TestRecord,
} from '../../../contracts/domain';
import { ownBlocks, reportParts } from '../../../common/utils/report-parts';
import type { DiagnosisForm } from '../../../database/entities';
import { printBlocks, startOf, type PdfImages } from './pdf-blocks';
import { C, drawPdf, type PdfCompany } from './pdf-layout';
import { pdfSafe } from './pdf-text';

/** What is kept together with a heading always fits on one page, below a section heading. */
const MAX_KEEP = 580;

export interface PdfSignature {
  /** Who signed, e.g. "Patient". */
  role: string;
  name: string;
  signedAt: Date;
  /** PNG or JPEG data URL; null for a click-to-attest signature. */
  image?: string | null;
  device: string;
}

export interface ReportPdfData {
  /** A preview with made-up data: says so at the top and on every page. */
  isSample?: boolean;
  /** The company running the tests: its letterhead heads every report. */
  company: PdfCompany;
  orderNumber: string;
  /** IANA zone the times are shown in: the testing location's. */
  timeZone: string;
  practice: { name: string; phone: string; fax: string };
  patient: { name: string; dob: string; mrn: string; gender?: string };
  visit: { date: string; time: string; locationName: string };
  provider: string;
  technician: string;
  tests: {
    code: string;
    name: string;
    cpt: string;
    status: string;
    notes: string;
    declineReason?: string | null;
    declineExplanation?: string | null;
    files: string[];
    /** The per-test form only: what was recorded. */
    record?: TestRecord;
    /** The doctor's finding for a performed test. On the fixed form, only for a test without a field. */
    finding?: { result: string | null; impression: string };
  }[];
  /** The questions as published in the set the patient answered, and their answers. */
  medicalHistory: {
    questions: Question[];
    answers: { questionId: string; value: string; explanation?: string }[];
  } | null;
  form: DiagnosisForm;
  /** The uploaded images the tests' sections show, by id. */
  images?: PdfImages;
  /** An order on the per-test form: whether it has the CST section. Null: the fixed form. */
  byTest: { cstSection: boolean } | null;
  /** Shown side by side with the doctor's at the end of the report; null when missing. */
  patientSignature: PdfSignature | null;
  technicianSignature: PdfSignature | null;
  signer: {
    name: string;
    signedAt: Date;
    image?: string | null;
    device: string;
    /** Set when the lab's specialist signed (L3): shown under the signature with its label. */
    licence?: SignerLicence | null;
  };
}

const yn = (v: boolean) => (v ? 'Yes' : 'No');

const PROFESSION_LABEL: Record<SignerLicence['profession'], string> = {
  audiologist: 'Audiologist',
  physician: 'Physician',
};

/** The licence line under a specialist's signature (L3). */
export function licenceLine(l: SignerLicence): string {
  return `${PROFESSION_LABEL[l.profession]}, licence ${l.state} ${l.number}, valid to ${l.expiresOn}.`;
}
const text = (v: string) => (v && v.trim() ? v : 'Not entered');
const titleCase = (v: string) =>
  v.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
/** A stored "normal" or "abnormal", as a word. */
const result = (v: string) => text(titleCase(v ?? ''));

/** "Dec 24, 2026, 10:15 AM CST" in the given zone; UTC if the zone is not a valid IANA name. */
export function formatSignedAt(at: Date, timeZone: string): string {
  const opts: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  };
  try {
    return at.toLocaleString('en-US', { ...opts, timeZone });
  } catch {
    return at.toLocaleString('en-US', { ...opts, timeZone: 'UTC' });
  }
}

/** As the doctor's screen words them. Nothing here compares them with a value (TB6). */
function limitText(l: AgeLimit, unit: string): string {
  const u = unit ? ` ${unit}` : '';
  const range =
    l.low !== null && l.high !== null
      ? `${l.low} to ${l.high}${u}`
      : l.low !== null
        ? `${l.low}${u} or more`
        : l.high !== null
          ? `${l.high}${u} or less`
          : 'Not set';
  return l.note ? `${range}\n${l.note}` : range;
}

/** "1966-07-30" -> "07/30/1966"; anything else is shown as it is. */
const usDate = (d: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : d;
};

const imageOf = (dataUrl?: string | null): Buffer | null => {
  if (!dataUrl) return null;
  const b64 = dataUrl.split(',')[1];
  return b64 ? Buffer.from(b64, 'base64') : null;
};

/** The signed report as a PDF. Built only from saved data. */
export function buildReportPdf(data: ReportPdfData): Promise<Buffer> {
  const d = pdfSafe(data);
  return drawPdf(
    {
      title: `Diagnosis report ${d.orderNumber}`,
      author: d.signer.name,
      heading: 'Vestibular Diagnosis Report',
      company: d.company,
      footer: d.isSample
        ? `${d.company.name}  |  Sample report with made-up data`
        : `${d.company.name}  |  Order ${d.orderNumber}  |  Confidential medical record`,
    },
    (page) => {
      const { doc, left, width, ensure, heading } = page;
      // Whose report it is, under the letterhead.
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor(C.ink)
        .text(`${d.patient.name}   |   Order ${d.orderNumber}`, left, doc.y, {
          width,
          continued: true,
        })
        .font('Helvetica')
        .fillColor(C.muted)
        .text(
          d.isSample
            ? '   |   Preview with made-up data. Not a patient record.'
            : `   |   Signed ${formatSignedAt(d.signer.signedAt, d.timeZone)}`,
        );

      /* ---------------------------------------------------------------- opening lines */
      // P9: the signer's own words, before anything else. A line break would make a line several.
      const openingLine = (label: string, value: string) =>
        doc
          .font('Helvetica-Bold')
          .fontSize(11.5)
          .fillColor(C.primary)
          .text(`${label}: `, left, doc.y, { width, continued: true })
          .font('Helvetica')
          .fillColor(C.ink)
          .text(text(value.replace(/\s+/g, ' ').trim()));
      doc.moveDown(1);
      openingLine('Answer', d.form.answer ?? '');
      doc.moveDown(0.5);
      openingLine('Next step', d.form.recommendation);

      /* ---------------------------------------------------------------- helpers */
      const row = (
        label: string,
        value: string,
        x = left,
        w = width,
        lw = 150,
      ) => {
        ensure(16);
        const y = doc.y;
        const page = doc.page;
        doc
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .fillColor(C.muted)
          .text(label, x, y, { width: lw - 8 });
        const after = doc.y;
        doc
          .font('Helvetica')
          .fillColor(C.ink)
          .text(value, x + lw, y, { width: w - lw });
        // A long value may have ended on a later page.
        doc.y = (doc.page === page ? Math.max(after, doc.y) : doc.y) + 3;
      };
      /** Two label/value columns side by side, like the app's Patient Information card. */
      const twoColumns = (rows: [string, string][]) => {
        const half = Math.ceil(rows.length / 2);
        const colW = (width - 20) / 2;
        const start = doc.y;
        rows.slice(0, half).forEach(([l, v]) => row(l, v, left, colW, 110));
        const leftEnd = doc.y;
        doc.y = start;
        rows
          .slice(half)
          .forEach(([l, v]) => row(l, v, left + colW + 20, colW, 110));
        doc.y = Math.max(leftEnd, doc.y);
      };

      /* ---------------------------------------------------------------- patient */
      heading('Patient and visit');
      twoColumns([
        ['Patient name', d.patient.name],
        ['Date of birth', usDate(d.patient.dob)],
        ...(d.patient.gender
          ? ([['Gender', titleCase(d.patient.gender)]] as [string, string][])
          : []),
        ['MRN', d.patient.mrn],
        ['Practice', d.practice.name],
        ['Practice phone', d.practice.phone || 'Not entered'],
        ['Practice fax', d.practice.fax || 'Not entered'],
        ['Referring provider', d.provider || 'Not entered'],
        ['Technician', d.technician || 'Not entered'],
        ['Visit', `${usDate(d.visit.date)}  ${d.visit.time}`.trim()],
        ['Location', d.visit.locationName],
      ]);

      /* ---------------------------------------------------------------- tests */
      heading('Tests', 50);
      const testCols = [
        { t: 'Code', w: 70 },
        { t: 'Test', w: width - 70 - 60 - 90 },
        { t: 'CPT', w: 60 },
        { t: 'Outcome', w: 90 },
      ];
      const tableRow = (
        cells: string[],
        bold = false,
        fill?: string,
        cols = testCols,
      ) => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
        const h =
          Math.max(
            ...cells.map((c, i) =>
              doc.heightOfString(c, { width: cols[i].w - 8 }),
            ),
          ) + 8;
        ensure(Math.max(20, h));
        const y = doc.y;
        if (fill) doc.rect(left, y, width, h).fill(fill);
        let x = left;
        cells.forEach((c, i) => {
          doc
            .fillColor(bold ? C.muted : C.ink)
            .text(c, x + 4, y + 4, { width: cols[i].w - 8 });
          x += cols[i].w;
        });
        doc
          .moveTo(left, y + h)
          .lineTo(left + width, y + h)
          .lineWidth(0.5)
          .strokeColor(C.hairline)
          .stroke();
        doc.y = y + h;
      };
      tableRow(
        testCols.map((c) => c.t),
        true,
        C.soft,
      );
      for (const t of d.tests) {
        tableRow([t.code, t.name, t.cpt, titleCase(t.status)]);
        if (d.byTest) continue; // Each test has its own section below.
        const extra: string[] = [];
        if (t.status !== 'performed')
          extra.push(
            `${titleCase(t.status)}: ${t.declineReason || 'No reason recorded'}${t.declineExplanation ? ` (${t.declineExplanation})` : ''}`,
          );
        if (t.notes) extra.push(`Notes: ${t.notes}`);
        if (t.files.length) extra.push(`Result files: ${t.files.join(', ')}`);
        if (extra.length) {
          doc
            .font('Helvetica')
            .fontSize(8.5)
            .fillColor(C.muted)
            .text(extra.join('\n'), left + 74, doc.y + 3, {
              width: width - 78,
            });
          doc.y += 4;
        }
      }

      /* ---------------------------------------------------------------- history */
      const questionList = (
        questions: Question[],
        answers: QuestionAnswer[],
      ) => {
        const byId = new Map(answers.map((a) => [a.questionId, a]));
        let n = 0;
        for (const q of questions) {
          const a = byId.get(q.id);
          if (!a) continue; // Not shown to the patient (a follow-up whose condition was not met).
          n += 1;
          // Yes/no answers are stored lower-case ("yes"); print them as words.
          const answer =
            q.type === 'yes_no'
              ? titleCase(a.value)
              : a.value.split('|').filter(Boolean).join(', ');
          const qh = doc
            .font('Helvetica-Bold')
            .fontSize(9.5)
            .heightOfString(`${n}. ${q.prompt}`, { width });
          ensure(qh + 18);
          doc
            .fillColor(C.ink)
            .text(`${n}. ${q.prompt}`, left, doc.y, { width });
          doc
            .font('Helvetica')
            .fillColor(C.primary)
            .text(answer || 'Not answered', left + 14, doc.y + 1, {
              width: width - 14,
            });
          if (a.explanation)
            doc
              .fillColor(C.muted)
              .text(
                `${q.explainPrompt ?? 'Details'}: ${a.explanation}`,
                left + 14,
                doc.y,
                { width: width - 14 },
              );
          doc.y += 5;
        }
      };
      heading('Medical history');
      const mh = d.medicalHistory;
      if (!mh || !mh.answers.length) {
        doc
          .fillColor(C.muted)
          .text('No medical history was recorded.', left, doc.y);
      } else questionList(mh.questions, mh.answers);

      /* ---------------------------------------------------------------- one section per test */
      const valueCols = [
        { t: 'Value', w: width - 150 - 190 },
        { t: 'Measured', w: 150 },
        { t: 'Normal limits', w: 190 },
      ];
      const valueTable = ({ valueFields, values }: TestRecord) => {
        tableRow(
          valueCols.map((c) => c.t),
          true,
          C.soft,
          valueCols,
        );
        for (const f of valueFields) {
          const rows = values.filter((v) => v.valueId === f.id);
          const measured = rows.map(
            (v) =>
              `${v.side ? `${titleCase(v.side)}: ` : ''}${v.value}${f.unit ? ` ${f.unit}` : ''}`,
          );
          const limit = rows[0]?.limit;
          tableRow(
            [
              f.label,
              measured.join('\n') || 'Not recorded',
              limit
                ? limitText(limit, f.unit)
                : rows.length
                  ? 'No limits set for this age'
                  : '-',
            ],
            false,
            undefined,
            valueCols,
          );
        }
        doc.y += 8;
      };
      const testSection = (t: ReportPdfData['tests'][number]) => {
        const { record: r, finding } = t;
        if (!finding) {
          heading(t.name, 50);
          row(
            titleCase(t.status),
            [t.declineReason, t.declineExplanation]
              .filter(Boolean)
              .join('. ') || 'No reason recorded',
          );
          return;
        }
        const has: Partial<Record<ReportPartKind, unknown>> = {
          about: r?.wording.text,
          values: r?.valueFields.length,
          answers: r?.answers.length,
          notes: t.notes,
          files: t.files.length,
          result: true,
          impression: true,
        };
        const parts = reportParts(r?.wording)
          .filter((p) => p.isOn)
          .map((part) => ({ part, blocks: ownBlocks(part) }))
          .filter(({ part, blocks }) => blocks.length || has[part.kind]);
        /** The height a heading needs below it, so that it is never the last thing on a page. */
        const startFrom = (i: number): number => {
          let height = 0;
          for (const { part, blocks } of parts.slice(i)) {
            if (!blocks.length) {
              height += 40;
              break;
            }
            if (part.kind === 'text' && part.title) height += 20;
            const start = startOf(page, blocks, d.images ?? {});
            height += start.height;
            if (!start.isOpen && part.kind !== 'heading') break;
          }
          return Math.min(height, MAX_KEEP);
        };
        heading(t.name, Math.max(50, startFrom(0)));
        if (r?.wording.heading && r.wording.heading !== t.name)
          doc
            .font('Helvetica-Bold')
            .text(r.wording.heading, left, doc.y, { width })
            .moveDown(0.4);
        const paragraph = (value: string) =>
          doc
            .font('Helvetica')
            .text(value, left, doc.y, { width })
            .moveDown(0.6);
        for (const [i, { part, blocks }] of parts.entries()) {
          const { kind, title } = part;
          /** A renamed or added part has its name above it. Kept with the first lines that follow. */
          const named = () => {
            if (!title) return;
            ensure(40);
            doc
              .font('Helvetica-Bold')
              .fontSize(9.5)
              .fillColor(C.ink)
              .text(title, left, doc.y + 2, { width })
              .moveDown(0.3);
          };
          if (kind === 'about' && r?.wording.text) {
            named();
            paragraph(r.wording.text);
          } else if (kind === 'values' && r?.valueFields.length) {
            named();
            valueTable(r);
          } else if (kind === 'answers' && r?.answers.length) {
            named();
            questionList(r.questions, r.answers);
          } else if (kind === 'notes' && t.notes)
            row(title || 'Technician notes', t.notes);
          else if (kind === 'files' && t.files.length)
            row(title || 'Result files', t.files.join(', '));
          else if (kind === 'result')
            row(
              title || 'Result',
              titleCase(finding.result ?? '') || 'Not entered',
            );
          else if (kind === 'impression')
            row(title || 'Impression', text(finding.impression));
          else {
            if (kind === 'text') named();
            if (kind === 'heading') ensure(startFrom(i));
            printBlocks(page, blocks, d.images ?? {});
          }
        }
      };
      if (d.byTest) d.tests.forEach(testSection);

      /* ---------------------------------------------------------------- diagnosis */
      const f = d.form;
      heading(d.byTest ? 'Summary' : 'Diagnosis');
      if (f.findingsSummary?.trim())
        row('Summary of findings', text(f.findingsSummary));
      row('Medical history', text(f.medicalHistory));
      if (d.byTest?.cstSection ?? true) {
        row('CST option', text(f.cstOption));
        row('CST impression', text(f.cstImpression));
        row('CST result', result(f.cstResult));
      }
      if (!d.byTest) {
        row('CTSIB interpretation', yn(f.ctsibInterpretation));
        row('CTSIB result', result(f.ctsibResult));
        row('Tympanometry interpretation', yn(f.tympInterpretation));
        row('Tympanometry result', result(f.tympResult));
        row('OAE interpretation', yn(f.oaeInterpretation));
        row('ABR interpretation', yn(f.abrInterpretation));
        row('ABR result', result(f.abrResult));
        row('oVEMP result', result(f.ovempResult));
        row('Right amplitude', text(f.rightAmplitude));
        row('Left amplitude', text(f.leftAmplitude));
        row('Electrocochleography impression', text(f.ecochgImpression));
        for (const { name, finding } of d.tests) {
          if (!finding) continue;
          row(`${name} result`, result(finding.result ?? ''));
          row(`${name} impression`, text(finding.impression));
        }
      }

      /* ---------------------------------------------------------------- signatures */
      /** One signature: the drawn image over a line, then who signed and when. */
      const signature = (
        s: PdfSignature | null,
        role: string,
        x: number,
        y: number,
        w: number,
        note?: string,
      ) => {
        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(C.muted)
          .text(role.toUpperCase(), x, y, { width: w, characterSpacing: 0.4 });
        const imgY = y + 16;
        const img = imageOf(s?.image);
        let drawn = false;
        if (img) {
          try {
            doc.image(img, x, imgY, { fit: [w, 46], valign: 'bottom' });
            drawn = true;
          } catch {
            // An unreadable image does not block the report; the signed record still holds it.
          }
        }
        if (!drawn)
          doc
            .font('Helvetica-Oblique')
            .fontSize(9)
            .fillColor(C.subtle)
            .text(s ? 'Confirmed electronically' : 'Not signed', x, imgY + 30, {
              width: w,
            });
        doc
          .moveTo(x, imgY + 50)
          .lineTo(x + w, imgY + 50)
          .lineWidth(0.75)
          .strokeColor(C.muted)
          .stroke();
        if (!s) return;
        doc
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .fillColor(C.ink)
          .text(s.name, x, imgY + 56, { width: w });
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(C.muted)
          .text(formatSignedAt(s.signedAt, d.timeZone), x, doc.y + 1, {
            width: w,
          })
          .text(s.device, x, doc.y, { width: w });
        if (note)
          doc
            .font('Helvetica-Oblique')
            .fontSize(8.5)
            .fillColor(C.muted)
            .text(note, x, doc.y + 2, { width: w });
      };

      heading('Signatures', 140);
      const gap = 24;
      const colW = (width - gap * 2) / 3;
      const sigY = doc.y + 4;
      signature(d.patientSignature, 'Patient', left, sigY, colW);
      signature(
        d.technicianSignature,
        'Technician',
        left + colW + gap,
        sigY,
        colW,
      );
      // L3: the lab's specialist signs with their licence under the signature.
      const signerLabel = d.signer.licence ? 'Lab specialist' : 'Doctor';
      signature(
        { role: signerLabel, ...d.signer },
        signerLabel,
        left + (colW + gap) * 2,
        sigY,
        colW,
        d.signer.licence
          ? `${licenceLine(d.signer.licence)} I have read and confirmed this report.`
          : 'I have read and confirmed this report.',
      );
    },
  );
}
