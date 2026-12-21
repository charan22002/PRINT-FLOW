import {
  getColumnWidthPt,
  getPageGeometry,
  type BlockKind,
  type DocumentMode,
  type DocumentPlan,
  type DuplexSheet,
  type ImposedSlot,
  type InlineSpan,
  type LogicalPage,
  type PageColumns,
  type PageLine,
  type PagesPerSheet,
  type ParsedBlock,
  type SequenceValidationResult,
  type ValidationReport,
} from './types';
import { measureTextWidthPt, sanitizeForPdf } from './textMeasure';

/**
 * Default repeating cut reading sequences per layout.
 * Consecutive pairs define each card (front / back):
 * - 4 per sheet (2×2): Front [1,2,3,4], Back [6,5,8,7], Pairs 1/6 · 2/5 · 3/8 · 4/7
 * - 6 per sheet (2×3): Front [1,2,3,4,5,6], Back [8,7,10,9,12,11], Pairs 1/8 · 2/7 · 3/10 · 4/9 · 5/12 · 6/11
 */
export const DEFAULT_SEQUENCE_BY_LAYOUT: Record<PagesPerSheet, readonly number[]> = {
  4: [1, 6, 2, 5, 3, 8, 4, 7],
  6: [1, 8, 2, 7, 3, 10, 4, 9, 5, 12, 6, 11],
};

export const DEFAULT_CUT_SEQUENCE: readonly number[] = DEFAULT_SEQUENCE_BY_LAYOUT[4];

export function getDefaultSequence(pagesPerSheet: PagesPerSheet): number[] {
  return [...DEFAULT_SEQUENCE_BY_LAYOUT[pagesPerSheet]];
}

function getSlotLabel(row: number, col: 0 | 1, pagesPerSheet: PagesPerSheet): string {
  if (pagesPerSheet === 4) {
    if (row === 0 && col === 0) return 'TL';
    if (row === 0 && col === 1) return 'TR';
    if (row === 1 && col === 0) return 'BL';
    return 'BR';
  }
  return `R${row + 1}${col === 0 ? 'L' : 'R'}`;
}

/**
 * Parses inline formatting (`***bold italic***`, `**bold**`, `*italic*`, `<u>underline</u>`,
 * `<fs=N>sized text</fs>`) in any nesting order into styled spans without dropping readable text.
 */
export function parseInlineFormatting(raw: string, baseBold = false): InlineSpan[] {
  if (!raw) return [];

  const spans: InlineSpan[] = [];
  let bold = baseBold;
  let italic = false;
  let underline = false;
  const sizeStack: number[] = [];
  let buffer = '';

  const currentSize = () => (sizeStack.length > 0 ? sizeStack[sizeStack.length - 1] : undefined);

  const flush = () => {
    if (!buffer) return;
    const size = currentSize();
    const prev = spans[spans.length - 1];
    if (
      prev &&
      prev.bold === bold &&
      prev.italic === italic &&
      prev.underline === underline &&
      prev.fontSizePt === size
    ) {
      prev.text += buffer;
    } else {
      const nextSpan: InlineSpan = { text: buffer, bold, italic, underline };
      if (size !== undefined) nextSpan.fontSizePt = size;
      spans.push(nextSpan);
    }
    buffer = '';
  };

  let i = 0;
  while (i < raw.length) {
    // Check <fs=N> opening tag (e.g. <fs=18> or <fs=12.5>)
    if (raw.slice(i, i + 4).toLowerCase() === '<fs=') {
      const closeBracket = raw.indexOf('>', i + 4);
      if (closeBracket !== -1) {
        const sizeStr = raw.slice(i + 4, closeBracket).trim();
        const parsed = Number.parseFloat(sizeStr);
        if (Number.isFinite(parsed) && parsed >= 6 && parsed <= 72) {
          flush();
          sizeStack.push(parsed);
          i = closeBracket + 1;
          continue;
        }
      }
    }

    // Check </fs> closing tag
    if (raw.slice(i, i + 5).toLowerCase() === '</fs>') {
      flush();
      if (sizeStack.length > 0) sizeStack.pop();
      i += 5;
      continue;
    }

    // Check <u> and </u> tags (case-insensitive)
    if (raw.slice(i, i + 3).toLowerCase() === '<u>') {
      flush();
      underline = true;
      i += 3;
      continue;
    }
    if (raw.slice(i, i + 4).toLowerCase() === '</u>') {
      flush();
      underline = false;
      i += 4;
      continue;
    }

    // Handle *** (toggle bold + italic) when closing or matching opening exists ahead
    if (raw.startsWith('***', i)) {
      const hasClosing = raw.indexOf('***', i + 3) !== -1;
      if (hasClosing || bold !== baseBold || italic) {
        flush();
        if (bold && italic) {
          bold = baseBold;
          italic = false;
        } else {
          bold = true;
          italic = true;
        }
        i += 3;
        continue;
      }
    }

    // Handle ** (toggle bold) when closing or already inside bold
    if (raw.startsWith('**', i)) {
      const hasClosing = raw.indexOf('**', i + 2) !== -1;
      if (hasClosing || bold !== baseBold) {
        flush();
        bold = bold === baseBold ? true : baseBold;
        i += 2;
        continue;
      }
    }

    // Handle * (toggle italic) when closing or already inside italic
    if (raw[i] === '*') {
      const hasClosing = raw.indexOf('*', i + 1) !== -1;
      if (hasClosing || italic) {
        flush();
        italic = !italic;
        i += 1;
        continue;
      }
    }

    buffer += raw[i];
    i += 1;
  }

  flush();
  return spans;
}

