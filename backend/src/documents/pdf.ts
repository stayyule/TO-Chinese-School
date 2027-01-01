import { existsSync } from 'fs';
import path from 'path';
import PdfPrinter = require('pdfmake');
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';

/** The legacy font (Latin and Chinese). The image copies it; in a checkout it is read from the old application. */
const fontPath = (): string => {
  const configured = process.env.PDF_FONT_PATH;
  const file = configured || path.resolve(process.cwd(), '../chineseschool/lib/data/fonts/ArialUnicode.ttf');
  if (!existsSync(file)) throw new Error(`PDF font not found at ${file}; set PDF_FONT_PATH`);
  return file;
};

export function renderPdf(doc: TDocumentDefinitions): Promise<Buffer> {
  const file = fontPath();
  const printer = new PdfPrinter({ Arial: { normal: file, bold: file, italics: file, bolditalics: file } });
  const pdf = printer.createPdfKitDocument({ pageSize: 'LETTER', pageMargins: [36, 36, 36, 48], ...doc, defaultStyle: { font: 'Arial', fontSize: 9, ...doc.defaultStyle } });
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    pdf.end();
  });
}

/** A ruled table with a grey, repeating header row. */
export function table(header: string[], rows: Array<Array<string | number>>, widths: Array<string | number>): Content {
  return {
    table: { headerRows: 1, widths, body: [header.map((text) => ({ text, fillColor: '#cccccc' })), ...rows.map((r) => r.map((v) => ({ text: String(v) })))] },
  };
}

export const footer = (left: string, right: (page: number, pages: number) => string) => (page: number, pages: number): Content => ({
  margin: [36, 12, 36, 0],
  columns: [
    { text: left, alignment: 'left' },
    { text: right(page, pages), alignment: 'right' },
  ],
});
