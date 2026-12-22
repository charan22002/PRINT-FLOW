import { PDFDocument, rgb, type PDFImage } from 'pdf-lib';
import type {
  DocumentImage,
  DocumentPlan,
  ImposedSlot,
  LogicalPage,
  PageGeometry,
  RenderedBoxRect,
} from './types';
import { getExportableImageBytes } from './imageUtils';
import { hexToPdfRgb, UnicodePdfRenderer, type FontByteLoader } from './unicodePdfEngine';

function getGridOffsets(geometry: PageGeometry): {
  offsetX: number;
  offsetY: number;
  gridWidth: number;
  gridHeight: number;
} {
  const gridWidth = geometry.cols * geometry.cellWidthPt;
  const gridHeight = geometry.rows * geometry.cellHeightPt;
  const offsetX = Math.max(0, (geometry.sheetWidthPt - gridWidth) / 2);
  const offsetY = Math.max(0, (geometry.sheetHeightPt - gridHeight) / 2);
  return { offsetX, offsetY, gridWidth, gridHeight };
}

function getCellOrigin(slot: ImposedSlot, geometry: PageGeometry): { x: number; y: number } {
  const { cellWidthPt, cellHeightPt, rows } = geometry;
  const { offsetX, offsetY } = getGridOffsets(geometry);
  const x = offsetX + slot.col * cellWidthPt;
  const y = offsetY + (rows - 1 - slot.row) * cellHeightPt;
  return { x, y };
}

export const DEFAULT_PDF_FILENAME = 'PrintFlow.pdf';
export const DEFAULT_DOCX_FILENAME = 'PrintFlow.docx';
export const PDF_MIME_TYPE = 'application/pdf';
export const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * Sanitizes a user-supplied filename and enforces ONLY the requested extension.
 * Preserves the exact custom name entered by the user and adds `.pdf` / `.docx` only if missing.
 * When empty, falls back to `PrintFlow.pdf` or `PrintFlow.docx`.
 */
export function normalizeDownloadFilename(rawName: string, extension: 'pdf' | 'docx'): string {
  const suffix = `.${extension}`;
  let cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ');

  while (/\.(pdf|docx)$/i.test(cleaned)) {
    cleaned = cleaned.replace(/\.(pdf|docx)$/i, '').trim();
  }

  if (cleaned.length > 0) return `${cleaned}${suffix}`;
  return extension === 'pdf' ? DEFAULT_PDF_FILENAME : DEFAULT_DOCX_FILENAME;
}

