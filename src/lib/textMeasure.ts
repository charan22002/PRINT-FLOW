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
 * Exact HarfBuzz-measured advance ratios (em units) for NotoSansTelugu-Regular.ttf
 * consonants (0x0C15..0x0C39) and independent vowels (0x0C05..0x0C14).
 */
const TELUGU_ADVANCE_EM: Record<number, number> = {
  // Independent vowels అ..ఔ
  0x0c05: 0.8, 0x0c06: 0.8, 0x0c07: 0.69, 0x0c08: 0.99, 0x0c09: 0.8,
  0x0c0a: 1.09, 0x0c0b: 1.44, 0x0c0c: 0.88, 0x0c0e: 0.71, 0x0c0f: 0.71,
  0x0c10: 0.73, 0x0c12: 0.73, 0x0c13: 0.73, 0x0c14: 0.73,
  // Consonants క..హ
  0x0c15: 0.522, 0x0c16: 0.76, 0x0c17: 0.58, 0x0c18: 1.06, 0x0c19: 0.73,
  0x0c1a: 0.76, 0x0c1b: 0.76, 0x0c1c: 0.73, 0x0c1d: 1.29, 0x0c1e: 0.98,
  0x0c1f: 0.77, 0x0c20: 0.59, 0x0c21: 0.74, 0x0c22: 0.74, 0x0c23: 0.83,
  0x0c24: 0.78, 0x0c25: 0.71, 0x0c26: 0.71, 0x0c27: 0.71, 0x0c28: 0.7,
  0x0c2a: 0.71, 0x0c2b: 0.71, 0x0c2c: 0.75, 0x0c2d: 0.75, 0x0c2e: 1.06,
  0x0c2f: 1.29, 0x0c30: 0.59, 0x0c31: 0.82, 0x0c32: 0.71, 0x0c33: 0.65,
  0x0c34: 0.81, 0x0c35: 0.71, 0x0c36: 0.55, 0x0c37: 0.71, 0x0c38: 0.7,
  0x0c39: 1.03,
};

/**
 * Calibrated advance delta for Telugu vowel signs, anusvara, visarga, and subscript ottulu
 * measured directly from NotoSansTelugu-Regular.ttf via HarfBuzz.
 */
function getTeluguCodePointAdvanceEm(
  cp: number,
  prevWasVirama: boolean,
  isBold: boolean
): number | null {
  if (cp < 0x0c00 || cp > 0x0c7f) return null;
  const boldScale = isBold ? 1.08 : 1.0;

  // Combining/zero-width marks (virama, top/bottom vowel signs i, ii, e, ee, ai, lengths)
  if (
    cp === 0x0c00 ||
    cp === 0x0c04 ||
    cp === 0x0c3f ||
    cp === 0x0c40 ||
    cp === 0x0c46 ||
    cp === 0x0c47 ||
    cp === 0x0c48 ||
    cp === 0x0c4d ||
    cp === 0x0c55 ||
    cp === 0x0c56
  ) {
    return 0;
  }
  // Anusvara & visarga
  if (cp === 0x0c02) return 0.51 * boldScale; // ం
  if (cp === 0x0c03) return 0.3 * boldScale; // ః
  if (cp === 0x0c01) return 0.35 * boldScale; // ఁ

  // Spacing vowel signs (real HarfBuzz deltas on Noto Sans Telugu)
  if (cp === 0x0c3e || cp === 0x0c41) return 0.35 * boldScale; // ా, ు
  if (cp === 0x0c42 || cp === 0x0c44) return 0.67 * boldScale; // ూ, ౄ
  if (cp === 0x0c43) return 0.4 * boldScale; // ృ
  if (cp === 0x0c4a || cp === 0x0c4b || cp === 0x0c4c) return 0.25 * boldScale; // ొ, ో, ౌ

  // Subscript ottu consonants after virama (0x0C4D)
  // Wide right-side ottulu (య, వ, క, మ, స) add ~0.44 em; below ottulu (ర, త, న, ల, etc.) add ~0.06 em
  if (prevWasVirama && cp >= 0x0c15 && cp <= 0x0c39) {
    if (cp === 0x0c2f || cp === 0x0c35 || cp === 0x0c15 || cp === 0x0c2e || cp === 0x0c38) {
      return 0.44 * boldScale;
    }
    return 0.08 * boldScale;
  }

  return (TELUGU_ADVANCE_EM[cp] ?? 0.72) * boldScale;
}

/**
 * Calibrated advance delta for Devanagari (Hindi/Marathi/Sanskrit) vowel signs & conjuncts
 * measured from NotoSansDevanagari-Regular.ttf via HarfBuzz.
 */
