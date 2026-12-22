import {
  getColumnWidthPt,
  getPageGeometry,
  type BlockKind,
  type DocumentImage,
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
  type RichBoxData,
  type SequenceValidationResult,
  type TextAlign,
  type ValidationReport,
} from './types';
import { measureTextWidthPt, sanitizeForPdf } from './textMeasure';
import {
  detectBaseDirection,
  isCjkCodePoint,
  needsTallLineHeightForText,
  segmentGraphemes,
} from './unicodeFonts';

const IMAGE_MARKER_RE = /^\[\[IMAGE:([A-Za-z0-9_-]+)\]\]$/;
const BOX_MARKER_RE = /^\[\[BOX:([A-Za-z0-9_-]+)\]\]$/;
const ALIGN_WRAPPER_RE = /^<align=(left|center|right|justify)>([\s\S]*)<\/align>$/i;
const BLK_WRAPPER_RE = /^<blk\s+([^>]+)>([\s\S]*)<\/blk>$/i;
const LIST_ITEM_RE = /^(\s*)([•◦▪–\-*]|\d{1,3}[.)]|[a-zA-Z][.)])\s+([\s\S]+)$/;

export function makeImageMarker(imageId: string): string {
  return `[[IMAGE:${imageId}]]`;
}

export function makeBoxMarker(boxId: string): string {
  return `[[BOX:${boxId}]]`;
}

interface BlockWrapperMeta {
  align?: TextAlign;
  lineHeightMult?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  text: string;
}

export function extractAlignWrapper(raw: string): BlockWrapperMeta {
  const trimmed = raw.trim();
  const blkMatch = trimmed.match(BLK_WRAPPER_RE);
  if (blkMatch) {
    const attrs = blkMatch[1];
    const meta: BlockWrapperMeta = { text: blkMatch[2] };
    const alignM = attrs.match(/\balign=(left|center|right|justify)\b/i);
    if (alignM) meta.align = alignM[1].toLowerCase() as TextAlign;
    const lsM = attrs.match(/\bls=(\d+(?:\.\d+)?)\b/i);
    if (lsM) {
      const v = Number.parseFloat(lsM[1]);
      if (Number.isFinite(v) && v >= 0.9 && v <= 3.0) meta.lineHeightMult = v;
    }
    const sbM = attrs.match(/\bsb=(\d+(?:\.\d+)?)\b/i);
    if (sbM) {
      const v = Number.parseFloat(sbM[1]);
      if (Number.isFinite(v) && v >= 0 && v <= 48) meta.spaceBeforePt = v;
    }
    const saM = attrs.match(/\bsa=(\d+(?:\.\d+)?)\b/i);
    if (saM) {
      const v = Number.parseFloat(saM[1]);
      if (Number.isFinite(v) && v >= 0 && v <= 48) meta.spaceAfterPt = v;
    }
    return meta;
  }

  const m = trimmed.match(ALIGN_WRAPPER_RE);
  if (!m) return { text: raw };
  return { align: m[1].toLowerCase() as TextAlign, text: m[2] };
}

function getBlockWordCount(
  block: ParsedBlock,
  boxes: Record<string, RichBoxData> = {}
): number {
  if (block.kind === 'divider' || block.kind === 'image') return 0;
  if ((block.kind === 'box' || block.kind === 'table') && block.boxId) {
    const box = boxes[block.boxId];
    if (!box) return 0;
    if (box.kind === 'table' && box.rows) {
      return box.rows.reduce(
        (sum, row) =>
          sum +
          row.cells.reduce((cs, cell) => {
            const parsed = parseDocumentBlocks(cell.content).blocks;
            return cs + parsed.reduce((ps, pb) => ps + getBlockWordCount(pb, boxes), 0);
          }, 0),
        0
      );
    }
    const inner = parseDocumentBlocks(box.content || '').blocks;
    return inner.reduce((ps, pb) => ps + getBlockWordCount(pb, boxes), 0);
  }
  return countWords(stripInlineMarkers(block.text));
}

/**
 * Default repeating cut reading sequences per layout.
 * Consecutive pairs define each card (front / back):
 * - 4 per sheet (2×2): Front [1,2,3,4], Back [6,5,8,7], Pairs 1/6 · 2/5 · 3/8 · 4/7
 * - 6 per sheet (2×3): Front [1,2,3,4,5,6], Back [10,11,12,7,8,9], Pairs 1/10 · 2/11 · 3/12 · 4/7 · 5/8 · 6/9
 */