export function stripInlineMarkers(raw: string): string {
  return parseInlineFormatting(raw, false)
    .map((s) => s.text)
    .join('');
}

/**
 * Parses pasted multi-story text into structured blocks without dropping any text.
 */
export function parseDocumentBlocks(rawText: string): {
  blocks: ParsedBlock[];
  sanitizedCharCount: number;
} {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const { text: pdfSafeText, replacedCount } = sanitizeForPdf(normalized);
  const rawLines = pdfSafeText.split('\n');

  const blocks: ParsedBlock[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    for (const line of paragraphLines) {
      const cleaned = line.replace(/\s+$/g, '');
      if (cleaned.trim().length > 0) {
        blocks.push({ kind: 'paragraph', text: cleaned });
      }
    }
    paragraphLines = [];
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();

    if (trimmed.length === 0) {
      flushParagraph();
      continue;
    }

    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      flushParagraph();
      blocks.push({ kind: 'divider', text: '' });
      continue;
    }

    if (trimmed.startsWith('## ')) {
      flushParagraph();
      blocks.push({ kind: 'heading2', text: trimmed.slice(3).trim() });
      continue;
    }

    if (trimmed.startsWith('# ')) {
      flushParagraph();
      blocks.push({ kind: 'heading1', text: trimmed.slice(2).trim() });
      continue;
    }

    paragraphLines.push(trimmed);
  }

  flushParagraph();

  return { blocks, sanitizedCharCount: replacedCount };
}

interface StyledWord {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontSizePt?: number;
  spaceBefore: boolean;
}

function tokenizeSpansToWords(spans: InlineSpan[]): StyledWord[] {
  const words: StyledWord[] = [];
  let sawSpaceSincePrevWord = false;

  for (const span of spans) {
    const parts = span.text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        sawSpaceSincePrevWord = true;
      } else {
        const w: StyledWord = {
          text: part,
          bold: span.bold,
          italic: span.italic,
          underline: span.underline,
          spaceBefore: words.length > 0 && sawSpaceSincePrevWord,
        };
        if (span.fontSizePt !== undefined) w.fontSizePt = span.fontSizePt;
        words.push(w);
        sawSpaceSincePrevWord = false;
      }
    }
  }

  return words;
}

function mergeStyledWordsToRuns(words: StyledWord[]): InlineSpan[] {
  const runs: InlineSpan[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const chunk = (i > 0 && w.spaceBefore ? ' ' : '') + w.text;
    const prev = runs[runs.length - 1];
    if (
      prev &&
      prev.bold === w.bold &&
      prev.italic === w.italic &&
      prev.underline === w.underline &&
      prev.fontSizePt === w.fontSizePt
    ) {
      prev.text += chunk;
    } else {
      const nextRun: InlineSpan = {
        text: chunk,
        bold: w.bold,
        italic: w.italic,
        underline: w.underline,
      };
      if (w.fontSizePt !== undefined) nextRun.fontSizePt = w.fontSizePt;
      runs.push(nextRun);
    }
  }
  return runs;
}

function measureStyledWordWidth(
  word: StyledWord,
  baseFontSizePt: number,
  includeSpace: boolean
): number {
  const size = word.fontSizePt ?? baseFontSizePt;
  const spaceW = includeSpace && word.spaceBefore ? measureTextWidthPt(' ', size, word.bold) : 0;
  return spaceW + measureTextWidthPt(word.text, size, word.bold);
}

function breakOversizedStyledWord(
  word: StyledWord,
  maxWidthPt: number,
  baseFontSizePt: number
): StyledWord[] {
  const size = word.fontSizePt ?? baseFontSizePt;
  const chunks: StyledWord[] = [];
  let current = '';

  for (let i = 0; i < word.text.length; i++) {
    const next = current + word.text[i];
    if (current.length > 0 && measureTextWidthPt(next, size, word.bold) > maxWidthPt) {
      const piece: StyledWord = {
        text: current,
        bold: word.bold,
        italic: word.italic,
        underline: word.underline,
        spaceBefore: chunks.length === 0 ? word.spaceBefore : false,
      };
      if (word.fontSizePt !== undefined) piece.fontSizePt = word.fontSizePt;
      chunks.push(piece);
      current = word.text[i];
    } else {
      current = next;
    }
  }
  if (current.length > 0) {
    const piece: StyledWord = {
      text: current,
      bold: word.bold,
      italic: word.italic,
      underline: word.underline,
      spaceBefore: chunks.length === 0 ? word.spaceBefore : false,
    };
    if (word.fontSizePt !== undefined) piece.fontSizePt = word.fontSizePt;
    chunks.push(piece);
  }
  return chunks;
}

