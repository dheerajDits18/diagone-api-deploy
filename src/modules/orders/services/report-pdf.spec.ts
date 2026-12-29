import { describe, expect, it } from 'vitest';
import { reportParts } from '../../../common/utils/report-parts';
import type { ReportPart } from '../../../contracts/domain';
import { EMPTY_DIAGNOSIS } from '../report-form';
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
  form: EMPTY_DIAGNOSIS,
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

  it.each([
    ['per-test', { cstSection: true }],
    ['fixed', null],
  ])(
    'opens the %s report with the patient, then the Answer and Next step in full, once (P9)',
    async (_, form) => {
      const answer = `${'Left loss. '.repeat(26)}ANSWER END`;
      const recommendation = `${'See them again. '.repeat(18)}STEP END`;
      const shown = shownText(
        await buildReportPdf(
          data({
            byTest: form,
            form: {
              ...EMPTY_DIAGNOSIS,
              answer: answer.replace('. ', '.\n\n'),
              recommendation,
            },
          }),
        ),
      ).replace(/\s+/g, ' ');
      const at = [
        'Synthetic Patient | Order DG-24201',
        'Answer: Left loss. Left loss.',
        'ANSWER END',
        'Next step: See them again.',
        'STEP END',
        'PATIENT AND VISIT',
      ].map((needle) => shown.indexOf(needle));
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(shown.split('STEP END')).toHaveLength(2);
      expect(shown).not.toContain('Recommendation');
    },
  );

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

  it("labels the lab specialist's signature and shows their licence (L3)", async () => {
    const base = data();
    const shown = shownText(
      await buildReportPdf({
        ...base,
        signer: {
          ...base.signer,
          name: 'Rachel Stein',
          licence: {
            profession: 'audiologist',
            number: 'AUD-0000-DEMO',
            state: 'TX',
            expiresOn: '2028-06-30',
          },
        },
      }),
    );
    for (const needle of [
      'LAB SPECIALIST',
      'Rachel Stein',
      // The narrow column may wrap the licence number at its hyphen.
      'Audiologist, licence TX AUD-0000-',
      'valid to 2028-06-30.',
    ])
      expect(shown, needle).toContain(needle);
    expect(shown).not.toContain('DOCTOR');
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

  const limit = { fromAge: 0, toAge: null, low: 0.8, high: 1.2, note: '' };
  const own: ReportPdfData['tests'][number] = {
    code: 'VHIT',
    name: 'Head Impulse',
    cpt: '92700',
    status: 'performed',
    notes: 'Goggles slipped',
    files: ['result.pdf'],
    record: {
      questions: [
        { id: 'pain', prompt: 'Neck pain?', type: 'yes_no', required: true },
      ],
      answers: [{ questionId: 'pain', value: 'no' }],
      valueFields: [
        {
          id: 'gain',
          label: 'Gain',
          unit: '',
          sides: 'left_right',
          required: true,
        },
        {
          id: 'noise',
          label: 'Noise',
          unit: 'dB',
          sides: 'single',
          required: false,
        },
        {
          id: 'time',
          label: 'Latency',
          unit: 'ms',
          sides: 'single',
          required: false,
        },
      ],
      values: [
        { valueId: 'gain', side: 'left', value: -400, limit },
        { valueId: 'gain', side: 'right', value: 1.05, limit },
        { valueId: 'noise', side: null, value: 3, limit: null },
      ],
      wording: {
        heading: 'Head impulse findings',
        text: 'Six canals were tested.',
        phrases: ['Never chosen.'],
        resultRequired: true,
      },
    },
    finding: { result: null, impression: 'Gain ≥ 1 on the right' },
  };
  const byTest = (over: Partial<ReportPdfData> = {}) =>
    data({
      byTest: { cstSection: true },
      tests: [
        own,
        {
          ...own,
          name: 'Calorics',
          status: 'declined',
          declineReason: 'Patient unwell',
          declineExplanation: 'Felt sick',
          finding: undefined,
        },
      ],
      ...over,
    });

  it('has a section for each test, with its values beside their limits', async () => {
    const shown = shownText(await buildReportPdf(byTest()));
    for (const needle of [
      'HEAD IMPULSE',
      'Head impulse findings',
      'Six canals were tested.',
      'Left: -400',
      'Right: 1.05',
      '0.8 to 1.2',
      '3 dB',
      'No limits set for this age',
      'Not recorded',
      'Neck pain?',
      'Goggles slipped',
      'result.pdf',
      'Gain >= 1 on the right',
      'CALORICS',
      'Patient unwell. Felt sick',
      'CST result',
    ])
      expect(shown, needle).toContain(needle);
    // Only what the doctor picked is printed, and nothing judges a value (TB6).
    expect(shown).not.toContain('Never chosen.');
    expect(shown).not.toMatch(/normal(?! limits)/i);
    expect(shown).not.toContain('CTSIB');
  });

  const part = (kind: ReportPart['kind'], over: Partial<ReportPart> = {}) => ({
    id: kind,
    kind,
    title: '',
    text: '',
    isOn: true,
    ...over,
  });
  const arranged = (parts: ReportPart[]) =>
    byTest({
      tests: [
        {
          ...own,
          finding: { result: 'abnormal', impression: 'Loss' },
          record: {
            ...own.record!,
            wording: { ...own.record!.wording, parts },
          },
        },
      ],
    });

  it('prints the parts in the order, with the names, that the company chose', async () => {
    const shown = shownText(
      await buildReportPdf(
        arranged([
          part('result', { title: 'Conclusion' }),
          part('text', { title: 'Method', text: 'Goggles were used.' }),
          part('text', { id: 't2', title: 'Hidden', text: 'x', isOn: false }),
          part('values', { title: 'Measurements' }),
          part('about', { isOn: false }),
          part('answers', { isOn: false }),
          part('notes', { isOn: false }),
          part('files', { isOn: false }),
          part('impression', { isOn: false }),
        ]),
      ),
    );
    const at = [
      'Conclusion',
      'Abnormal',
      'Method',
      'Goggles were used.',
    ].concat(['Measurements', 'Left: -400']);
    const found = at.map((x) => shown.indexOf(x));
    expect(found).not.toContain(-1);
    expect(found).toEqual([...found].sort((a, b) => a - b));
    for (const gone of [
      'Hidden',
      'Six canals were tested.',
      'Neck pain?',
      'Goggles slipped',
      'result.pdf',
      'Loss',
    ])
      expect(shown, gone).not.toContain(gone);
  });

  const IMAGE = '01a2bc1f-fa71-7fc3-a5f4-da42c3417ddf';
  /** The standard parts with some of the company's own in front. */
  const withOwn = (...own: ReportPart[]) =>
    arranged([...own, ...reportParts()]);

  it("prints the company's own headings, images, lines and HTML", async () => {
    const d = withOwn(
      part('heading', { text: 'Our method', style: { align: 'center' } }),
      part('text', { text: 'Large text', style: { size: 14 } }),
      part('divider'),
      part('spacer', { style: { size: 20 } }),
      part('image', { imageId: IMAGE, style: { width: 20 } }),
      part('html', {
        text: '<p>One <b>two</b> &ge; 5</p><table border="1"><tr><td>Left cell</td><td>Right cell</td></tr></table><script>steal()</script>',
      }),
    );
    const images = { [IMAGE]: Buffer.from(PNG.split(',')[1], 'base64') };
    const pdf = await buildReportPdf({ ...d, images });
    const shown = shownText(pdf);
    for (const x of ['Our method', 'Large text', 'two', '>= 5', 'Right cell'])
      expect(shown, x).toContain(x);
    expect(shown).not.toContain('steal');
    expect(shown).not.toContain('Image not available');
    const count = (b: Buffer) =>
      b.toString('latin1').split('/Subtype /Image').length;
    expect(count(pdf)).toBeGreaterThan(count(await buildReportPdf(withOwn())));
  });

  it('keeps a heading on the page of what follows it, wherever it falls', async () => {
    const images = { [IMAGE]: Buffer.from(PNG.split(',')[1], 'base64') };
    const pages = (pdf: Buffer) =>
      pdf
        .toString('latin1')
        .split('endstream')
        .filter((s) => s.includes(' TJ'));
    for (let size = 1; size < 700; size += 23) {
      const image = part('image', { imageId: IMAGE, style: { width: 40 } });
      const heading = part('heading', { text: 'How we measured' });
      for (const parts of [
        [part('spacer', { style: { size } }), heading, image],
        [part('spacer', { style: { size } }), heading, part('divider'), image],
      ]) {
        const all = pages(await buildReportPdf({ ...arranged(parts), images }));
        const page = all.filter((s) =>
          shownText(Buffer.from(s, 'latin1')).includes('How we measured'),
        );
        expect(page, `space ${size}`).toHaveLength(1);
        // The picture is the first image drawn after the history, before the signatures.
        const first = all.find((s) => /\/I\d+ Do/.test(s));
        expect(first === page[0], `space ${size}`).toBe(true);
      }
    }
  });

  it('says so when an image is missing or damaged, and is still made', async () => {
    const d = withOwn(part('image', { imageId: IMAGE }));
    const damaged = { [IMAGE]: Buffer.from('not an image') };
    for (const images of [undefined, damaged])
      expect(shownText(await buildReportPdf({ ...d, images }))).toContain(
        'Image not available',
      );
  });

  it('continues long HTML on the next page, also inside one table row', async () => {
    const lines = Array.from({ length: 90 }, (_, i) => `<p>Line ${i}.</p>`);
    for (const html of [
      lines.join(''),
      `<table><tr><td>${lines.join('')}</td><td>Beside</td></tr></table>`,
      `<p>${'W'.repeat(3000)}Line 89.</p>`,
    ]) {
      const pdf = await buildReportPdf(
        withOwn(part('html', { text: html }), part('text', { text: 'After' })),
      );
      const shown = shownText(pdf);
      expect(shown).toContain('89.');
      expect(shown.indexOf('After')).toBeGreaterThan(shown.indexOf('89.'));
      // No page is wasted: the report without it has 2.
      expect(shown).toMatch(/Page 1 of [345]\b/);
    }
  });

  it('is the same report when the standard layout is saved', async () => {
    const words = async (d: ReportPdfData) =>
      shownText(await buildReportPdf(d));
    const tests = [{ ...own, finding: { result: 'normal', impression: 'x' } }];
    const wording = own.record!.wording;
    const saved = [
      {
        ...tests[0],
        record: {
          ...own.record!,
          wording: { ...wording, parts: reportParts(wording) },
        },
      },
    ];
    expect(await words(byTest({ tests: saved }))).toBe(
      await words(byTest({ tests })),
    );
  });

  it('prints a stored result as a word', async () => {
    const form = { ...data().form, cstResult: 'normal' };
    const shown = shownText(await buildReportPdf(byTest({ form })));
    expect(shown).toMatch(/CST result\s+Normal/);
  });

  it('a preview says that its data is made up', async () => {
    const shown = shownText(await buildReportPdf(byTest({ isSample: true })));
    expect(shown).toContain('Not a patient record');
    expect(shown).not.toContain('Confidential medical record');
    expect(shown).not.toContain('Signed Dec');
  });

  it('leaves out CST when the order does not have it', async () => {
    const shown = shownText(
      await buildReportPdf(byTest({ byTest: { cstSection: false } })),
    );
    expect(shown).not.toContain('CST result');
  });

  it('a text that runs over a page is complete, and the rest follows it', async () => {
    const impression = `${'word '.repeat(450)}END`;
    const pdf = await buildReportPdf(
      byTest({
        tests: [{ ...own, finding: { result: 'normal', impression } }],
      }),
    );
    expect(shownText(pdf)).toContain('END');
    // Without the page check in `row`, the text after it would leave most of a page empty.
    expect(shownText(pdf)).toContain('Page 1 of 2');
  });
});
