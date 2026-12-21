import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import type { DocumentPlan, ImposedSlot, LogicalPage, PageGeometry } from './types';
import { measureTextWidthPt } from './textMeasure';

function getCellOrigin(slot: ImposedSlot, geometry: PageGeometry): { x: number; y: number } {
  const { cellWidthPt, cellHeightPt, rows } = geometry;
  const x = slot.col * cellWidthPt;
  const y = (rows - 1 - slot.row) * cellHeightPt;
  return { x, y };
}

export const DEFAULT_PDF_FILENAME = 'PrintFlow.pdf';

/**
 * Sanitizes a user-supplied filename and enforces ONLY the requested extension.
 * Preserves the exact custom name entered by the user and adds `.pdf` only if missing.
 * When empty for PDF exports, falls back to `PrintFlow.pdf`.
 */
export function normalizeDownloadFilename(rawName: string, extension: 'pdf' | 'docx'): string {
  const suffix = `.${extension}`;
  let cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ');

  if (extension === 'pdf') {
    while (/\.pdf$/i.test(cleaned)) {
      cleaned = cleaned.replace(/\.pdf$/i, '').trim();
    }
    return cleaned.length > 0 ? `${cleaned}${suffix}` : DEFAULT_PDF_FILENAME;
  }

  while (/\.(pdf|docx)$/i.test(cleaned)) {
    cleaned = cleaned.replace(/\.(pdf|docx)$/i, '').trim();
  }

  return cleaned.length > 0 ? `${cleaned}${suffix}` : '';
}

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Generates a print-ready A4 PDF in either:
 * - Normal Document Mode: 1 full-size A4 page per logical page, standard margins, no cut lines.
 * - Xerox Sequence Mode: 4-up (2×2) or 6-up (2×3) duplex imposition with dashed cut guides.
 *
 * Preserves bold, italic, and underline formatting identically with zero watermarks.
 */
