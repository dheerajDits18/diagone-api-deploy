import { describe, expect, it } from 'vitest';
import { buildReportPdf, formatSignedAt } from './report-pdf';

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
  it('titles the PDF with the order number, not the internal ID', async () => {
    const form = new Proxy({}, { get: () => '' }) as never;
    const pdf = await buildReportPdf({
      operatorName: 'Test operator',
      orderNumber: 'DG-24201',
      timeZone: 'America/Chicago',
      reportVersion: 1,
      practice: { name: 'P', phone: '', fax: '' },
      patient: { name: 'Synthetic Patient', dob: '1970-01-01', mrn: 'M1' },
      visit: { date: '2026-12-24', time: '', locationName: 'L' },
      provider: '',
      tests: [],
      form,
      signer: {
        name: 'Dr Test',
        signedAt: new Date(),
        device: 'Web portal',
        contentHash: 'h',
      },
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('Diagnosis report DG-24201');
  });
});
