import PDFDocument from 'pdfkit';
import type { DiagnosisForm } from '../../../database/entities';

export interface ReportPdfData {
  operatorName: string;
  orderNumber: string;
  /** IANA zone the signing time is shown in: the testing location's. */
  timeZone: string;
  reportVersion: number;
  practice: { name: string; phone: string; fax: string };
  patient: { name: string; dob: string; mrn: string };
  visit: { date: string; time: string; locationName: string };
  provider: string;
  tests: { code: string; name: string; cpt: string; status: string; notes: string; declineReason?: string | null; declineExplanation?: string | null; files: string[] }[];
  form: DiagnosisForm;
  signer: { name: string; signedAt: Date; image?: string | null; device: string; contentHash: string };
}

const yn = (v: boolean) => (v ? 'Yes' : 'No');
const text = (v: string) => (v && v.trim() ? v : 'Not entered');

/** "Dec 24, 2026, 10:15 AM CST" in the given zone; UTC if the zone is not a valid IANA name. */
export function formatSignedAt(at: Date, timeZone: string): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
  try {
    return at.toLocaleString('en-US', { ...opts, timeZone });
  } catch {
    return at.toLocaleString('en-US', { ...opts, timeZone: 'UTC' });
  }
}

/** The signed report as a PDF. Built only from saved data; the layout is plain on purpose. */
export function buildReportPdf(d: ReportPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 54, info: { Title: `Diagnosis report ${d.orderNumber}`, Author: d.signer.name }, compress: process.env.NODE_ENV !== 'test' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const heading = (t: string) => {
      doc.moveDown(0.8).font('Helvetica-Bold').fontSize(11).fillColor('#0b6a9a').text(t.toUpperCase(), left, doc.y, { width }).fillColor('#101828');
      doc.moveTo(left, doc.y + 1).lineTo(left + width, doc.y + 1).strokeColor('#d0d5dd').lineWidth(0.5).stroke();
      doc.moveDown(0.4).font('Helvetica').fontSize(10);
    };
    const row = (label: string, value: string) => {
      const y = doc.y;
      doc.font('Helvetica-Bold').text(label, left, y, { width: 150 });
      const after = doc.y;
      doc.font('Helvetica').text(value, left + 150, y, { width: width - 150 });
      doc.y = Math.max(after, doc.y) + 2;
    };

    doc.font('Helvetica-Bold').fontSize(18).fillColor('#101828').text('Vestibular Diagnosis Report', left, 54, { width });
    doc.font('Helvetica').fontSize(10).fillColor('#475467').text(d.operatorName).fillColor('#101828');
    doc.moveDown(0.3).text(`Order ${d.orderNumber}  |  Report version ${d.reportVersion}`);

    heading('Patient and visit');
    row('Practice', d.practice.name);
    row('Practice phone / fax', `${d.practice.phone}  /  ${d.practice.fax}`);
    row('Referring provider', d.provider);
    row('Patient name', d.patient.name);
    row('Date of birth', d.patient.dob);
    row('MRN', d.patient.mrn);
    row('Visit date', `${d.visit.date}  ${d.visit.time}`);
    row('Location', d.visit.locationName);

    heading('Tests');
    for (const t of d.tests) {
      row(`${t.code} (CPT ${t.cpt})`, `${t.name}: ${t.status}`);
      if (t.status === 'declined') row('', `Declined: ${t.declineReason ?? ''}${t.declineExplanation ? ` (${t.declineExplanation})` : ''}`);
      if (t.notes) row('', `Notes: ${t.notes}`);
      if (t.files.length) row('', `Result files: ${t.files.join(', ')}`);
    }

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

    if (doc.y > doc.page.height - 190) doc.addPage();
    heading('Confirmation');
    doc.text('I have read and confirmed this report.', left, doc.y, { width });
    doc.moveDown(0.5);
    if (d.signer.image) {
      try {
        doc.image(Buffer.from(d.signer.image.split(',')[1] ?? '', 'base64'), left, doc.y, { fit: [180, 50] });
        doc.moveDown(4);
      } catch {
        // An unreadable signature image does not block the report; the signed record still holds it.
      }
    }
    row('Signed by', d.signer.name);
    row('Signed at', formatSignedAt(d.signer.signedAt, d.timeZone));
    row('Device', d.signer.device);
    row('Content hash', d.signer.contentHash);
    doc.end();
  });
}