function getDevanagariCodePointAdvanceEm(
  cp: number,
  prevWasVirama: boolean,
  isBold: boolean
): number | null {
  if (cp < 0x0900 || cp > 0x097f) return null;
  const boldScale = isBold ? 1.05 : 1.0;

  if (
    cp === 0x0901 ||
    cp === 0x0902 ||
    cp === 0x093c ||
    cp === 0x0941 ||
    cp === 0x0942 ||
    cp === 0x0943 ||
    cp === 0x0944 ||
    cp === 0x0945 ||
    cp === 0x0946 ||
    cp === 0x0947 ||
    cp === 0x0948 ||
    cp === 0x094d
  ) {
    return 0;
  }
  if (cp === 0x093e || cp === 0x093f || cp === 0x0940 || cp === 0x094b || cp === 0x094c) {
    return 0.26 * boldScale;
  }
  if (prevWasVirama && cp >= 0x0915 && cp <= 0x0939) {
    // Subscript ra (र) has ~0 advance; other conjunct followers average ~0.30 em
    return (cp === 0x0930 ? 0 : 0.3) * boldScale;
  }
  return 0.63 * boldScale;
}

/**
 * Calibrated advance delta for Kannada vowel signs & ottulu
 * measured from NotoSansKannada-Regular.ttf via HarfBuzz.
 */
function getKannadaCodePointAdvanceEm(
  cp: number,
  prevWasVirama: boolean,
  isBold: boolean
): number | null {
  if (cp < 0x0c80 || cp > 0x0cff) return null;
  const boldScale = isBold ? 1.06 : 1.0;

  if (cp === 0x0cbf || cp === 0x0cc6 || cp === 0x0ccd || cp === 0x0cd5 || cp === 0x0cd6) {
    return 0;
  }
  if (cp === 0x0c82) return 0.55 * boldScale;
  if (cp === 0x0cbe || cp === 0x0cc0 || cp === 0x0cc7 || cp === 0x0ccc) return 0.43 * boldScale;
  if (cp === 0x0cc1) return 0.36 * boldScale;
  if (cp === 0x0cc2 || cp === 0x0cca) return 0.74 * boldScale;
  if (cp === 0x0ccb) return 1.1 * boldScale;
  if (cp === 0x0cc8) return 0.18 * boldScale;
  if (prevWasVirama && cp >= 0x0c95 && cp <= 0x0cb9) {
    return 0.18 * boldScale;
  }
  return 0.78 * boldScale;
}

/**
 * Fallback deterministic width estimate per code point covering ALL Unicode scripts.
 */
function estimateUnicodeWidthPt(text: string, fontSizePt: number, isBold: boolean): number {
  const table = isBold ? LATIN_BOLD_WIDTHS : LATIN_WIDTHS;
  const cjkPref = getPreferredCjkFamily(text);
  let totalEm = 0;
  let prevCp = 0;

  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    const ch = String.fromCodePoint(cp);
    if (cp > 0xffff) i++;

    const prevWasVirama = prevCp === 0x0c4d || prevCp === 0x094d || prevCp === 0x0ccd;

    // Exact HarfBuzz-calibrated Telugu, Devanagari, and Kannada advances
    const teAdv = getTeluguCodePointAdvanceEm(cp, prevWasVirama, isBold);
    if (teAdv !== null) {
      totalEm += teAdv;
      prevCp = cp;
      continue;
    }
    const dvAdv = getDevanagariCodePointAdvanceEm(cp, prevWasVirama, isBold);
    if (dvAdv !== null) {
      totalEm += dvAdv;
      prevCp = cp;
      continue;
    }
    const knAdv = getKannadaCodePointAdvanceEm(cp, prevWasVirama, isBold);
    if (knAdv !== null) {
      totalEm += knAdv;
      prevCp = cp;
      continue;
    }

    if (isZeroWidthMark(cp)) {
      prevCp = cp;
      continue;
    }

    prevCp = cp;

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
      totalEm += isBold ? 0.61 : 0.56;
    } else if (fam === 'arabic') {
      totalEm += 0.45 * (isBold ? 1.04 : 1.0);
    } else {
      totalEm += FONT_REGISTRY[fam].approxAdvanceEm * (isBold ? 1.04 : 1.0);
    }
  }

  return totalEm * fontSizePt;
}

/**
 * Measures text width in PDF points across ALL Unicode scripts & math symbols.
 * Calibrated directly against real Noto Sans / HarfBuzz shaped widths so lines fill
 * the available printable width naturally without premature wrapping or right-edge overflow.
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
    return (totalUnits / 1000) * fontSizePt * 1.01;
  }

  // For multilingual/complex scripts, use the HarfBuzz-calibrated estimator,
  // preferring Canvas measureText when available with a minimal 1.015–1.02 safety margin.
  const estimated = estimateUnicodeWidthPt(text, fontSizePt, isBold);
  const ctx = getMeasureCanvasContext();
  if (ctx) {
    try {
      const weight = isBold ? '700' : '400';
      ctx.font = `${weight} ${fontSizePt}px "Noto Sans", "Noto Sans Math", "Noto Sans Telugu", "Noto Sans Devanagari", "Noto Sans Tamil", "Noto Sans Kannada", "Noto Sans Malayalam", "Noto Sans Bengali", "Noto Sans Gujarati", "Noto Sans Gurmukhi", "Noto Sans Arabic", "Noto Sans SC", "Noto Sans JP", "Noto Sans KR", sans-serif`;
      const measured = ctx.measureText(text).width;
      return Math.max(measured, estimated * 0.99) * 1.02;
    } catch {
      // Fallback to estimator
    }
  }

  return estimated * 1.035;
}
