import { describe, expect, it } from 'vitest';
import {
  buildReportPdf,
  formatSignedAt,
  type ReportPdfData,
} from './report-pdf';

/** pdfkit writes shown text as hex strings inside TJ arrays; decode them to read it back. */
const shownText = (pdf: Buffer) =>
  [...pdf.toString('latin1').matchAll(/\[([^\]]*)\]\s*TJ/g)]
    .map((m) =>
      [...m[1].matchAll(/<([0-9a-f]+)>/gi)]
        .map((h) => Buffer.from(h[1], 'hex').toString('latin1'))
        .join(''),
    )
    .join(' ');

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const data = (over: Partial<ReportPdfData> = {}): ReportPdfData => ({
  company: {
    name: 'Test Operator',
    phone: '(512) 555-0100',
    fax: '(512) 555-0101',
    email: 'help@test-operator.example',
    website: 'www.test-operator.example',
    logo: null,
  },
  orderNumber: 'DG-24201',
  timeZone: 'America/Chicago',
  practice: { name: 'Lakeside ENT', phone: '', fax: '' },
  patient: {
    name: 'Synthetic Patient',
    dob: '1970-01-01',
    mrn: 'M1',
    gender: 'Female',
  },
  visit: {
    date: '2026-12-24',
    time: '09:00-10:00',
    locationName: 'Austin South',
  },
  provider: 'Dr Referrer',
  technician: 'Jordan Lee',
  tests: [
    {
      code: 'VNG',
      name: 'Videonystagmography',
      cpt: '92540',
      status: 'performed',
      notes: '',
      files: [],
    },
  ],
  medicalHistory: {
    questions: [
      {
        id: 'q1',
        prompt: 'Do you currently experience any dizziness?',
        type: 'yes_no',
        required: true,
      },
      {
        id: 'q2',
        prompt: 'Do you experience?',
        type: 'multi_choice',
        options: ['Falls', 'Clumsiness'],
        required: true,
      },
      { id: 'q3', prompt: 'Hidden follow-up', type: 'text', required: false },
    ],
    answers: [
      { questionId: 'q1', value: 'yes' },
      { questionId: 'q2', value: 'Falls|Clumsiness' },
    ],
  },
  form: new Proxy({}, { get: () => '' }) as never,
  byTest: null,
  patientSignature: {
    role: 'patient',
    name: 'Synthetic Patient',
    signedAt: new Date('2026-12-24T15:00:00Z'),
    image: PNG,
    device: 'Tablet',
  },
  technicianSignature: {
    role: 'technician',
    name: 'Jordan Lee',
    signedAt: new Date('2026-12-24T15:01:00Z'),
    image: PNG,
    device: 'Tablet',
  },
  signer: {
    name: 'Dr Test',
    signedAt: new Date('2026-12-24T16:05:00Z'),
    image: PNG,
    device: 'Web portal',
  },
  ...over,
});

describe('formatSignedAt', () => {
  const at = new Date('2026-12-24T16:05:00.000Z');

  it('shows the time in the location time zone with its label', () => {
    expect(formatSignedAt(at, 'America/Chicago')).toBe(
      'Dec 24, 2026, 10:05 AM CST',
    );
    expect(formatSignedAt(at, 'America/New_York')).toBe(
      'Dec 24, 2026, 11:05 AM EST',
    );
  });

  it('falls back to UTC when the zone is not valid', () => {
    expect(formatSignedAt(at, 'Not/AZone')).toBe('Dec 24, 2026, 4:05 PM UTC');
  });
});

describe('buildReportPdf', () => {
  it('heads the report with the company letterhead and shows the order number', async () => {
    const pdf = await buildReportPdf(data());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('Diagnosis report DG-24201');
    const shown = shownText(pdf);
    for (const needle of [
      'Test Operator',
      '(512) 555-0100',
      '(512) 555-0101',
      'help@test-operator.example',
      'www.test-operator.example',
      'DG-24201',
      'Page 1 of',
    ])
      expect(shown, needle).toContain(needle);
  });

  it('includes the medical history answers and every signature', async () => {
    const shown = shownText(await buildReportPdf(data()));
    for (const needle of [
      'MEDICAL HISTORY',
      'Do you currently experience any dizziness?',
      'Falls, Clumsiness',
      'Yes',
      'PATIENT',
      'TECHNICIAN',
      'DOCTOR',
      'Jordan Lee',
      'Dr Test',
    ])
      expect(shown, needle).toContain(needle);
    expect(shown).not.toContain('Hidden follow-up');
    // Left out on purpose: the report version and the content hash.
    expect(shown).not.toContain('Report version');
    expect(shown).not.toContain('Content hash');
  });

  it('leaves out empty contact lines and still builds with a logo or an unreadable one', async () => {
    const bare = shownText(
      await buildReportPdf(
        data({
          company: {
            name: 'Bare Co',
            phone: '',
            fax: '',
            email: '',
            website: '',
            logo: null,
          },
        }),
      ),
    );
    expect(bare).not.toContain('Fax:');
    const logo = Buffer.from(PNG.split(',')[1], 'base64');
    expect(
      (await buildReportPdf(data({ company: { ...data().company, logo } })))
        .length,
    ).toBeGreaterThan(1000);
    expect(
      (
        await buildReportPdf(
          data({ company: { ...data().company, logo: Buffer.from('nope') } }),
        )
      ).length,
    ).toBeGreaterThan(1000);
  });
});
