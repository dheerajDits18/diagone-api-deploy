/**
 * The HTML a company may write in a report part. Only formatting is used; everything else is left out
 * and named in `ignored`. No address outside Diagone is ever read, because reports hold patient data.
 * From here to the end this file is the same as the frontend's lib/report-html.ts: change both together.
 */
export type HtmlNode =
  string | { tag: string; attrs: Record<string, string>; children: HtmlNode[] };

export type Align = 'left' | 'center' | 'right';

/** Text with one look. "\n" is a line break. Sizes are in points. */
export interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string | null;
  size: number;
}
/** A width in points, or as a share of the space there is. */
export type Width = { points: number } | { percent: number } | null;

export interface TextBlock {
  kind: 'text';
  runs: Run[];
  align: Align;
  /** How many lists it is inside. */
  indent: number;
  /** The bullet or number in front. */
  marker: string;
  gapAfter: number;
}
export interface TableCell {
  blocks: Block[];
  span: number;
  width: Width;
  fill: string | null;
}
export type Block =
  | TextBlock
  | { kind: 'rule'; color: string | null }
  | { kind: 'space'; size: number }
  | { kind: 'image'; id: string; width: Width; align: Align; alt: string }
  | { kind: 'table'; rows: TableCell[][]; hasBorder: boolean };

export const BASE_SIZE = 9.5;
const PARAGRAPH_GAP = 6;
const MAX_DEPTH = 40;
const MAX_COLUMNS = 12;
const HEADINGS: Record<string, number> = {
  h1: 18,
  h2: 15,
  h3: 13,
  h4: 11,
  h5: BASE_SIZE,
  h6: BASE_SIZE,
};
const INLINE = new Set(
  'b strong i em u span small font br img a html body'.split(' '),
);
const BLOCKS = new Set(
  'p div center blockquote ul ol li table thead tbody tfoot tr td th hr section article header footer h1 h2 h3 h4 h5 h6'.split(
    ' ',
  ),
);
/** Left out with everything inside them. */
const DROPPED = new Set(
  'script style iframe frame object embed svg math template noscript head title link meta base form input button select textarea video audio canvas'.split(
    ' ',
  ),
);
const ATTRIBUTES = new Set(
  'style align width colspan border src alt color bgcolor'.split(' '),
);
const COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  red: '#ff0000',
  maroon: '#800000',
  orange: '#ffa500',
  yellow: '#ffff00',
  olive: '#808000',
  green: '#008000',
  lime: '#00ff00',
  teal: '#008080',
  aqua: '#00ffff',
  blue: '#0000ff',
  navy: '#000080',
  purple: '#800080',
  fuchsia: '#ff00ff',
};
/** How an uploaded image is named in the code: `<img src="image:ID">`. */
export const IMAGE_SRC =
  /^image:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

function colorOf(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return v.replace(/[0-9a-f]/g, '$&$&');
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(
    v,
  );
  if (rgb)
    return `#${rgb
      .slice(1)
      .map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0'))
      .join('')}`;
  return COLORS[v] ?? null;
}

/** "12px", "12pt" or "12" (pixels) in points. */
function pointsOf(value: string): number | null {
  const m = /^(\d{1,4}(?:\.\d+)?)(px|pt)?$/.exec(value.trim().toLowerCase());
  if (!m) return null;
  return m[2] === 'pt' ? Number(m[1]) : Number(m[1]) * 0.75;
}

function widthOf(value: string): Width {
  const percent = /^(\d{1,3}(?:\.\d+)?)%$/.exec(value.trim());
  if (percent) return { percent: Math.min(100, Number(percent[1])) };
  const points = pointsOf(value);
  return points === null ? null : { points };
}

const alignOf = (value: string): Align | null =>
  (['left', 'center', 'right'] as const).find(
    (a) => a === value.trim().toLowerCase(),
  ) ?? null;

type Look = Omit<Run, 'text'> & {
  align: Align;
  indent: number;
  isNumbered: boolean;
};
/** The list being filled, and the text block that inline content still goes into. */
interface Target {
  out: Block[];
  line: TextBlock | null;
  marker: string;
}

