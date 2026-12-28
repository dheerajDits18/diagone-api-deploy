import {
  BASE_SIZE,
  type Align,
  type Block,
  type Run,
  type TableCell,
  type TextBlock,
  type Width,
} from '../../../common/utils/report-html';
import { C, type PdfPage } from './pdf-layout';
import { pdfText } from './pdf-text';
import { openImage } from './report-images';

/** Uploaded images by id. */
export type PdfImages = Record<string, Buffer>;
type Doc = PDFKit.PDFDocument;

/** Something with a known height that is never split over two pages. */
interface Box {
  height: number;
  draw: (x: number, y: number) => void;
}
interface Piece {
  text: string;
  run: Run;
  width: number;
}
interface Line {
  pieces: Piece[];
  width: number;
  /** The largest letter size on the line. */
  size: number;
}

const INDENT = 14;
const CELL_PADDING = 4;
const LINE_HEIGHT = 1.25;
/** Fits on one page below any heading. Taller images are made smaller, and taller rows are split. */
const MAX_HEIGHT = 500;

function fontOf(r: Run): string {
  if (r.bold) return r.italic ? 'Helvetica-BoldOblique' : 'Helvetica-Bold';
  return r.italic ? 'Helvetica-Oblique' : 'Helvetica';
}

const measure = (doc: Doc, text: string, run: Run) =>
  doc.font(fontOf(run)).fontSize(run.size).widthOfString(text);

/** Where something of this width starts, inside the space there is. */
const offset = (align: Align, space: number, width: number) =>
  align === 'left'
    ? 0
    : Math.max(0, space - width) / (align === 'center' ? 2 : 1);

/** Cuts a word that is wider than the line, so that nothing runs off the page. */
function cut(doc: Doc, p: Piece, width: number): Piece[] {
  const out: Piece[] = [];
  let text = '';
  for (const c of p.text) {
    if (text && measure(doc, text + c, p.run) > width) {
      out.push({ ...p, text, width: measure(doc, text, p.run) });
      text = '';
    }
    text += c;
  }
  return [...out, { ...p, text, width: measure(doc, text, p.run) }];
}

function linesOf(doc: Doc, runs: Run[], width: number): Line[] {
  const lines: Line[] = [];
  let line: Line = { pieces: [], width: 0, size: 0 };
  // Letters with no space between them stay together, even when their looks differ.
  let word: Piece[] = [];
  let space: Run | null = null;

  const endLine = (run: Run) => {
    lines.push({ ...line, size: line.size || run.size });
    line = { pieces: [], width: 0, size: 0 };
    space = null;
  };
  const place = (pieces: Piece[]) => {
    const wide = pieces.reduce((sum, p) => sum + p.width, 0);
    const gap = space && line.pieces.length ? measure(doc, ' ', space) : 0;
    if (line.pieces.length && line.width + gap + wide > width)
      endLine(pieces[0].run);
    else if (gap) {
      // The space belongs to the text before it, so that text is written and underlined in one go.
      const before = line.pieces.at(-1)!;
      before.text += ' ';
      before.width += gap;
      line.width += gap;
    }
    space = null;
    for (const p of pieces) {
      const before = line.pieces.at(-1);
      if (before?.run === p.run) {
        before.text += p.text;
        before.width += p.width;
      } else line.pieces.push({ ...p });
      line.width += p.width;
      line.size = Math.max(line.size, p.run.size);
    }
  };
  const endWord = () => {
    if (!word.length) return;
    if (word.reduce((sum, p) => sum + p.width, 0) <= width) place(word);
    else word.flatMap((p) => cut(doc, p, width)).forEach((p) => place([p]));
    word = [];
  };
  for (const run of runs)
    for (const text of pdfText(run.text).split(/([ \n])/)) {
      if (text === '\n') {
        endWord();
        endLine(run);
      } else if (text === ' ') {
        endWord();
        space = run;
      } else if (text) word.push({ text, run, width: measure(doc, text, run) });
    }
  endWord();
  if (line.pieces.length) endLine(line.pieces[0].run);
  return lines;
}

function textBoxes(doc: Doc, b: TextBlock, width: number): Box[] {
  const left = Math.min(b.indent * INDENT, width / 2);
  const space = width - left;
  const lines = linesOf(doc, b.runs, space);
  return lines.map((line, i) => ({
    height: line.size * LINE_HEIGHT + (i === lines.length - 1 ? b.gapAfter : 0),
    draw: (x, y) => {
      const write = (text: string, run: Run, at: number) =>
        doc
          .font(fontOf(run))
          .fontSize(run.size)
          .fillColor(run.color ?? C.ink)
          // Smaller letters stand on the same line as larger ones.
          .text(text, at, y + (line.size - run.size) * 0.75, {
            lineBreak: false,
            underline: run.underline,
          });
      if (i === 0 && b.marker && b.runs.length)
        write(
          b.marker,
          { ...b.runs[0], underline: false },
          x + left - INDENT + 2,
        );
      let at = x + left + offset(b.align, space, line.width);
      for (const p of line.pieces) {
        write(p.text, p.run, at);
        at += p.width;
      }
    },
  }));
}

const pointsOf = (w: Width, space: number): number | null =>
  !w ? null : 'percent' in w ? (space * w.percent) / 100 : w.points;