/**
 * Word-level wrapper preserving inline bold, italic, underline, and per-span font sizes.
 */
export function wrapSpansToLines(
  spans: InlineSpan[],
  maxWidthPt: number,
  fontSizePt: number
): Array<{ text: string; runs: InlineSpan[] }> {
  const words = tokenizeSpansToWords(spans);
  if (words.length === 0) return [];

  const lines: Array<{ text: string; runs: InlineSpan[] }> = [];
  let currentWords: StyledWord[] = [];
  let currentWidth = 0;

  const flushLine = () => {
    if (currentWords.length === 0) return;
    const runs = mergeStyledWordsToRuns(currentWords);
    lines.push({ text: runs.map((r) => r.text).join(''), runs });
    currentWords = [];
    currentWidth = 0;
  };

  for (const word of words) {
    const includeSpace = currentWords.length > 0;
    const addW = measureStyledWordWidth(word, fontSizePt, includeSpace);

    if (currentWords.length > 0 && currentWidth + addW <= maxWidthPt) {
      currentWords.push(word);
      currentWidth += addW;
      continue;
    }

    if (currentWords.length > 0) {
      flushLine();
    }

    const effectiveSize = word.fontSizePt ?? fontSizePt;
    const soloW = measureTextWidthPt(word.text, effectiveSize, word.bold);
    if (soloW <= maxWidthPt) {
      currentWords.push({ ...word, spaceBefore: false });
      currentWidth = soloW;
    } else {
      const broken = breakOversizedStyledWord(word, maxWidthPt, fontSizePt);
      for (let i = 0; i < broken.length - 1; i++) {
        const piece = { ...broken[i], spaceBefore: false };
        const runs = mergeStyledWordsToRuns([piece]);
        lines.push({ text: runs.map((r) => r.text).join(''), runs });
      }
      const last = { ...broken[broken.length - 1], spaceBefore: false };
      currentWords.push(last);
      currentWidth = measureTextWidthPt(last.text, last.fontSizePt ?? fontSizePt, last.bold);
    }
  }

  flushLine();
  return lines;
}

/** Convenience plain-text wrapper exported for utilities/tests */
export function wrapTextToLines(
  text: string,
  maxWidthPt: number,
  fontSizePt: number,
  isBold: boolean
): string[] {
  return wrapSpansToLines(
    [{ text, bold: isBold, italic: false, underline: false }],
    maxWidthPt,
    fontSizePt
  ).map((l) => l.text);
}

