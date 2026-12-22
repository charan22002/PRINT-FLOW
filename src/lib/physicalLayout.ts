import type { DocumentPlan, ImposedSlot, LogicalPage, PageGeometry, PagesPerSheet } from './types';

/** ISO 216 A4 paper dimensions in OOXML twips (1 pt = 20 twips; paper code 9 = DMPAPER_A4) */
export const A4_SHORT_TWIPS = 11906; // 210 mm
export const A4_LONG_TWIPS = 16838; // 297 mm
export const A4_PAPER_CODE = 9;

/** Safe printable margin for ordinary non-borderless A4 printers (~5.01 mm) */
export const MICRO_SAFE_MARGIN_TWIPS = 284;

/**
 * Safety clearance reserved inside the A4 Landscape printable height so border thickness,
 * GDI/DirectWrite DPI rounding, and the 1 pt (20-twip) page-break separator paragraph
 * can NEVER overflow a sheet table onto an unexpected blank page.
 */
export const MICRO_HEIGHT_SAFETY_TWIPS = 238; // ~11.9 pt (4.2 mm)

export interface PhysicalGridSpec {
  orientation: 'portrait' | 'landscape';
  paperWidthTwips: number;
  paperHeightTwips: number;
  paperCode: number;
  marginTopTwips: number;
  marginRightTwips: number;
  marginBottomTwips: number;
  marginLeftTwips: number;
  footerMarginTwips: number;
  printableWidthTwips: number;
  printableHeightTwips: number;
  cols: 1 | 2 | 3;
  rows: 1 | 2 | 3;
  columnWidthsTwips: number[];
  rowHeightTwips: number;
  gridHeightTwips: number;
  cellPadXTwips: number;
  cellPadTopTwips: number;
  cellPadBottomTwips: number;
  columnGutterHalfTwips: number;
  /** Exact height left inside each table cell after vertical margins */
  usableCellHeightTwips: number;
}

export interface MicroPhysicalSide {
  /** 0-indexed physical page index across the exported document */
  physicalPageIndex: number;
  sheetNumber: number;
  side: 'front' | 'back';
  cols: 2 | 3;
  rows: 2 | 3;
  /** Row-major ordered slots matching PDF imposition directly (length = cols * rows) */
  slots: ImposedSlot[];
  /** Insert exactly one page break BEFORE this physical side (never on page 0) */
  needsBreakBefore: boolean;
}

export interface NormalPhysicalPage {
  physicalPageIndex: number;
  logicalPage: LogicalPage;
  needsBreakBefore: boolean;
}

export function ptToTwips(pt: number): number {
  return Math.round(pt * 20);
}

/**
 * Distributes totalWidthTwips into `count` exact integer column widths whose sum
 * equals totalWidthTwips with zero rounding drift.
 */
export function distributeTwipsEvenly(totalWidthTwips: number, count: number): number[] {
  const safeCount = Math.max(1, count);
  const base = Math.floor(totalWidthTwips / safeCount);
  const remainder = totalWidthTwips - base * safeCount;
  const result: number[] = [];
  for (let i = 0; i < safeCount; i++) {
    // Center any 1-twip remainder on middle column for balanced symmetry (e.g. [5423, 5424, 5423])
    const getsExtra =
      remainder === 1
        ? i === Math.floor(safeCount / 2)
        : i < remainder;
    result.push(base + (getsExtra ? 1 : 0));
  }
  return result;
}

/**
 * Derives the exact OOXML/Word physical sheet specification directly from the shared
 * DocumentPlan.geometry used by CJ PrintFlow Preview and PDF export.
 */
