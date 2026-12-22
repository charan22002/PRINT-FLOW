export type DocumentMode = 'normal' | 'xerox';
export type PagesPerSheet = 4 | 6;
export type PageColumns = 1 | 2;

export interface PageGeometry {
  mode: DocumentMode;
  pagesPerSheet: 1 | PagesPerSheet;
  orientation: 'portrait' | 'landscape';
  cols: 1 | 2 | 3;
  rows: 1 | 2 | 3;
  /** A4 width in PDF points (210 mm portrait / 297 mm landscape) */
  sheetWidthPt: number;
  /** A4 height in PDF points (297 mm portrait / 210 mm landscape) */
  sheetHeightPt: number;
  /** Outer safe printable margin around the imposed grid (pt) for ordinary A4 printers */
  sheetMarginPt: number;
  /** Logical page cell width in PDF points */
  cellWidthPt: number;
  /** Logical page cell height in PDF points */
  cellHeightPt: number;
  /** Horizontal inner margin per cell */
  padXPt: number;
  /** Top inner margin per cell */
  padTopPt: number;
  /** Bottom inner margin per cell (reserves space only for page number) */
  padBottomPt: number;
  /** Gap between left and right vertical columns in Two Columns mode */
  columnGutterPt: number;
  /** Usable total content width inside each cell */
  contentWidthPt: number;
  /** Usable text height inside each cell */
  contentHeightPt: number;
  /** Font size used for footer page numbers */
  footerFontSizePt: number;
  /** Baseline offset from bottom edge of cell for footer rule */
  footerRuleBottomPt: number;
  /** Baseline offset from bottom edge of cell for footer page number */
  footerTextBottomPt: number;
}

const A4_WIDTH_PT = 595.28; // 210 mm (11906 twips)
const A4_HEIGHT_PT = 841.89; // 297 mm (16838 twips)
const MICRO_SHEET_MARGIN_PT = 14.2; // ~5.01 mm (284 twips) safe non-borderless A4 printer margin
const MICRO_ROW_HEIGHT_PT = 282.45; // 5649 twips (2 × 5649 = 11298 twips inside 11338 printable height)

export const NORMAL_A4_GEOMETRY: PageGeometry = {
  mode: 'normal',
  pagesPerSheet: 1,
  orientation: 'portrait',
  cols: 1,
  rows: 1,
  sheetWidthPt: A4_WIDTH_PT,
  sheetHeightPt: A4_HEIGHT_PT,
  sheetMarginPt: 0,
  cellWidthPt: A4_WIDTH_PT,
  cellHeightPt: A4_HEIGHT_PT,
  padXPt: 28,
  padTopPt: 26,
  padBottomPt: 30,
  columnGutterPt: 14,
  contentWidthPt: A4_WIDTH_PT - 56, // 539.28 pt
  contentHeightPt: A4_HEIGHT_PT - 56, // 785.89 pt
  footerFontSizePt: 8.5,
  footerRuleBottomPt: 22,
  footerTextBottomPt: 11,
};

export const GEOMETRY_BY_LAYOUT: Record<PagesPerSheet, PageGeometry> = {
  4: {
    mode: 'xerox',
    pagesPerSheet: 4,
    orientation: 'landscape',
    cols: 2,
    rows: 2,
    sheetWidthPt: A4_HEIGHT_PT, // 297 mm (16838 twips)
    sheetHeightPt: A4_WIDTH_PT, // 210 mm (11906 twips)
    sheetMarginPt: MICRO_SHEET_MARGIN_PT, // 5.01 mm (284 twips)
    cellWidthPt: 406.75, // 8135 twips (143.49 mm)
    cellHeightPt: MICRO_ROW_HEIGHT_PT, // 5649 twips (99.64 mm)
    padXPt: 10,
    padTopPt: 8,
    padBottomPt: 14,
    columnGutterPt: 8,
    contentWidthPt: 386.75, // 406.75 - 20
    contentHeightPt: MICRO_ROW_HEIGHT_PT - 22, // 260.45 pt
    footerFontSizePt: 7,
    footerRuleBottomPt: 11,
    footerTextBottomPt: 3.5,
  },
  6: {
    mode: 'xerox',
    pagesPerSheet: 6,
    orientation: 'landscape',
    cols: 3,
    rows: 2,
    sheetWidthPt: A4_HEIGHT_PT, // 297 mm (16838 twips)
    sheetHeightPt: A4_WIDTH_PT, // 210 mm (11906 twips)
    sheetMarginPt: MICRO_SHEET_MARGIN_PT, // 5.01 mm (284 twips)
    cellWidthPt: 271.15, // 5423 twips (95.66 mm, matches narrowest col in [5423, 5424, 5423])
    cellHeightPt: MICRO_ROW_HEIGHT_PT, // 5649 twips (99.64 mm)
    padXPt: 8,
    padTopPt: 7,
    padBottomPt: 13,
    columnGutterPt: 7,
    contentWidthPt: 255.15, // 271.15 - 16
    contentHeightPt: MICRO_ROW_HEIGHT_PT - 20, // 262.45 pt
    footerFontSizePt: 6.4,
    footerRuleBottomPt: 10,
    footerTextBottomPt: 3,
  },
};