function getBlockStyle(kind: BlockKind, baseFontSizePt: number) {
  if (kind === 'heading1') {
    const size = Number((baseFontSizePt * 1.26).toFixed(2));
    return {
      fontSizePt: size,
      lineHeightPt: Number((size * 1.24).toFixed(2)),
      spaceBeforePt: baseFontSizePt * 0.82,
      spaceAfterPt: baseFontSizePt * 0.36,
      isBold: true,
    };
  }
  if (kind === 'heading2') {
    const size = Number((baseFontSizePt * 1.12).toFixed(2));
    return {
      fontSizePt: size,
      lineHeightPt: Number((size * 1.26).toFixed(2)),
      spaceBeforePt: baseFontSizePt * 0.68,
      spaceAfterPt: baseFontSizePt * 0.28,
      isBold: true,
    };
  }
  if (kind === 'divider') {
    return {
      fontSizePt: baseFontSizePt,
      lineHeightPt: Number((baseFontSizePt * 1.0).toFixed(2)),
      spaceBeforePt: baseFontSizePt * 0.4,
      spaceAfterPt: baseFontSizePt * 0.4,
      isBold: false,
    };
  }
  return {
    fontSizePt: baseFontSizePt,
    lineHeightPt: Number((baseFontSizePt * 1.38).toFixed(2)),
    spaceBeforePt: 0,
    spaceAfterPt: baseFontSizePt * 0.44,
    isBold: false,
  };
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function baseDividerSize(fontSizePt: number): number {
  return Number((fontSizePt * 0.92).toFixed(2));
}

/**
 * Paginates structured blocks into logical pages respecting:
 * - `mode` ('normal' => full A4 single page, 'xerox' => 4-up/6-up cells)
 * - `pagesPerSheet` (4 => 2×2 geometry, 6 => 2×3 geometry)
 * - `pageColumns` (1 => full-width column, 2 => left column flows into right column in Xerox mode)
 * - Inline bold/italic/underline spans preserved cleanly in every line.
 */
export function paginateBlocks(
  blocks: ParsedBlock[],
  fontSizePt: number,
  pagesPerSheet: PagesPerSheet = 4,
  pageColumns: PageColumns = 1,
  mode: DocumentMode = 'xerox'
): LogicalPage[] {
  if (blocks.length === 0) {
    return [];
  }

  const effectiveCols: PageColumns = mode === 'normal' ? 1 : pageColumns;
  const geometry = getPageGeometry(pagesPerSheet, mode);
  const colWidthPt = getColumnWidthPt(geometry, effectiveCols);
  const maxH = geometry.contentHeightPt;

  const getColX = (colIndex: 0 | 1): number => {
    if (colIndex === 0) return geometry.padXPt;
    return geometry.padXPt + colWidthPt + geometry.columnGutterPt;
  };

  const pages: LogicalPage[] = [];
  let currentLines: PageLine[] = [];
  let currentWords = 0;
  let currentHeading: string | undefined;
  let currentCol: 0 | 1 = 0;
  let cursorY = 0;

  const pushPage = () => {
    pages.push({
      pageNumber: pages.length + 1,
      isBlank: false,
      lines: currentLines,
      wordCount: currentWords,
      headingLabel: currentHeading,
    });
    currentLines = [];
    currentWords = 0;
    currentHeading = undefined;
    currentCol = 0;
    cursorY = 0;
  };

  const advanceColumnOrPage = () => {
    if (effectiveCols === 2 && currentCol === 0) {
      currentCol = 1;
      cursorY = 0;
    } else {
      pushPage();
    }
  };

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const style = getBlockStyle(block.kind, fontSizePt);

    if (block.kind === 'divider') {
      if (cursorY > 0 && cursorY + style.spaceBeforePt + style.lineHeightPt <= maxH) {
        cursorY += style.spaceBeforePt;
        const divSize = Math.max(6.5, baseDividerSize(fontSizePt));
        currentLines.push({
          text: '* * *',
          runs: [{ text: '* * *', bold: false, italic: false, underline: false }],
          kind: 'divider',
          columnIndex: currentCol,
          xFromLeftPt: getColX(currentCol),
          columnWidthPt: colWidthPt,
          yFromTopPt: cursorY,
          fontSizePt: divSize,
          lineHeightPt: style.lineHeightPt,
          isBold: false,
          startsBlock: true,
        });
        cursorY += style.lineHeightPt + style.spaceAfterPt;
      }
      continue;
    }

    const inlineSpans = parseInlineFormatting(block.text, style.isBold);
    const wrapped = wrapSpansToLines(inlineSpans, colWidthPt, style.fontSizePt);
    if (wrapped.length === 0) continue;

    // Avoid orphaned headings at bottom of a column/page
    if (block.kind === 'heading1' || block.kind === 'heading2') {
      const headingBlockHeight = wrapped.length * style.lineHeightPt + style.spaceAfterPt;
      const minNextBodyLine = fontSizePt * 1.42;
      const extraSpaceBefore = cursorY > 0 ? style.spaceBeforePt : 0;

      if (cursorY > 0 && cursorY + extraSpaceBefore + headingBlockHeight + minNextBodyLine > maxH) {
        advanceColumnOrPage();
      }
    }

    if (cursorY > 0 && style.spaceBeforePt > 0) {
      if (cursorY + style.spaceBeforePt + style.lineHeightPt > maxH) {
        advanceColumnOrPage();
      } else {
        cursorY += style.spaceBeforePt;
      }
    }

    for (let lIdx = 0; lIdx < wrapped.length; lIdx++) {
      const wrappedLine = wrapped[lIdx];
      const lineRatio =
        block.kind === 'heading1' ? 1.24 : block.kind === 'heading2' ? 1.26 : 1.38;
      // Compute line height dynamically when any span overrides font size so big text never overlaps
      const hasExplicitSize = wrappedLine.runs.some((r) => r.fontSizePt !== undefined);
      const lineFontSizePt = hasExplicitSize
        ? Math.max(...wrappedLine.runs.map((r) => r.fontSizePt ?? style.fontSizePt))
        : style.fontSizePt;
      const effectiveLineHeightPt = hasExplicitSize
        ? Number((lineFontSizePt * lineRatio).toFixed(2))
        : style.lineHeightPt;

      if (cursorY + effectiveLineHeightPt > maxH && cursorY > 0) {
        advanceColumnOrPage();
      }

      if (lIdx === 0 && !currentHeading && (block.kind === 'heading1' || block.kind === 'heading2')) {
        currentHeading = stripInlineMarkers(block.text);
      }

      currentLines.push({
        text: wrappedLine.text,
        runs: wrappedLine.runs,
        kind: block.kind,
        columnIndex: currentCol,
        xFromLeftPt: getColX(currentCol),
        columnWidthPt: colWidthPt,
        yFromTopPt: cursorY,
        fontSizePt: lineFontSizePt,
        baseFontSizePt: style.fontSizePt,
        lineHeightPt: effectiveLineHeightPt,
        isBold: style.isBold,
        startsBlock: lIdx === 0,
      });
      currentWords += countWords(wrappedLine.text);
      cursorY += effectiveLineHeightPt;
    }

    if (cursorY + style.spaceAfterPt < maxH) {
      cursorY += style.spaceAfterPt;
    } else if (bIdx < blocks.length - 1) {
      advanceColumnOrPage();
    }
  }

  if (currentLines.length > 0) {
    pushPage();
  }

  return pages;
}

