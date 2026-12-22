import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeightRule,
  ImageRun,
  LineRuleType,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
} from 'docx';
import { getExportableImageBytes } from './imageUtils';
import { parseDocumentBlocks, parseInlineFormatting } from './imposition';
import { detectBaseDirection } from './unicodeFonts';
import type {
  BlockKind,
  BoxStyle,
  DocumentImage,
  DocumentPlan,
  ImposedSlot,
  InlineSpan,
  PageColumns,
  PageLine,
  PagesPerSheet,
  RichBoxData,
  TextAlign,
} from './types';
import {
  FONT_REGISTRY,
  getPreferredCjkFamily,
  isCjkCodePoint,
  needsTallLineHeightForText,
  splitTextIntoScriptRuns,
} from './unicodeFonts';

interface PreparedDocxImage {
  bytes: Uint8Array;
  format: 'png' | 'jpg';
}

/** Exact ISO 216 A4 portrait dimensions in OOXML twips (210 mm × 297 mm) */
const A4_WIDTH_TWIPS = 11906;
const A4_HEIGHT_TWIPS = 16838;
const CELL_WIDTH_TWIPS = 5953; // Exact half width (105 mm)
const NORMAL_MARGIN_TWIPS = 960; // 48 pt (~17 mm) standard readable margins

// Full-height outer row heights with no watermark space reserved
const CELL_HEIGHT_TWIPS_BY_LAYOUT: Record<PagesPerSheet, number> = {
  4: 8280, // 2 × 8280 = 16560 twips (~278 twips bottom clearance on 16838 A4)
  6: 5520, // 3 × 5520 = 16560 twips (~278 twips bottom clearance on 16838 A4)
};

const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' } as const;
const CUT_BORDER = { style: BorderStyle.DASHED, size: 4, color: 'B8B1AC' } as const;
const COL_DIVIDER = { style: BorderStyle.SINGLE, size: 2, color: 'E3DEDB' } as const;
const FOOTER_RULE = { style: BorderStyle.SINGLE, size: 2, color: 'DDD8D5' } as const;

interface GroupedBlock {
  kind: BlockKind;
  runs: InlineSpan[];
  fontSizePt: number;
  direction: 'ltr' | 'rtl';
  align?: TextAlign;
  lineHeightMult?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  listMarker?: string;
  listIndentLevel?: number;
  image?: DocumentImage;
  imageWidthPt?: number;
  imageHeightPt?: number;
  imageXOffsetPt?: number;
  boxData?: RichBoxData;
}

function toDocxHex(color: string | undefined, fallback?: string): string | undefined {
  const raw = color ?? fallback;
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^#/, '').toUpperCase();
  if (/^[0-9A-F]{6}$/.test(cleaned)) return cleaned;
  return undefined;
}

function buildDocxBorder(widthPt: number | undefined, color: string | undefined) {
  const w = widthPt ?? 0;
  if (w <= 0) return NO_BORDER;
  return {
    style: BorderStyle.SINGLE,
    size: Math.max(2, Math.round(w * 8)), // OOXML uses eighths of a point
    color: toDocxHex(color, 'CFC6BE') ?? 'CFC6BE',
  };
}

function buildDocxBoxBorders(style: BoxStyle) {
  const defW = style.borderWidthPt ?? 0;
  const defC = style.borderColor ?? '#CFC6BE';
  return {
    top: buildDocxBorder(style.borderTopWidthPt ?? defW, style.borderTopColor ?? defC),
    right: buildDocxBorder(style.borderRightWidthPt ?? defW, style.borderRightColor ?? defC),
    bottom: buildDocxBorder(style.borderBottomWidthPt ?? defW, style.borderBottomColor ?? defC),
    left: buildDocxBorder(style.borderLeftWidthPt ?? defW, style.borderLeftColor ?? defC),
  };
}

