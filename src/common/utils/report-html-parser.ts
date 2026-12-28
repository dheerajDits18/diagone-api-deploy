import { parseDocument } from 'htmlparser2';
import { toBlocks, type HtmlNode } from './report-html';

/** The parser's own nodes, reduced to what is used here. */
interface ParsedNode {
  type: string;
  data?: string;
  name?: string;
  attribs?: Record<string, string>;
  children?: ParsedNode[];
}

/** Deeper than any real page. Stops code that is only opening tags from filling the stack. */
const MAX_DEPTH = 200;

const convert = (nodes: ParsedNode[], depth = 0): HtmlNode[] =>
  depth > MAX_DEPTH
    ? []
    : nodes.flatMap((n): HtmlNode[] => {
        if (n.type === 'text') return [n.data ?? ''];
        if (!n.name || !n.attribs) return []; // A comment or doctype.
        const children = convert(n.children ?? [], depth + 1);
        return [{ tag: n.name, attrs: n.attribs, children }];
      });

/** What the report prints of a company's own HTML. */
export const parseReportHtml = (html: string) =>
  toBlocks(convert(parseDocument(html).children as ParsedNode[]));