function createBlankPage(pageNumber: number, isUnusedGridSlot = false): LogicalPage {
  return {
    pageNumber,
    isBlank: true,
    isUnusedGridSlot,
    lines: [],
    wordCount: 0,
  };
}

/**
 * Validates any custom repeating cut reading sequence.
 */
export function validateSequenceTemplate(sequence: readonly number[]): SequenceValidationResult {
  const errors: string[] = [];
  const groupSize = sequence.length;

  if (groupSize < 2) {
    errors.push('Sequence must contain at least 2 pages.');
  }

  const isEvenLength = groupSize > 0 && groupSize % 2 === 0;
  if (groupSize > 0 && !isEvenLength) {
    errors.push(
      'Sequence must have an even number of pages so every front page has a paired back page.'
    );
  }

  const invalidValues = sequence.filter((n) => !Number.isInteger(n) || n < 1);
  if (invalidValues.length > 0) {
    errors.push('Every sequence position must be a whole number starting from 1.');
  }

  const counts = new Map<number, number>();
  for (const n of sequence) {
    if (Number.isInteger(n) && n >= 1) {
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }
  }

  const duplicates: number[] = [];
  for (const [num, count] of counts.entries()) {
    if (count > 1) duplicates.push(num);
  }
  duplicates.sort((a, b) => a - b);

  const missing: number[] = [];
  for (let p = 1; p <= groupSize; p++) {
    if ((counts.get(p) ?? 0) === 0) missing.push(p);
  }

  const outOfRange = [...counts.keys()].filter((n) => n > groupSize).sort((a, b) => a - b);

  if (duplicates.length > 0) {
    errors.push(`Duplicate page number${duplicates.length > 1 ? 's' : ''}: ${duplicates.join(', ')}.`);
  }
  if (missing.length > 0) {
    errors.push(`Missing page number${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`);
  }
  if (outOfRange.length > 0) {
    errors.push(
      `Page number${outOfRange.length > 1 ? 's' : ''} out of range (1–${groupSize}): ${outOfRange.join(', ')}.`
    );
  }

  return {
    isValid: errors.length === 0,
    errors,
    duplicates,
    missing,
    isEvenLength,
    groupSize,
  };
}

/**
 * Derives card front/back pairs directly from consecutive elements of a reading sequence.
 * Example: [1, 6, 2, 5, 3, 8, 4, 7] => [{front:1, back:6}, {front:2, back:5}, {front:3, back:8}, {front:4, back:7}]
 */
export function deriveCardPairsFromSequence(
  sequence: readonly number[]
): Array<{ front: number; back: number }> {
  const pairs: Array<{ front: number; back: number }> = [];
  for (let i = 0; i + 1 < sequence.length; i += 2) {
    pairs.push({ front: sequence[i], back: sequence[i + 1] });
  }
  return pairs;
}

/**
 * Arranges logical pages into A4 sheets driven SOLELY by `sequenceTemplate`.
 *
 * For default 4 Pages Per Sheet sequence [1, 6, 2, 5, 3, 8, 4, 7]:
 *   - Front Side (2×2):  1 | 2  /  3 | 4
 *   - Back Side  (2×2):  6 | 5  /  8 | 7
 *   - Card pairing:      1↔6 · 2↔5 · 3↔8 · 4↔7
 *   - Cut reading order: 1 → 6 → 2 → 5 → 3 → 8 → 4 → 7
 *
 * For default 6 Pages Per Sheet sequence [1, 8, 2, 7, 3, 10, 4, 9, 5, 12, 6, 11]:
 *   - Front Side (2×3):  1 | 2  /  3 | 4  /  5 | 6
 *   - Back Side  (2×3):  8 | 7  /  10 | 9 /  12 | 11
 *   - Card pairing:      1↔8 · 2↔7 · 3↔10 · 4↔9 · 5↔12 · 6↔11
 */