function appendRuns(target: InlineSpan[], incoming: InlineSpan[], addLeadingSpace: boolean) {
  for (let i = 0; i < incoming.length; i++) {
    const span = incoming[i];
    const chunkText = (i === 0 && addLeadingSpace ? ' ' : '') + span.text;
    const prev = target[target.length - 1];
    if (
      prev &&
      prev.bold === span.bold &&
      prev.italic === span.italic &&
      prev.underline === span.underline &&
      prev.fontSizePt === span.fontSizePt &&
      prev.script === span.script &&
      prev.color === span.color &&
      prev.highlight === span.highlight &&
      prev.fontFamily === span.fontFamily
    ) {
      prev.text += chunkText;
    } else {
      const nextSpan: InlineSpan = {
        text: chunkText,
        bold: span.bold,
        italic: span.italic,
        underline: span.underline,
      };
      if (span.fontSizePt !== undefined) nextSpan.fontSizePt = span.fontSizePt;
      if (span.script !== undefined) nextSpan.script = span.script;
      if (span.color !== undefined) nextSpan.color = span.color;
      if (span.highlight !== undefined) nextSpan.highlight = span.highlight;
      if (span.fontFamily !== undefined) nextSpan.fontFamily = span.fontFamily;
      target.push(nextSpan);
    }
  }
}

function groupLinesIntoEditableBlocks(lines: PageLine[]): GroupedBlock[] {
  const grouped: GroupedBlock[] = [];

  for (const line of lines) {
    // Skip inner lines of boxes/tables because their owning boxData anchor renders them natively
    if (line.inBox) continue;

    const baseSize = line.baseFontSizePt ?? line.fontSizePt;

    if (line.isBoxAnchor && line.boxData) {
      grouped.push({
        kind: line.boxData.kind,
        runs: [],
        fontSizePt: baseSize,
        direction: 'ltr',
        boxData: line.boxData,
      });
      continue;
    }

    if (line.kind === 'box' || line.kind === 'table') {
      continue;
    }

    if (line.kind === 'image' && line.image) {
      grouped.push({
        kind: 'image',
        runs: [],
        fontSizePt: baseSize,
        direction: 'ltr',
        align: line.align ?? line.image.align,
        image: line.image,
        imageWidthPt: line.imageWidthPt,
        imageHeightPt: line.imageHeightPt,
        imageXOffsetPt: line.imageXOffsetPt,
      });
      continue;
    }

    if (line.kind === 'divider') {
      grouped.push({
        kind: 'divider',
        runs: [{ text: '* * *', bold: false, italic: false, underline: false }],
        fontSizePt: baseSize,
        direction: 'ltr',
      });
      continue;
    }

    const prev = grouped[grouped.length - 1];
    if (!line.startsBlock && prev && prev.kind === line.kind) {
      const prevText = prev.runs[prev.runs.length - 1]?.text ?? '';
      const nextText = line.runs[0]?.text ?? '';
      const prevCp = prevText.length > 0 ? (Array.from(prevText).pop()?.codePointAt(0) ?? 0) : 0;
      const nextCp = nextText.length > 0 ? (nextText.codePointAt(0) ?? 0) : 0;
      const shouldAddSpace = !(isCjkCodePoint(prevCp) && isCjkCodePoint(nextCp));
      appendRuns(prev.runs, line.runs, shouldAddSpace);
    } else {
      grouped.push({
        kind: line.kind,
        runs: line.runs.map((r) => ({ ...r })),
        fontSizePt: baseSize,
        direction: line.direction ?? 'ltr',
        align: line.align,
        lineHeightMult: line.lineHeightMult,
        spaceBeforePt: line.spaceBeforePt,
        spaceAfterPt: line.spaceAfterPt,
        listMarker: line.listMarker,
        listIndentLevel: line.listIndentLevel,
      });
    }
  }

  return grouped;
}

function buildDocxTextRuns(runs: InlineSpan[], baseFontSizePt: number, isRtlParagraph: boolean): TextRun[] {
  const fullText = runs.map((r) => r.text).join('');
  const cjkPref = getPreferredCjkFamily(fullText);
  const docxRuns: TextRun[] = [];

  for (const span of runs) {
    if (!span.text) continue;
    const segments = splitTextIntoScriptRuns(span.text, cjkPref);
    const sizeHalfPoints = Math.round((span.fontSizePt ?? baseFontSizePt) * 2);
    const fgColor = toDocxHex(span.color, span.bold ? '14100D' : '1C1714') ?? '1C1714';
    const hlColor = toDocxHex(span.highlight);

    for (const seg of segments) {
      const spec = FONT_REGISTRY[seg.family];
      const useNotoMain =
        seg.family === 'latin' ||
        seg.family === 'math' ||
        seg.family === 'symbols' ||
        seg.family === 'symbols2';
      const preferredAscii =
        seg.family === 'latin' && span.fontFamily
          ? span.fontFamily
          : useNotoMain
            ? spec.familyName
            : 'Noto Sans';

      docxRuns.push(
        new TextRun({
          text: seg.text,
          font: {
            ascii: preferredAscii,
            hAnsi: preferredAscii,
            cs: spec.familyName,
            eastAsia: spec.isEastAsia ? spec.familyName : FONT_REGISTRY[cjkPref].familyName,
          },
          size: sizeHalfPoints,
          bold: span.bold,
          boldComplexScript: span.bold,
          italics: span.italic,
          italicsComplexScript: span.italic && !spec.isRtl,
          underline: span.underline ? { type: UnderlineType.SINGLE } : undefined,
          superScript: span.script === 'sup' ? true : undefined,
          subScript: span.script === 'sub' ? true : undefined,
          rightToLeft: spec.isRtl || (isRtlParagraph && /^\s+$/.test(seg.text)),
          color: fgColor,
          shading: hlColor
            ? { type: ShadingType.CLEAR, fill: hlColor, color: 'auto' }
            : undefined,
        })
      );
    }
  }

  return docxRuns;
}

