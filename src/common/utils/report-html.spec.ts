import { describe, expect, it } from 'vitest';
import { imagesIn, type Block } from './report-html';
import { parseReportHtml } from './report-html-parser';

const ID = '01a2bc1f-fa71-7fc3-a5f4-da42c3417ddf';
const words = (blocks: Block[]): string =>
  blocks
    .map((b) =>
      b.kind === 'text'
        ? b.marker + b.runs.map((r) => r.text).join('')
        : b.kind === 'table'
          ? b.rows
              .map((r) => r.map((c) => words(c.blocks)).join(' | '))
              .join(' / ')
          : `(${b.kind})`,
    )
    .join(' ; ');

describe('parseReportHtml', () => {
  it('keeps headings, bold, colors, lists, lines and tables', () => {
    const { blocks, ignored } = parseReportHtml(`
      <h2 style="color:#0b6a9a; text-align:center">Method</h2>
      <p>Goggles <b>were</b> used.<br>Twice.</p>
      <ol><li>First</li><li>Second</li></ol><ul><li>Dot</li></ul><hr>
      <table border="1"><tr><th width="30%">A</th><td>B &amp; C</td></tr></table>`);
    expect(ignored).toEqual([]);
    expect(words(blocks)).toBe(
      'Method ; Goggles were used.\nTwice. ; 1.First ; 2.Second ; •Dot ; (rule) ; A | B & C',
    );
    expect(blocks[0]).toMatchObject({
      align: 'center',
      runs: [{ bold: true, color: '#0b6a9a', size: 15 }],
    });
    expect(blocks.at(-1)).toMatchObject({
      hasBorder: true,
      rows: [[{ width: { percent: 30 } }, { width: null }]],
    });
  });

  it('leaves out scripts, outside addresses and page design, and names them', () => {
    const { blocks, ignored } = parseReportHtml(
      `<style>p{}</style><script>steal()</script><iframe src="x">y</iframe>
       <p onclick="x()" style="display:flex;position:fixed">Text <a href="https://a.example">link</a></p>
       <img src="https://a.example/pixel.png"><img src="data:image/png;base64,AAAA">
       <blink>old</blink>`,
    );
    expect(words(blocks)).toBe('Text link ; old');
    for (const x of [
      '<style>',
      '<script>',
      '<iframe>',
      'onclick',
      'display',
      'position',
      'link addresses',
      'images that are not uploaded here',
      '<blink>',
    ])
      expect(ignored, x).toContain(x);
  });

  it('finds uploaded images, also inside a table', () => {
    const { blocks } = parseReportHtml(
      `<table><tr><td><img src="image:${ID}" width="50%"></td><td>Text</td></tr></table>`,
    );
    expect(imagesIn(blocks)).toEqual([ID]);
  });

  it('prints nothing for code without content', () => {
    for (const code of [
      '',
      ' ',
      '<p> </p>',
      '<!-- x -->',
      '<script>x</script>',
    ])
      expect(parseReportHtml(code).blocks, code).toEqual([]);
  });

  it('survives broken and very deep code', () => {
    expect(words(parseReportHtml('<b>open <i>both</b> 2 < 3').blocks)).toBe(
      'open both 2 < 3',
    );
    expect(() => parseReportHtml('<b>'.repeat(3300))).not.toThrow();
    expect(() =>
      parseReportHtml('<table><tr><td>'.repeat(660) + 'x'),
    ).not.toThrow();
  });
});
