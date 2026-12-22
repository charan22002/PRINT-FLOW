import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeightRule,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  PageOrientation,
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
import { DOCX_MIME_TYPE } from './pdfGenerator';
import {
  A4_LONG_TWIPS,
  A4_SHORT_TWIPS,
  buildMicroPhysicalSides,
  buildNormalPhysicalPages,
  derivePhysicalGridSpec,
  type PhysicalGridSpec,
} from './physicalLayout';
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

const ZERO_TABLE_MARGINS = { top: 0, bottom: 0, left: 0, right: 0 } as const;
const ZERO_TABLE_INDENT = { size: 0, type: WidthType.DXA } as const;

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
  sourceBlockIndex?: number;
  yFromTopPt: number;
  yBottomPt: number;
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

function buildMicroSpacerParagraph(gapPt = 1): Paragraph {
  const totalTwips = Math.max(20, Math.round(gapPt * 20));
  return new Paragraph({
    spacing: {
      before: 0,
      after: Math.max(0, totalTwips - 20),
      line: 20,
      lineRule: LineRuleType.EXACT,
    },
    children: [
      new TextRun({
        text: '',
        font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
        size: 2,
      }),
    ],
  });
}

function ensureEndsWithParagraph(children: Array<Paragraph | Table>): Array<Paragraph | Table> {
  if (children.length === 0) {
    return [buildMicroSpacerParagraph(1)];
  }
  const last = children[children.length - 1];
  if (last instanceof Table) {
    // Prevent docx/Word from injecting a full-height default paragraph after nested tables
    return [...children, buildMicroSpacerParagraph(1)];
  }
  return children;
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
    const lineBottom = line.yFromTopPt + line.lineHeightPt;

    if (line.isBoxAnchor && line.boxData) {
      grouped.push({
        kind: line.boxData.kind,
        runs: [],
        fontSizePt: baseSize,
        direction: 'ltr',
        sourceBlockIndex: line.sourceBlockIndex,
        yFromTopPt: line.yFromTopPt,
        yBottomPt: line.boxRect ? line.boxRect.yPt + line.boxRect.heightPt : lineBottom,
        boxData: line.boxData,
      });
      continue;
    }

    if (line.kind === 'box' || line.kind === 'table') {
      continue;
    }

    if (line.kind === 'image' && line.image) {
      const imgH = line.imageHeightPt ?? line.lineHeightPt;
      grouped.push({
        kind: 'image',
        runs: [],
        fontSizePt: baseSize,
        direction: 'ltr',
        align: line.align ?? line.image.align,
        sourceBlockIndex: line.sourceBlockIndex,
        yFromTopPt: line.yFromTopPt,
        yBottomPt: line.yFromTopPt + imgH,
        image: line.image,
        imageWidthPt: line.imageWidthPt,
        imageHeightPt: imgH,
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
        sourceBlockIndex: line.sourceBlockIndex,
        yFromTopPt: line.yFromTopPt,
        yBottomPt: lineBottom,
      });
      continue;
    }

    const prev = grouped[grouped.length - 1];
    const lineDir = line.direction ?? 'ltr';
    const canMergeWithPrev =
      !line.startsBlock &&
      prev &&
      prev.kind === line.kind &&
      prev.direction === lineDir &&
      prev.align === line.align &&
      prev.listMarker === line.listMarker &&
      prev.sourceBlockIndex === line.sourceBlockIndex;

    if (canMergeWithPrev && prev) {
      const prevText = prev.runs[prev.runs.length - 1]?.text ?? '';
      const nextText = line.runs[0]?.text ?? '';
      const prevCp = prevText.length > 0 ? (Array.from(prevText).pop()?.codePointAt(0) ?? 0) : 0;
      const nextCp = nextText.length > 0 ? (nextText.codePointAt(0) ?? 0) : 0;
      const shouldAddSpace = !(isCjkCodePoint(prevCp) && isCjkCodePoint(nextCp));
      appendRuns(prev.runs, line.runs, shouldAddSpace);
      prev.yBottomPt = Math.max(prev.yBottomPt, lineBottom);
    } else {
      grouped.push({
        kind: line.kind,
        runs: line.runs.map((r) => ({ ...r })),
        fontSizePt: baseSize,
        direction: lineDir,
        align: line.align,
        sourceBlockIndex: line.sourceBlockIndex,
        yFromTopPt: line.yFromTopPt,
        yBottomPt: lineBottom,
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
          spacing: { before: 20, after: 20, line: Math.round(baseFontSizePt * 1.2 * 20), lineRule: LineRuleType.AT_LEAST },
          children: [
            new TextRun({
              text: '* * *',
              font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
              size: Math.round(baseFontSizePt * 2),
              color: '7A726D',
            }),
          ],
        })
      );
      continue;
    }
    const isH1 = blk.kind === 'heading1';
    const isH2 = blk.kind === 'heading2';
    const isList = blk.kind === 'listItem';
    const textForDir = isList && blk.listMarker ? `${blk.listMarker} ${blk.text}` : blk.text;
    const isRtl = detectBaseDirection(textForDir) === 'rtl';
    const blkSize = isH1 ? baseFontSizePt * 1.2 : isH2 ? baseFontSizePt * 1.1 : baseFontSizePt;
    const rawRuns = parseInlineFormatting(blk.text, defaultBold || isH1 || isH2);
    const runs =
      isList && blk.listMarker
        ? [{ text: `${blk.listMarker} `, bold: false, italic: false, underline: false }, ...rawRuns]
        : rawRuns;
    const maxSpanSizePt = Math.max(
      blkSize,
      ...runs.map((span) => span.fontSizePt ?? blkSize)
    );
    const hasTall = needsTallLineHeightForText(runs.map((r) => r.text).join(''));
    const lineMult = blk.lineHeightMult ?? (hasTall ? 1.34 : 1.16);
    // CRITICAL OOXML unit rule: AUTO uses 240ths of a line; AT_LEAST/EXACT use twips (1 pt = 20 twips)
    const lineRule = hasTall ? LineRuleType.AT_LEAST : LineRuleType.AUTO;
    const lineValue = hasTall
      ? Math.round(maxSpanSizePt * lineMult * 20)
      : Math.round(lineMult * 240);

    out.push(
      new Paragraph({
        bidirectional: isRtl,
        alignment: resolveDocxAlignment(blk.align ?? defaultAlign, isRtl),
        indent: isList
          ? {
              left: Math.round(((blk.listIndentLevel ?? 0) + 1) * 140),
              hanging: 110,
            }
          : undefined,
        spacing: {
          before: i === 0 ? 0 : Math.round((blk.spaceBeforePt ?? (isH1 ? 2 : isH2 ? 1.5 : 0)) * 20),
          after:
            i === blocks.length - 1
              ? 0
              : Math.round((blk.spaceAfterPt ?? (isList ? baseFontSizePt * 0.1 : baseFontSizePt * 0.18)) * 20),
          line: lineValue,
          lineRule,
        },
        children: buildDocxTextRuns(runs, blkSize, isRtl),
      })
    );
  }
  return out.length > 0 ? out : [new Paragraph({ spacing: { before: 0, after: 0 }, children: [] })];
}