function resolveDocxAlignment(
  align: TextAlign | undefined,
  isRtl: boolean
): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  if (align === 'left') return AlignmentType.LEFT;
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.JUSTIFIED;
  return isRtl ? AlignmentType.RIGHT : undefined;
}

function canonicalToDocxParagraphs(
  canonical: string,
  baseFontSizePt: number,
  defaultBold = false,
  defaultAlign?: TextAlign
): Paragraph[] {
  const { blocks } = parseDocumentBlocks(canonical || '');
  const out: Paragraph[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    if (blk.kind === 'image' || blk.kind === 'box' || blk.kind === 'table') continue;
    if (blk.kind === 'divider') {
      out.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ text: '* * *', size: Math.round(baseFontSizePt * 2), color: '7A726D' })],
        })
      );
      continue;
    }
    const isH1 = blk.kind === 'heading1';
    const isH2 = blk.kind === 'heading2';
    const isList = blk.kind === 'listItem';
    const textForDir = isList && blk.listMarker ? `${blk.listMarker} ${blk.text}` : blk.text;
    const isRtl = detectBaseDirection(textForDir) === 'rtl';
    const blkSize = isH1 ? baseFontSizePt * 1.25 : isH2 ? baseFontSizePt * 1.12 : baseFontSizePt;
    const rawRuns = parseInlineFormatting(blk.text, defaultBold || isH1 || isH2);
    const runs =
      isList && blk.listMarker
        ? [{ text: `${blk.listMarker} `, bold: false, italic: false, underline: false }, ...rawRuns]
        : rawRuns;
    const hasTall = needsTallLineHeightForText(runs.map((r) => r.text).join(''));
    const lineMult = blk.lineHeightMult ?? (hasTall ? 1.48 : 1.32);

    out.push(
      new Paragraph({
        bidirectional: isRtl,
        alignment: resolveDocxAlignment(blk.align ?? defaultAlign, isRtl),
        indent: isList
          ? {
              left: Math.round(((blk.listIndentLevel ?? 0) + 1) * 180),
              hanging: 140,
            }
          : undefined,
        spacing: {
          before: i === 0 ? 0 : Math.round((blk.spaceBeforePt ?? 2) * 20),
          after: i === blocks.length - 1 ? 0 : Math.round((blk.spaceAfterPt ?? 3) * 20),
          line: Math.round(blkSize * lineMult * 20),
          lineRule: hasTall ? LineRuleType.AT_LEAST : LineRuleType.AUTO,
        },
        children: buildDocxTextRuns(runs, blkSize, isRtl),
      })
    );
  }
  return out.length > 0 ? out : [new Paragraph({ children: [] })];
}