export const DEFAULT_SEQUENCE_BY_LAYOUT: Record<PagesPerSheet, readonly number[]> = {
  4: [1, 6, 2, 5, 3, 8, 4, 7],
  6: [1, 10, 2, 11, 3, 12, 4, 7, 5, 8, 6, 9],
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
  const scriptStack: Array<'sup' | 'sub'> = [];
  const colorStack: string[] = [];
  const highlightStack: string[] = [];
  const fontStack: string[] = [];
  let buffer = '';

  const currentSize = () => (sizeStack.length > 0 ? sizeStack[sizeStack.length - 1] : undefined);
  const currentScript = () =>
    scriptStack.length > 0 ? scriptStack[scriptStack.length - 1] : undefined;
  const currentColor = () => (colorStack.length > 0 ? colorStack[colorStack.length - 1] : undefined);
  const currentHighlight = () =>
    highlightStack.length > 0 ? highlightStack[highlightStack.length - 1] : undefined;
  const currentFont = () => (fontStack.length > 0 ? fontStack[fontStack.length - 1] : undefined);

  const flush = () => {
    if (!buffer) return;
    const size = currentSize();
    const script = currentScript();
    const color = currentColor();
    const highlight = currentHighlight();
    const fontFamily = currentFont();
    const prev = spans[spans.length - 1];
    if (
      prev &&
      prev.bold === bold &&
      prev.italic === italic &&
      prev.underline === underline &&
      prev.fontSizePt === size &&
      prev.script === script &&
      prev.color === color &&
      prev.highlight === highlight &&
      prev.fontFamily === fontFamily
    ) {
      prev.text += buffer;
    } else {
      const nextSpan: InlineSpan = { text: buffer, bold, italic, underline };
      if (size !== undefined) nextSpan.fontSizePt = size;
      if (script !== undefined) nextSpan.script = script;
      if (color !== undefined) nextSpan.color = color;
      if (highlight !== undefined) nextSpan.highlight = highlight;
      if (fontFamily !== undefined) nextSpan.fontFamily = fontFamily;
      spans.push(nextSpan);
    }
    buffer = '';
  };

  let i = 0;
  while (i < raw.length) {
    // Check <c=#RRGGBB> / </c>
    if (raw.slice(i, i + 3).toLowerCase() === '<c=') {
      const closeBracket = raw.indexOf('>', i + 3);
      if (closeBracket !== -1) {
        const hex = raw.slice(i + 3, closeBracket).trim();
        if (/^#[0-9a-f]{6}$/i.test(hex)) {
          flush();
          colorStack.push(hex.toUpperCase());
          i = closeBracket + 1;
          continue;
        }
      }
    }
    if (raw.slice(i, i + 4).toLowerCase() === '</c>') {
      flush();
      if (colorStack.length > 0) colorStack.pop();
      i += 4;
      continue;
    }

    // Check <bg=#RRGGBB> / </bg>
    if (raw.slice(i, i + 4).toLowerCase() === '<bg=') {
      const closeBracket = raw.indexOf('>', i + 4);
      if (closeBracket !== -1) {
        const hex = raw.slice(i + 4, closeBracket).trim();
        if (/^#[0-9a-f]{6}$/i.test(hex)) {
          flush();
          highlightStack.push(hex.toUpperCase());
          i = closeBracket + 1;
          continue;
        }
      }
    }
    if (raw.slice(i, i + 5).toLowerCase() === '</bg>') {
      flush();
      if (highlightStack.length > 0) highlightStack.pop();
      i += 5;
      continue;
    }

    // Check <ff=Font Name> / </ff>
    if (raw.slice(i, i + 4).toLowerCase() === '<ff=') {
      const closeBracket = raw.indexOf('>', i + 4);
      if (closeBracket !== -1) {
        const ff = raw.slice(i + 4, closeBracket).trim();
        if (/^[A-Za-z0-9\s-]{1,48}$/.test(ff)) {
          flush();
          fontStack.push(ff);
          i = closeBracket + 1;
          continue;
        }
      }
    }
    if (raw.slice(i, i + 5).toLowerCase() === '</ff>') {
      flush();
      if (fontStack.length > 0) fontStack.pop();
      i += 5;
      continue;
    }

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

    // Check <sup> / </sup> and <sub> / </sub> tags
    const tag5 = raw.slice(i, i + 5).toLowerCase();
    const tag6 = raw.slice(i, i + 6).toLowerCase();
    if (tag5 === '<sup>') {
      flush();
      scriptStack.push('sup');
      i += 5;
      continue;
    }
    if (tag6 === '</sup>') {
      flush();
      if (scriptStack[scriptStack.length - 1] === 'sup') scriptStack.pop();
      i += 6;
      continue;
    }
    if (tag5 === '<sub>') {
      flush();
      scriptStack.push('sub');
      i += 5;
      continue;
    }
    if (tag6 === '</sub>') {
      flush();
      if (scriptStack[scriptStack.length - 1] === 'sub') scriptStack.pop();
      i += 6;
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

    // Handle * (toggle italic) carefully so math expressions like `2 * 3 * 4` stay literal
    if (raw[i] === '*') {
      if (italic) {
        flush();
        italic = false;
        i += 1;
        continue;
      }
      const nextChar = raw[i + 1];
      if (nextChar && !/\s/.test(nextChar)) {
        const closingIdx = raw.indexOf('*', i + 1);
        if (closingIdx !== -1 && !/\s/.test(raw[closingIdx - 1])) {
          flush();
          italic = true;
          i += 1;
          continue;
        }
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

    const boxMatch = trimmed.match(BOX_MARKER_RE);
    if (boxMatch) {
      flushParagraph();
      blocks.push({ kind: 'box', text: '', boxId: boxMatch[1] });
      continue;
    }

    const imgMatch = trimmed.match(IMAGE_MARKER_RE);
    if (imgMatch) {
      flushParagraph();
      blocks.push({ kind: 'image', text: '', imageId: imgMatch[1] });
      continue;
    }

    // Extract optional outer <blk ...>...</blk> or <align=left|center|right|justify>...</align>
    const outerMeta = extractAlignWrapper(rawLine);
    const innerTrimmed = outerMeta.text.trim();
    const hasBlockMeta =
      outerMeta.align !== undefined ||
      outerMeta.lineHeightMult !== undefined ||
      outerMeta.spaceBeforePt !== undefined ||
      outerMeta.spaceAfterPt !== undefined;

    if (/^([-*_])\1{2,}$/.test(innerTrimmed)) {
      flushParagraph();
      blocks.push({ kind: 'divider', text: '' });
      continue;
    }

    if (innerTrimmed.startsWith('## ')) {
      flushParagraph();
      const headingInner = extractAlignWrapper(innerTrimmed.slice(3).trim());
      blocks.push({
        kind: 'heading2',
        text: headingInner.text.trim(),
        align: outerMeta.align ?? headingInner.align,
        lineHeightMult: outerMeta.lineHeightMult ?? headingInner.lineHeightMult,
        spaceBeforePt: outerMeta.spaceBeforePt ?? headingInner.spaceBeforePt,
        spaceAfterPt: outerMeta.spaceAfterPt ?? headingInner.spaceAfterPt,
      });
      continue;
    }

    if (innerTrimmed.startsWith('# ')) {
      flushParagraph();
      const headingInner = extractAlignWrapper(innerTrimmed.slice(2).trim());
      blocks.push({
        kind: 'heading1',
        text: headingInner.text.trim(),
        align: outerMeta.align ?? headingInner.align,
        lineHeightMult: outerMeta.lineHeightMult ?? headingInner.lineHeightMult,
        spaceBeforePt: outerMeta.spaceBeforePt ?? headingInner.spaceBeforePt,
        spaceAfterPt: outerMeta.spaceAfterPt ?? headingInner.spaceAfterPt,
      });
      continue;
    }

    const listMatch = outerMeta.text.match(LIST_ITEM_RE);
    if (listMatch && (listMatch[2] === '•' || listMatch[2] === '◦' || listMatch[2] === '▪' || /^\d+[.)]$/.test(listMatch[2]) || /^[a-zA-Z][.)]$/.test(listMatch[2]))) {
      flushParagraph();
      const indentSpaces = listMatch[1].replace(/\t/g, '  ').length;
      blocks.push({
        kind: 'listItem',
        text: listMatch[3].trim(),
        listMarker: listMatch[2],
        listIndentLevel: Math.min(4, Math.floor(indentSpaces / 2)),
        align: outerMeta.align,
        lineHeightMult: outerMeta.lineHeightMult,
        spaceBeforePt: outerMeta.spaceBeforePt,
        spaceAfterPt: outerMeta.spaceAfterPt,
      });
      continue;
    }

    if (hasBlockMeta) {
      flushParagraph();
      blocks.push({
        kind: 'paragraph',
        text: innerTrimmed,
        align: outerMeta.align,
        lineHeightMult: outerMeta.lineHeightMult,
        spaceBeforePt: outerMeta.spaceBeforePt,
        spaceAfterPt: outerMeta.spaceAfterPt,
      });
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
  script?: 'sup' | 'sub';
  color?: string;
  highlight?: string;
  fontFamily?: string;
  spaceBefore: boolean;
}

/**
 * Splits a non-whitespace chunk further on CJK character boundaries so
 * Chinese/Japanese/Korean text wraps naturally without spaces.
 */
function splitChunkForCjkWrapping(chunk: string): string[] {
  let hasCjk = false;
  for (let i = 0; i < chunk.length; i++) {
    const cp = chunk.codePointAt(i) ?? 0;
    if (cp > 0xffff) i++;
    if (isCjkCodePoint(cp)) {
      hasCjk = true;
      break;
    }
  }
  if (!hasCjk) return [chunk];

  const pieces: string[] = [];
  let buf = '';
  const graphemes = segmentGraphemes(chunk);

  for (const g of graphemes) {
    const cp = g.codePointAt(0) ?? 0;
    // Keep closing CJK punctuation attached to the preceding character
    const isClosingPunct =
      cp === 0x3001 || // 、
      cp === 0x3002 || // 。
      cp === 0xff0c || // ，
      cp === 0xff0e || // ．
      cp === 0xff1b || // ；
      cp === 0xff1a || // ：
      cp === 0xff1f || // ？
      cp === 0xff01 || // ！
      cp === 0x3009 ||
      cp === 0x300b ||
      cp === 0x300d ||
      cp === 0x300f ||
      cp === 0x3011 ||
      cp === 0xff09;
    if (isClosingPunct && pieces.length > 0 && !buf) {
      pieces[pieces.length - 1] += g;
      continue;
    }

    if (isCjkCodePoint(cp)) {
      if (buf) {
        pieces.push(buf);
        buf = '';
      }
      pieces.push(g);
    } else {
      buf += g;
    }
  }
  if (buf) pieces.push(buf);
  return pieces;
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
        const subTokens = splitChunkForCjkWrapping(part);
        subTokens.forEach((tok, tokIdx) => {
          const w: StyledWord = {
            text: tok,
            bold: span.bold,
            italic: span.italic,
            underline: span.underline,
            spaceBefore: words.length > 0 && tokIdx === 0 && sawSpaceSincePrevWord,
          };
          if (span.fontSizePt !== undefined) w.fontSizePt = span.fontSizePt;
          if (span.script !== undefined) w.script = span.script;
          if (span.color !== undefined) w.color = span.color;
          if (span.highlight !== undefined) w.highlight = span.highlight;
          if (span.fontFamily !== undefined) w.fontFamily = span.fontFamily;
          words.push(w);
        });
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
      prev.fontSizePt === w.fontSizePt &&
      prev.script === w.script &&
      prev.color === w.color &&
      prev.highlight === w.highlight &&
      prev.fontFamily === w.fontFamily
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
      if (w.script !== undefined) nextRun.script = w.script;
      if (w.color !== undefined) nextRun.color = w.color;
      if (w.highlight !== undefined) nextRun.highlight = w.highlight;
      if (w.fontFamily !== undefined) nextRun.fontFamily = w.fontFamily;
      runs.push(nextRun);
    }
  }
  return runs;
}

function effectiveWordSize(word: StyledWord, baseFontSizePt: number): number {
  const raw = word.fontSizePt ?? baseFontSizePt;
  return word.script ? raw * 0.68 : raw;
}

function measureStyledWordWidth(
  word: StyledWord,
  baseFontSizePt: number,
  includeSpace: boolean
): number {
  const size = effectiveWordSize(word, baseFontSizePt);
  const spaceW = includeSpace && word.spaceBefore ? measureTextWidthPt(' ', word.fontSizePt ?? baseFontSizePt, word.bold) : 0;
  return spaceW + measureTextWidthPt(word.text, size, word.bold);
}

function breakOversizedStyledWord(
  word: StyledWord,
  maxWidthPt: number,
  baseFontSizePt: number
): StyledWord[] {
  const size = effectiveWordSize(word, baseFontSizePt);
  const graphemes = segmentGraphemes(word.text);
  const chunks: StyledWord[] = [];
  let current = '';

  for (const grapheme of graphemes) {
    const next = current + grapheme;
    if (current.length > 0 && measureTextWidthPt(next, size, word.bold) > maxWidthPt) {
      const piece: StyledWord = {
        text: current,
        bold: word.bold,
        italic: word.italic,
        underline: word.underline,
        spaceBefore: chunks.length === 0 ? word.spaceBefore : false,
      };
      if (word.fontSizePt !== undefined) piece.fontSizePt = word.fontSizePt;
      if (word.script !== undefined) piece.script = word.script;
      if (word.color !== undefined) piece.color = word.color;
      if (word.highlight !== undefined) piece.highlight = word.highlight;
      if (word.fontFamily !== undefined) piece.fontFamily = word.fontFamily;
      chunks.push(piece);
      current = grapheme;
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
    if (word.script !== undefined) piece.script = word.script;
    if (word.color !== undefined) piece.color = word.color;
    if (word.highlight !== undefined) piece.highlight = word.highlight;
    if (word.fontFamily !== undefined) piece.fontFamily = word.fontFamily;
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

    const effectiveSize = effectiveWordSize(word, fontSizePt);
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
      currentWidth = measureTextWidthPt(last.text, effectiveWordSize(last, fontSizePt), last.bold);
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

function computeListIndentPt(level: number | undefined, fontSizePt: number): number {
  const safeLvl = Math.min(4, Math.max(0, level ?? 0));
  return safeLvl * (fontSizePt * 1.45);
}

function getEffectiveLineRatio(
  kind: BlockKind,
  hasTallScript: boolean,
  customMult?: number
): number {
  if (customMult !== undefined && customMult >= 0.9 && customMult <= 3.0) {
    return hasTallScript ? Math.max(customMult, 1.44) : customMult;
  }
  const baseRatio =
    kind === 'heading1' ? 1.24 : kind === 'heading2' ? 1.26 : 1.38;
  return hasTallScript ? (kind === 'paragraph' || kind === 'listItem' ? 1.56 : 1.42) : baseRatio;
}

/**
 * Helper to lay out inner blocks (headings, paragraphs, lists, dividers, images) inside
 * an information box or table cell without splitting it arbitrarily.
 */
function layoutInnerBoxBlocks(
  rawContent: string,
  innerWidthPt: number,
  baseFontSizePt: number,
  images: Record<string, DocumentImage>
): { lines: PageLine[]; heightPt: number; wordCount: number } {
  const { blocks } = parseDocumentBlocks(rawContent);
  const lines: PageLine[] = [];
  let cursorY = 0;
  let words = 0;
  const safeW = Math.max(24, innerWidthPt);

  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    if (blk.kind === 'image' && blk.imageId) {
      const img = images[blk.imageId];
      if (!img) continue;
      const ratio =
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? img.naturalHeight / img.naturalWidth
          : 0.75;
      const imgW = Math.min(safeW, safeW * Math.min(1, Math.max(0.15, img.widthFraction || 0.55)));
      const imgH = imgW * ratio;
      if (cursorY > 0) cursorY += 3;
      const freeSpace = Math.max(0, safeW - imgW);
      const offsetX =
        img.align === 'center' ? freeSpace / 2 : img.align === 'right' ? freeSpace : 0;
      lines.push({
        text: '',
        runs: [],
        kind: 'image',
        columnIndex: 0,
        xFromLeftPt: 0,
        columnWidthPt: safeW,
        yFromTopPt: cursorY,
        fontSizePt: baseFontSizePt,
        baseFontSizePt,
        lineHeightPt: imgH,
        isBold: false,
        startsBlock: true,
        align: img.align,
        image: img,
        imageWidthPt: Number(imgW.toFixed(2)),
        imageHeightPt: Number(imgH.toFixed(2)),
        imageXOffsetPt: Number(offsetX.toFixed(2)),
        inBox: true,
      });
      cursorY += imgH + (i < blocks.length - 1 ? 3 : 0);
      continue;
    }

    if (blk.kind === 'divider') {
      cursorY += 4;
      continue;
    }

    if (blk.kind === 'box' || blk.kind === 'table') continue;

    const style = getBlockStyle(blk.kind === 'listItem' ? 'paragraph' : blk.kind, baseFontSizePt);
    const isList = blk.kind === 'listItem';
    const indentPt = isList ? computeListIndentPt(blk.listIndentLevel, baseFontSizePt) : 0;
    const markerStr = isList && blk.listMarker ? `${blk.listMarker} ` : '';
    const markerWidthPt = markerStr ? measureTextWidthPt(markerStr, style.fontSizePt, false) : 0;
    const wrapW = Math.max(20, safeW - indentPt - markerWidthPt);

    const spans = parseInlineFormatting(blk.text, style.isBold);
    const wrapped = wrapSpansToLines(spans, wrapW, style.fontSizePt);
    if (wrapped.length === 0) continue;

    const dir = detectBaseDirection(stripInlineMarkers(blk.text));
    if (cursorY > 0) {
      cursorY += blk.spaceBeforePt ?? (blk.kind === 'heading1' ? 3 : blk.kind === 'heading2' ? 2 : 0);
    }

    for (let lIdx = 0; lIdx < wrapped.length; lIdx++) {
      const wl = wrapped[lIdx];
      const hasTall = needsTallLineHeightForText(wl.text);
      const ratio = getEffectiveLineRatio(blk.kind, hasTall, blk.lineHeightMult);
      const hasFs = wl.runs.some((r) => r.fontSizePt !== undefined);
      const maxSize = hasFs
        ? Math.max(...wl.runs.map((r) => r.fontSizePt ?? style.fontSizePt))
        : style.fontSizePt;
      const lineH = Number((maxSize * ratio).toFixed(2));
      const runs =
        isList && lIdx === 0 && markerStr
          ? [
              { text: markerStr, bold: false, italic: false, underline: false },
              ...wl.runs,
            ]
          : wl.runs;
      const fullLineText = runs.map((r) => r.text).join('');

      lines.push({
        text: fullLineText,
        runs,
        kind: blk.kind,
        columnIndex: 0,
        xFromLeftPt: isList ? indentPt + (lIdx === 0 ? 0 : markerWidthPt) : 0,
        columnWidthPt: isList ? safeW - indentPt - (lIdx === 0 ? 0 : markerWidthPt) : safeW,
        yFromTopPt: cursorY,
        fontSizePt: maxSize,
        baseFontSizePt: style.fontSizePt,
        lineHeightPt: lineH,
        isBold: style.isBold,
        startsBlock: lIdx === 0,
        direction: dir,
        align: blk.align,
        lineHeightMult: blk.lineHeightMult,
        spaceBeforePt: blk.spaceBeforePt,
        spaceAfterPt: blk.spaceAfterPt,
        listMarker: blk.listMarker,
        listIndentLevel: blk.listIndentLevel,
        inBox: true,
      });
      words += countWords(wl.text);
      cursorY += lineH;
    }

    if (i < blocks.length - 1) {
      cursorY += blk.spaceAfterPt ?? (isList ? baseFontSizePt * 0.16 : baseFontSizePt * 0.28);
    }
  }

  return { lines, heightPt: cursorY, wordCount: words };
}

/**
 * Paginates structured blocks into logical pages respecting:
 * - `mode` ('normal' => full A4 single page, 'xerox' => 4-up/6-up cells)
 * - `pagesPerSheet` (4 => 2×2 geometry, 6 => 2×3 geometry)
 * - `pageColumns` (1 => full-width column, 2 => left column flows into right column in Xerox mode)
 * - Keep-together bordered information boxes & tables, lists, rich colors/highlights/fonts,
 *   and floated image text wrapping.
 */
export function paginateBlocks(
  blocks: ParsedBlock[],
  fontSizePt: number,
  pagesPerSheet: PagesPerSheet = 4,
  pageColumns: PageColumns = 1,
  mode: DocumentMode = 'xerox',
  images: Record<string, DocumentImage> = {},
  boxes: Record<string, RichBoxData> = {}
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

  interface ActiveFloat {
    side: 'left' | 'right';
    widthPt: number;
    bottomY: number;
    gapPt: number;
  }

  const pages: LogicalPage[] = [];
  let currentLines: PageLine[] = [];
  let currentWords = 0;
  let currentHeading: string | undefined;
  let currentCol: 0 | 1 = 0;
  let cursorY = 0;
  let activeFloat: ActiveFloat | null = null;

  const clearExpiredFloat = () => {
    if (activeFloat && cursorY >= activeFloat.bottomY) {
      activeFloat = null;
    }
  };

  const getLineBoundsAtY = (y: number, extraIndentPt = 0): { xOffset: number; widthPt: number } => {
    if (activeFloat && y < activeFloat.bottomY) {
      const reserve = activeFloat.widthPt + activeFloat.gapPt;
      const avail = Math.max(40, colWidthPt - reserve - extraIndentPt);
      if (activeFloat.side === 'left') {
        return { xOffset: reserve + extraIndentPt, widthPt: avail };
      }
      return { xOffset: extraIndentPt, widthPt: avail };
    }
    return { xOffset: extraIndentPt, widthPt: Math.max(40, colWidthPt - extraIndentPt) };
  };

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
    activeFloat = null;
  };

  const advanceColumnOrPage = () => {
    if (effectiveCols === 2 && currentCol === 0) {
      currentCol = 1;
      cursorY = 0;
      activeFloat = null;
    } else {
      pushPage();
    }
  };

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const style = getBlockStyle(
      block.kind === 'image' || block.kind === 'box' || block.kind === 'table' || block.kind === 'listItem'
        ? 'paragraph'
        : block.kind,
      fontSizePt
    );

    // Clear float before block elements like boxes/tables/headings
    if (
      activeFloat &&
      (block.kind === 'box' || block.kind === 'table' || block.kind === 'divider')
    ) {
      cursorY = Math.max(cursorY, activeFloat.bottomY);
      activeFloat = null;
    } else {
      clearExpiredFloat();
    }

    // ---- RICH BOX / CALLOUT / TABLE ----
    if ((block.kind === 'box' || block.kind === 'table') && block.boxId) {
      const box = boxes[block.boxId];
      if (!box) continue;

      if (box.kind === 'table' && box.rows && box.rows.length > 0) {
        const tblStyle = box.style;
        const maxCols = Math.max(
          1,
          ...box.rows.map((r) => r.cells.reduce((s, c) => s + (c.colSpan ?? 1), 0))
        );
        const colW = colWidthPt / maxCols;
        const cellPadX = tblStyle.paddingXPt ?? 5;
        const cellPadY = tblStyle.paddingYPt ?? 4;

        // Pre-measure every row so the table stays together when it fits on a page
        const measuredRows = box.rows.map((row) => {
          let rowMaxH = fontSizePt * 1.6;
          let colCursor = 0;
          const cells = row.cells.map((cell) => {
            const span = Math.max(1, Math.min(maxCols - colCursor, cell.colSpan ?? 1));
            const cellW = colW * span;
            const cStyle = cell.style ?? {};
            const px = cStyle.paddingXPt ?? cellPadX;
            const py = cStyle.paddingYPt ?? cellPadY;
            const laid = layoutInnerBoxBlocks(cell.content, cellW - px * 2, fontSizePt * 0.94, images);
            const h = Math.max(fontSizePt * 1.5 + py * 2, laid.heightPt + py * 2);
            if (h > rowMaxH) rowMaxH = h;
            const meta = { cell, colCursor, span, cellW, px, py, laid };
            colCursor += span;
            return meta;
          });
          return { cells, rowH: rowMaxH };
        });

        const totalTableH = measuredRows.reduce((s, r) => s + r.rowH, 0);
        const spaceBefore = cursorY > 0 ? 5 : 0;
        const spaceAfter = 6;
        if (cursorY > 0 && cursorY + spaceBefore + totalTableH <= maxH) {
          cursorY += spaceBefore;
        } else if (cursorY > 0 && totalTableH <= maxH) {
          advanceColumnOrPage();
        } else if (cursorY > 0 && cursorY + spaceBefore + measuredRows[0].rowH > maxH) {
          advanceColumnOrPage();
        } else {
          cursorY += spaceBefore;
        }

        let anchorEmitted = false;
        for (const mRow of measuredRows) {
          if (cursorY > 0 && cursorY + mRow.rowH > maxH) {
            advanceColumnOrPage();
          }
          const colBaseX = getColX(currentCol);
          for (const mc of mRow.cells) {
            const cellX = colBaseX + mc.colCursor * colW;
            const mergedBorderStyle = {
              borderColor: mc.cell.style?.borderColor ?? tblStyle.borderColor ?? '#CFC6BE',
              borderWidthPt: mc.cell.style?.borderWidthPt ?? tblStyle.borderWidthPt ?? 0.6,
              borderTopColor: mc.cell.style?.borderTopColor ?? tblStyle.borderTopColor,
              borderRightColor: mc.cell.style?.borderRightColor ?? tblStyle.borderRightColor,
              borderBottomColor: mc.cell.style?.borderBottomColor ?? tblStyle.borderBottomColor,
              borderLeftColor: mc.cell.style?.borderLeftColor ?? tblStyle.borderLeftColor,
              borderTopWidthPt: mc.cell.style?.borderTopWidthPt ?? tblStyle.borderTopWidthPt,
              borderRightWidthPt: mc.cell.style?.borderRightWidthPt ?? tblStyle.borderRightWidthPt,
              borderBottomWidthPt: mc.cell.style?.borderBottomWidthPt ?? tblStyle.borderBottomWidthPt,
              borderLeftWidthPt: mc.cell.style?.borderLeftWidthPt ?? tblStyle.borderLeftWidthPt,
              bgColor:
                mc.cell.style?.bgColor ??
                (mc.cell.isHeader ? '#F2ECE6' : tblStyle.bgColor),
              paddingXPt: mc.px,
              paddingYPt: mc.py,
            };

            currentLines.push({
              text: '',
              runs: [],
              kind: 'table',
              columnIndex: currentCol,
              xFromLeftPt: cellX,
              columnWidthPt: mc.cellW,
              yFromTopPt: cursorY,
              fontSizePt,
              lineHeightPt: mRow.rowH,
              isBold: false,
              startsBlock: !anchorEmitted,
              sourceBlockIndex: bIdx,
              boxRect: {
                xPt: cellX,
                yPt: cursorY,
                widthPt: mc.cellW,
                heightPt: mRow.rowH,
                style: mergedBorderStyle,
                isTableCell: true,
              },
              boxId: box.id,
              boxData: !anchorEmitted ? box : undefined,
              isBoxAnchor: !anchorEmitted,
              inBox: anchorEmitted,
            });
            anchorEmitted = true;

            for (const ln of mc.laid.lines) {
              currentLines.push({
                ...ln,
                columnIndex: currentCol,
                xFromLeftPt: cellX + mc.px + ln.xFromLeftPt,
                yFromTopPt: cursorY + mc.py + ln.yFromTopPt,
                align: ln.align ?? mc.cell.align,
                sourceBlockIndex: bIdx,
                boxId: box.id,
                inBox: true,
              });
            }
            currentWords += mc.laid.wordCount;
          }
          cursorY += mRow.rowH;
        }
        if (cursorY + spaceAfter < maxH) {
          cursorY += spaceAfter;
        } else if (bIdx < blocks.length - 1) {
          advanceColumnOrPage();
        }
        continue;
      }

      // Information / Callout Box (keep together!)
      const bStyle = box.style;
      const bLeftW = bStyle.borderLeftWidthPt ?? bStyle.borderWidthPt ?? 0;
      const bRightW = bStyle.borderRightWidthPt ?? bStyle.borderWidthPt ?? 0;
      const bTopW = bStyle.borderTopWidthPt ?? bStyle.borderWidthPt ?? 0;
      const bBottomW = bStyle.borderBottomWidthPt ?? bStyle.borderWidthPt ?? 0;
      const padX = bStyle.paddingXPt ?? 9;
      const padY = bStyle.paddingYPt ?? 6;

      const iconImg = box.iconImageId ? images[box.iconImageId] : undefined;
      const iconReserveW = iconImg ? Math.min(26, Math.max(14, fontSizePt * 2.1)) : 0;
      const iconGapPt = iconImg ? 7 : 0;
      const iconH = iconImg
        ? iconReserveW *
          (iconImg.naturalWidth > 0 && iconImg.naturalHeight > 0
            ? iconImg.naturalHeight / iconImg.naturalWidth
            : 1)
        : 0;

      const innerW = Math.max(
        30,
        colWidthPt - bLeftW - bRightW - padX * 2 - iconReserveW - iconGapPt
      );
      const laid = layoutInnerBoxBlocks(box.content || '', innerW, fontSizePt, images);
      const innerH = Math.max(iconH, laid.heightPt, fontSizePt * 1.4);
      const boxHeightPt = Number((bTopW + bBottomW + padY * 2 + innerH).toFixed(2));
      const spaceBefore = cursorY > 0 ? (bStyle.spaceBeforePt ?? 5) : 0;
      const spaceAfter = bStyle.spaceAfterPt ?? 6;

      // Never split an information box across pages when it fits on a fresh page!
      if (cursorY > 0 && cursorY + spaceBefore + boxHeightPt > maxH) {
        advanceColumnOrPage();
      } else {
        cursorY += spaceBefore;
      }

      const colBaseX = getColX(currentCol);
      currentLines.push({
        text: '',
        runs: [],
        kind: 'box',
        columnIndex: currentCol,
        xFromLeftPt: colBaseX,
        columnWidthPt: colWidthPt,
        yFromTopPt: cursorY,
        fontSizePt,
        lineHeightPt: boxHeightPt,
        isBold: false,
        startsBlock: true,
        sourceBlockIndex: bIdx,
        boxRect: {
          xPt: colBaseX,
          yPt: cursorY,
          widthPt: colWidthPt,
          heightPt: boxHeightPt,
          style: bStyle,
        },
        boxId: box.id,
        boxData: box,
        isBoxAnchor: true,
      });

      const contentStartX = colBaseX + bLeftW + padX;
      const contentStartY = cursorY + bTopW + padY;

      if (iconImg) {
        currentLines.push({
          text: '',
          runs: [],
          kind: 'image',
          columnIndex: currentCol,
          xFromLeftPt: contentStartX,
          columnWidthPt: iconReserveW,
          yFromTopPt: contentStartY,
          fontSizePt,
          lineHeightPt: iconH,
          isBold: false,
          startsBlock: false,
          sourceBlockIndex: bIdx,
          image: iconImg,
          imageWidthPt: Number(iconReserveW.toFixed(2)),
          imageHeightPt: Number(iconH.toFixed(2)),
          imageXOffsetPt: 0,
          boxId: box.id,
          inBox: true,
        });
      }

      for (const ln of laid.lines) {
        currentLines.push({
          ...ln,
          columnIndex: currentCol,
          xFromLeftPt: contentStartX + iconReserveW + iconGapPt + ln.xFromLeftPt,
          yFromTopPt: contentStartY + ln.yFromTopPt,
          sourceBlockIndex: bIdx,
          boxId: box.id,
          inBox: true,
        });
      }

      currentWords += laid.wordCount;
      cursorY += boxHeightPt;
      if (cursorY + spaceAfter < maxH) {
        cursorY += spaceAfter;
      } else if (bIdx < blocks.length - 1) {
        advanceColumnOrPage();
      }
      continue;
    }

    if (block.kind === 'image') {
      const img = block.imageId ? images[block.imageId] : undefined;
      if (!img) continue;

      const safeRatio =
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? img.naturalHeight / img.naturalWidth
          : 0.75;
      const isWrapped = img.wrap === 'left' || img.wrap === 'right';
      const maxWrapFrac = isWrapped ? 0.52 : 1;
      const clampedFraction = Math.min(maxWrapFrac, Math.max(0.15, img.widthFraction || 0.65));
      let imgW = colWidthPt * clampedFraction;
      let imgH = imgW * safeRatio;

      const maxImgH = Math.max(40, maxH - 12);
      if (imgH > maxImgH) {
        const downScale = maxImgH / imgH;
        imgH = maxImgH;
        imgW *= downScale;
      }

      const spaceBefore = cursorY > 0 ? 5 : 0;
      const spaceAfter = 6;
      if (cursorY > 0 && cursorY + spaceBefore + imgH > maxH) {
        advanceColumnOrPage();
      } else {
        cursorY += spaceBefore;
      }

      const freeSpace = Math.max(0, colWidthPt - imgW);
      let baseXOffset = 0;
      if (img.align === 'center') baseXOffset = freeSpace / 2;
      else if (img.align === 'right') baseXOffset = freeSpace;

      const nudge = (img.offsetXFraction ?? 0) * (freeSpace / 2);
      const imageXOffsetPt = isWrapped
        ? img.wrap === 'left'
          ? 0
          : freeSpace
        : Math.min(freeSpace, Math.max(0, baseXOffset + nudge));

      currentLines.push({
        text: '',
        runs: [],
        kind: 'image',
        columnIndex: currentCol,
        xFromLeftPt: getColX(currentCol),
        columnWidthPt: colWidthPt,
        yFromTopPt: cursorY,
        fontSizePt: style.fontSizePt,
        baseFontSizePt: style.fontSizePt,
        lineHeightPt: imgH,
        isBold: false,
        startsBlock: true,
        align: img.align,
        sourceBlockIndex: bIdx,
        image: img,
        imageWidthPt: Number(imgW.toFixed(2)),
        imageHeightPt: Number(imgH.toFixed(2)),
        imageXOffsetPt: Number(imageXOffsetPt.toFixed(2)),
      });

      if (isWrapped) {
        // Leave cursorY at top of float so subsequent text wraps cleanly beside the image!
        activeFloat = {
          side: img.wrap as 'left' | 'right',
          widthPt: imgW,
          bottomY: cursorY + imgH + 4,
          gapPt: 9,
        };
      } else {
        cursorY += imgH;
        if (cursorY + spaceAfter < maxH) {
          cursorY += spaceAfter;
        } else if (bIdx < blocks.length - 1) {
          advanceColumnOrPage();
        }
      }
      continue;
    }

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
          sourceBlockIndex: bIdx,
        });
        cursorY += style.lineHeightPt + style.spaceAfterPt;
      }
      continue;
    }

    const isList = block.kind === 'listItem';
    const listIndentPt = isList ? computeListIndentPt(block.listIndentLevel, fontSizePt) : 0;
    const markerStr = isList && block.listMarker ? `${block.listMarker} ` : '';
    const markerWidthPt = markerStr ? measureTextWidthPt(markerStr, style.fontSizePt, false) : 0;

    const inlineSpans = parseInlineFormatting(block.text, style.isBold);
    const blockDirection = detectBaseDirection(stripInlineMarkers(block.text));
    const effectiveSpaceBefore =
      block.spaceBeforePt !== undefined ? block.spaceBeforePt : style.spaceBeforePt;
    const effectiveSpaceAfter =
      block.spaceAfterPt !== undefined
        ? block.spaceAfterPt
        : isList
          ? baseFontSizeOrDefault(fontSizePt) * 0.18
          : style.spaceAfterPt;

    // Choose wrapped lines respecting active float width (re-wraps seamlessly below float!)
    const initialBounds = getLineBoundsAtY(cursorY, listIndentPt + markerWidthPt);
    const wrappedInitial = wrapSpansToLines(inlineSpans, initialBounds.widthPt, style.fontSizePt);
    if (wrappedInitial.length === 0) continue;

    // Avoid orphaned headings at bottom of a column/page
    if (block.kind === 'heading1' || block.kind === 'heading2') {
      const headingBlockHeight = wrappedInitial.length * style.lineHeightPt + effectiveSpaceAfter;
      const minNextBodyLine = fontSizePt * 1.42;
      const extraSpaceBefore = cursorY > 0 ? effectiveSpaceBefore : 0;

      if (cursorY > 0 && cursorY + extraSpaceBefore + headingBlockHeight + minNextBodyLine > maxH) {
        advanceColumnOrPage();
      }
    }

    if (cursorY > 0 && effectiveSpaceBefore > 0) {
      if (cursorY + effectiveSpaceBefore + style.lineHeightPt > maxH) {
        advanceColumnOrPage();
      } else {
        cursorY += effectiveSpaceBefore;
      }
    }

    // Wrap progressively line-by-line so text widens naturally once past a floated image
    let remainingWords = tokenizeSpansToWords(inlineSpans);
    let lIdx = 0;

    while (remainingWords.length > 0) {
      clearExpiredFloat();
      const extraIndent = listIndentPt + (lIdx === 0 ? 0 : markerWidthPt);
      const bounds = getLineBoundsAtY(cursorY, extraIndent);
      const lineWrapWidth = Math.max(
        30,
        bounds.widthPt - (lIdx === 0 ? markerWidthPt : 0)
      );

      // Take as many words as fit on this single line width
      const lineWords: StyledWord[] = [];
      let lineW = 0;
      let consumed = 0;
      while (consumed < remainingWords.length) {
        const w = remainingWords[consumed];
        const addW = measureStyledWordWidth(w, style.fontSizePt, lineWords.length > 0);
        if (lineWords.length > 0 && lineW + addW > lineWrapWidth) break;
        if (lineWords.length === 0) {
          const soloSize = effectiveWordSize(w, style.fontSizePt);
          const soloW = measureTextWidthPt(w.text, soloSize, w.bold);
          if (soloW > lineWrapWidth) {
            const broken = breakOversizedStyledWord(w, lineWrapWidth, style.fontSizePt);
            lineWords.push({ ...broken[0], spaceBefore: false });
            if (broken.length > 1) {
              remainingWords = [
                ...broken.slice(1).map((b, bi) => (bi === 0 ? { ...b, spaceBefore: false } : b)),
                ...remainingWords.slice(consumed + 1),
              ];
              consumed = 0;
            } else {
              consumed += 1;
            }
            break;
          }
          lineWords.push({ ...w, spaceBefore: false });
          lineW = soloW;
        } else {
          lineWords.push(w);
          lineW += addW;
        }
        consumed += 1;
      }
      if (consumed > 0) {
        remainingWords = remainingWords.slice(consumed);
      }
      const baseRuns = mergeStyledWordsToRuns(lineWords);
      const wlText = baseRuns.map((r) => r.text).join('');

      const hasTallScript = needsTallLineHeightForText(wlText);
      const lineRatio = getEffectiveLineRatio(block.kind, hasTallScript, block.lineHeightMult);
      const hasExplicitSize = baseRuns.some((r) => r.fontSizePt !== undefined);
      const lineFontSizePt = hasExplicitSize
        ? Math.max(...baseRuns.map((r) => r.fontSizePt ?? style.fontSizePt))
        : style.fontSizePt;
      const effectiveLineHeightPt =
        hasExplicitSize || hasTallScript || block.lineHeightMult !== undefined
          ? Number((lineFontSizePt * lineRatio).toFixed(2))
          : style.lineHeightPt;

      if (cursorY + effectiveLineHeightPt > maxH && cursorY > 0) {
        advanceColumnOrPage();
      }

      if (lIdx === 0 && !currentHeading && (block.kind === 'heading1' || block.kind === 'heading2')) {
        currentHeading = stripInlineMarkers(block.text);
      }

      const finalRuns =
        isList && lIdx === 0 && markerStr
          ? [
              { text: markerStr, bold: false, italic: false, underline: false },
              ...baseRuns,
            ]
          : baseRuns;
      const finalText = finalRuns.map((r) => r.text).join('');

      currentLines.push({
        text: finalText,
        runs: finalRuns,
        kind: block.kind,
        columnIndex: currentCol,
        xFromLeftPt: getColX(currentCol) + bounds.xOffset,
        columnWidthPt: bounds.widthPt,
        yFromTopPt: cursorY,
        fontSizePt: lineFontSizePt,
        baseFontSizePt: style.fontSizePt,
        lineHeightPt: effectiveLineHeightPt,
        isBold: style.isBold,
        startsBlock: lIdx === 0,
        direction: blockDirection,
        align: block.align,
        sourceBlockIndex: bIdx,
        lineHeightMult: block.lineHeightMult,
        spaceBeforePt: block.spaceBeforePt,
        spaceAfterPt: block.spaceAfterPt,
        listMarker: block.listMarker,
        listIndentLevel: block.listIndentLevel,
      });
      currentWords += countWords(wlText);
      cursorY += effectiveLineHeightPt;
      lIdx += 1;
    }

    if (cursorY + effectiveSpaceAfter < maxH) {
      cursorY += effectiveSpaceAfter;
    } else if (bIdx < blocks.length - 1) {
      advanceColumnOrPage();
    }
  }

  if (currentLines.length > 0) {
    pushPage();
  }

  return pages;
}