function buildRichBoxTable(
  box: RichBoxData,
  baseFontSizePt: number,
  imageDataMap: Map<string, PreparedDocxImage>,
  availWidthTwips: number
): Table {
  const bStyle = box.style;
  const fillHex = toDocxHex(bStyle.bgColor, 'FAF4EF');
  const padX = Math.round((bStyle.paddingXPt ?? 5.5) * 20);
  const padY = Math.round((bStyle.paddingYPt ?? 3.5) * 20);
  const borders = buildDocxBoxBorders(bStyle);
  const iconPrepared = box.iconImageId ? imageDataMap.get(box.iconImageId) : undefined;
  const bodyParas = canonicalToDocxParagraphs(box.content || '', baseFontSizePt);
  const safeWidth = Math.max(800, Math.round(availWidthTwips));

  if (iconPrepared) {
    const iconColTwips = Math.min(540, Math.round(safeWidth * 0.25));
    const textColTwips = Math.max(400, safeWidth - iconColTwips);
    const iconPx = 22;
    return new Table({
      width: { size: safeWidth, type: WidthType.DXA },
      columnWidths: [iconColTwips, textColTwips],
      margins: ZERO_TABLE_MARGINS,
      indent: ZERO_TABLE_INDENT,
      layout: TableLayoutType.FIXED,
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
              margins: { top: padY, bottom: padY, left: padX, right: 60 },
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
              width: { size: textColTwips, type: WidthType.DXA },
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
    width: { size: safeWidth, type: WidthType.DXA },
    columnWidths: [safeWidth],
    margins: ZERO_TABLE_MARGINS,
    indent: ZERO_TABLE_INDENT,
    layout: TableLayoutType.FIXED,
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
            width: { size: safeWidth, type: WidthType.DXA },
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
  baseFontSizePt: number,
  availWidthTwips: number
): Table {
  const rows = box.rows ?? [];
  const safeWidth = Math.max(800, Math.round(availWidthTwips));
  const colCount = Math.max(
    1,
    ...rows.map((r) => r.cells.reduce((sum, c) => sum + Math.max(1, c.colSpan ?? 1), 0))
  );
  const baseColWidth = Math.floor(safeWidth / colCount);
  const columnWidths: number[] = Array.from({ length: colCount }, (_, idx) =>
    idx === colCount - 1 ? safeWidth - baseColWidth * (colCount - 1) : baseColWidth
  );

  const tblBorders = buildDocxBoxBorders({
    borderColor: box.style.borderColor ?? '#CFC6BE',
    borderWidthPt: box.style.borderWidthPt ?? 0.6,
  });

  return new Table({
    width: { size: safeWidth, type: WidthType.DXA },
    columnWidths,
    margins: ZERO_TABLE_MARGINS,
    indent: ZERO_TABLE_INDENT,
    layout: TableLayoutType.FIXED,
    borders: {
      ...tblBorders,
      insideHorizontal: tblBorders.top,
      insideVertical: tblBorders.left,
    },
    rows: rows.map(
      (row) => {
        let colCursor = 0;
        return new TableRow({
          cantSplit: true,
          children: row.cells.map((cell) => {
            const span = Math.max(1, cell.colSpan ?? 1);
            let cellWidth = 0;
            for (let k = 0; k < span; k++) {
              cellWidth += columnWidths[Math.min(colCount - 1, colCursor + k)] ?? baseColWidth;
            }
            colCursor += span;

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
            const px = Math.round((cStyle.paddingXPt ?? box.style.paddingXPt ?? 3.5) * 20);
            const py = Math.round((cStyle.paddingYPt ?? box.style.paddingYPt ?? 2.5) * 20);

            return new TableCell({
              width: { size: cellWidth, type: WidthType.DXA },
              columnSpan: span > 1 ? span : undefined,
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
        });
      }
    ),
  });
}

function buildTextBlockParagraph(
  block: GroupedBlock,
  isFirst: boolean,
  pageBreakBefore = false
): Paragraph {
  const baseHalfPoints = Math.round(block.fontSizePt * 2);

  if (block.kind === 'divider') {
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      pageBreakBefore: pageBreakBefore || undefined,
      spacing: {
        before: isFirst ? 0 : Math.round(block.fontSizePt * 4),
        after: Math.round(block.fontSizePt * 4),
        line: Math.round(block.fontSizePt * 15),
        lineRule: LineRuleType.AT_LEAST,
      },
      children: [
        new TextRun({
          text: '* * *',
          font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
          size: baseHalfPoints,
          color: '7A726D',
        }),
      ],
    });
  }

  const blockText = block.runs.map((r) => r.text).join('');
  const hasTallScript = needsTallLineHeightForText(blockText);
  const isRtl = block.direction === 'rtl';
  const maxSpanSizePt = Math.max(
    block.fontSizePt,
    ...block.runs.map((span) => span.fontSizePt ?? block.fontSizePt)
  );
  // Always use AT_LEAST so Telugu, Devanagari, Arabic, bold, headings, and custom fonts never clip in Word/LibreOffice
  const lineRule = LineRuleType.AT_LEAST;

  const textRuns = buildDocxTextRuns(block.runs, block.fontSizePt, isRtl);
  const alignment = resolveDocxAlignment(block.align, isRtl);

  if (block.kind === 'heading1') {
    return new Paragraph({
      bidirectional: isRtl,
      alignment,
      pageBreakBefore: pageBreakBefore || undefined,
      spacing: {
        before: isFirst ? 0 : Math.round(block.fontSizePt * 6.7),
        after: Math.round(block.fontSizePt * 3),
        line: Math.round(maxSpanSizePt * (hasTallScript ? 1.28 : 1.14) * 20),
        lineRule,
      },
      children: textRuns,
    });
  }

  if (block.kind === 'heading2') {
    return new Paragraph({
      bidirectional: isRtl,
      alignment,
      pageBreakBefore: pageBreakBefore || undefined,
      spacing: {
        before: isFirst ? 0 : Math.round(block.fontSizePt * 5.8),
        after: Math.round(block.fontSizePt * 2.5),
        line: Math.round(maxSpanSizePt * (hasTallScript ? 1.28 : 1.15) * 20),
        lineRule,
      },
      children: textRuns,
    });
  }

  const isList = block.kind === 'listItem';
  const lineMult = block.lineHeightMult ?? (hasTallScript ? 1.34 : 1.16);
  const beforeTwips =
    block.spaceBeforePt !== undefined ? Math.round(block.spaceBeforePt * 20) : 0;
  const afterTwips =
    block.spaceAfterPt !== undefined
      ? Math.round(block.spaceAfterPt * 20)
      : Math.round(block.fontSizePt * (isList ? 0.1 : 0.24) * 20);

  return new Paragraph({
    bidirectional: isRtl,
    alignment,
    pageBreakBefore: pageBreakBefore || undefined,
    indent: isList
      ? {
          left: Math.round(((block.listIndentLevel ?? 0) + 1) * 160),
          hanging: 115,
        }
      : undefined,
    spacing: {
      before: isFirst ? 0 : beforeTwips,
      after: afterTwips,
      line: Math.round(maxSpanSizePt * lineMult * 20),
      lineRule,
    },
    children: textRuns,
  });
}

function blocksToParagraphs(
  blocks: GroupedBlock[],
  imageDataMap: Map<string, PreparedDocxImage>,
  availWidthTwips: number
): Array<Paragraph | Table> {
  const paragraphs: Array<Paragraph | Table> = [];
  const ptToPx = 96 / 72; // OOXML ImageRun transformation uses CSS pixels (96 DPI)
  const safeWidth = Math.max(800, Math.round(availWidthTwips));

  let idx = 0;
  while (idx < blocks.length) {
    const block = blocks[idx];
    const isFirst = idx === 0;

    if (block.kind === 'box' && block.boxData) {
      paragraphs.push(buildRichBoxTable(block.boxData, block.fontSizePt, imageDataMap, safeWidth));
      const gapPt = block.boxData.style.spaceAfterPt ?? 2.5;
      if (gapPt > 0.2 && idx < blocks.length - 1) {
        paragraphs.push(buildMicroSpacerParagraph(gapPt));
      }
      idx++;
      continue;
    }

    if (block.kind === 'table' && block.boxData) {
      paragraphs.push(buildRichDataTable(block.boxData, block.fontSizePt, safeWidth));
      const gapPt = block.boxData.style.spaceAfterPt ?? 2.5;
      if (gapPt > 0.2 && idx < blocks.length - 1) {
        paragraphs.push(buildMicroSpacerParagraph(gapPt));
      }
      idx++;
      continue;
    }

    if (block.kind === 'image' && block.image) {
      const prepared = imageDataMap.get(block.image.id);
      if (!prepared) {
        idx++;
        continue;
      }
      const imgWPt = block.imageWidthPt ?? 120;
      const imgHPt = block.imageHeightPt ?? 90;
      const wPx = Math.max(12, Math.round(imgWPt * ptToPx));
      const hPx = Math.max(12, Math.round(imgHPt * ptToPx));
      const wrapMode = block.image.wrap ?? 'block';

      // Preserve side-by-side floated image text wrapping using a borderless fixed-DXA 2-column table
      if (wrapMode === 'left' || wrapMode === 'right') {
        const wrappedBlocks: GroupedBlock[] = [];
        let lookahead = idx + 1;
        while (lookahead < blocks.length) {
          const candidate = blocks[lookahead];
          const isTextKind =
            candidate.kind === 'paragraph' ||
            candidate.kind === 'heading1' ||
            candidate.kind === 'heading2' ||
            candidate.kind === 'listItem' ||
            candidate.kind === 'divider';
          if (!isTextKind) break;
          if (candidate.yFromTopPt < block.yBottomPt - 0.5) {
            wrappedBlocks.push(candidate);
            lookahead++;
          } else {
            break;
          }
        }

        if (wrappedBlocks.length > 0) {
          const gapTwips = 100; // 5 pt gap matched to imposition.ts
          const imgColTwips = Math.min(
            Math.round(safeWidth * 0.65),
            Math.max(400, Math.round(imgWPt * 20) + gapTwips)
          );
          const textColTwips = Math.max(400, safeWidth - imgColTwips);

          const imgCell = new TableCell({
            width: { size: imgColTwips, type: WidthType.DXA },
            verticalAlign: VerticalAlign.TOP,
            margins: {
              top: 0,
              bottom: 30,
              left: wrapMode === 'right' ? gapTwips : 0,
              right: wrapMode === 'left' ? gapTwips : 0,
            },
            borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
            children: [
              new Paragraph({
                alignment: wrapMode === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT,
                spacing: { before: 0, after: 0 },
                children: [
                  new ImageRun({
                    type: prepared.format,
                    data: prepared.bytes,
                    transformation: { width: wPx, height: hPx },
                  }),
                ],
              }),
            ],
          });

          const textCell = new TableCell({
            width: { size: textColTwips, type: WidthType.DXA },
            verticalAlign: VerticalAlign.TOP,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
            borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER },
            children: wrappedBlocks.map((wb, wIdx) => buildTextBlockParagraph(wb, wIdx === 0)),
          });

          paragraphs.push(
            new Table({
              width: { size: safeWidth, type: WidthType.DXA },
              columnWidths: wrapMode === 'left' ? [imgColTwips, textColTwips] : [textColTwips, imgColTwips],
              margins: ZERO_TABLE_MARGINS,
              indent: ZERO_TABLE_INDENT,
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
                  cantSplit: true,
                  children: wrapMode === 'left' ? [imgCell, textCell] : [textCell, imgCell],
                }),
              ],
            })
          );
          if (lookahead < blocks.length) {
            paragraphs.push(buildMicroSpacerParagraph(2));
          }
          idx = lookahead;
          continue;
        }
      }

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
            before: isFirst ? 0 : 40,
            after: 40,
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
      idx++;
      continue;
    }

    paragraphs.push(buildTextBlockParagraph(block, isFirst));
    idx++;
  }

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
      before: pagesPerSheet === 6 ? 20 : 28,
      after: 0,
      line: pagesPerSheet === 6 ? 140 : 155,
      lineRule: LineRuleType.EXACT,
    },
    children: [
      new TextRun({
        text: String(pageNumber),
        font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
        size: pagesPerSheet === 6 ? 13 : 14,
        color: '736B66',
      }),
    ],
  });
}