function buildRichBoxTable(
  box: RichBoxData,
  baseFontSizePt: number,
  imageDataMap: Map<string, PreparedDocxImage>
): Table {
  const bStyle = box.style;
  const fillHex = toDocxHex(bStyle.bgColor, 'FAF4EF');
  const padX = Math.round((bStyle.paddingXPt ?? 9) * 20);
  const padY = Math.round((bStyle.paddingYPt ?? 6) * 20);
  const borders = buildDocxBoxBorders(bStyle);
  const iconPrepared = box.iconImageId ? imageDataMap.get(box.iconImageId) : undefined;
  const bodyParas = canonicalToDocxParagraphs(box.content || '', baseFontSizePt);

  if (iconPrepared) {
    const iconColTwips = 540;
    const iconPx = 22;
    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: {
        ...borders,
        insideHorizontal: NO_BORDER,
        insideVertical: NO_BORDER,
      },
      rows: [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: iconColTwips, type: WidthType.DXA },
              verticalAlign: VerticalAlign.TOP,
              shading: fillHex ? { type: ShadingType.CLEAR, fill: fillHex, color: 'auto' } : undefined,
              margins: { top: padY, bottom: padY, left: padX, right: 80 },
              borders: { top: borders.top, bottom: borders.bottom, left: borders.left, right: NO_BORDER },
              children: [
                new Paragraph({
                  spacing: { before: 0, after: 0 },
                  children: [
                    new ImageRun({
                      type: iconPrepared.format,
                      data: iconPrepared.bytes,
                      transformation: { width: iconPx, height: iconPx },
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              verticalAlign: VerticalAlign.TOP,
              shading: fillHex ? { type: ShadingType.CLEAR, fill: fillHex, color: 'auto' } : undefined,
              margins: { top: padY, bottom: padY, left: 60, right: padX },
              borders: { top: borders.top, bottom: borders.bottom, left: NO_BORDER, right: borders.right },
              children: bodyParas,
            }),
          ],
        }),
      ],
    });
  }

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      ...borders,
      insideHorizontal: NO_BORDER,
      insideVertical: NO_BORDER,
    },
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            verticalAlign: VerticalAlign.TOP,
            shading: fillHex ? { type: ShadingType.CLEAR, fill: fillHex, color: 'auto' } : undefined,
            margins: { top: padY, bottom: padY, left: padX, right: padX },
            borders,
            children: bodyParas,
          }),
        ],
      }),
    ],
  });
}

function buildRichDataTable(
  box: RichBoxData,
  baseFontSizePt: number
): Table {
  const rows = box.rows ?? [];
  const tblBorders = buildDocxBoxBorders({
    borderColor: box.style.borderColor ?? '#CFC6BE',
    borderWidthPt: box.style.borderWidthPt ?? 0.6,
  });

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      ...tblBorders,
      insideHorizontal: tblBorders.top,
      insideVertical: tblBorders.left,
    },
    rows: rows.map(
      (row) =>
        new TableRow({
          cantSplit: true,
          children: row.cells.map((cell) => {
            const cStyle = cell.style ?? {};
            const cellBorders = buildDocxBoxBorders({
              borderColor: cStyle.borderColor ?? box.style.borderColor ?? '#CFC6BE',
              borderWidthPt: cStyle.borderWidthPt ?? box.style.borderWidthPt ?? 0.6,
              borderTopColor: cStyle.borderTopColor,
              borderRightColor: cStyle.borderRightColor,
              borderBottomColor: cStyle.borderBottomColor,
              borderLeftColor: cStyle.borderLeftColor,
              borderTopWidthPt: cStyle.borderTopWidthPt,
              borderRightWidthPt: cStyle.borderRightWidthPt,
              borderBottomWidthPt: cStyle.borderBottomWidthPt,
              borderLeftWidthPt: cStyle.borderLeftWidthPt,
            });
            const fillHex = toDocxHex(
              cStyle.bgColor ?? (cell.isHeader ? '#F2ECE6' : box.style.bgColor)
            );
            const px = Math.round((cStyle.paddingXPt ?? box.style.paddingXPt ?? 6) * 20);
            const py = Math.round((cStyle.paddingYPt ?? box.style.paddingYPt ?? 4) * 20);

            return new TableCell({
              columnSpan: cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined,
              verticalAlign: VerticalAlign.TOP,
              shading: fillHex ? { type: ShadingType.CLEAR, fill: fillHex, color: 'auto' } : undefined,
              margins: { top: py, bottom: py, left: px, right: px },
              borders: cellBorders,
              children: canonicalToDocxParagraphs(
                cell.content || '',
                baseFontSizePt * 0.94,
                Boolean(cell.isHeader),
                cell.align
              ),
            });
          }),
        })
    ),
  });
}

