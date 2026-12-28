import { C, drawPdf, type PdfCompany } from './pdf-layout';
import { pdfSafe } from './pdf-text';

export interface PreparationPdfData {
  company: PdfCompany;
  orderNumber: string;
  patientName: string;
  visit: {
    /** "2026-12-24" */
    date: string;
    start: string;
    end: string;
    isConfirmed: boolean;
    locationName: string;
    address: string;
    phone: string;
  };
  /** The ordered tests, on the order's own versions. */
  tests: { name: string; preparation: string }[];
}

const longDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** "13:30" -> "1:30 PM" */
const clock = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/** What the patient does before the visit, in larger print than the report. */
export function buildPreparationPdf(data: PreparationPdfData): Promise<Buffer> {
  const d = pdfSafe(data);
  const { company, visit } = d;
  return drawPdf(
    {
      title: `Preparation sheet ${d.orderNumber}`,
      author: company.name,
      heading: 'How to Prepare for Your Visit',
      company,
      footer: `${company.name}  |  Order ${d.orderNumber}  |  Preparation sheet`,
    },
    ({ doc, left, width, heading }) => {
      const line = (label: string, value: string) =>
        doc
          .font('Helvetica-Bold')
          .fontSize(11)
          .fillColor(C.muted)
          .text(`${label}: `, left, doc.y, { width, continued: true })
          .font('Helvetica')
          .fillColor(C.ink)
          .text(value)
          .moveDown(0.3);
      const paragraph = (text: string, color = C.ink) =>
        doc
          .font('Helvetica')
          .fontSize(11)
          .fillColor(color)
          .text(text, left, doc.y, { width, lineGap: 3 });

      heading('Your visit');
      line('Patient', d.patientName);
      line('Date', longDate(visit.date));
      line('Time', `${clock(visit.start)} to ${clock(visit.end)}`);
      if (!visit.isConfirmed)
        paragraph('This time is not confirmed yet.', C.accent).moveDown(0.3);
      line('Place', `${visit.locationName}, ${visit.address}`);
      if (visit.phone.trim()) line('Phone', visit.phone);

      for (const t of d.tests) {
        heading(t.name, 50);
        // Silence would read as "nothing to do", which nobody has said.
        if (t.preparation.trim()) paragraph(t.preparation.trim());
        else
          paragraph(
            'No instructions were added for this test. Please ask us if you are not sure.',
            C.muted,
          );
      }

      heading('Questions');
      paragraph(
        company.phone.trim()
          ? `Call ${company.name} at ${company.phone}.`
          : `Contact ${company.name}.`,
      );
    },
  );
}
