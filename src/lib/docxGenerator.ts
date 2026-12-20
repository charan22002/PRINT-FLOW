import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeightRule,
  LineRuleType,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
} from 'docx';
import type {
  BlockKind,
  DocumentPlan,
  ImposedSlot,
  InlineSpan,
  PageColumns,
  PageLine,
  PagesPerSheet,
} from './types';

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
      prev.fontSizePt === span.fontSizePt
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
      target.push(nextSpan);
    }
  }
}

function groupLinesIntoEditableBlocks(lines: PageLine[]): GroupedBlock[] {
  const grouped: GroupedBlock[] = [];

  for (const line of lines) {
    const baseSize = line.baseFontSizePt ?? line.fontSizePt;

    if (line.kind === 'divider') {
      grouped.push({
        kind: 'divider',
        runs: [{ text: '* * *', bold: false, italic: false, underline: false }],
        fontSizePt: baseSize,
      });
      continue;
    }

    const prev = grouped[grouped.length - 1];
    if (!line.startsBlock && prev && prev.kind === line.kind) {
      appendRuns(prev.runs, line.runs, true);
    } else {
      grouped.push({
        kind: line.kind,
        runs: line.runs.map((r) => ({ ...r })),
        fontSizePt: baseSize,
      });
    }
  }

  return grouped;
}

function blocksToParagraphs(blocks: GroupedBlock[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];

  blocks.forEach((block, idx) => {
    const baseHalfPoints = Math.round(block.fontSizePt * 2);
    const isFirst = idx === 0;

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
              font: 'Helvetica',
              size: baseHalfPoints,
              color: '7A726D',
            }),
          ],
        })
      );
      return;
    }

    const maxSpanSizePt = Math.max(
      block.fontSizePt,
      ...block.runs.map((span) => span.fontSizePt ?? block.fontSizePt)
    );
    const hasOversizedSpan = maxSpanSizePt > block.fontSizePt + 0.01;
    const lineRule = hasOversizedSpan ? LineRuleType.AT_LEAST : LineRuleType.EXACT;

    const textRuns = block.runs.map(
      (span) =>
        new TextRun({
          text: span.text,
          font: 'Helvetica',
          size: Math.round((span.fontSizePt ?? block.fontSizePt) * 2),
          bold: span.bold,
          italics: span.italic,
          underline: span.underline ? { type: UnderlineType.SINGLE } : undefined,
          color: span.bold ? '14100D' : '1C1714',
        })
    );

    // Match imposition.ts line heights and spacing (1 pt = 20 twips); use AT_LEAST for tall spans
    if (block.kind === 'heading1') {
      paragraphs.push(
        new Paragraph({
          spacing: {
            before: isFirst ? 0 : Math.round(block.fontSizePt * 13),
            after: Math.round(block.fontSizePt * 6),
            line: Math.round(maxSpanSizePt * 1.24 * 20),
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
          spacing: {
            before: isFirst ? 0 : Math.round(block.fontSizePt * 11),
            after: Math.round(block.fontSizePt * 5),
            line: Math.round(maxSpanSizePt * 1.26 * 20),
            lineRule,
          },
          children: textRuns,
        })
      );
      return;
    }

    paragraphs.push(
      new Paragraph({
        spacing: {
          before: 0,
          after: Math.round(block.fontSizePt * 0.44 * 20),
          line: Math.round(maxSpanSizePt * 1.38 * 20),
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
        font: 'Helvetica',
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
  pageColumns: PageColumns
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
    const leftParas = blocksToParagraphs(groupLinesIntoEditableBlocks(leftLines));
    const rightParas = blocksToParagraphs(groupLinesIntoEditableBlocks(rightLines));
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
    bodyChildren = blocksToParagraphs(groupLinesIntoEditableBlocks(slot.page.lines));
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
  pageColumns: PageColumns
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
          buildQuadrantCell(leftSlot, r === 0, r === rows - 1, true, pagesPerSheet, pageColumns),
          buildQuadrantCell(rightSlot, r === 0, r === rows - 1, false, pagesPerSheet, pageColumns),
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
      new TextRun({ text: '', font: 'Helvetica', size: 2 }),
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

  if (isNormal) {
    const children: Paragraph[] = [];
    plan.contentPages.forEach((logicalPage, idx) => {
      const paras = blocksToParagraphs(groupLinesIntoEditableBlocks(logicalPage.lines));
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
                      font: 'Helvetica',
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
    children.push(buildSheetTable(sheet.front, sheet.rows, plan.pagesPerSheet, plan.pageColumns));
    children.push(makeExactPageBreak());
    children.push(buildSheetTable(sheet.back, sheet.rows, plan.pagesPerSheet, plan.pageColumns));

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