function blocksToParagraphs(
  blocks: GroupedBlock[],
  imageDataMap: Map<string, PreparedDocxImage>
): Array<Paragraph | Table> {
  const paragraphs: Array<Paragraph | Table> = [];

  blocks.forEach((block, idx) => {
    const baseHalfPoints = Math.round(block.fontSizePt * 2);
    const isFirst = idx === 0;

    if (block.kind === 'box' && block.boxData) {
      paragraphs.push(buildRichBoxTable(block.boxData, block.fontSizePt, imageDataMap));
      paragraphs.push(
        new Paragraph({
          spacing: { before: 0, after: Math.round((block.boxData.style.spaceAfterPt ?? 4) * 20) },
          children: [],
        })
      );
      return;
    }

    if (block.kind === 'table' && block.boxData) {
      paragraphs.push(buildRichDataTable(block.boxData, block.fontSizePt));
      paragraphs.push(
        new Paragraph({
          spacing: { before: 0, after: 100 },
          children: [],
        })
      );
      return;
    }

    if (block.kind === 'image' && block.image) {
      const prepared = imageDataMap.get(block.image.id);
      if (!prepared) return;
      // OOXML ImageRun transformation uses CSS pixels (96 DPI), 1 pt = 96/72 px
      const ptToPx = 96 / 72;
      const wPx = Math.max(12, Math.round((block.imageWidthPt ?? 120) * ptToPx));
      const hPx = Math.max(12, Math.round((block.imageHeightPt ?? 90) * ptToPx));
      const hasOffset = Math.abs(block.image.offsetXFraction ?? 0) > 0.01;
      const alignment = hasOffset
        ? AlignmentType.LEFT
        : resolveDocxAlignment(block.align ?? block.image.align, false) ?? AlignmentType.CENTER;
      const indentLeft = hasOffset
        ? Math.max(0, Math.round((block.imageXOffsetPt ?? 0) * 20))
        : undefined;
      paragraphs.push(
        new Paragraph({
          alignment,
          indent: indentLeft !== undefined ? { left: indentLeft } : undefined,
          spacing: {
            before: isFirst ? 0 : 100,
            after: 120,
          },
          children: [
            new ImageRun({
              type: prepared.format,
              data: prepared.bytes,
              transformation: {
                width: wPx,
                height: hPx,
              },
            }),
          ],
        })
      );
      return;
    }

    if (block.kind === 'divider') {
      paragraphs.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: {
            before: isFirst ? 0 : Math.round(block.fontSizePt * 8),
            after: Math.round(block.fontSizePt * 8),
            line: Math.round(block.fontSizePt * 20),
            lineRule: LineRuleType.EXACT,
          },
          children: [
            new TextRun({
              text: '* * *',
              font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
              size: baseHalfPoints,
              color: '7A726D',
            }),
          ],
        })
      );
      return;
    }

    const blockText = block.runs.map((r) => r.text).join('');
    const hasTallScript = needsTallLineHeightForText(blockText);
    const isRtl = block.direction === 'rtl';
    const maxSpanSizePt = Math.max(
      block.fontSizePt,
      ...block.runs.map((span) => span.fontSizePt ?? block.fontSizePt)
    );
    const hasOversizedSpan = maxSpanSizePt > block.fontSizePt + 0.01;
    // Use AT_LEAST for tall Indic/Arabic/Urdu/Math scripts and oversized spans so glyphs never clip
    const lineRule =
      hasOversizedSpan || hasTallScript ? LineRuleType.AT_LEAST : LineRuleType.EXACT;

    const textRuns = buildDocxTextRuns(block.runs, block.fontSizePt, isRtl);
    const alignment = resolveDocxAlignment(block.align, isRtl);

    // Match imposition.ts line heights and spacing (1 pt = 20 twips)
    if (block.kind === 'heading1') {
      paragraphs.push(
        new Paragraph({
          bidirectional: isRtl,
          alignment,
          spacing: {
            before: isFirst ? 0 : Math.round(block.fontSizePt * 13),
            after: Math.round(block.fontSizePt * 6),
            line: Math.round(maxSpanSizePt * (hasTallScript ? 1.42 : 1.24) * 20),
            lineRule,
          },
          children: textRuns,
        })
      );
      return;
    }

    if (block.kind === 'heading2') {
      paragraphs.push(
        new Paragraph({
          bidirectional: isRtl,
          alignment,
          spacing: {
            before: isFirst ? 0 : Math.round(block.fontSizePt * 11),
            after: Math.round(block.fontSizePt * 5),
            line: Math.round(maxSpanSizePt * (hasTallScript ? 1.42 : 1.26) * 20),
            lineRule,
          },
          children: textRuns,
        })
      );
      return;
    }

    const isList = block.kind === 'listItem';
    const lineMult = block.lineHeightMult ?? (hasTallScript ? 1.56 : 1.38);
    const beforeTwips =
      block.spaceBeforePt !== undefined ? Math.round(block.spaceBeforePt * 20) : 0;
    const afterTwips =
      block.spaceAfterPt !== undefined
        ? Math.round(block.spaceAfterPt * 20)
        : Math.round(block.fontSizePt * (isList ? 0.28 : 0.44) * 20);

    paragraphs.push(
      new Paragraph({
        bidirectional: isRtl,
        alignment,
        indent: isList
          ? {
              left: Math.round(((block.listIndentLevel ?? 0) + 1) * 200),
              hanging: 140,
            }
          : undefined,
        spacing: {
          before: isFirst ? 0 : beforeTwips,
          after: afterTwips,
          line: Math.round(maxSpanSizePt * lineMult * 20),
          lineRule,
        },
        children: textRuns,
      })
    );
  });

  return paragraphs;
}

