import {
  FONT_REGISTRY,
  getFontFamilyForCodePoint,
  getPreferredCjkFamily,
  normalizeUnicodeText,
} from './unicodeFonts';

/**
 * Noto Sans / Latin glyph widths (per 1000 em units) for deterministic
 * synchronous line wrapping that matches embedded Noto Sans & PDF output.
 */
const LATIN_WIDTHS: Record<string, number> = {
  ' ': 260, '!': 269, '"': 386, '#': 643, '$': 572, '%': 833, '&': 722, "'": 225,
  '(': 301, ')': 301, '*': 488, '+': 572, ',': 269, '-': 322, '.': 269, '/': 368,
  '0': 572, '1': 572, '2': 572, '3': 572, '4': 572, '5': 572, '6': 572, '7': 572,
  '8': 572, '9': 572, ':': 269, ';': 269, '<': 572, '=': 572, '>': 572, '?': 450,
  '@': 932,
  'A': 640, 'B': 646, 'C': 629, 'D': 726, 'E': 560, 'F': 524, 'G': 727, 'H': 737,
  'I': 339, 'J': 306, 'K': 620, 'L': 518, 'M': 904, 'N': 755, 'O': 778, 'P': 605,
  'Q': 778, 'R': 622, 'S': 547, 'T': 557, 'U': 729, 'V': 611, 'W': 924, 'X': 594,
  'Y': 555, 'Z': 573,
  '[': 332, '\\': 368, ']': 332, '^': 572, '_': 435, '`': 360,
  'a': 561, 'b': 615, 'c': 480, 'd': 615, 'e': 564, 'f': 343, 'g': 612, 'h': 618,
  'i': 258, 'j': 258, 'k': 544, 'l': 258, 'm': 930, 'n': 618, 'o': 605, 'p': 615,
  'q': 615, 'r': 413, 's': 478, 't': 360, 'u': 618, 'v': 507, 'w': 781, 'x': 524,
  'y': 508, 'z': 480,
  '{': 360, '|': 549, '}': 360, '~': 572,
};

const LATIN_BOLD_WIDTHS: Record<string, number> = {
  ' ': 260, '!': 299, '"': 464, '#': 643, '$': 572, '%': 860, '&': 765, "'": 272,
  '(': 338, ')': 338, '*': 520, '+': 572, ',': 290, '-': 322, '.': 290, '/': 392,
  '0': 572, '1': 572, '2': 572, '3': 572, '4': 572, '5': 572, '6': 572, '7': 572,
  '8': 572, '9': 572, ':': 290, ';': 290, '<': 572, '=': 572, '>': 572, '?': 480,
  '@': 950,
  'A': 688, 'B': 670, 'C': 641, 'D': 740, 'E': 575, 'F': 541, 'G': 735, 'H': 761,
  'I': 379, 'J': 329, 'K': 667, 'L': 549, 'M': 936, 'N': 779, 'O': 788, 'P': 635,
  'Q': 788, 'R': 659, 'S': 557, 'T': 584, 'U': 745, 'V': 655, 'W': 962, 'X': 648,
  'Y': 602, 'Z': 596,
  '[': 356, '\\': 392, ']': 356, '^': 572, '_': 450, '`': 380,
  'a': 596, 'b': 637, 'c': 507, 'd': 637, 'e': 585, 'f': 386, 'g': 629, 'h': 648,
  'i': 295, 'j': 295, 'k': 597, 'l': 295, 'm': 964, 'n': 648, 'o': 627, 'p': 637,
  'q': 637, 'r': 449, 's': 506, 't': 403, 'u': 648, 'v': 556, 'w': 836, 'x': 575,
  'y': 555, 'z': 511,
  '{': 390, '|': 560, '}': 390, '~': 572,
};

/**
 * Checks if a Unicode code point is a zero-width combining mark, vowel sign,
 * virama/halant, harakat, ZWJ, or ZWNJ (should NOT add standalone advance width).
 */
function isZeroWidthMark(cp: number): boolean {
  if (cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0xfeff) return true;
  if (cp >= 0x0300 && cp <= 0x036f) return true; // Combining diacritical marks
  if (cp >= 0x0591 && cp <= 0x05bd) return true; // Hebrew niqqud
  if (cp >= 0x0610 && cp <= 0x061a) return true; // Arabic marks
  if (cp >= 0x064b && cp <= 0x065f) return true; // Arabic harakat / Urdu marks
  if (cp === 0x0670) return true;
  // Telugu combining vowel signs / virama / chandrabindu / anusvara (partial zero-width)
  if (cp === 0x0c00 || cp === 0x0c04 || cp === 0x0c3e || cp === 0x0c3f || cp === 0x0c40) return true;
  if (cp >= 0x0c46 && cp <= 0x0c56) return true;
  // Devanagari combining vowel signs / halant / nukta / anusvara
  if (cp === 0x0901 || cp === 0x0902 || cp === 0x093c || cp === 0x094d) return true;
  if (cp >= 0x0941 && cp <= 0x0948) return true;
  // Kannada / Tamil / Malayalam / Bengali / Gujarati / Gurmukhi halants & top/bottom marks
  if (cp === 0x09bc || cp === 0x09cd || cp === 0x0a3c || cp === 0x0a4d || cp === 0x0abc || cp === 0x0acd) return true;
  if (cp === 0x0b3c || cp === 0x0b4d || cp === 0x0bcd || cp === 0x0c4d || cp === 0x0ccd || cp === 0x0d4d) return true;
  if (cp === 0x0dca) return true; // Sinhala al-lakuna
  // Thai / Lao above/below marks
  if (cp === 0x0e31 || (cp >= 0x0e34 && cp <= 0x0e3a) || (cp >= 0x0e47 && cp <= 0x0e4e)) return true;
  if (cp === 0x0eb1 || (cp >= 0x0eb4 && cp <= 0x0ebc) || (cp >= 0x0ec8 && cp <= 0x0ecd)) return true;
  // Combining marks for symbols & variation selectors
  if (cp >= 0x20d0 && cp <= 0x20ff) return true;
  if (cp >= 0xfe00 && cp <= 0xfe0f) return true;
  return false;
}