export function derivePhysicalGridSpec(geometry: PageGeometry): PhysicalGridSpec {
  if (geometry.mode === 'normal') {
    const marginTopTwips = ptToTwips(geometry.padTopPt); // 520 (26 pt)
    const marginBottomTwips = ptToTwips(geometry.padBottomPt); // 600 (30 pt)
    const marginLeftTwips = ptToTwips(geometry.padXPt); // 560 (28 pt)
    const marginRightTwips = ptToTwips(geometry.padXPt); // 560 (28 pt)
    const footerMarginTwips = ptToTwips(geometry.footerTextBottomPt); // 220 (11 pt)
    const printableWidthTwips = A4_SHORT_TWIPS - marginLeftTwips - marginRightTwips;
    const printableHeightTwips = A4_LONG_TWIPS - marginTopTwips - marginBottomTwips;

    return {
      orientation: 'portrait',
      paperWidthTwips: A4_SHORT_TWIPS,
      paperHeightTwips: A4_LONG_TWIPS,
      paperCode: A4_PAPER_CODE,
      marginTopTwips,
      marginRightTwips,
      marginBottomTwips,
      marginLeftTwips,
      footerMarginTwips,
      printableWidthTwips,
      printableHeightTwips,
      cols: 1,
      rows: 1,
      columnWidthsTwips: [printableWidthTwips],
      rowHeightTwips: printableHeightTwips,
      gridHeightTwips: printableHeightTwips,
      cellPadXTwips: 0,
      cellPadTopTwips: 0,
      cellPadBottomTwips: 0,
      columnGutterHalfTwips: ptToTwips(geometry.columnGutterPt / 2),
      usableCellHeightTwips: printableHeightTwips,
    };
  }

  const isLandscape =
    geometry.orientation === 'landscape' || geometry.sheetWidthPt > geometry.sheetHeightPt;
  const paperWidthTwips = isLandscape ? A4_LONG_TWIPS : A4_SHORT_TWIPS;
  const paperHeightTwips = isLandscape ? A4_SHORT_TWIPS : A4_LONG_TWIPS;
  const marginTwips = Math.max(MICRO_SAFE_MARGIN_TWIPS, ptToTwips(geometry.sheetMarginPt));

  const printableWidthTwips = paperWidthTwips - marginTwips * 2; // 16270 twips (287 mm)
  const printableHeightTwips = paperHeightTwips - marginTwips * 2; // 11338 twips (200 mm)
  const cols = geometry.cols;
  const rows = geometry.rows;

  const columnWidthsTwips = distributeTwipsEvenly(printableWidthTwips, cols);
  const maxSafeGridHeight = printableHeightTwips - MICRO_HEIGHT_SAFETY_TWIPS; // 11100 twips (195.8 mm)
  const rowHeightTwips = Math.floor(maxSafeGridHeight / rows); // 5550 twips (97.9 mm) for 2 rows
  const gridHeightTwips = rowHeightTwips * rows;

  const pagesPerSheet: PagesPerSheet = geometry.pagesPerSheet === 6 ? 6 : 4;
  // Slightly tighter vertical cell padding keeps text + inline page number comfortably inside rowHeightTwips
  const cellPadXTwips = pagesPerSheet === 6 ? 150 : 190; // 7.5 pt / 9.5 pt
  const cellPadTopTwips = pagesPerSheet === 6 ? 110 : 135; // 5.5 pt / 6.75 pt
  const cellPadBottomTwips = pagesPerSheet === 6 ? 50 : 65; // 2.5 pt / 3.25 pt
  const columnGutterHalfTwips = ptToTwips(geometry.columnGutterPt / 2);

  return {
    orientation: isLandscape ? 'landscape' : 'portrait',
    paperWidthTwips,
    paperHeightTwips,
    paperCode: A4_PAPER_CODE,
    marginTopTwips: marginTwips,
    marginRightTwips: marginTwips,
    marginBottomTwips: marginTwips,
    marginLeftTwips: marginTwips,
    footerMarginTwips: 0,
    printableWidthTwips,
    printableHeightTwips,
    cols,
    rows,
    columnWidthsTwips,
    rowHeightTwips,
    gridHeightTwips,
    cellPadXTwips,
    cellPadTopTwips,
    cellPadBottomTwips,
    columnGutterHalfTwips,
    usableCellHeightTwips: rowHeightTwips - cellPadTopTwips - cellPadBottomTwips,
  };
}

/**
 * Central physical-page boundary manager for Micro Layout (4-up and 6-up).
 * Emits exactly TWO physical sides per DuplexSheet (Front, then Back) directly from
 * `plan.sheets` — never reconstructing pagination or inserting extra/duplicate breaks.
 */
export function buildMicroPhysicalSides(plan: DocumentPlan): MicroPhysicalSide[] {
  const sides: MicroPhysicalSide[] = [];
  for (const sheet of plan.sheets) {
    const cols: 2 | 3 = sheet.cols ?? (plan.pagesPerSheet === 6 ? 3 : 2);
    const rows: 2 | 3 = sheet.rows;
    const expectedSlotCount = cols * rows;

    sides.push({
      physicalPageIndex: sides.length,
      sheetNumber: sheet.sheetNumber,
      side: 'front',
      cols,
      rows,
      slots: sheet.front.slice(0, expectedSlotCount),
      needsBreakBefore: sides.length > 0,
    });

    sides.push({
      physicalPageIndex: sides.length,
      sheetNumber: sheet.sheetNumber,
      side: 'back',
      cols,
      rows,
      slots: sheet.back.slice(0, expectedSlotCount),
      needsBreakBefore: true,
    });
  }
  return sides;
}

/**
 * Central physical-page boundary manager for Normal A4 Portrait layout.
 * Emits exactly ONE physical page per logical content page in reading order.
 */
export function buildNormalPhysicalPages(plan: DocumentPlan): NormalPhysicalPage[] {
  return plan.contentPages.map((logicalPage, idx) => ({
    physicalPageIndex: idx,
    logicalPage,
    needsBreakBefore: idx > 0,
  }));
}