function buildPageNumberFooterParagraph(
  pageNumber: number,
  pagesPerSheet: PagesPerSheet
): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    border: { top: FOOTER_RULE },
    spacing: {
      before: pagesPerSheet === 6 ? 15 : 20,
      after: 0,
      line: pagesPerSheet === 6 ? 150 : 165,
      lineRule: LineRuleType.EXACT,
    },
    children: [
      new TextRun({
        text: String(pageNumber),
        font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
        size: pagesPerSheet === 6 ? 13 : 15,
        color: '736B66',
      }),
    ],
  });
}

function buildQuadrantCell(
  slot: ImposedSlot,
  isTopRow: boolean,
  isBottomRow: boolean,
  isLeftCol: boolean,
  pagesPerSheet: PagesPerSheet,
  pageColumns: PageColumns,
  imageDataMap: Map<string, PreparedDocxImage>
): TableCell {
  const borders = {
    top: isTopRow ? NO_BORDER : CUT_BORDER,
    bottom: isBottomRow ? NO_BORDER : CUT_BORDER,
    left: isLeftCol ? NO_BORDER : CUT_BORDER,
    right: isLeftCol ? CUT_BORDER : NO_BORDER,
  };

  // Full printable height matched to GEOMETRY_BY_LAYOUT in types.ts with zero watermark reserve
  const padH = pagesPerSheet === 6 ? 300 : 360;
  const padTop = pagesPerSheet === 6 ? 200 : 240;
  const padBottom = pagesPerSheet === 6 ? 70 : 80;
  const innerWidth = CELL_WIDTH_TWIPS - padH * 2;
  const outerHeight = CELL_HEIGHT_TWIPS_BY_LAYOUT[pagesPerSheet];
  const footerHeight = pagesPerSheet === 6 ? 210 : 240;
  const bodyHeight = outerHeight - padTop - padBottom - footerHeight - 20;

  if (slot.page.isBlank) {
    return new TableCell({
      width: { size: CELL_WIDTH_TWIPS, type: WidthType.DXA },
      verticalAlign: VerticalAlign.TOP,
      margins: { top: padTop, bottom: padBottom, left: padH, right: padH },
      borders,
      children: [
        new Paragraph({
          spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT },
          children: [],
        }),
      ],
    });
  }

  let bodyChildren: Array<Paragraph | Table>;

  if (pageColumns === 2) {
    const leftLines = slot.page.lines.filter((l) => l.columnIndex === 0);
    const rightLines = slot.page.lines.filter((l) => l.columnIndex === 1);
    const leftParas = blocksToParagraphs(groupLinesIntoEditableBlocks(leftLines), imageDataMap);
    const rightParas = blocksToParagraphs(groupLinesIntoEditableBlocks(rightLines), imageDataMap);
    const halfInner = Math.floor(innerWidth / 2);

    bodyChildren = [
      new Table({
        width: { size: innerWidth, type: WidthType.DXA },
        columnWidths: [halfInner, innerWidth - halfInner],
        layout: TableLayoutType.FIXED,
        borders: {
          top: NO_BORDER,
          bottom: NO_BORDER,
          left: NO_BORDER,
          right: NO_BORDER,
          insideHorizontal: NO_BORDER,
          insideVertical: rightParas.length > 0 ? COL_DIVIDER : NO_BORDER,
        },
        rows: [
          new TableRow({
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: halfInner, type: WidthType.DXA },
                verticalAlign: VerticalAlign.TOP,
                margins: { top: 0, bottom: 0, left: 0, right: 90 },
                borders: {
                  top: NO_BORDER,
                  bottom: NO_BORDER,
                  left: NO_BORDER,
                  right: rightParas.length > 0 ? COL_DIVIDER : NO_BORDER,
                },
                children: leftParas.length > 0 ? leftParas : [new Paragraph({ children: [] })],
              }),
              new TableCell({
                width: { size: innerWidth - halfInner, type: WidthType.DXA },
                verticalAlign: VerticalAlign.TOP,
                margins: { top: 0, bottom: 0, left: 90, right: 0 },
                borders: {
                  top: NO_BORDER,
                  bottom: NO_BORDER,
                  left: rightParas.length > 0 ? COL_DIVIDER : NO_BORDER,
                  right: NO_BORDER,
                },
                children: rightParas.length > 0 ? rightParas : [new Paragraph({ children: [] })],
              }),
            ],
          }),
        ],
      }),
    ];
  } else {
    bodyChildren = blocksToParagraphs(groupLinesIntoEditableBlocks(slot.page.lines), imageDataMap);
  }

  // Two-row inner layout pins the page number cleanly to the bottom with maximum body height
  const innerLayoutTable = new Table({
    width: { size: innerWidth, type: WidthType.DXA },
    columnWidths: [innerWidth],
    layout: TableLayoutType.FIXED,
    borders: {
      top: NO_BORDER,
      bottom: NO_BORDER,
      left: NO_BORDER,
      right: NO_BORDER,
      insideHorizontal: NO_BORDER,
      insideVertical: NO_BORDER,
    },
    rows: [
      new TableRow({
        height: { value: bodyHeight, rule: HeightRule.EXACT },
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: innerWidth, type: WidthType.DXA },
            verticalAlign: VerticalAlign.TOP,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            borders: {
              top: NO_BORDER,
              bottom: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
            },
            children: bodyChildren,
          }),
        ],
      }),
      new TableRow({
        height: { value: footerHeight, rule: HeightRule.EXACT },
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: innerWidth, type: WidthType.DXA },
            verticalAlign: VerticalAlign.BOTTOM,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            borders: {
              top: NO_BORDER,
              bottom: NO_BORDER,
              left: NO_BORDER,
              right: NO_BORDER,
            },
            children: [buildPageNumberFooterParagraph(slot.pageNumber, pagesPerSheet)],
          }),
        ],
      }),
    ],
  });

  return new TableCell({
    width: { size: CELL_WIDTH_TWIPS, type: WidthType.DXA },
    verticalAlign: VerticalAlign.TOP,
    margins: {
      top: padTop,
      bottom: padBottom,
      left: padH,
      right: padH,
    },
    borders,
    children: [innerLayoutTable],
  });
}