function baseFontSizeOrDefault(size: number): number {
  return Number.isFinite(size) && size > 0 ? size : 9;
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
 * For default 6 Pages Per Sheet sequence [1, 10, 2, 11, 3, 12, 4, 7, 5, 8, 6, 9]:
 *   - Front Side (2×3):  1 | 2   /  3 | 4   /  5 | 6
 *   - Back Side  (2×3):  10 | 11 /  12 | 7  /  8 | 9
 *   - Card pairing:      1↔10 · 2↔11 · 3↔12 · 4↔7 · 5↔8 · 6↔9
 *   - Cut reading order: 1 → 10 → 2 → 11 → 3 → 12 → 4 → 7 → 5 → 8 → 6 → 9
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
  sanitizedCharCount: number,
  boxes: Record<string, RichBoxData> = {}
): ValidationReport {
  const sequenceCheck = validateSequenceTemplate(sequenceTemplate);
  const inputWordCount = blocks.reduce((sum, b) => sum + getBlockWordCount(b, boxes), 0);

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
  mode: DocumentMode = 'xerox',
  images: Record<string, DocumentImage> = {},
  boxes: Record<string, RichBoxData> = {}
): DocumentPlan {
  const geometry = getPageGeometry(pagesPerSheet, mode);
  const { blocks, sanitizedCharCount } = parseDocumentBlocks(rawText);
  const effectiveColumns: PageColumns = mode === 'normal' ? 1 : pageColumns;
  const contentPages = paginateBlocks(
    blocks,
    fontSizePt,
    pagesPerSheet,
    effectiveColumns,
    mode,
    images,
    boxes
  );

  if (mode === 'normal') {
    const inputWordCount = blocks.reduce((sum, b) => sum + getBlockWordCount(b, boxes), 0);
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
    sanitizedCharCount,
    boxes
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

function serializeRunsToMarkup(runs: InlineSpan[], baseBold: boolean): string {
  return runs
    .map((span) => {
      if (!span.text) return '';
      const match = span.text.match(/^(\s*)([\s\S]*?)(\s*)$/);
      if (!match || !match[2]) return span.text;
      const [, leading, core, trailing] = match;
      let out = core;
      if (span.script === 'sup') out = `<sup>${out}</sup>`;
      if (span.script === 'sub') out = `<sub>${out}</sub>`;
      if (span.fontFamily) out = `<ff=${span.fontFamily}>${out}</ff>`;
      if (span.highlight) out = `<bg=${span.highlight}>${out}</bg>`;
      if (span.color) out = `<c=${span.color}>${out}</c>`;
      if (span.fontSizePt !== undefined) out = `<fs=${span.fontSizePt}>${out}</fs>`;
      if (span.underline) out = `<u>${out}</u>`;
      if (span.italic) out = `*${out}*`;
      if (span.bold && !baseBold) out = `**${out}**`;
      return `${leading}${out}${trailing}`;
    })
    .join('');
}

function appendRunsSmart(target: InlineSpan[], incoming: InlineSpan[]) {
  if (incoming.length === 0) return;
  const prev = target[target.length - 1];
  const prevText = prev?.text ?? '';
  const nextText = incoming[0]?.text ?? '';
  const prevCp = prevText.length > 0 ? (Array.from(prevText).pop()?.codePointAt(0) ?? 0) : 0;
  const nextCp = nextText.length > 0 ? (nextText.codePointAt(0) ?? 0) : 0;
  const needSpace = prevText.length > 0 && !(isCjkCodePoint(prevCp) && isCjkCodePoint(nextCp));

  incoming.forEach((span, idx) => {
    const chunk = (idx === 0 && needSpace ? ' ' : '') + span.text;
    const last = target[target.length - 1];
    if (
      last &&
      last.bold === span.bold &&
      last.italic === span.italic &&
      last.underline === span.underline &&
      last.fontSizePt === span.fontSizePt &&
      last.script === span.script &&
      last.color === span.color &&
      last.highlight === span.highlight &&
      last.fontFamily === span.fontFamily
    ) {
      last.text += chunk;
    } else {
      const copy: InlineSpan = {
        text: chunk,
        bold: span.bold,
        italic: span.italic,
        underline: span.underline,
      };
      if (span.fontSizePt !== undefined) copy.fontSizePt = span.fontSizePt;
      if (span.script !== undefined) copy.script = span.script;
      if (span.color !== undefined) copy.color = span.color;
      if (span.highlight !== undefined) copy.highlight = span.highlight;
      if (span.fontFamily !== undefined) copy.fontFamily = span.fontFamily;
      target.push(copy);
    }
  });
}

function wrapBlockMetaCanonical(
  content: string,
  meta: {
    align?: TextAlign;
    lineHeightMult?: number;
    spaceBeforePt?: number;
    spaceAfterPt?: number;
  }
): string {
  const parts: string[] = [];
  if (meta.align) parts.push(`align=${meta.align}`);
  if (meta.lineHeightMult !== undefined) parts.push(`ls=${meta.lineHeightMult}`);
  if (meta.spaceBeforePt !== undefined && meta.spaceBeforePt > 0) parts.push(`sb=${meta.spaceBeforePt}`);
  if (meta.spaceAfterPt !== undefined && meta.spaceAfterPt > 0) parts.push(`sa=${meta.spaceAfterPt}`);
  if (parts.length === 0) return content;
  if (parts.length === 1 && meta.align) return `<align=${meta.align}>${content}</align>`;
  return `<blk ${parts.join(' ')}>${content}</blk>`;
}

function linesToCanonicalBlocks(lines: PageLine[]): string[] {
  const blocks: string[] = [];
  let curKind: BlockKind | null = null;
  let curAlign: TextAlign | undefined;
  let curLs: number | undefined;
  let curSb: number | undefined;
  let curSa: number | undefined;
  let curIndent: number | undefined;
  let curRuns: InlineSpan[] = [];
  let curBlockIdx: number | undefined;

  const flush = () => {
    if (!curKind) return;
    if (curKind === 'divider') {
      blocks.push('---');
    } else {
      const isHeading = curKind === 'heading1' || curKind === 'heading2';
      const inner = serializeRunsToMarkup(curRuns, isHeading).trim();
      if (inner) {
        const prefix =
          curKind === 'heading1'
            ? '# '
            : curKind === 'heading2'
              ? '## '
              : curKind === 'listItem'
                ? '  '.repeat(curIndent ?? 0)
                : '';
        const textWithPrefix = `${prefix}${inner}`;
        blocks.push(
          wrapBlockMetaCanonical(textWithPrefix, {
            align: curAlign,
            lineHeightMult: curLs,
            spaceBeforePt: curSb,
            spaceAfterPt: curSa,
          })
        );
      }
    }
    curKind = null;
    curAlign = undefined;
    curLs = undefined;
    curSb = undefined;
    curSa = undefined;
    curIndent = undefined;
    curRuns = [];
    curBlockIdx = undefined;
  };

  for (const line of lines) {
    // Skip inner rendered lines belonging to a box/table; emit [[BOX:id]] once at anchor
    if (line.inBox) continue;
    if (line.isBoxAnchor && line.boxId) {
      flush();
      blocks.push(makeBoxMarker(line.boxId));
      continue;
    }
    if (line.kind === 'image' && line.image) {
      flush();
      blocks.push(makeImageMarker(line.image.id));
      continue;
    }
    if (line.kind === 'divider') {
      flush();
      blocks.push('---');
      continue;
    }
    const sameContinuation =
      curKind === line.kind &&
      !line.startsBlock &&
      curBlockIdx !== undefined &&
      line.sourceBlockIndex === curBlockIdx;
    if (sameContinuation) {
      appendRunsSmart(curRuns, line.runs);
    } else {
      flush();
      curKind = line.kind;
      curAlign = line.align;
      curLs = line.lineHeightMult;
      curSb = line.spaceBeforePt;
      curSa = line.spaceAfterPt;
      curIndent = line.listIndentLevel;
      curBlockIdx = line.sourceBlockIndex;
      curRuns = line.runs.map((r) => ({ ...r }));
    }
  }
  flush();
  return blocks;
}

/**
 * Serializes a single LogicalPage back into exact editable canonical PrintFlow markup
 * preserving headings, dividers, images, alignment, Unicode text, and inline formatting.
 */
export function serializePageToCanonical(page: LogicalPage): string {
  if (page.isBlank || page.lines.length === 0) return '';
  return linesToCanonicalBlocks(page.lines).join('\n\n');
}

/**
 * Resolves the reading-order index (0-based into plan.contentPages) for a displayed
 * physical page number under the current layout & sequence.
 */
export function findReadingOrderIndexForPageNumber(
  plan: DocumentPlan,
  displayedPageNumber: number
): number {
  if (plan.mode === 'normal') {
    const idx = plan.contentPages.findIndex((p) => p.pageNumber === displayedPageNumber);
    return idx;
  }
  const idx = plan.fullCutSequence.indexOf(displayedPageNumber);
  return idx;
}

/**
 * Replaces the content of a single logical/displayed page inside the canonical document
 * WITHOUT losing, duplicating, or scrambling text on surrounding pages or breaking
 * the 4-page / 6-page reading sequence.
 */
export function replaceLogicalPageInDocument(
  plan: DocumentPlan,
  displayedPageNumber: number,
  editedCanonical: string
): string {
  const readingIdx = findReadingOrderIndexForPageNumber(plan, displayedPageNumber);
  if (readingIdx < 0) return '';

  const pageList = plan.contentPages;
  // If user edited a blank padded page beyond contentPages, append it cleanly
  if (readingIdx >= pageList.length) {
    const allLines = pageList.flatMap((p) => p.lines);
    const existing = linesToCanonicalBlocks(allLines).join('\n\n');
    const trimmedEdited = editedCanonical.trim();
    if (!trimmedEdited) return existing;
    return existing ? `${existing}\n\n${trimmedEdited}` : trimmedEdited;
  }

  const beforeLines = pageList.slice(0, readingIdx).flatMap((p) => p.lines);
  const targetPage = pageList[readingIdx];
  const afterLines = pageList.slice(readingIdx + 1).flatMap((p) => p.lines);

  const beforeText = linesToCanonicalBlocks(beforeLines).join('\n\n');
  const editedText = editedCanonical.trim();
  const afterText = linesToCanonicalBlocks(afterLines).join('\n\n');

  const isSpecialBlockStart = (s: string) =>
    s.startsWith('# ') ||
    s.startsWith('## ') ||
    s.startsWith('---') ||
    s.startsWith('[[IMAGE:') ||
    s.startsWith('[[BOX:') ||
    s.startsWith('<align=') ||
    s.startsWith('<blk ');

  const isSpecialBlockEnd = (s: string) => {
    const lastLine = s.split('\n\n').pop() ?? '';
    return (
      lastLine.startsWith('# ') ||
      lastLine.startsWith('## ') ||
      lastLine.startsWith('---') ||
      lastLine.startsWith('[[IMAGE:') ||
      lastLine.startsWith('[[BOX:') ||
      lastLine.startsWith('<align=') ||
      lastLine.startsWith('<blk ')
    );
  };

  const joinParts = (left: string, right: string, continuesParagraph: boolean): string => {
    if (!left) return right;
    if (!right) return left;
    if (continuesParagraph && !isSpecialBlockEnd(left) && !isSpecialBlockStart(right)) {
      const lCp = Array.from(left).pop()?.codePointAt(0) ?? 0;
      const rCp = right.codePointAt(0) ?? 0;
      return isCjkCodePoint(lCp) && isCjkCodePoint(rCp) ? `${left}${right}` : `${left} ${right}`;
    }
    return `${left}\n\n${right}`;
  };

  const targetContinuesFromPrev = Boolean(
    targetPage.lines[0] &&
      !targetPage.lines[0].startsBlock &&
      beforeLines.length > 0 &&
      beforeLines[beforeLines.length - 1].sourceBlockIndex ===
        targetPage.lines[0].sourceBlockIndex
  );

  const nextPage = pageList[readingIdx + 1];
  const nextContinuesFromTarget = Boolean(
    nextPage?.lines[0] &&
      !nextPage.lines[0].startsBlock &&
      targetPage.lines.length > 0 &&
      targetPage.lines[targetPage.lines.length - 1].sourceBlockIndex ===
        nextPage.lines[0].sourceBlockIndex
  );

  let merged = '';
  if (editedText) {
    merged = joinParts(beforeText, editedText, targetContinuesFromPrev);
    merged = joinParts(merged, afterText, nextContinuesFromTarget);
  } else {
    // If target page was cleared entirely, check if before and after belonged to the same paragraph
    merged = joinParts(
      beforeText,
      afterText,
      targetContinuesFromPrev && nextContinuesFromTarget
    );
  }

  return merged;
}