export function triggerBrowserDownload(blob: Blob, filename: string, mimeType?: string): void {
  if (!blob || blob.size === 0) {
    throw new Error(`Generated ${filename} file was empty. Please try again.`);
  }
  const safeBlob =
    mimeType && blob.type !== mimeType ? new Blob([blob], { type: mimeType }) : blob;
  const url = URL.createObjectURL(safeBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.target = '_self';
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } catch {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  }
  // Delay DOM cleanup and URL revocation so Safari, Firefox, mobile WebViews, and iframes finish reading the Blob
  window.setTimeout(() => {
    if (link.parentNode) link.parentNode.removeChild(link);
  }, 1500);
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/**
 * Collects all visible text inside the DocumentPlan so only required Noto fonts are loaded.
 */
function collectPlanText(plan: DocumentPlan): string {
  const chunks: string[] = ['0123456789* '];
  for (const page of plan.contentPages) {
    for (const line of page.lines) {
      chunks.push(line.text);
    }
  }
  return chunks.join('\n');
}

/**
 * Generates a print-ready A4 PDF with real HarfBuzz OpenType shaping, Unicode BiDi (RTL),
 * embedded Noto fonts, and searchable/selectable Unicode text (/ActualText) across
 * ALL languages, international numbers, mathematical expressions, and special characters.
 *
 * Supports:
 * - Normal Document Mode: 1 full-size A4 Portrait page per logical page, standard margins, no cut lines.
 * - Micro Layout Mode: A4 Landscape 4-up (2×2) or 6-up (3×2) duplex imposition inside safe 5 mm margins with dashed cut guides.
 */
export async function generatePrintPdf(
  plan: DocumentPlan,
  options?: { fontLoader?: FontByteLoader }
): Promise<Uint8Array> {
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
  pdfDoc.setProducer('CJ PRINTFLOW (pdf-lib + HarfBuzz)');
  pdfDoc.setCreationDate(new Date());

  const renderer = new UnicodePdfRenderer(pdfDoc, options?.fontLoader);
  await renderer.preloadForText(collectPlanText(plan));

  // Pre-embed every unique image used across the plan (converts WEBP -> PNG automatically)
  const embeddedImages = new Map<string, PDFImage>();
  const uniqueImages = new Map<string, DocumentImage>();
  const allLogicalPages = isNormal
    ? plan.contentPages
    : plan.sheets.flatMap((s) => [...s.front, ...s.back].map((sl) => sl.page));
  for (const pg of allLogicalPages) {
    for (const ln of pg.lines) {
      if (ln.kind === 'image' && ln.image && !uniqueImages.has(ln.image.id)) {
        uniqueImages.set(ln.image.id, ln.image);
      }
    }
  }
  for (const [id, docImg] of uniqueImages.entries()) {
    try {
      const { bytes, format } = await getExportableImageBytes(docImg);
      const pdfImg =
        format === 'jpg' ? await pdfDoc.embedJpg(bytes) : await pdfDoc.embedPng(bytes);
      embeddedImages.set(id, pdfImg);
    } catch {
      // Skip unreadable image gracefully without aborting the entire PDF
    }
  }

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
    cols,
    rows,
    padXPt,
    padTopPt,
    padBottomPt,
    footerFontSizePt,
    footerRuleBottomPt,
    footerTextBottomPt,
  } = geometry;

  const { offsetX, offsetY, gridWidth, gridHeight } = getGridOffsets(geometry);

  const drawCutGuides = (page: ReturnType<PDFDocument['addPage']>) => {
    const tick = Math.min(10, Math.max(6, Math.min(offsetX, offsetY) * 0.7 || 10));

    for (let c = 1; c < cols; c++) {
      const x = offsetX + c * cellWidthPt;
      page.drawLine({
        start: { x, y: offsetY },
        end: { x, y: offsetY + gridHeight },
        thickness: 0.5,
        color: cutLineColor,
        dashArray: [4, 4],
      });
      page.drawLine({
        start: { x, y: offsetY },
        end: { x, y: offsetY - tick },
        thickness: 0.7,
        color: tickColor,
      });
      page.drawLine({
        start: { x, y: offsetY + gridHeight },
        end: { x, y: offsetY + gridHeight + tick },
        thickness: 0.7,
        color: tickColor,
      });
    }

    for (let r = 1; r < rows; r++) {
      const y = offsetY + r * cellHeightPt;
      page.drawLine({
        start: { x: offsetX, y },
        end: { x: offsetX + gridWidth, y },
        thickness: 0.5,
        color: cutLineColor,
        dashArray: [4, 4],
      });
      page.drawLine({
        start: { x: offsetX, y },
        end: { x: offsetX - tick, y },
        thickness: 0.7,
        color: tickColor,
      });
      page.drawLine({
        start: { x: offsetX + gridWidth, y },
        end: { x: offsetX + gridWidth + tick, y },
        thickness: 0.7,
        color: tickColor,
      });
    }
  };

  const drawBoxRect = (
    page: ReturnType<PDFDocument['addPage']>,
    rect: RenderedBoxRect,
    cellX: number,
    cellY: number
  ) => {
    const x = cellX + rect.xPt;
    const yTop = cellY + cellHeightPt - padTopPt - rect.yPt;
    const yBottom = yTop - rect.heightPt;
    const w = rect.widthPt;
    const h = rect.heightPt;
    const st = rect.style;

    const bgColor = hexToPdfRgb(st.bgColor);
    if (bgColor) {
      page.drawRectangle({
        x,
        y: yBottom,
        width: w,
        height: h,
        color: bgColor,
      });
    }

    const defW = st.borderWidthPt ?? 0;
    const defC = hexToPdfRgb(st.borderColor) ?? dividerColor;
    const topW = st.borderTopWidthPt ?? defW;
    const rightW = st.borderRightWidthPt ?? defW;
    const bottomW = st.borderBottomWidthPt ?? defW;
    const leftW = st.borderLeftWidthPt ?? defW;

    if (topW > 0) {
      page.drawLine({
        start: { x, y: yTop - topW / 2 },
        end: { x: x + w, y: yTop - topW / 2 },
        thickness: topW,
        color: hexToPdfRgb(st.borderTopColor) ?? defC,
      });
    }
    if (bottomW > 0) {
      page.drawLine({
        start: { x, y: yBottom + bottomW / 2 },
        end: { x: x + w, y: yBottom + bottomW / 2 },
        thickness: bottomW,
        color: hexToPdfRgb(st.borderBottomColor) ?? defC,
      });
    }
    if (leftW > 0) {
      page.drawLine({
        start: { x: x + leftW / 2, y: yBottom },
        end: { x: x + leftW / 2, y: yTop },
        thickness: leftW,
        color: hexToPdfRgb(st.borderLeftColor) ?? defC,
      });
    }
    if (rightW > 0) {
      page.drawLine({
        start: { x: x + w - rightW / 2, y: yBottom },
        end: { x: x + w - rightW / 2, y: yTop },
        thickness: rightW,
        color: hexToPdfRgb(st.borderRightColor) ?? defC,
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

    // Pass 1: Draw all box/table fills and per-side borders behind text and icons
    for (const line of logicalPage.lines) {
      if (line.boxRect) {
        drawBoxRect(page, line.boxRect, cellX, cellY);
      }
    }

    // Pass 2: Draw images, dividers, and shaped Unicode text runs
    for (const line of logicalPage.lines) {
      if (line.kind === 'box' || line.kind === 'table') {
        continue;
      }

      if (line.kind === 'image' && line.image) {
        const pdfImg = embeddedImages.get(line.image.id);
        if (pdfImg) {
          const imgW = line.imageWidthPt ?? line.columnWidthPt;
          const imgH = line.imageHeightPt ?? line.lineHeightPt;
          const imgOffsetX = line.imageXOffsetPt ?? 0;
          const drawX = cellX + line.xFromLeftPt + imgOffsetX;
          const drawY = cellY + cellHeightPt - padTopPt - line.yFromTopPt - imgH;
          page.drawImage(pdfImg, {
            x: drawX,
            y: drawY,
            width: imgW,
            height: imgH,
          });
        }
        continue;
      }

      const baselineY =
        cellY + cellHeightPt - padTopPt - line.yFromTopPt - line.fontSizePt * 0.86;

      if (line.kind === 'divider') {
        renderer.drawShapedLine(
          page,
          line,
          cellX + line.xFromLeftPt,
          baselineY,
          line.columnWidthPt,
          inkMuted,
          inkMuted,
          true
        );
        continue;
      }

      renderer.drawShapedLine(
        page,
        line,
        cellX + line.xFromLeftPt,
        baselineY,
        line.columnWidthPt,
        inkHeading,
        inkPrimary,
        false
      );
    }

    // Subtle footer rule and centered page number only (no watermark)
    page.drawLine({
      start: { x: cellX + padXPt, y: cellY + footerRuleBottomPt },
      end: { x: cellX + cellWidthPt - padXPt, y: cellY + footerRuleBottomPt },
      thickness: 0.35,
      color: dividerColor,
    });

    renderer.drawFooterNumber(
      page,
      String(logicalPage.pageNumber),
      cellX,
      cellWidthPt,
      cellY + footerTextBottomPt,
      footerFontSizePt,
      inkMuted
    );
  };

  if (isNormal) {
    for (const logicalPage of plan.contentPages) {
      const pdfPage = pdfDoc.addPage([sheetWidthPt, sheetHeightPt]);
      drawLogicalPage(pdfPage, logicalPage, 0, 0, false);
    }
    const normalBytes = await pdfDoc.save();
    if (!normalBytes || normalBytes.length === 0) {
      throw new Error('Generated PDF was empty. Please try again.');
    }
    return normalBytes;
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

  const microBytes = await pdfDoc.save();
  if (!microBytes || microBytes.length === 0) {
    throw new Error('Generated PDF was empty. Please try again.');
  }
  return microBytes;
}