function buildSheetTable(
  slots: ImposedSlot[],
  rows: 2 | 3,
  pagesPerSheet: PagesPerSheet,
  pageColumns: PageColumns,
  imageDataMap: Map<string, PreparedDocxImage>
): Table {
  const rowHeight = CELL_HEIGHT_TWIPS_BY_LAYOUT[pagesPerSheet];
  const tableRows: TableRow[] = [];

  for (let r = 0; r < rows; r++) {
    const leftSlot = slots[r * 2];
    const rightSlot = slots[r * 2 + 1];
    tableRows.push(
      new TableRow({
        height: { value: rowHeight, rule: HeightRule.EXACT },
        cantSplit: true,
        children: [
          buildQuadrantCell(leftSlot, r === 0, r === rows - 1, true, pagesPerSheet, pageColumns, imageDataMap),
          buildQuadrantCell(rightSlot, r === 0, r === rows - 1, false, pagesPerSheet, pageColumns, imageDataMap),
        ],
      })
    );
  }

  return new Table({
    width: { size: A4_WIDTH_TWIPS, type: WidthType.DXA },
    columnWidths: [CELL_WIDTH_TWIPS, CELL_WIDTH_TWIPS],
    layout: TableLayoutType.FIXED,
    borders: {
      top: NO_BORDER,
      bottom: NO_BORDER,
      left: NO_BORDER,
      right: NO_BORDER,
      insideHorizontal: CUT_BORDER,
      insideVertical: CUT_BORDER,
    },
    rows: tableRows,
  });
}