/**
 * Builds a single mini-page cell inside a true cols×rows fixed table (6 cells for 6-up, 4 for 4-up).
 * Keeps all Word text, formatting, images, boxes, tables, and page numbers directly inside the cell
 * with zero nested wrapper tables and zero page breaks inside cells.
 */
function buildMiniPageCell(
  slot: ImposedSlot,
  rowIdx: number,
  colIdx: number,
  rows: number,
  cols: number,
  cellWidthTwips: number,
  gridSpec: PhysicalGridSpec,
  pagesPerSheet: PagesPerSheet,
  pageColumns: PageColumns,
  imageDataMap: Map<string, PreparedDocxImage>
): TableCell {
  const borders = {
    top: rowIdx === 0 ? NO_BORDER : CUT_BORDER,
    bottom: rowIdx === rows - 1 ? NO_BORDER : CUT_BORDER,
    left: colIdx === 0 ? NO_BORDER : CUT_BORDER,
    right: colIdx === cols - 1 ? NO_BORDER : CUT_BORDER,
  };

  const padH = gridSpec.cellPadXTwips;
  const padTop = gridSpec.cellPadTopTwips;
  const padBottom = gridSpec.cellPadBottomTwips;
  const innerWidth = cellWidthTwips - padH * 2;

  if (slot.page.isBlank) {
    return new TableCell({
      width: { size: cellWidthTwips, type: WidthType.DXA },
      verticalAlign: VerticalAlign.TOP,
      margins: { top: padTop, bottom: padBottom, left: padH, right: padH },
      borders,
      children: [buildMicroSpacerParagraph(1)],
    });
  }

  let bodyChildren: Array<Paragraph | Table>;

  if (pageColumns === 2) {
    const leftLines = slot.page.lines.filter((l) => l.columnIndex === 0);
    const rightLines = slot.page.lines.filter((l) => l.columnIndex === 1);
    const halfInner = Math.floor(innerWidth / 2);
    const rightHalfInner = innerWidth - halfInner;
    const colPadTwips = gridSpec.columnGutterHalfTwips;
    const leftParas = ensureEndsWithParagraph(
      blocksToParagraphs(
        groupLinesIntoEditableBlocks(leftLines),
        imageDataMap,
        halfInner - colPadTwips
      )
    );
    const rightParas = ensureEndsWithParagraph(
      blocksToParagraphs(
        groupLinesIntoEditableBlocks(rightLines),
        imageDataMap,
        rightHalfInner - colPadTwips
      )
    );
    const hasRightContent = rightLines.length > 0;

    bodyChildren = [
      new Table({
        width: { size: innerWidth, type: WidthType.DXA },
        columnWidths: [halfInner, rightHalfInner],
        margins: ZERO_TABLE_MARGINS,
        indent: ZERO_TABLE_INDENT,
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
            cantSplit: true,
            children: [
              new TableCell({
                width: { size: halfInner, type: WidthType.DXA },
                verticalAlign: VerticalAlign.TOP,
                margins: { top: 0, bottom: 0, left: 0, right: colPadTwips },
                borders: {
                  top: NO_BORDER,
                  bottom: NO_BORDER,
                  left: NO_BORDER,
                  right: hasRightContent ? COL_DIVIDER : NO_BORDER,
                },
                children: leftParas,
              }),
              new TableCell({
                width: { size: rightHalfInner, type: WidthType.DXA },
                verticalAlign: VerticalAlign.TOP,
                margins: { top: 0, bottom: 0, left: colPadTwips, right: 0 },
                borders: {
                  top: NO_BORDER,
                  bottom: NO_BORDER,
                  left: NO_BORDER,
                  right: NO_BORDER,
                },
                children: rightParas,
              }),
            ],
          }),
        ],
      }),
    ];
  } else {
    bodyChildren = blocksToParagraphs(
      groupLinesIntoEditableBlocks(slot.page.lines),
      imageDataMap,
      innerWidth
    );
  }

  // Ending every cell directly with its page-number footer paragraph both pins the number below
  // the content AND satisfies ECMA-376 (last child of <w:tc> must be <w:p>) with zero blank paragraphs.
  const cellChildren: Array<Paragraph | Table> = [
    ...bodyChildren,
    buildPageNumberFooterParagraph(slot.pageNumber, pagesPerSheet),
  ];

  return new TableCell({
    width: { size: cellWidthTwips, type: WidthType.DXA },
    verticalAlign: VerticalAlign.TOP,
    margins: {
      top: padTop,
      bottom: padBottom,
      left: padH,
      right: padH,
    },
    borders,
    children: cellChildren,
  });
}