export function getPageGeometry(
  pagesPerSheet: PagesPerSheet,
  mode: DocumentMode = 'xerox'
): PageGeometry {
  if (mode === 'normal') return NORMAL_A4_GEOMETRY;
  return GEOMETRY_BY_LAYOUT[pagesPerSheet];
}

export function getColumnWidthPt(geometry: PageGeometry, pageColumns: PageColumns): number {
  if (geometry.mode === 'normal' || pageColumns === 1) return geometry.contentWidthPt;
  return (geometry.contentWidthPt - geometry.columnGutterPt) / 2;
}

/** Backwards-compatible default A4 4-up geometry alias */
export const A4_GEOMETRY: PageGeometry = GEOMETRY_BY_LAYOUT[4];

export type TextAlign = 'left' | 'center' | 'right' | 'justify';

export type SupportedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export type ImageWrapMode = 'block' | 'left' | 'right';

export interface DocumentImage {
  id: string;
  /** Base64 data URL (PNG, JPEG, or WEBP) */
  dataUrl: string;
  mimeType: SupportedImageMime;
  /** Original pixel dimensions used to lock aspect ratio */
  naturalWidth: number;
  naturalHeight: number;
  /** Rendered width relative to column/content width (0.15 .. 1.0) */
  widthFraction: number;
  /** Horizontal alignment within the column/page */
  align: 'left' | 'center' | 'right';
  /** Optional text wrapping mode around the image */
  wrap?: ImageWrapMode;
  /** Optional horizontal nudge within free space (-1.0 .. 1.0) */
  offsetXFraction?: number;
  /** Optional label/alt text */
  alt?: string;
}

export interface BoxStyle {
  bgColor?: string;
  borderColor?: string;
  borderTopColor?: string;
  borderRightColor?: string;
  borderBottomColor?: string;
  borderLeftColor?: string;
  borderWidthPt?: number;
  borderTopWidthPt?: number;
  borderRightWidthPt?: number;
  borderBottomWidthPt?: number;
  borderLeftWidthPt?: number;
  paddingXPt?: number;
  paddingYPt?: number;
  borderRadiusPt?: number;
  lineHeightMult?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
}

export interface RichTableCell {
  content: string;
  style?: BoxStyle;
  align?: TextAlign;
  colSpan?: number;
  isHeader?: boolean;
}

export interface RichTableRow {
  cells: RichTableCell[];
}

export interface RichBoxData {
  id: string;
  kind: 'box' | 'table';
  style: BoxStyle;
  /** Optional leading icon/image ID inside an information box */
  iconImageId?: string;
  /** Canonical PrintFlow markup for box inner content */
  content?: string;
  /** Structured rows/cells when kind === 'table' */
  rows?: RichTableRow[];
}

export type BlockKind =
  | 'heading1'
  | 'heading2'
  | 'paragraph'
  | 'listItem'
  | 'divider'
  | 'image'
  | 'box'
  | 'table';

export interface ParsedBlock {
  kind: BlockKind;
  text: string;
  /** Optional explicit text alignment for headings and paragraphs */
  align?: TextAlign;
  /** Optional line-height multiplier (e.g. 1.15, 1.5, 2.0) */
  lineHeightMult?: number;
  /** Optional paragraph spacing before/after in pt */
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  /** Optional list bullet/number marker when kind === 'listItem' */
  listMarker?: string;
  /** Optional nesting level (0..4) when kind === 'listItem' */
  listIndentLevel?: number;
  /** Image ID when kind === 'image' */
  imageId?: string;
  /** Box/table ID when kind === 'box' | 'table' */
  boxId?: string;
}

export interface InlineSpan {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  /** Optional explicit font size in pt when overridden for this specific text run */
  fontSizePt?: number;
  /** Optional vertical script position for mathematical/chemical formulas */
  script?: 'sup' | 'sub';
  /** Optional text foreground color (#RRGGBB) */
  color?: string;
  /** Optional text highlight/background color (#RRGGBB) */
  highlight?: string;
  /** Optional sanitized font family name */
  fontFamily?: string;
}

export interface RenderedBoxRect {
  xPt: number;
  yPt: number;
  widthPt: number;
  heightPt: number;
  style: BoxStyle;
  isTableCell?: boolean;
}