export function buildDuplexSheets(
  contentPages: LogicalPage[],
  sequenceTemplate: readonly number[] = DEFAULT_CUT_SEQUENCE,
  pagesPerSheet: PagesPerSheet = 4
): DuplexSheet[] {
  if (contentPages.length === 0) {
    return [];
  }

  const templateCheck = validateSequenceTemplate(sequenceTemplate);
  if (!templateCheck.isValid) {
    return [];
  }

  const geometry = getPageGeometry(pagesPerSheet);
  const rows: 2 | 3 = pagesPerSheet === 6 ? 3 : 2;
  const cardsPerSheet = pagesPerSheet;
  const groupSize = sequenceTemplate.length;
  const numGroups = Math.ceil(contentPages.length / groupSize);
  const totalPaddedPages = numGroups * groupSize;

  // Map each physical page position number to its sequential content index in the cut reading order.
  // Example for [1, 6, 2, 5, 3, 8, 4, 7]:
  //   Position 1 (Front TL) <- Chunk 1 (index 0)
  //   Position 6 (Back  TL) <- Chunk 2 (index 1)
  //   Position 2 (Front TR) <- Chunk 3 (index 2)
  //   Position 5 (Back  TR) <- Chunk 4 (index 3)
  //   Position 3 (Front BL) <- Chunk 5 (index 4)
  //   Position 8 (Back  BL) <- Chunk 6 (index 5)
  //   Position 4 (Front BR) <- Chunk 7 (index 6)
  //   Position 7 (Back  BR) <- Chunk 8 (index 7)
  const readingIndexByPageNumber = new Map<number, number>();
  for (let g = 0; g < numGroups; g++) {
    const b = g * groupSize;
    for (let readingIdx = 0; readingIdx < groupSize; readingIdx++) {
      readingIndexByPageNumber.set(b + sequenceTemplate[readingIdx], b + readingIdx);
    }
  }

  const getPage = (pageNum: number): LogicalPage => {
    const contentIdx = readingIndexByPageNumber.get(pageNum);
    const existing = contentIdx !== undefined ? contentPages[contentIdx] : undefined;
    if (existing) {
      // Keep original contentPages untouched while displaying the physical slot's position number
      return { ...existing, pageNumber: pageNum };
    }
    return createBlankPage(pageNum, false);
  };

  let unusedCounter = totalPaddedPages + 1;
  const sheets: DuplexSheet[] = [];

  for (let g = 0; g < numGroups; g++) {
    const b = g * groupSize;
    const groupSeq = sequenceTemplate.map((n) => b + n);
    const groupCards = deriveCardPairsFromSequence(groupSeq);

    for (let cStart = 0; cStart < groupCards.length; cStart += cardsPerSheet) {
      const sheetCards: Array<{
        front: number;
        back: number;
        position: string;
        row: number;
        col: 0 | 1;
        isUnused: boolean;
      }> = [];

      const sheetCutSequence: number[] = [];

      for (let slotIdx = 0; slotIdx < cardsPerSheet; slotIdx++) {
        const row = Math.floor(slotIdx / 2);
        const col = (slotIdx % 2) as 0 | 1;
        const position = getSlotLabel(row, col, pagesPerSheet);
        const realCard = groupCards[cStart + slotIdx];

        if (realCard) {
          sheetCards.push({
            front: realCard.front,
            back: realCard.back,
            position,
            row,
            col,
            isUnused: false,
          });
          sheetCutSequence.push(realCard.front, realCard.back);
        } else {
          const fUnused = unusedCounter++;
          const bUnused = unusedCounter++;
          sheetCards.push({
            front: fUnused,
            back: bUnused,
            position,
            row,
            col,
            isUnused: true,
          });
        }
      }

      const resolvePage = (isUnused: boolean, pageNum: number): LogicalPage =>
        isUnused ? createBlankPage(pageNum, true) : getPage(pageNum);

      const front: ImposedSlot[] = [];
      const back: ImposedSlot[] = [];

      for (let r = 0; r < rows; r++) {
        const leftCard = sheetCards[r * 2];
        const rightCard = sheetCards[r * 2 + 1];

        const leftPos = getSlotLabel(r, 0, pagesPerSheet);
        const rightPos = getSlotLabel(r, 1, pagesPerSheet);

        // Front side row: [leftCard.front | rightCard.front] => e.g. [1 | 2], [3 | 4]
        front.push({
          position: leftPos,
          row: r,
          col: 0,
          side: 'front',
          pageNumber: leftCard.front,
          page: resolvePage(leftCard.isUnused, leftCard.front),
          physicalBackPageNumber: leftCard.back,
          physicalBackPosition: leftPos,
        });
        front.push({
          position: rightPos,
          row: r,
          col: 1,
          side: 'front',
          pageNumber: rightCard.front,
          page: resolvePage(rightCard.isUnused, rightCard.front),
          physicalBackPageNumber: rightCard.back,
          physicalBackPosition: rightPos,
        });

        // Back side row: [leftCard.back | rightCard.back] => e.g. [6 | 5], [8 | 7]
        back.push({
          position: leftPos,
          row: r,
          col: 0,
          side: 'back',
          pageNumber: leftCard.back,
          page: resolvePage(leftCard.isUnused, leftCard.back),
          physicalBackPageNumber: leftCard.front,
          physicalBackPosition: leftPos,
        });
        back.push({
          position: rightPos,
          row: r,
          col: 1,
          side: 'back',
          pageNumber: rightCard.back,
          page: resolvePage(rightCard.isUnused, rightCard.back),
          physicalBackPageNumber: rightCard.front,
          physicalBackPosition: rightPos,
        });
      }

      sheets.push({
        sheetNumber: sheets.length + 1,
        pagesPerSheet,
        rows,
        basePageOffset: b,
        groupNumber: g + 1,
        front,
        back,
        cutSequence: sheetCutSequence,
        physicalCardPairs: sheetCards.map((c) => ({
          front: c.front,
          back: c.back,
          position: c.position,
          isUnused: c.isUnused,
        })),
      });
    }
  }

  return sheets;
}

