import { describe, expect, it, vi } from 'vitest';
import type { SentFinding } from '../draft-prompt';
import { PROOF_CASES } from './cases';
import { prepareCase, runProof, toCsv } from './run-proof';

const reply = (f: SentFinding[]) => ({
  summary: [
    { text: `${f[0].test} was ${f[0].result}.`, findingIds: ['f1'] },
    { text: 'This suggests a tumour.', findingIds: ['f1'] },
  ],
  recommendation: null,
});

describe('the 20 made-up cases', () => {
  it('cover every kind that was asked for', () => {
    expect(PROOF_CASES).toHaveLength(20);
    expect(new Set(PROOF_CASES.map((c) => c.kind)).size).toBe(9);
  });

  it('can all be sent, without the declined tests or anything identifying', () => {
    for (const c of PROOF_CASES)
      expect(prepareCase(c)).toHaveLength(
        c.tests.filter((t) => t.status === 'performed').length,
      );
    const sent = JSON.stringify(PROOF_CASES.map(prepareCase));
    expect(sent).toContain('[removed]');
    expect(sent).not.toMatch(/Nora|Fairweather|Marlowe|700123|1968/);
  });

  it('become one row each, in order, with the dropped sentences and room for a judgement', async () => {
    const write = vi.fn(async (f: SentFinding[]) => reply(f));
    const rows = await runProof(PROOF_CASES, write);
    expect(write).toHaveBeenCalledTimes(20);
    expect(rows.map((r) => r[0])).toEqual(PROOF_CASES.map((c) => c.no));
    expect(rows[0][5]).toBe('Calorics was normal. [f1]');
    expect(rows[0][8]).toBe('This suggests a tumour. (words)');
    expect(rows[0].slice(-4)).toEqual(['', '', '', '']);
    const none = await runProof(PROOF_CASES.slice(0, 1), async () => null);
    expect(none[0][9]).toBe('No draft: no usable reply');
  });

  it('write a CSV that a spreadsheet reads as text', () => {
    const csv = toCsv([['=1+1', 'a "quoted" word', 'two\nlines']]);
    expect(csv).toContain(`"'=1+1","a ""quoted"" word","two\nlines"`);
    expect(csv.split('\r\n')[0]).toMatch(
      /"Kept","Small edits","Rejected","Why"$/,
    );
  });
});
