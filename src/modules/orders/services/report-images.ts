import PDFDocument from 'pdfkit';
import { reportImageIds } from '../../../common/utils/report-parts';
import type { TestReportWording } from '../../../contracts/domain';
import type { StorageService } from '../../../core/storage.service';
import type { PdfImages } from './pdf-blocks';

/** An image as pdfkit reads it. Its types leave these out. */
export interface PdfImage {
  width: number;
  height: number;
  /** A photo's own rotation. Above 4, its width and height are swapped. */
  orientation?: number;
  embed: (doc: PDFKit.PDFDocument) => void;
}

const MAX_SIDE_PIXELS = 3000;

export const openImage = (doc: PDFKit.PDFDocument, data: Buffer) =>
  (doc as unknown as { openImage: (d: Buffer) => PdfImage }).openImage(data);

/** Why an image can't be used in a report, or null. A PNG is unpacked in memory, so its size is limited. */
export function imageProblem(data: Buffer): string | null {
  try {
    const doc = new PDFDocument();
    const image = openImage(doc, data);
    if (Math.max(image.width, image.height) > MAX_SIDE_PIXELS)
      return `An image can be up to ${MAX_SIDE_PIXELS} pixels wide and high.`;
    image.embed(doc);
    return null;
  } catch {
    return 'This image is damaged. Save it again as PNG or JPEG.';
  }
}

/** Always under the company, so an image id from another company finds nothing. */
export const reportImageFolder = (companyId: string) =>
  `companies/${companyId}/report-images`;
/** Every report image is stored under this name, so its id is enough to find it. */
export const REPORT_IMAGE_NAME = 'image';
export const reportImageKey = (companyId: string, id: string) =>
  `${reportImageFolder(companyId)}/${id}_${REPORT_IMAGE_NAME}`;

/** The images these reports show. One that can't be read is left out, and the PDF says so in its place. */
export async function loadReportImages(
  storage: StorageService,
  companyId: string,
  wordings: (TestReportWording | undefined)[],
): Promise<PdfImages> {
  const ids = [...new Set(wordings.flatMap(reportImageIds))];
  const found = await Promise.all(
    ids.map(async (id) => {
      const data = await storage
        .get(reportImageKey(companyId, id))
        .catch(() => null);
      return data ? [[id, data] as const] : [];
    }),
  );
  return Object.fromEntries(found.flat());
}