/**
 * Non-destructive Unicode normalizer replacing the legacy WinAnsi stripper.
 * Preserves ALL world languages, RTL text, Indic guninthalu/ottulu, ZWJ/ZWNJ,
 * mathematical symbols, fractions, Greek letters, super/subscripts, and currency signs.
 */
export function sanitizeForPdf(input: string): { text: string; replacedCount: number } {
  return {
    text: normalizeUnicodeText(input),
    replacedCount: 0,
  };
}

let cachedCanvasCtx: CanvasRenderingContext2D | null | undefined;
function getMeasureCanvasContext(): CanvasRenderingContext2D | null {
  if (cachedCanvasCtx !== undefined) return cachedCanvasCtx;
  if (typeof document === 'undefined') {
    cachedCanvasCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    cachedCanvasCtx = canvas.getContext('2d');
  } catch {
    cachedCanvasCtx = null;
  }
  return cachedCanvasCtx;
}

/**
 * Fallback deterministic width estimate per code point covering ALL Unicode scripts.
 */
function estimateUnicodeWidthPt(text: string, fontSizePt: number, isBold: boolean): number {
  const table = isBold ? LATIN_BOLD_WIDTHS : LATIN_WIDTHS;
  const cjkPref = getPreferredCjkFamily(text);
  let totalEm = 0;

  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    const ch = String.fromCodePoint(cp);
    if (cp > 0xffff) i++;

    if (isZeroWidthMark(cp)) {
      continue;
    }

    if (cp < 0x80 && ch in table) {
      totalEm += table[ch] / 1000;
      continue;
    }

    // Subscript / superscript glyphs are slightly narrower
    if ((cp >= 0x2070 && cp <= 0x209f) || cp === 0x00b2 || cp === 0x00b3 || cp === 0x00b9) {
      totalEm += 0.42;
      continue;
    }

    // Common typographic symbols
    if (cp === 0x2014 || cp === 0x2015) {
      totalEm += 1.0; // em-dash
      continue;
    }
    if (cp === 0x2013 || cp === 0x2212) {
      totalEm += 0.56; // en-dash / minus
      continue;
    }
    if (cp === 0x2026) {
      totalEm += 0.82; // ellipsis
      continue;
    }
    if (cp >= 0x2018 && cp <= 0x201f) {
      totalEm += 0.36; // smart quotes
      continue;
    }

    // Currency symbols
    if (cp === 0x20b9 || cp === 0x20ac || cp === 0x00a3 || cp === 0x00a5 || cp === 0x20a9 || cp === 0x20bf) {
      totalEm += 0.62;
      continue;
    }

    // Script-calibrated fallback advance
    const fam = getFontFamilyForCodePoint(cp, cjkPref);
    if (fam === 'latin') {
      // Extended Latin, Cyrillic, Greek
      totalEm += isBold ? 0.62 : 0.58;
    } else {
      totalEm += FONT_REGISTRY[fam].approxAdvanceEm * (isBold ? 1.04 : 1.0);
    }
  }

  return totalEm * fontSizePt;
}

/**
 * Measures text width in PDF points across ALL Unicode scripts & math symbols.
 * Uses a real Noto-aware heuristic plus a slight safety margin (1.03–1.05) so shaped
 * Indic/Arabic/CJK/Math text NEVER clips or overflows the right cell edge in PDF or Preview.
 */
export function measureTextWidthPt(text: string, fontSizePt: number, isBold = false): number {
  if (!text) return 0;

  // Check if pure ASCII for ultra-fast, exact Noto Sans metrics
  let isAscii = true;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) >= 0x80) {
      isAscii = false;
      break;
    }
  }

  if (isAscii) {
    const table = isBold ? LATIN_BOLD_WIDTHS : LATIN_WIDTHS;
    let totalUnits = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      totalUnits += ch in table ? table[ch] : 560;
    }
    return (totalUnits / 1000) * fontSizePt * 1.02;
  }

  // For multilingual/complex scripts, use the conservative script-aware estimator,
  // taking the max against Canvas measureText (if available) to prevent PDF/preview clipping.
  const estimated = estimateUnicodeWidthPt(text, fontSizePt, isBold);
  const ctx = getMeasureCanvasContext();
  if (ctx) {
    try {
      const weight = isBold ? '700' : '400';
      ctx.font = `${weight} ${fontSizePt}px "Noto Sans", "Noto Sans Math", "Noto Sans Telugu", "Noto Sans Devanagari", "Noto Sans Tamil", "Noto Sans Kannada", "Noto Sans Malayalam", "Noto Sans Bengali", "Noto Sans Gujarati", "Noto Sans Gurmukhi", "Noto Sans Arabic", "Noto Sans SC", "Noto Sans JP", "Noto Sans KR", sans-serif`;
      const measured = ctx.measureText(text).width;
      return Math.max(measured, estimated * 0.96) * 1.04;
    } catch {
      // Fallback to estimator
    }
  }

  return estimated * 1.05;
}