export interface PageLine {
  /** Plain visible text of the line (without inline markers) */
  text: string;
  /** Styled spans preserving inline bold, italic, underline, color, highlight, font */
  runs: InlineSpan[];
  kind: BlockKind;
  /** Which column inside the logical page (0 = left/full, 1 = right) */
  columnIndex: 0 | 1;
  /** X offset rightward from cell left edge (pt) */
  xFromLeftPt: number;
  /** Width of the column this line occupies (pt) */
  columnWidthPt: number;
  /** Baseline offset downward from the top of the content area (pt) */
  yFromTopPt: number;
  /** Max font size in pt on this line (used for baseline and line height) */
  fontSizePt: number;
  /** Default block font size in pt for spans without an explicit fontSizePt override */
  baseFontSizePt?: number;
  /** Line advance height in pt */
  lineHeightPt: number;
  isBold: boolean;
  /** Whether this line begins a new paragraph block (for DOCX grouping) */
  startsBlock: boolean;
  /** Base paragraph direction detected via UAX #9 first strong character */
  direction?: 'ltr' | 'rtl';
  /** Explicit horizontal alignment (undefined = natural LTR left / RTL right) */
  align?: TextAlign;
  /** Original index in DocumentPlan.blocks for lossless page-wise editing */
  sourceBlockIndex?: number;
  /** Optional custom paragraph spacing inherited from Word */
  lineHeightMult?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  /** List metadata for faithful list export */
  listMarker?: string;
  listIndentLevel?: number;
  /** Image payload when kind === 'image' */
  image?: DocumentImage;
  /** Computed image display width in pt when kind === 'image' */
  imageWidthPt?: number;
  /** Computed image display height in pt when kind === 'image' */
  imageHeightPt?: number;
  /** Computed image X offset inside column in pt when kind === 'image' */
  imageXOffsetPt?: number;
  /** Box/table geometry rendered behind text lines */
  boxRect?: RenderedBoxRect;
  /** Owning rich box/table ID so page editing & DOCX export keep boxes intact */
  boxId?: string;
  /** Attached on the anchor line of a box/table for DOCX native export */
  boxData?: RichBoxData;
  /** True on background/anchor lines that should not emit duplicate plain text */
  isBoxAnchor?: boolean;
  /** True on inner lines that belong to a box/table (prevents double-counting in canonical edits) */
  inBox?: boolean;
}

export interface LogicalPage {
  /** 1-indexed logical page number */
  pageNumber: number;
  /** True when added automatically to fill the final group or unused sheet quadrant */
  isBlank: boolean;
  /** True when this slot is an unused cell because the custom sequence doesn't fill the grid */
  isUnusedGridSlot?: boolean;
  /** Pre-wrapped positioned lines for guaranteed identical preview and PDF output */
  lines: PageLine[];
  /** Word count on this page */
  wordCount: number;
  /** Optional story heading label if one starts on this page */
  headingLabel?: string;
}

export interface ImposedSlot {
  /** Readable position label (e.g. TL, TR, BL, BR or R1L, R1R, ...) */
  position: string;
  /** 0-indexed row from top (0..rows-1) */
  row: number;
  /** 0-indexed column from left (0..cols-1) */
  col: 0 | 1 | 2;
  side: 'front' | 'back';
  pageNumber: number;
  page: LogicalPage;
  /** Physical partner page number behind this slot when printed Flip on Long Edge */
  physicalBackPageNumber: number;
  /** Position label of the physical partner on the opposite side */
  physicalBackPosition: string;
}

export interface CardPair {
  front: number;
  back: number;
  position: string;
  isUnused?: boolean;
}

export interface DuplexSheet {
  /** 1-indexed sheet number */
  sheetNumber: number;
  /** Layout used for this sheet */
  pagesPerSheet: PagesPerSheet;
  /** Columns on this sheet (2 for 4-up, 3 for 6-up) */
  cols: 2 | 3;
  /** Rows on this sheet (2 for both 4-up and 6-up A4 Landscape) */
  rows: 2 | 3;
  /** Base offset for this repeating group */
  basePageOffset: number;
  /** 1-indexed group number */
  groupNumber: number;
  /** Front slots in row-major order (length = pagesPerSheet: 4 or 6) */
  front: ImposedSlot[];
  /** Back slots in row-major order */
  back: ImposedSlot[];
  /** Exact cut reading sequence for this sheet derived from the saved sequence template */
  cutSequence: number[];
  /** Physical card front/back pairs calculated automatically from the cut reading sequence */
  physicalCardPairs: CardPair[];
}

export interface SequenceValidationResult {
  isValid: boolean;
  errors: string[];
  duplicates: number[];
  missing: number[];
  isEvenLength: boolean;
  groupSize: number;
}

export interface ValidationReport {
  allChecksPassed: boolean;
  contentPageCount: number;
  blankPageCount: number;
  totalPaddedPages: number;
  sheetCount: number;
  inputWordCount: number;
  outputWordCount: number;
  everyPageAppearsOnce: boolean;
  noMissingPages: boolean;
  noDuplicatePages: boolean;
  allWordsPreserved: boolean;
  frontBackPatternValid: boolean;
  cutSequenceValid: boolean;
  duplexOrientationValid: boolean;
  sequenceTemplateValid: boolean;
  sequenceErrors: string[];
  sanitizedCharCount: number;
  warnings: string[];
}

export interface DocumentPlan {
  mode: DocumentMode;
  blocks: ParsedBlock[];
  contentPages: LogicalPage[];
  sheets: DuplexSheet[];
  fontSizePt: number;
  pagesPerSheet: PagesPerSheet;
  pageColumns: PageColumns;
  geometry: PageGeometry;
  sequenceTemplate: number[];
  validation: ValidationReport;
  fullCutSequence: number[];
}
