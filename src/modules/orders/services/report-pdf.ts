import PDFDocument from 'pdfkit';
import type {
  AgeLimit,
  Question,
  QuestionAnswer,
  TestFinding,
  TestRecord,
} from '../../../contracts/domain';
import type { DiagnosisForm } from '../../../database/entities';
import { pdfSafe } from './pdf-text';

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
  /** The company running the tests: its letterhead heads every report. */
  company: {
    name: string;
    phone: string;
    fax: string;
    email: string;
    website: string;
    /** PNG or JPEG bytes; null draws the Diagone mark. */
    logo: Buffer | null;
  };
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
    /** The per-test form only: what was recorded, and the doctor's finding when it was performed. */
    record?: TestRecord;
    finding?: Pick<TestFinding, 'result' | 'impression'>;
  }[];
  /** The questions as published in the set the patient answered, and their answers. */
  medicalHistory: {
    questions: Question[];
    answers: { questionId: string; value: string; explanation?: string }[];
  } | null;
  form: DiagnosisForm;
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
  };
}

const C = {
  ink: '#101828',
  muted: '#475467',
  subtle: '#667085',
  hairline: '#e3e8ec',
  soft: '#f3f6f8',
  primary: '#0b6a9a',
  accent: '#d92d20',
};

const yn = (v: boolean) => (v ? 'Yes' : 'No');
const text = (v: string) => (v && v.trim() ? v : 'Not entered');
const titleCase = (v: string) =>
  v.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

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
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: 48, left: 48, right: 48, bottom: 64 },
      bufferPages: true,
      info: {
        Title: `Diagnosis report ${d.orderNumber}`,
        Author: d.signer.name,
      },
      compress: process.env.NODE_ENV !== 'test',
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = () => doc.page.height - doc.page.margins.bottom;
    const ensure = (h: number) => {
      if (doc.y + h > bottom()) doc.addPage();
    };

    /* ---------------------------------------------------------------- letterhead */
    const headTop = doc.y;
    const logoBox = { w: 130, h: 64 };
    const textW = width - logoBox.w - 24;
    doc
      .font('Helvetica')
      .fontSize(20)
      .fillColor(C.accent)
      .text('Vestibular Diagnosis Report', left, headTop, {
        width: textW,
      });
    doc.moveDown(0.35);
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(C.ink)
      .text(d.company.name, { width: textW });
    doc.font('Helvetica').fontSize(9);
    const line = (label: string, value: string, color = C.ink) => {
      if (value.trim())
        doc.fillColor(color).text(`${label}${value}`, { width: textW });
    };
    line('Main phone: ', d.company.phone);
    line('Fax: ', d.company.fax);
    line('Email: ', d.company.email, C.accent);
    if (d.company.website.trim())
      doc
        .fillColor(C.primary)
        .text(d.company.website, { width: textW, underline: true });
    const textBottom = doc.y;

    const logoX = left + width - logoBox.w;
    const logoY = headTop + 2;
    let drewLogo = false;
    if (d.company.logo) {
      try {
        doc.image(d.company.logo, logoX, logoY, {
          fit: [logoBox.w, logoBox.h],
          align: 'right',
          valign: 'center',
        });
        drewLogo = true;
      } catch {
        // An unreadable logo does not block the report; the mark is drawn instead.
      }
    }
    if (!drewLogo) {
      // The Diagone mark: a ring with a pulse line, as in the app's letterhead.
      const cx = logoX + logoBox.w / 2;
      const cy = logoY + 24;
      const s = 1.5;
      doc.save();
      doc
        .circle(cx, cy, 13 * s)
        .lineWidth(2.4)
        .strokeColor(C.primary)
        .stroke();
      doc
        .moveTo(cx - 10 * s, cy + 1 * s)
        .lineTo(cx - 5 * s, cy + 1 * s)
        .lineTo(cx - 2.5 * s, cy - 5 * s)
        .lineTo(cx + 1.5 * s, cy + 6 * s)
        .lineTo(cx + 4 * s, cy + 1 * s)
        .lineTo(cx + 10 * s, cy + 1 * s)
        .lineWidth(2.4)
        .lineCap('round')
        .lineJoin('round')
        .strokeColor(C.accent)
        .stroke();
      doc.restore();
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor(C.accent)
        .text(d.company.name.toUpperCase(), logoX - 20, cy + 26, {
          width: logoBox.w + 20,
          align: 'center',
        });
    }
    const headBottom = Math.max(textBottom, logoY + logoBox.h) + 4;

    // Order line under the letterhead.
    doc.y = headBottom + 10;
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(C.ink)
      .text(`Order ${d.orderNumber}`, left, doc.y, {
        continued: true,
      })
      .font('Helvetica')
      .fillColor(C.muted)
      .text(`   |   Signed ${formatSignedAt(d.signer.signedAt, d.timeZone)}`);

    /* ---------------------------------------------------------------- helpers */
    /** A section heading; `keep` is the height of what must follow it on the same page. */
    const heading = (t: string, keep = 30) => {
      ensure(48 + keep);
      doc.moveDown(1);
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor(C.primary)
        .text(t.toUpperCase(), left, doc.y, { width, characterSpacing: 0.4 });
      doc
        .moveTo(left, doc.y + 2)
        .lineTo(left + width, doc.y + 2)
        .lineWidth(0.6)
        .strokeColor(C.hairline)
        .stroke();
      doc.y += 8;
      doc.font('Helvetica').fontSize(9.5).fillColor(C.ink);
    };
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
      if (t.status === 'declined')
        extra.push(
          `Declined: ${t.declineReason ?? ''}${t.declineExplanation ? ` (${t.declineExplanation})` : ''}`,
        );
      if (t.notes) extra.push(`Notes: ${t.notes}`);
      if (t.files.length) extra.push(`Result files: ${t.files.join(', ')}`);
      if (extra.length) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(C.muted)
          .text(extra.join('\n'), left + 74, doc.y + 3, { width: width - 78 });
        doc.y += 4;
      }
    }

    /* ---------------------------------------------------------------- history */
    const questionList = (questions: Question[], answers: QuestionAnswer[]) => {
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
        doc.fillColor(C.ink).text(`${n}. ${q.prompt}`, left, doc.y, { width });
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
      heading(t.name, 50);
      if (!finding) {
        row(
          titleCase(t.status),
          [t.declineReason, t.declineExplanation].filter(Boolean).join('. ') ||
            'This test was not performed.',
        );
        return;
      }
      if (r?.wording.heading && r.wording.heading !== t.name)
        doc
          .font('Helvetica-Bold')
          .text(r.wording.heading, left, doc.y, { width })
          .moveDown(0.4);
      if (r?.wording.text)
        doc
          .font('Helvetica')
          .text(r.wording.text, left, doc.y, { width })
          .moveDown(0.6);
      if (r?.valueFields.length) valueTable(r);
      if (r?.answers.length) questionList(r.questions, r.answers);
      if (t.notes) row('Technician notes', t.notes);
      if (t.files.length) row('Result files', t.files.join(', '));
      row('Result', titleCase(finding.result ?? '') || 'Not entered');
      row('Impression', text(finding.impression));
    };
    if (d.byTest) d.tests.forEach(testSection);

    /* ---------------------------------------------------------------- diagnosis */
    const f = d.form;
    heading(d.byTest ? 'Summary' : 'Diagnosis');
    row('Medical history', text(f.medicalHistory));
    if (d.byTest?.cstSection ?? true) {
      row('CST option', text(f.cstOption));
      row('CST impression', text(f.cstImpression));
      row('CST result', text(f.cstResult));
    }
    if (!d.byTest) {
      row('CTSIB interpretation', yn(f.ctsibInterpretation));
      row('CTSIB result', text(f.ctsibResult));
      row('Tympanometry interpretation', yn(f.tympInterpretation));
      row('Tympanometry result', text(f.tympResult));
      row('OAE interpretation', yn(f.oaeInterpretation));
      row('ABR interpretation', yn(f.abrInterpretation));
      row('ABR result', text(f.abrResult));
      row('oVEMP result', text(f.ovempResult));
      row('Right amplitude', text(f.rightAmplitude));
      row('Left amplitude', text(f.leftAmplitude));
      row('Electrocochleography impression', text(f.ecochgImpression));
    }
    row('Recommendation', text(f.recommendation));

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
    signature(
      { role: 'Doctor', ...d.signer },
      'Doctor',
      left + (colW + gap) * 2,
      sigY,
      colW,
      'I have read and confirmed this report.',
    );

    /* ---------------------------------------------------------------- footer */
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const keep = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // Writing below the margin must not add a page.
      const y = doc.page.height - 40;
      doc
        .moveTo(left, y - 6)
        .lineTo(left + width, y - 6)
        .lineWidth(0.5)
        .strokeColor(C.hairline)
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(C.subtle)
        .text(
          `${d.company.name}  |  Order ${d.orderNumber}  |  Confidential medical record`,
          left,
          y,
          {
            width: width - 80,
            lineBreak: false,
          },
        );
      doc.text(
        `Page ${i - range.start + 1} of ${range.count}`,
        left + width - 80,
        y,
        {
          width: 80,
          align: 'right',
          lineBreak: false,
        },
      );
      doc.page.margins.bottom = keep;
    }
    doc.end();
  });
}