/**
 * Validates every critical print-sequence, page coverage, word integrity, and card pairing invariant.
 */
export function validateImposition(
  blocks: ParsedBlock[],
  contentPages: LogicalPage[],
  sheets: DuplexSheet[],
  sequenceTemplate: readonly number[],
  sanitizedCharCount: number
): ValidationReport {
  const sequenceCheck = validateSequenceTemplate(sequenceTemplate);
  const inputWordCount = blocks
    .filter((b) => b.kind !== 'divider')
    .reduce((sum, b) => sum + countWords(stripInlineMarkers(b.text)), 0);

  const outputWordCount = contentPages.reduce((sum, p) => sum + p.wordCount, 0);
  const contentPageCount = contentPages.length;
  const groupSize = sequenceCheck.groupSize || 8;
  const numGroups = contentPageCount > 0 ? Math.ceil(contentPageCount / groupSize) : 0;
  const totalPaddedPages = sequenceCheck.isValid ? numGroups * groupSize : 0;
  const blankPageCount = Math.max(0, totalPaddedPages - contentPageCount);

  const seen = new Map<number, number>();
  let frontBackPatternValid = sequenceCheck.isValid && (contentPageCount === 0 || sheets.length > 0);
  let cutSequenceValid = sequenceCheck.isValid;
  let duplexOrientationValid = sequenceCheck.isValid;

  for (const sheet of sheets) {
    for (let r = 0; r < sheet.rows; r++) {
      const fLeft = sheet.front[r * 2];
      const fRight = sheet.front[r * 2 + 1];
      const bLeft = sheet.back[r * 2];
      const bRight = sheet.back[r * 2 + 1];

      const cardLeft = sheet.physicalCardPairs[r * 2];
      const cardRight = sheet.physicalCardPairs[r * 2 + 1];

      if (
        !fLeft ||
        !fRight ||
        !bLeft ||
        !bRight ||
        fLeft.physicalBackPageNumber !== bLeft.pageNumber ||
        fRight.physicalBackPageNumber !== bRight.pageNumber ||
        bLeft.physicalBackPageNumber !== fLeft.pageNumber ||
        bRight.physicalBackPageNumber !== fRight.pageNumber
      ) {
        duplexOrientationValid = false;
        frontBackPatternValid = false;
      }

      if (
        fLeft.pageNumber !== cardLeft.front ||
        bLeft.pageNumber !== cardLeft.back ||
        fRight.pageNumber !== cardRight.front ||
        bRight.pageNumber !== cardRight.back
      ) {
        frontBackPatternValid = false;
      }
    }

    const activePairs = sheet.physicalCardPairs.filter((p) => !p.isUnused);
    const rebuiltSequence = activePairs.flatMap((p) => [p.front, p.back]);
    if (
      rebuiltSequence.length !== sheet.cutSequence.length ||
      rebuiltSequence.some((num, idx) => num !== sheet.cutSequence[idx])
    ) {
      cutSequenceValid = false;
    }

    for (const slot of [...sheet.front, ...sheet.back]) {
      if (slot.page.isUnusedGridSlot) continue;
      seen.set(slot.pageNumber, (seen.get(slot.pageNumber) ?? 0) + 1);
    }
  }

  let noMissingPages = true;
  let noDuplicatePages = true;

  for (let p = 1; p <= totalPaddedPages; p++) {
    const count = seen.get(p) ?? 0;
    if (count === 0) noMissingPages = false;
    if (count > 1) noDuplicatePages = false;
  }

  if (totalPaddedPages > 0 && seen.size !== totalPaddedPages) {
    noDuplicatePages = false;
  }

  if (sequenceCheck.isValid && sheets.length > 0) {
    const actualFullSeq = sheets.flatMap((s) => s.cutSequence);
    const expectedFullSeq: number[] = [];
    for (let g = 0; g < numGroups; g++) {
      const b = g * groupSize;
      for (const n of sequenceTemplate) {
        expectedFullSeq.push(b + n);
      }
    }
    if (
      actualFullSeq.length !== expectedFullSeq.length ||
      actualFullSeq.some((num, idx) => num !== expectedFullSeq[idx])
    ) {
      cutSequenceValid = false;
    }
  }

  const everyPageAppearsOnce =
    sequenceCheck.isValid && (totalPaddedPages === 0 || (noMissingPages && noDuplicatePages));
  const allWordsPreserved = outputWordCount >= inputWordCount;

  const warnings: string[] = [];
  if (sanitizedCharCount > 0) {
    warnings.push(
      `${sanitizedCharCount} unsupported special character${sanitizedCharCount === 1 ? '' : 's'} (such as emoji) were omitted for PDF font compatibility.`
    );
  }
  if (!sequenceCheck.isValid) {
    warnings.push(...sequenceCheck.errors);
  }
  if (!allWordsPreserved) {
    warnings.push(`Word count mismatch detected (${outputWordCount} vs ${inputWordCount}).`);
  }
  if (sequenceCheck.isValid && !everyPageAppearsOnce) {
    warnings.push('One or more logical page numbers are missing or duplicated.');
  }
  if (sequenceCheck.isValid && !duplexOrientationValid) {
    warnings.push('Front/back pairing check failed.');
  }

  return {
    allChecksPassed:
      contentPageCount > 0 &&
      sequenceCheck.isValid &&
      everyPageAppearsOnce &&
      noMissingPages &&
      noDuplicatePages &&
      allWordsPreserved &&
      frontBackPatternValid &&
      cutSequenceValid &&
      duplexOrientationValid,
    contentPageCount,
    blankPageCount,
    totalPaddedPages,
    sheetCount: sheets.length,
    inputWordCount,
    outputWordCount,
    everyPageAppearsOnce,
    noMissingPages,
    noDuplicatePages,
    allWordsPreserved,
    frontBackPatternValid,
    cutSequenceValid,
    duplexOrientationValid,
    sequenceTemplateValid: sequenceCheck.isValid,
    sequenceErrors: sequenceCheck.errors,
    sanitizedCharCount,
    warnings,
  };
}