export async function generatePrintPdf(plan: DocumentPlan): Promise<Uint8Array> {
  const isNormal = plan.mode === 'normal';
  if (
    !plan.validation.allChecksPassed ||
    (isNormal ? plan.contentPages.length === 0 : plan.sheets.length === 0)
  ) {
    throw new Error('Cannot export PDF until content and page layout pass validation.');
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('CJ PRINTFLOW — A4 Document');
  pdfDoc.setSubject(
    isNormal
      ? 'Normal A4 Document (1 page per sheet)'
      : `Micro Layout (${plan.pagesPerSheet} pages per A4 sheet, ${plan.pageColumns === 2 ? 'two columns' : 'one column'}, duplex)`
  );
  pdfDoc.setCreator('CJ PRINTFLOW');
  pdfDoc.setProducer('CJ PRINTFLOW (pdf-lib)');
  pdfDoc.setCreationDate(new Date());

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontBoldItalic = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);

  const pickFont = (bold: boolean, italic: boolean) => {
    if (bold && italic) return fontBoldItalic;
    if (bold) return fontBold;
    if (italic) return fontItalic;
    return fontRegular;
  };

  const inkPrimary = rgb(0.11, 0.09, 0.08);
  const inkHeading = rgb(0.08, 0.06, 0.05);
  const inkMuted = rgb(0.45, 0.42, 0.4);
  const cutLineColor = rgb(0.72, 0.69, 0.66);
  const tickColor = rgb(0.5, 0.47, 0.44);
  const dividerColor = rgb(0.84, 0.81, 0.79);
  const colDividerColor = rgb(0.89, 0.87, 0.85);

  const geometry = plan.geometry;
  const {
    sheetWidthPt,
    sheetHeightPt,
    cellWidthPt,
    cellHeightPt,
    rows,
    padXPt,
    padTopPt,
    padBottomPt,
    footerFontSizePt,
    footerRuleBottomPt,
    footerTextBottomPt,
  } = geometry;

  const drawCutGuides = (page: ReturnType<PDFDocument['addPage']>) => {
    const tick = 10;

    page.drawLine({
      start: { x: cellWidthPt, y: 0 },
      end: { x: cellWidthPt, y: sheetHeightPt },
      thickness: 0.5,
      color: cutLineColor,
      dashArray: [4, 4],
    });
    page.drawLine({
      start: { x: cellWidthPt, y: 0 },
      end: { x: cellWidthPt, y: tick },
      thickness: 0.7,
      color: tickColor,
    });
    page.drawLine({
      start: { x: cellWidthPt, y: sheetHeightPt },
      end: { x: cellWidthPt, y: sheetHeightPt - tick },
      thickness: 0.7,
      color: tickColor,
    });

    for (let r = 1; r < rows; r++) {
      const y = r * cellHeightPt;
      page.drawLine({
        start: { x: 0, y },
        end: { x: sheetWidthPt, y },
        thickness: 0.5,
        color: cutLineColor,
        dashArray: [4, 4],
      });
      page.drawLine({
        start: { x: 0, y },
        end: { x: tick, y },
        thickness: 0.7,
        color: tickColor,
      });
      page.drawLine({
        start: { x: sheetWidthPt, y },
        end: { x: sheetWidthPt - tick, y },
        thickness: 0.7,
        color: tickColor,
      });
    }
  };

  const drawLogicalPage = (
    page: ReturnType<PDFDocument['addPage']>,
    logicalPage: LogicalPage,
    cellX: number,
    cellY: number,
    showColumnDivider: boolean
  ) => {
    if (logicalPage.isBlank) {
      return;
    }

    if (showColumnDivider) {
      const hasRightCol = logicalPage.lines.some((line) => line.columnIndex === 1);
      if (hasRightCol) {
        const midX = cellX + cellWidthPt / 2;
        page.drawLine({
          start: { x: midX, y: cellY + padBottomPt - 2 },
          end: { x: midX, y: cellY + cellHeightPt - padTopPt + 2 },
          thickness: 0.3,
          color: colDividerColor,
        });
      }
    }

    for (const line of logicalPage.lines) {
      const baselineY =
        cellY + cellHeightPt - padTopPt - line.yFromTopPt - line.fontSizePt * 0.82;

      if (line.kind === 'divider') {
        const textWidth = measureTextWidthPt(line.text, line.fontSizePt, false);
        const centeredX = cellX + line.xFromLeftPt + (line.columnWidthPt - textWidth) / 2;
        page.drawText(line.text, {
          x: centeredX,
          y: baselineY,
          size: line.fontSizePt,
          font: fontRegular,
          color: inkMuted,
        });
        continue;
      }

      let cursorX = cellX + line.xFromLeftPt;
      const baseLineSize = line.baseFontSizePt ?? line.fontSizePt;
      for (const span of line.runs) {
        if (!span.text) continue;
        const spanSize = span.fontSizePt ?? baseLineSize;
        const font = pickFont(span.bold, span.italic);
        const spanColor = span.bold ? inkHeading : inkPrimary;
        page.drawText(span.text, {
          x: cursorX,
          y: baselineY,
          size: spanSize,
          font,
          color: spanColor,
        });
        const spanWidth = font.widthOfTextAtSize(span.text, spanSize);
        if (span.underline) {
          const underlineY = baselineY - Math.max(0.85, spanSize * 0.13);
          const underlineThickness = Math.max(0.45, spanSize * 0.065);
          page.drawLine({
            start: { x: cursorX, y: underlineY },
            end: { x: cursorX + spanWidth, y: underlineY },
            thickness: underlineThickness,
            color: spanColor,
          });
        }
        cursorX += spanWidth;
      }
    }

    // Subtle footer rule and centered page number only (no watermark)
    page.drawLine({
      start: { x: cellX + padXPt, y: cellY + footerRuleBottomPt },
      end: { x: cellX + cellWidthPt - padXPt, y: cellY + footerRuleBottomPt },
      thickness: 0.35,
      color: dividerColor,
    });

    const pageNumText = String(logicalPage.pageNumber);
    const numWidth = fontRegular.widthOfTextAtSize(pageNumText, footerFontSizePt);
    page.drawText(pageNumText, {
      x: cellX + (cellWidthPt - numWidth) / 2,
      y: cellY + footerTextBottomPt,
      size: footerFontSizePt,
      font: fontRegular,
      color: inkMuted,
    });
  };

  if (isNormal) {
    for (const logicalPage of plan.contentPages) {
      const pdfPage = pdfDoc.addPage([sheetWidthPt, sheetHeightPt]);
      drawLogicalPage(pdfPage, logicalPage, 0, 0, false);
    }
    return pdfDoc.save();
  }

  for (const sheet of plan.sheets) {
    const frontPage = pdfDoc.addPage([sheetWidthPt, sheetHeightPt]);
    for (const slot of sheet.front) {
      const { x, y } = getCellOrigin(slot, geometry);
      drawLogicalPage(frontPage, slot.page, x, y, plan.pageColumns === 2);
    }
    drawCutGuides(frontPage);

    const backPage = pdfDoc.addPage([sheetWidthPt, sheetHeightPt]);
    for (const slot of sheet.back) {
      const { x, y } = getCellOrigin(slot, geometry);
      drawLogicalPage(backPage, slot.page, x, y, plan.pageColumns === 2);
    }
    drawCutGuides(backPage);
  }

  return pdfDoc.save();
}