function imageBox(
  doc: Doc,
  b: Extract<Block, { kind: 'image' }>,
  space: number,
  images: PdfImages,
): Box[] {
  try {
    const image = openImage(doc, images[b.id]);
    // An unreadable file throws here, before anything is drawn.
    image.embed(doc);
    const isTurned = (image.orientation ?? 1) > 4;
    const wide = isTurned ? image.height : image.width;
    const high = isTurned ? image.width : image.height;
    const asked = pointsOf(b.width, space) ?? wide * 0.75;
    const scale = Math.min(
      Math.max(1, Math.min(asked, space)) / wide,
      MAX_HEIGHT / high,
    );
    const width = wide * scale;
    const height = high * scale;
    return [
      {
        height: height + 6,
        draw: (x, y) =>
          doc.image(image as never, x + offset(b.align, space, width), y, {
            width,
            height,
          }),
      },
    ];
  } catch {
    // The report is still made, and says that something is missing.
    const run: Run = {
      text: `[Image not available${b.alt ? `: ${b.alt}` : ''}]`,
      bold: false,
      italic: true,
      underline: false,
      color: C.subtle,
      size: BASE_SIZE,
    };
    return textBoxes(
      doc,
      {
        kind: 'text',
        runs: [run],
        align: b.align,
        indent: 0,
        marker: '',
        gapAfter: 4,
      },
      space,
    );
  }
}

/** Columns take the widths set on their cells; the others share what is left. */
function columnWidths(rows: TableCell[][], space: number): number[] {
  const count = Math.max(
    ...rows.map((r) => r.reduce((sum, c) => sum + c.span, 0)),
  );
  const set = Array<number | null>(count).fill(null);
  for (const row of rows) {
    let at = 0;
    for (const cell of row) {
      if (cell.span === 1) set[at] ??= pointsOf(cell.width, space);
      at += cell.span;
    }
  }
  const open = set.filter((w) => w === null).length;
  const used = set.reduce<number>((sum, w) => sum + (w ?? 0), 0);
  // Every open column keeps at least a small share, however wide the others ask to be.
  const share = open ? Math.max((space - used) / open, space / count / 2) : 0;
  const widths = set.map((w) => w ?? share);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const scale = total > space || !open ? space / (total || 1) : 1;
  return widths.map((w) => w * scale);
}

function tableBoxes(
  doc: Doc,
  { rows, hasBorder }: Extract<Block, { kind: 'table' }>,
  space: number,
  images: PdfImages,
): Box[] {
  const widths = columnWidths(rows, space);
  return rows.flatMap((row) => {
    let column = 0;
    let left = 0;
    const cells = row.map((cell) => {
      const width = widths
        .slice(column, column + cell.span)
        .reduce((sum, w) => sum + w, 0);
      const x = left;
      column += cell.span;
      left += width;
      const inner = Math.max(1, width - CELL_PADDING * 2);
      return {
        x,
        width,
        fill: cell.fill,
        boxes: boxesOf(doc, cell.blocks, inner, images),
      };
    });
    const out: Box[] = [];
    // A row that is too tall for a page goes on in the next one.
    do {
      const now = cells.map((c) => {
        const boxes: Box[] = [];
        let height = 0;
        while (
          c.boxes.length &&
          (!boxes.length || height + c.boxes[0].height <= MAX_HEIGHT)
        ) {
          const box = c.boxes.shift()!;
          height += box.height;
          boxes.push(box);
        }
        return { ...c, boxes, height };
      });
      const height = Math.max(...now.map((c) => c.height)) + CELL_PADDING * 2;
      out.push({
        height,
        draw: (x, y) => {
          for (const c of now) {
            if (c.fill) doc.rect(x + c.x, y, c.width, height).fill(c.fill);
            if (hasBorder)
              doc
                .rect(x + c.x, y, c.width, height)
                .lineWidth(0.5)
                .strokeColor(C.hairline)
                .stroke();
            let at = y + CELL_PADDING;
            for (const box of c.boxes) {
              box.draw(x + c.x + CELL_PADDING, at);
              at += box.height;
            }
          }
        },
      });
    } while (cells.some((c) => c.boxes.length));
    return out;
  });
}

function boxesOf(
  doc: Doc,
  blocks: Block[],
  width: number,
  images: PdfImages,
): Box[] {
  return blocks.flatMap((b): Box[] => {
    switch (b.kind) {
      case 'text':
        return textBoxes(doc, b, width);
      case 'image':
        return imageBox(doc, b, width, images);
      case 'table':
        return [
          ...tableBoxes(doc, b, width, images),
          { height: 6, draw: () => {} },
        ];
      case 'space':
        return [{ height: b.size, draw: () => {} }];
      case 'rule':
        return [
          {
            height: 12,
            draw: (x, y) =>
              doc
                .moveTo(x, y + 6)
                .lineTo(x + width, y + 6)
                .lineWidth(0.75)
                .strokeColor(b.color ?? C.hairline)
                .stroke(),
          },
        ];
    }
  });
}

/**
 * The height of the start of these blocks: up to and with the first text, image or table row. Lines
 * and spaces alone are not a start, so `isOpen` says that what follows them belongs to it too.
 */
export function startOf(
  { doc, width }: PdfPage,
  blocks: Block[],
  images: PdfImages,
): { height: number; isOpen: boolean } {
  let height = 0;
  for (const b of blocks) {
    const boxes = boxesOf(doc, [b], width, images);
    height += boxes[0]?.height ?? 0;
    if (boxes.length && b.kind !== 'space' && b.kind !== 'rule')
      return { height, isOpen: false };
  }
  return { height, isOpen: true };
}

/** Prints a company's own blocks from where the page is now. */
export function printBlocks(
  { doc, left, width, ensure }: PdfPage,
  blocks: Block[],
  images: PdfImages,
): void {
  for (const box of boxesOf(doc, blocks, width, images)) {
    ensure(box.height);
    const { y } = doc;
    box.draw(left, y);
    doc.y = y + box.height;
  }
  doc.x = left;
  doc.font('Helvetica').fontSize(BASE_SIZE).fillColor(C.ink);
}