function makeExactPageBreak(): Paragraph {
  return new Paragraph({
    spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT },
    children: [
      new TextRun({
        text: '',
        font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
        size: 2,
      }),
      new PageBreak(),
    ],
  });
}

/**
 * Generates an editable A4 DOCX document in either:
 * - Normal Document Mode: standard Word paragraphs, readable A4 margins, native page-number footer, no tables.
 * - Xerox Sequence Mode: exact 4-up/6-up duplex imposition grid with dashed cut lines and zero watermarks.
 */
export async function generatePrintDocx(plan: DocumentPlan): Promise<Blob> {
  const isNormal = plan.mode === 'normal';

  if (
    !plan.validation.allChecksPassed ||
    (isNormal ? plan.contentPages.length === 0 : plan.sheets.length === 0)
  ) {
    throw new Error('Cannot export Word document until content and page layout pass validation.');
  }

  // Pre-convert all unique images (WEBP -> PNG automatically for OOXML compatibility)
  const imageDataMap = new Map<string, PreparedDocxImage>();
  const uniqueImages = new Map<string, DocumentImage>();
  const allPages = isNormal
    ? plan.contentPages
    : plan.sheets.flatMap((s) => [...s.front, ...s.back].map((sl) => sl.page));
  for (const pg of allPages) {
    for (const ln of pg.lines) {
      if (ln.kind === 'image' && ln.image && !uniqueImages.has(ln.image.id)) {
        uniqueImages.set(ln.image.id, ln.image);
      }
    }
  }
  for (const [id, docImg] of uniqueImages.entries()) {
    try {
      const prepared = await getExportableImageBytes(docImg);
      imageDataMap.set(id, prepared);
    } catch {
      // Skip unreadable image gracefully
    }
  }

  if (isNormal) {
    const children: Array<Paragraph | Table> = [];
    plan.contentPages.forEach((logicalPage, idx) => {
      const paras = blocksToParagraphs(groupLinesIntoEditableBlocks(logicalPage.lines), imageDataMap);
      children.push(...paras);
      if (idx < plan.contentPages.length - 1) {
        children.push(makeExactPageBreak());
      }
    });

    const doc = new Document({
      title: 'CJ PRINTFLOW — A4 Document',
      description: 'Normal A4 Document (1 page per sheet)',
      creator: 'CJ PRINTFLOW',
      sections: [
        {
          properties: {
            page: {
              size: {
                width: A4_WIDTH_TWIPS,
                height: A4_HEIGHT_TWIPS,
              },
              margin: {
                top: NORMAL_MARGIN_TWIPS,
                right: NORMAL_MARGIN_TWIPS,
                bottom: NORMAL_MARGIN_TWIPS,
                left: NORMAL_MARGIN_TWIPS,
                header: 0,
                footer: 360,
                gutter: 0,
              },
            },
          },
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  border: { top: FOOTER_RULE },
                  spacing: { before: 40, after: 0 },
                  children: [
                    new TextRun({
                      font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
                      size: 17, // 8.5 pt
                      color: '736B66',
                      children: [PageNumber.CURRENT],
                    }),
                  ],
                }),
              ],
            }),
          },
          children,
        },
      ],
    });

    return Packer.toBlob(doc);
  }

  const children: Array<Table | Paragraph> = [];

  plan.sheets.forEach((sheet, sheetIdx) => {
    children.push(buildSheetTable(sheet.front, sheet.rows, plan.pagesPerSheet, plan.pageColumns, imageDataMap));
    children.push(makeExactPageBreak());
    children.push(buildSheetTable(sheet.back, sheet.rows, plan.pagesPerSheet, plan.pageColumns, imageDataMap));

    if (sheetIdx < plan.sheets.length - 1) {
      children.push(makeExactPageBreak());
    }
  });

  const doc = new Document({
    title: 'CJ PRINTFLOW — Print-Ready A4 Document',
    description: `Micro Layout (${plan.pagesPerSheet} pages per A4 sheet, ${plan.pageColumns === 2 ? 'two columns' : 'one column'}, duplex)`,
    creator: 'CJ PRINTFLOW',
    sections: [
      {
        properties: {
          page: {
            size: {
              width: A4_WIDTH_TWIPS,
              height: A4_HEIGHT_TWIPS,
            },
            margin: {
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              header: 0,
              footer: 0,
              gutter: 0,
            },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBlob(doc);
}
