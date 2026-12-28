import PDFDocument from 'pdfkit';

export interface PdfCompany {
  name: string;
  phone: string;
  fax: string;
  email: string;
  website: string;
  /** PNG or JPEG bytes; null draws the Diagone mark. */
  logo: Buffer | null;
}

export const C = {
  ink: '#101828',
  muted: '#475467',
  subtle: '#667085',
  hairline: '#e3e8ec',
  soft: '#f3f6f8',
  primary: '#0b6a9a',
  accent: '#d92d20',
};

/** A page being drawn: its area, and the parts every document shares. */
export interface PdfPage {
  doc: PDFKit.PDFDocument;
  left: number;
  width: number;
  /** Starts a new page unless this height still fits. */
  ensure: (height: number) => void;
  /** A section heading; `keep` is the height of what must follow it on the same page. */
  heading: (text: string, keep?: number) => void;
}

/** A Letter-size PDF with the company's letterhead and numbered pages. `draw` starts below the letterhead. */
export function drawPdf(
  p: {
    title: string;
    author: string;
    heading: string;
    company: PdfCompany;
    footer: string;
  },
  draw: (page: PdfPage) => void,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: 48, left: 48, right: 48, bottom: 64 },
      bufferPages: true,
      info: {
        Title: p.title,
        Author: p.author,
      },
      compress: process.env.NODE_ENV !== 'test',
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = () => doc.page.height - doc.page.margins.bottom;
    const ensure = (h: number) => {
      if (doc.y + h > bottom()) doc.addPage();
    };

    /* ---------------------------------------------------------------- letterhead */
    const headTop = doc.y;
    const logoBox = { w: 130, h: 64 };
    const textW = width - logoBox.w - 24;
    doc
      .font('Helvetica')
      .fontSize(20)
      .fillColor(C.accent)
      .text(p.heading, left, headTop, {
        width: textW,
      });
    doc.moveDown(0.35);
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(C.ink)
      .text(p.company.name, { width: textW });
    doc.font('Helvetica').fontSize(9);
    const line = (label: string, value: string, color = C.ink) => {
      if (value.trim())
        doc.fillColor(color).text(`${label}${value}`, { width: textW });
    };
    line('Main phone: ', p.company.phone);
    line('Fax: ', p.company.fax);
    line('Email: ', p.company.email, C.accent);
    if (p.company.website.trim())
      doc
        .fillColor(C.primary)
        .text(p.company.website, { width: textW, underline: true });
    const textBottom = doc.y;

    const logoX = left + width - logoBox.w;
    const logoY = headTop + 2;
    let drewLogo = false;
    if (p.company.logo) {
      try {
        doc.image(p.company.logo, logoX, logoY, {
          fit: [logoBox.w, logoBox.h],
          align: 'right',
          valign: 'center',
        });
        drewLogo = true;
      } catch {
        // An unreadable logo does not block the report; the mark is drawn instead.
      }
    }
    if (!drewLogo) {
      // The Diagone mark: a ring with a pulse line, as in the app's letterhead.
      const cx = logoX + logoBox.w / 2;
      const cy = logoY + 24;
      const s = 1.5;
      doc.save();
      doc
        .circle(cx, cy, 13 * s)
        .lineWidth(2.4)
        .strokeColor(C.primary)
        .stroke();
      doc
        .moveTo(cx - 10 * s, cy + 1 * s)
        .lineTo(cx - 5 * s, cy + 1 * s)
        .lineTo(cx - 2.5 * s, cy - 5 * s)
        .lineTo(cx + 1.5 * s, cy + 6 * s)
        .lineTo(cx + 4 * s, cy + 1 * s)
        .lineTo(cx + 10 * s, cy + 1 * s)
        .lineWidth(2.4)
        .lineCap('round')
        .lineJoin('round')
        .strokeColor(C.accent)
        .stroke();
      doc.restore();
      doc
        .font('Helvetica-Bold')
        .fontSize(11)
        .fillColor(C.accent)
        .text(p.company.name.toUpperCase(), logoX - 20, cy + 26, {
          width: logoBox.w + 20,
          align: 'center',
        });
    }
    const headBottom = Math.max(textBottom, logoY + logoBox.h) + 4;

    doc.y = headBottom + 10;

    const heading = (t: string, keep = 30) => {
      ensure(48 + keep);
      doc.moveDown(1);
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor(C.primary)
        .text(t.toUpperCase(), left, doc.y, { width, characterSpacing: 0.4 });
      doc
        .moveTo(left, doc.y + 2)
        .lineTo(left + width, doc.y + 2)
        .lineWidth(0.6)
        .strokeColor(C.hairline)
        .stroke();
      doc.y += 8;
      doc.font('Helvetica').fontSize(9.5).fillColor(C.ink);
    };
    draw({ doc, left, width, ensure, heading });

    /* ---------------------------------------------------------------- footer */
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const keep = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // Writing below the margin must not add a page.
      const y = doc.page.height - 40;
      doc
        .moveTo(left, y - 6)
        .lineTo(left + width, y - 6)
        .lineWidth(0.5)
        .strokeColor(C.hairline)
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor(C.subtle)
        .text(p.footer, left, y, {
          width: width - 80,
          lineBreak: false,
        });
      doc.text(
        `Page ${i - range.start + 1} of ${range.count}`,
        left + width - 80,
        y,
        {
          width: 80,
          align: 'right',
          lineBreak: false,
        },
      );
      doc.page.margins.bottom = keep;
    }
    doc.end();
  });
}
