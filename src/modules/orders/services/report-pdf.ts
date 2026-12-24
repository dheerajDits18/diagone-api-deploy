import PDFDocument from 'pdfkit';
import type { Question } from '../../../contracts/domain';
import type { DiagnosisForm } from '../../../database/entities';

export interface PdfSignature {
  /** What was signed, e.g. "Medical history". */
  label: string;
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
  reportVersion: number;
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
  }[];
  /** The questions as published in the set the patient answered, and their answers. */
  medicalHistory: {
    questions: Question[];
    answers: { questionId: string; value: string; explanation?: string }[];
  } | null;
  form: DiagnosisForm;
  /** Patient, technician and declination signatures, in the order they belong on the page. */
  signatures: PdfSignature[];
  signer: {
    name: string;
    signedAt: Date;
    image?: string | null;
    device: string;
    contentHash: string;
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
export function buildReportPdf(d: ReportPdfData): Promise<Buffer> {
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
      .text('Vestibular Diagnosis Report', left + 16, headTop + 14, {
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

    const logoX = left + width - logoBox.w - 16;
    const logoY = headTop + 16;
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
    const headBottom = Math.max(textBottom, logoY + logoBox.h) + 14;
    doc
      .roundedRect(left, headTop, width, headBottom - headTop, 6)
      .lineWidth(0.75)
      .strokeColor(C.hairline)
      .stroke();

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
      .text(
        `   |   Report version ${d.reportVersion}   |   Signed ${formatSignedAt(d.signer.signedAt, d.timeZone)}`,
      );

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
      doc.y = Math.max(after, doc.y) + 3;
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
    const cols = [
      { t: 'Code', w: 70 },
      { t: 'Test', w: width - 70 - 60 - 90 },
      { t: 'CPT', w: 60 },
      { t: 'Outcome', w: 90 },
    ];
    const tableRow = (cells: string[], bold = false, fill?: string) => {
      ensure(20);
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5);
      const h =
        Math.max(
          ...cells.map((c, i) =>
            doc.heightOfString(c, { width: cols[i].w - 8 }),
          ),
        ) + 8;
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
      cols.map((c) => c.t),
      true,
      C.soft,
    );
    for (const t of d.tests) {
      tableRow([t.code, t.name, t.cpt, titleCase(t.status)]);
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
    heading('Medical history');
    const mh = d.medicalHistory;
    if (!mh || !mh.answers.length) {
      doc
        .fillColor(C.muted)
        .text('No medical history was recorded.', left, doc.y);
    } else {
      const byId = new Map(mh.answers.map((a) => [a.questionId, a]));
      let n = 0;
      for (const q of mh.questions) {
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
              {
                width: width - 14,
              },
            );
        doc.y += 5;
      }
    }

    /* ---------------------------------------------------------------- diagnosis */
    const f = d.form;
    heading('Diagnosis');
    row('Medical history', text(f.medicalHistory));
    row('CST option', text(f.cstOption));
    row('CST impression', text(f.cstImpression));
    row('CST result', text(f.cstResult));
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
    row('Recommendation', text(f.recommendation));

    /* ---------------------------------------------------------------- signatures */
    const box = (
      s: PdfSignature,
      x: number,
      y: number,
      w: number,
      h: number,
    ) => {
      doc
        .roundedRect(x, y, w, h, 5)
        .lineWidth(0.75)
        .strokeColor(C.hairline)
        .stroke();
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(C.muted)
        .text(`${s.role.toUpperCase()}  |  ${s.label}`, x + 10, y + 8, {
          width: w - 20,
        });
      const img = imageOf(s.image);
      const imgY = y + 24;
      let drawn = false;
      if (img) {
        try {
          doc.image(img, x + 10, imgY, { fit: [w - 20, 46], valign: 'center' });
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
          .text('Confirmed electronically', x + 10, imgY + 18, {
            width: w - 20,
          });
      doc
        .moveTo(x + 10, imgY + 50)
        .lineTo(x + w - 10, imgY + 50)
        .lineWidth(0.5)
        .strokeColor(C.hairline)
        .stroke();
      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor(C.ink)
        .text(s.name, x + 10, imgY + 55, { width: w - 20 });
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(C.muted)
        .text(
          `${formatSignedAt(s.signedAt, d.timeZone)}  |  ${s.device}`,
          x + 10,
          doc.y + 1,
          {
            width: w - 20,
          },
        );
    };

    if (d.signatures.length) {
      heading('Signatures', 122);
      const gap = 16;
      const w = (width - gap) / 2;
      const h = 112;
      for (let i = 0; i < d.signatures.length; i += 2) {
        ensure(h + 10);
        const y = doc.y;
        box(d.signatures[i], left, y, w, h);
        if (d.signatures[i + 1])
          box(d.signatures[i + 1], left + w + gap, y, w, h);
        doc.y = y + h + 10;
      }
    }

    ensure(190);
    heading('Doctor confirmation', 150);
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(C.ink)
      .text('I have read and confirmed this report.', left, doc.y, { width });
    doc.y += 8;
    const sw = (width - 16) / 2;
    const boxY = doc.y;
    box(
      {
        label: 'Final report',
        role: 'Doctor',
        name: d.signer.name,
        signedAt: d.signer.signedAt,
        image: d.signer.image,
        device: d.signer.device,
      },
      left,
      boxY,
      sw,
      112,
    );
    doc.y = boxY + 120;
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(C.subtle)
      .text(`Content hash: ${d.signer.contentHash}`, left, doc.y, { width });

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