/** Turns parsed HTML into what the report can print. */
export function toBlocks(nodes: HtmlNode[]): {
  blocks: Block[];
  ignored: string[];
} {
  const ignored = new Set<string>();

  /** The element's look, and what its box asks for. */
  const styled = (attrs: Record<string, string>, look: Look) => {
    const next = { ...look };
    let width: Width = null;
    let fill: string | null = null;
    const apply = (name: string, value: string): boolean => {
      switch (name) {
        case 'color': {
          const color = colorOf(value);
          if (color) next.color = color;
          return !!color;
        }
        case 'background':
        case 'background-color':
          fill = colorOf(value);
          return !!fill;
        case 'text-align': {
          const align = alignOf(value);
          if (align) next.align = align;
          return !!align;
        }
        case 'font-size': {
          const size = pointsOf(value);
          if (size !== null) next.size = Math.min(36, Math.max(6, size));
          return size !== null;
        }
        case 'font-weight':
          next.bold = /^(bold|bolder|[6-9]00)$/.test(value);
          return next.bold || /^(normal|[1-5]00)$/.test(value);
        case 'font-style':
          next.italic = value === 'italic';
          return next.italic || value === 'normal';
        case 'text-decoration':
          next.underline = value === 'underline';
          return next.underline || value === 'none';
        case 'width':
          width = widthOf(value);
          return !!width;
        default:
          return false;
      }
    };
    for (const name of Object.keys(attrs)) {
      if (name === 'href') ignored.add('link addresses');
      else if (!ATTRIBUTES.has(name)) ignored.add(name);
    }
    if (attrs.align) apply('text-align', attrs.align);
    if (attrs.width) apply('width', attrs.width);
    if (attrs.color) apply('color', attrs.color);
    if (attrs.bgcolor) apply('background-color', attrs.bgcolor);
    for (const rule of (attrs.style ?? '').split(';')) {
      const at = rule.indexOf(':');
      if (at < 0) continue;
      const name = rule.slice(0, at).trim().toLowerCase();
      if (
        !apply(
          name,
          rule
            .slice(at + 1)
            .trim()
            .toLowerCase(),
        )
      )
        ignored.add(name);
    }
    return { look: next, width, fill };
  };

  const addText = (text: string, l: Look, t: Target) => {
    // Spaces between two blocks are not content.
    if (!t.line && /^[ \t\r\n\f]*$/.test(text)) return;
    if (!t.line) {
      t.line = {
        kind: 'text',
        runs: [],
        align: l.align,
        indent: l.indent,
        marker: t.marker,
        gapAfter: 0,
      };
      t.marker = '';
      t.out.push(t.line);
    }
    const { bold, italic, underline, color, size } = l;
    t.line.runs.push({ text, bold, italic, underline, color, size });
  };

  const rowsOf = (
    children: HtmlNode[],
    look: Look,
    depth: number,
  ): TableCell[][] =>
    children.flatMap((row) => {
      if (typeof row === 'string') return [];
      if (DROPPED.has(row.tag)) {
        ignored.add(`<${row.tag}>`);
        return [];
      }
      const { look: inRow, fill: rowFill } = styled(row.attrs, look);
      if (row.tag !== 'tr') return rowsOf(row.children, inRow, depth + 1);
      const cells = row.children.flatMap((cell): TableCell[] => {
        if (typeof cell === 'string' || !/^t[dh]$/.test(cell.tag)) return [];
        const s = styled(cell.attrs, {
          ...inRow,
          bold: inRow.bold || cell.tag === 'th',
          indent: 0,
        });
        const target: Target = { out: [], line: null, marker: '' };
        walk(cell.children, s.look, target, depth + 1);
        const span = Math.trunc(Number(cell.attrs.colspan)) || 1;
        return [
          {
            blocks: target.out,
            span: Math.min(MAX_COLUMNS, Math.max(1, span)),
            width: s.width,
            fill: s.fill ?? rowFill,
          },
        ];
      });
      if (cells.length > MAX_COLUMNS)
        ignored.add(`table columns after ${MAX_COLUMNS}`);
      return cells.length ? [cells.slice(0, MAX_COLUMNS)] : [];
    });

  function walk(list: HtmlNode[], look: Look, t: Target, depth: number) {
    if (depth > MAX_DEPTH) {
      ignored.add('elements nested too deeply');
      return;
    }
    let number = 0;
    for (const node of list) {
      if (typeof node === 'string') {
        addText(node.replace(/[ \t\r\n\f]+/g, ' '), look, t);
        continue;
      }
      const { tag, attrs, children } = node;
      if (DROPPED.has(tag)) {
        ignored.add(`<${tag}>`);
        continue;
      }
      const isBlock = BLOCKS.has(tag);
      if (!isBlock && !INLINE.has(tag)) ignored.add(`<${tag}>`);
      const s = styled(attrs, {
        ...look,
        bold: look.bold || /^(b|strong|h[1-6])$/.test(tag),
        italic: look.italic || tag === 'i' || tag === 'em',
        underline: look.underline || tag === 'u',
        size: HEADINGS[tag] ?? (tag === 'small' ? 8 : look.size),
        align: tag === 'center' ? 'center' : look.align,
        indent: look.indent + (/^(ul|ol|blockquote)$/.test(tag) ? 1 : 0),
      });
      // Outside a table cell only text has a color behind it, and the report does not print that.
      if (s.fill && !/^t/.test(tag))
        ignored.add('background color outside a table');
      if (tag === 'br') {
        addText('', look, t);
        if (t.line) t.line.runs.push({ ...t.line.runs.at(-1)!, text: '\n' });
        continue;
      }
      if (tag === 'img') {
        const id = IMAGE_SRC.exec(attrs.src ?? '')?.[1].toLowerCase();
        if (!id) {
          ignored.add('images that are not uploaded here');
          continue;
        }
        t.line = null;
        t.out.push({
          kind: 'image',
          id,
          width: s.width,
          align: s.look.align,
          alt: attrs.alt ?? '',
        });
        continue;
      }
      if (!isBlock) {
        walk(children, s.look, t, depth + 1);
        continue;
      }
      t.line = null;
      const from = t.out.length;
      if (tag === 'hr') t.out.push({ kind: 'rule', color: s.look.color });
      else if (tag === 'table') {
        const rows = rowsOf(children, s.look, depth + 1);
        const hasBorder = !!attrs.border && attrs.border !== '0';
        if (rows.length) t.out.push({ kind: 'table', rows, hasBorder });
      } else {
        if (tag === 'li') {
          number += 1;
          t.marker = look.isNumbered ? `${number}.` : '•';
        }
        walk(children, { ...s.look, isNumbered: tag === 'ol' }, t, depth + 1);
      }
      t.line = null;
      if (tag === 'li') t.marker = '';
      const last = t.out.at(-1);
      if (
        t.out.length > from &&
        last?.kind === 'text' &&
        /^(p|h[1-6]|ul|ol|blockquote)$/.test(tag)
      )
        last.gapAfter = PARAGRAPH_GAP;
    }
  }

  const target: Target = { out: [], line: null, marker: '' };
  walk(
    nodes,
    {
      bold: false,
      italic: false,
      underline: false,
      color: null,
      size: BASE_SIZE,
      align: 'left',
      indent: 0,
      isNumbered: false,
    },
    target,
    0,
  );
  const blocks = target.out.filter(
    (b) => b.kind !== 'text' || b.runs.some((r) => r.text.trim()),
  );
  return { blocks, ignored: [...ignored] };
}

/** The uploaded images the blocks show. */
export const imagesIn = (blocks: Block[]): string[] =>
  blocks.flatMap((b) =>
    b.kind === 'image'
      ? [b.id]
      : b.kind === 'table'
        ? b.rows.flat().flatMap((c) => imagesIn(c.blocks))
        : [],
  );