/**
 * Builds EXACTLY one cols×rows fixed-layout Word table for a single physical sheet side:
 * - 6-up: 3 columns × 2 rows = 6 cells (16270 × 11100 twips inside 287 × 200 mm printable area)
 * - 4-up: 2 columns × 2 rows = 4 cells (16270 × 11100 twips inside 287 × 200 mm printable area)
 * Reserves 238 twips (~11.9 pt) clearance below the table so Word never creates a blank page.
 */
function buildSheetTable(
  slots: ImposedSlot[],
  cols: 2 | 3,
  rows: 2 | 3,
  gridSpec: PhysicalGridSpec,
  pagesPerSheet: PagesPerSheet,
  pageColumns: PageColumns,
  imageDataMap: Map<string, PreparedDocxImage>
): Table {
  const columnWidths = gridSpec.columnWidthsTwips;
  const rowHeightTwips = gridSpec.rowHeightTwips;
  const tableRows: TableRow[] = [];

  for (let r = 0; r < rows; r++) {
    const rowCells: TableCell[] = [];
    for (let c = 0; c < cols; c++) {
      const slot = slots[r * cols + c];
      const cellWidth = columnWidths[c] ?? columnWidths[0];
      rowCells.push(
        buildMiniPageCell(
          slot,
          r,
          c,
          rows,
          cols,
          cellWidth,
          gridSpec,
          pagesPerSheet,
          pageColumns,
          imageDataMap
        )
      );
    }

    tableRows.push(
      new TableRow({
        height: { value: rowHeightTwips, rule: HeightRule.EXACT },
        cantSplit: true,
        children: rowCells,
      })
    );
  }

  return new Table({
    width: { size: gridSpec.printableWidthTwips, type: WidthType.DXA },
    columnWidths,
    margins: ZERO_TABLE_MARGINS,
    indent: ZERO_TABLE_INDENT,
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

/**
 * Central physical-page boundary separator using `pageBreakBefore` + `keepNext` instead of `<w:br w:type="page"/>`.
 * In ECMA-376 / Microsoft Word, `pageBreakBefore` collapses cleanly at the top of a page, preventing
 * alternating blank pages even across varying printer drivers and DPI rounding.
 */
function buildPhysicalPageBreakParagraph(): Paragraph {
  return new Paragraph({
    pageBreakBefore: true,
    keepNext: true,
    spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT },
    children: [
      new TextRun({
        text: '',
        font: { ascii: 'Noto Sans', hAnsi: 'Noto Sans', cs: 'Noto Sans', eastAsia: 'Noto Sans' },
        size: 2,
      }),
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

  const docDefaultStyles = {
    default: {
      document: {
        run: {
          font: {
            ascii: 'Noto Sans',
            hAnsi: 'Noto Sans',
            cs: 'Noto Sans',
            eastAsia: 'Noto Sans',
          },
          size: Math.round(plan.fontSizePt * 2),
          color: '1C1714',
        },
        paragraph: {
          spacing: {
            before: 0,
            after: 0,
            line: 240,
            lineRule: LineRuleType.AUTO,
          },
        },
      },
    },
  };

  // Single source of truth for physical dimensions, margins, orientation, and grid
  const gridSpec = derivePhysicalGridSpec(plan.geometry);

  if (isNormal) {
    const physicalPages = buildNormalPhysicalPages(plan);
    const children: Array<Paragraph | Table> = [];

    for (const pPage of physicalPages) {
      const grouped = groupLinesIntoEditableBlocks(pPage.logicalPage.lines);
      const paras = blocksToParagraphs(grouped, imageDataMap, gridSpec.printableWidthTwips);

      if (pPage.needsBreakBefore) {
        const firstEl = paras[0];
        if (firstEl instanceof Paragraph) {
          // Rebuild first paragraph directly with pageBreakBefore (zero extra blank break paragraphs)
          const firstBlock = grouped[0];
          if (firstBlock && firstBlock.kind !== 'box' && firstBlock.kind !== 'table' && firstBlock.kind !== 'image') {
            paras[0] = buildTextBlockParagraph(firstBlock, true, true);
          } else {
            children.push(buildPhysicalPageBreakParagraph());
          }
        } else {
          children.push(buildPhysicalPageBreakParagraph());
        }
      }

      children.push(...paras);
    }

    const doc = new Document({
      title: 'CJ PRINTFLOW — A4 Document',
      description: 'Normal A4 Portrait Document (1 page per sheet)',
      creator: 'CJ PRINTFLOW',
      styles: docDefaultStyles,
      sections: [
        {
          properties: {
            page: {
              size: {
                width: gridSpec.paperWidthTwips,
                height: gridSpec.paperHeightTwips,
                orientation: PageOrientation.PORTRAIT,
                code: gridSpec.paperCode,
              },
              margin: {
                top: gridSpec.marginTopTwips,
                right: gridSpec.marginRightTwips,
                bottom: gridSpec.marginBottomTwips,
                left: gridSpec.marginLeftTwips,
                header: 0,
                footer: gridSpec.footerMarginTwips,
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
                  spacing: { before: 40, after: 0, line: 200, lineRule: LineRuleType.AT_LEAST },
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

    const normalBlob = await Packer.toBlob(doc);
    if (!normalBlob || normalBlob.size === 0) {
      throw new Error('Generated Word document was empty. Please try again.');
    }
    return normalBlob.type === DOCX_MIME_TYPE
      ? normalBlob
      : new Blob([normalBlob], { type: DOCX_MIME_TYPE });
  }

  // Central physical-page boundary manager:
  // - Single section for the entire A4 Landscape document (ZERO unnecessary section breaks)
  // - Exactly ONE cols×rows fixed table per physical side (6 cells for 6-up, 4 cells for 4-up)
  // - Exactly ONE 1 pt pageBreakBefore+keepNext separator between consecutive sides (ZERO <w:br w:type="page"/>)
  const physicalSides = buildMicroPhysicalSides(plan);
  const children: Array<Table | Paragraph> = [];

  for (const side of physicalSides) {
    if (side.needsBreakBefore) {
      children.push(buildPhysicalPageBreakParagraph());
    }
    children.push(
      buildSheetTable(
        side.slots,
        side.cols,
        side.rows,
        gridSpec,
        plan.pagesPerSheet,
        plan.pageColumns,
        imageDataMap
      )
    );
  }

  const gridDesc = plan.pagesPerSheet === 6 ? '3×2' : '2×2';
  const doc = new Document({
    title: 'CJ PRINTFLOW — Print-Ready A4 Document',
    description: `Micro Layout (${plan.pagesPerSheet} pages per A4 Landscape sheet, ${gridDesc}, ${plan.pageColumns === 2 ? 'two columns' : 'one column'}, duplex)`,
    creator: 'CJ PRINTFLOW',
    styles: docDefaultStyles,
    sections: [
      {
        properties: {
          page: {
            size: {
              // docx automatically swaps w:w and w:h for LANDSCAPE -> <w:pgSz w:w="16838" w:h="11906" w:orient="landscape" w:code="9"/>
              width: A4_SHORT_TWIPS,
              height: A4_LONG_TWIPS,
              orientation: PageOrientation.LANDSCAPE,
              code: gridSpec.paperCode,
            },
            margin: {
              top: gridSpec.marginTopTwips,
              right: gridSpec.marginRightTwips,
              bottom: gridSpec.marginBottomTwips,
              left: gridSpec.marginLeftTwips,
              header: 0,
              footer: 0,
              gutter: 0,
            },
          },
          grid: { linePitch: 240 },
        },
        children,
      },
    ],
  });

  const microBlob = await Packer.toBlob(doc);
  if (!microBlob || microBlob.size === 0) {
    throw new Error('Generated Word document was empty. Please try again.');
  }
  return microBlob.type === DOCX_MIME_TYPE
    ? microBlob
    : new Blob([microBlob], { type: DOCX_MIME_TYPE });
}