/**
 * Full pipeline: Raw text + mode + layout + columns + saved sequence -> Validated DocumentPlan.
 */
export function buildDocumentPlan(
  rawText: string,
  fontSizePt: number,
  sequenceTemplate: readonly number[] = DEFAULT_CUT_SEQUENCE,
  pagesPerSheet: PagesPerSheet = 4,
  pageColumns: PageColumns = 1,
  mode: DocumentMode = 'xerox'
): DocumentPlan {
  const geometry = getPageGeometry(pagesPerSheet, mode);
  const { blocks, sanitizedCharCount } = parseDocumentBlocks(rawText);
  const effectiveColumns: PageColumns = mode === 'normal' ? 1 : pageColumns;
  const contentPages = paginateBlocks(blocks, fontSizePt, pagesPerSheet, effectiveColumns, mode);

  if (mode === 'normal') {
    const inputWordCount = blocks
      .filter((b) => b.kind !== 'divider')
      .reduce((sum, b) => sum + countWords(stripInlineMarkers(b.text)), 0);
    const outputWordCount = contentPages.reduce((sum, p) => sum + p.wordCount, 0);
    const allWordsPreserved = outputWordCount >= inputWordCount;
    const warnings: string[] = [];
    if (sanitizedCharCount > 0) {
      warnings.push(
        `${sanitizedCharCount} unsupported special character${sanitizedCharCount === 1 ? '' : 's'} (such as emoji) were omitted for PDF font compatibility.`
      );
    }
    if (!allWordsPreserved) {
      warnings.push(`Word count mismatch detected (${outputWordCount} vs ${inputWordCount}).`);
    }

    return {
      mode: 'normal',
      blocks,
      contentPages,
      sheets: [],
      fontSizePt,
      pagesPerSheet,
      pageColumns: 1,
      geometry,
      sequenceTemplate: [...sequenceTemplate],
      fullCutSequence: [],
      validation: {
        allChecksPassed: contentPages.length > 0 && allWordsPreserved,
        contentPageCount: contentPages.length,
        blankPageCount: 0,
        totalPaddedPages: contentPages.length,
        sheetCount: contentPages.length,
        inputWordCount,
        outputWordCount,
        everyPageAppearsOnce: true,
        noMissingPages: true,
        noDuplicatePages: true,
        allWordsPreserved,
        frontBackPatternValid: true,
        cutSequenceValid: true,
        duplexOrientationValid: true,
        sequenceTemplateValid: true,
        sequenceErrors: [],
        sanitizedCharCount,
        warnings,
      },
    };
  }

  const sheets = buildDuplexSheets(contentPages, sequenceTemplate, pagesPerSheet);
  const validation = validateImposition(
    blocks,
    contentPages,
    sheets,
    sequenceTemplate,
    sanitizedCharCount
  );
  const fullCutSequence = sheets.flatMap((s) => s.cutSequence);

  return {
    mode: 'xerox',
    blocks,
    contentPages,
    sheets,
    fontSizePt,
    pagesPerSheet,
    pageColumns: effectiveColumns,
    geometry,
    sequenceTemplate: [...sequenceTemplate],
    validation,
    fullCutSequence,
  };
}
