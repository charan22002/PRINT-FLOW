/**
 * Universal Unicode script detection, Noto font registry, grapheme segmentation,
 * and non-destructive text normalization for CJ PrintFlow.
 *
 * All bundled fonts are SIL Open Font License (OFL 1.1) Google Noto fonts.
 */

export type FontFamilyKey =
  | 'latin'
  | 'math'
  | 'symbols'
  | 'symbols2'
  | 'telugu'
  | 'devanagari'
  | 'tamil'
  | 'kannada'
  | 'malayalam'
  | 'bengali'
  | 'gujarati'
  | 'gurmukhi'
  | 'oriya'
  | 'sinhala'
  | 'arabic'
  | 'hebrew'
  | 'thai'
  | 'lao'
  | 'khmer'
  | 'myanmar'
  | 'armenian'
  | 'georgian'
  | 'ethiopic'
  | 'cjk-sc'
  | 'cjk-tc'
  | 'cjk-jp'
  | 'cjk-kr';

export type FontVariant = 'regular' | 'bold' | 'italic' | 'boldItalic';

export interface FontFamilySpec {
  key: FontFamilyKey;
  /** CSS/OOXML family name */
  familyName: string;
  /** HarfBuzz OpenType script tag (ISO 15924) */
  hbScript?: string;
  /** True for right-to-left scripts */
  isRtl: boolean;
  /** True for scripts needing taller line boxes (guninthalu/ottulu/matras/harakat) */
  needsTallLineHeight: boolean;
  /** True for East Asian scripts that wrap cleanly without spaces */
  isEastAsia: boolean;
  /** Average glyph advance ratio (em units) for fast synchronous width estimation */
  approxAdvanceEm: number;
  /** URLs per available variant (relative /fonts/* or CORS-enabled CDN) */
  urls: {
    regular: string;
    bold?: string;
    italic?: string;
    boldItalic?: string;
  };
  /** Optional fallback CDN URLs (used if primary CDN fails) */
  fallbackUrls?: {
    regular?: string[];
    bold?: string[];
  };
}

export const FONT_REGISTRY: Record<FontFamilyKey, FontFamilySpec> = {
  latin: {
    key: 'latin',
    familyName: 'Noto Sans',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: false,
    approxAdvanceEm: 0.56,
    urls: {
      regular: '/fonts/NotoSans-Regular.ttf',
      bold: '/fonts/NotoSans-Bold.ttf',
      italic: '/fonts/NotoSans-Italic.ttf',
      boldItalic: '/fonts/NotoSans-BoldItalic.ttf',
    },
  },
  math: {
    key: 'math',
    familyName: 'Noto Sans Math',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.68,
    urls: {
      regular: '/fonts/NotoSansMath-Regular.ttf',
    },
  },
  symbols: {
    key: 'symbols',
    familyName: 'Noto Sans Symbols',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: false,
    approxAdvanceEm: 0.72,
    urls: {
      regular: '/fonts/NotoSansSymbols-Regular.ttf',
      bold: '/fonts/NotoSansSymbols-Bold.ttf',
    },
  },
  symbols2: {
    key: 'symbols2',
    familyName: 'Noto Sans Symbols 2',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: false,
    approxAdvanceEm: 0.76,
    urls: {
      regular: '/fonts/NotoSansSymbols2-Regular.ttf',
    },
  },
  telugu: {
    key: 'telugu',
    familyName: 'Noto Sans Telugu',
    hbScript: 'Telu',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.68,
    urls: {
      regular: '/fonts/NotoSansTelugu-Regular.ttf',
      bold: '/fonts/NotoSansTelugu-Bold.ttf',
    },
  },
  devanagari: {
    key: 'devanagari',
    familyName: 'Noto Sans Devanagari',
    hbScript: 'Deva',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.64,
    urls: {
      regular: '/fonts/NotoSansDevanagari-Regular.ttf',
      bold: '/fonts/NotoSansDevanagari-Bold.ttf',
    },
  },
  tamil: {
    key: 'tamil',
    familyName: 'Noto Sans Tamil',
    hbScript: 'Taml',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.72,
    urls: {
      regular: '/fonts/NotoSansTamil-Regular.ttf',
      bold: '/fonts/NotoSansTamil-Bold.ttf',
    },
  },
  kannada: {
    key: 'kannada',
    familyName: 'Noto Sans Kannada',
    hbScript: 'Knda',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.7,
    urls: {
      regular: '/fonts/NotoSansKannada-Regular.ttf',
      bold: '/fonts/NotoSansKannada-Bold.ttf',
    },
  },
  malayalam: {
    key: 'malayalam',
    familyName: 'Noto Sans Malayalam',
    hbScript: 'Mlym',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.78,
    urls: {
      regular: '/fonts/NotoSansMalayalam-Regular.ttf',
      bold: '/fonts/NotoSansMalayalam-Bold.ttf',
    },
  },
  bengali: {
    key: 'bengali',
    familyName: 'Noto Sans Bengali',
    hbScript: 'Beng',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.66,
    urls: {
      regular: '/fonts/NotoSansBengali-Regular.ttf',
      bold: '/fonts/NotoSansBengali-Bold.ttf',
    },
  },
  gujarati: {
    key: 'gujarati',
    familyName: 'Noto Sans Gujarati',
    hbScript: 'Gujr',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.64,
    urls: {
      regular: '/fonts/NotoSansGujarati-Regular.ttf',
      bold: '/fonts/NotoSansGujarati-Bold.ttf',
    },
  },
  gurmukhi: {
    key: 'gurmukhi',
    familyName: 'Noto Sans Gurmukhi',
    hbScript: 'Guru',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.64,
    urls: {
      regular: '/fonts/NotoSansGurmukhi-Regular.ttf',
      bold: '/fonts/NotoSansGurmukhi-Bold.ttf',
    },
  },
  oriya: {
    key: 'oriya',
    familyName: 'Noto Sans Oriya',
    hbScript: 'Orya',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.68,
    urls: {
      regular: '/fonts/NotoSansOriya-Regular.ttf',
      bold: '/fonts/NotoSansOriya-Bold.ttf',
    },
  },
  sinhala: {
    key: 'sinhala',
    familyName: 'Noto Sans Sinhala',
    hbScript: 'Sinh',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.72,
    urls: {
      regular: '/fonts/NotoSansSinhala-Regular.ttf',
      bold: '/fonts/NotoSansSinhala-Bold.ttf',
    },
  },
  arabic: {
    key: 'arabic',
    familyName: 'Noto Sans Arabic',
    hbScript: 'Arab',
    isRtl: true,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.52,
    urls: {
      regular: '/fonts/NotoSansArabic-Regular.ttf',
      bold: '/fonts/NotoSansArabic-Bold.ttf',
    },
  },
  hebrew: {
    key: 'hebrew',
    familyName: 'Noto Sans Hebrew',
    hbScript: 'Hebr',
    isRtl: true,
    needsTallLineHeight: false,
    isEastAsia: false,
    approxAdvanceEm: 0.56,
    urls: {
      regular: '/fonts/NotoSansHebrew-Regular.ttf',
      bold: '/fonts/NotoSansHebrew-Bold.ttf',
    },
  },
  thai: {
    key: 'thai',
    familyName: 'Noto Sans Thai',
    hbScript: 'Thai',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.58,
    urls: {
      regular: '/fonts/NotoSansThai-Regular.ttf',
      bold: '/fonts/NotoSansThai-Bold.ttf',
    },
  },
  lao: {
    key: 'lao',
    familyName: 'Noto Sans Lao',
    hbScript: 'Laoo',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.58,
    urls: {
      regular: '/fonts/NotoSansLao-Regular.ttf',
      bold: '/fonts/NotoSansLao-Bold.ttf',
    },
  },
  khmer: {
    key: 'khmer',
    familyName: 'Noto Sans Khmer',
    hbScript: 'Khmr',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.68,
    urls: {
      regular: '/fonts/NotoSansKhmer-Regular.ttf',
      bold: '/fonts/NotoSansKhmer-Bold.ttf',
    },
  },
  myanmar: {
    key: 'myanmar',
    familyName: 'Noto Sans Myanmar',
    hbScript: 'Mymr',
    isRtl: false,
    needsTallLineHeight: true,
    isEastAsia: false,
    approxAdvanceEm: 0.66,
    urls: {
      regular: '/fonts/NotoSansMyanmar-Regular.ttf',
      bold: '/fonts/NotoSansMyanmar-Bold.ttf',
    },
  },
  armenian: {
    key: 'armenian',
    familyName: 'Noto Sans Armenian',
    hbScript: 'Armn',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: false,
    approxAdvanceEm: 0.6,
    urls: {
      regular: '/fonts/NotoSansArmenian-Regular.ttf',
      bold: '/fonts/NotoSansArmenian-Bold.ttf',
    },
  },
  georgian: {
    key: 'georgian',
    familyName: 'Noto Sans Georgian',
    hbScript: 'Geor',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: false,
    approxAdvanceEm: 0.6,
    urls: {
      regular: '/fonts/NotoSansGeorgian-Regular.ttf',
      bold: '/fonts/NotoSansGeorgian-Bold.ttf',
    },
  },
  ethiopic: {
    key: 'ethiopic',
    familyName: 'Noto Sans Ethiopic',
    hbScript: 'Ethi',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: false,
    approxAdvanceEm: 0.72,
    urls: {
      regular: '/fonts/NotoSansEthiopic-Regular.ttf',
      bold: '/fonts/NotoSansEthiopic-Bold.ttf',
    },
  },
  'cjk-sc': {
    key: 'cjk-sc',
    familyName: 'Noto Sans SC',
    hbScript: 'Hani',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: true,
    approxAdvanceEm: 1.0,
    urls: {
      regular:
        'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf',
    },
  },
  'cjk-tc': {
    key: 'cjk-tc',
    familyName: 'Noto Sans TC',
    hbScript: 'Hani',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: true,
    approxAdvanceEm: 1.0,
    urls: {
      regular:
        'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosanstc/NotoSansTC%5Bwght%5D.ttf',
    },
  },
  'cjk-jp': {
    key: 'cjk-jp',
    familyName: 'Noto Sans JP',
    hbScript: 'Jpan',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: true,
    approxAdvanceEm: 1.0,
    urls: {
      regular:
        'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf',
    },
  },
  'cjk-kr': {
    key: 'cjk-kr',
    familyName: 'Noto Sans KR',
    hbScript: 'Kore',
    isRtl: false,
    needsTallLineHeight: false,
    isEastAsia: true,
    approxAdvanceEm: 1.0,
    urls: {
      regular:
        'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosanskr/NotoSansKR%5Bwght%5D.ttf',
    },
  },
};

/**
 * Full CSS font-family stack matching all supported scripts & math symbols.
 */
export const UNIVERSAL_CSS_FONT_STACK = [
  '"Noto Sans"',
  '"Noto Sans Math"',
  '"Noto Sans Symbols"',
  '"Noto Sans Symbols 2"',
  '"Noto Sans Telugu"',
  '"Noto Sans Devanagari"',
  '"Noto Sans Tamil"',
  '"Noto Sans Kannada"',
  '"Noto Sans Malayalam"',
  '"Noto Sans Bengali"',
  '"Noto Sans Gujarati"',
  '"Noto Sans Gurmukhi"',
  '"Noto Sans Oriya"',
  '"Noto Sans Sinhala"',
  '"Noto Sans Arabic"',
  '"Noto Sans Hebrew"',
  '"Noto Sans Thai"',
  '"Noto Sans Lao"',
  '"Noto Sans Khmer"',
  '"Noto Sans Myanmar"',
  '"Noto Sans Armenian"',
  '"Noto Sans Georgian"',
  '"Noto Sans Ethiopic"',
  '"Noto Sans SC"',
  '"Noto Sans JP"',
  '"Noto Sans KR"',
  'system-ui',
  '-apple-system',
  'sans-serif',
].join(', ');

/**
 * Non-destructive Unicode text normalizer.
 * Preserves ALL languages, ZWJ/ZWNJ (essential for Indic/Urdu/Arabic shaping),
 * mathematical expressions, Greek letters, fractions, superscripts/subscripts,
 * currency symbols, tables, bullets, and punctuation without replacing or losing characters.
 */
export function normalizeUnicodeText(input: string): string {
  if (!input) return '';
  return (
    input
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      // Remove only byte-order marks and unsafe C0 control chars (preserve \n, \t, ZWNJ \u200C, ZWJ \u200D)
      .replace(/^\uFEFF/, '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      // Expand tabs cleanly without dropping column spacing
      .replace(/\t/g, '  ')
      // Convert NBSP to regular space for clean wrapping
      .replace(/\u00A0/g, ' ')
      // Strip only invisible editor zero-width placeholder (\u200B), keep \u200C (ZWNJ) & \u200D (ZWJ)!
      .replace(/\u200B/g, '')
  );
}

/**
 * Detects whether a string contains Japanese Hiragana/Katakana or Korean Hangul
 * to disambiguate shared Han ideographs (CJK Unified Ideographs).
 */
function detectCjkPreference(text: string): 'cjk-jp' | 'cjk-kr' | 'cjk-sc' {
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    if (cp > 0xffff) i++;
    if (
      (cp >= 0x3040 && cp <= 0x30ff) || // Hiragana & Katakana
      (cp >= 0x31f0 && cp <= 0x31ff)
    ) {
      return 'cjk-jp';
    }
    if (
      (cp >= 0xac00 && cp <= 0xd7af) || // Hangul Syllables
      (cp >= 0x1100 && cp <= 0x11ff) || // Hangul Jamo
      (cp >= 0x3130 && cp <= 0x318f)
    ) {
      return 'cjk-kr';
    }
  }
  return 'cjk-sc';
}

/**
 * Maps a single Unicode code point to its primary Noto font family key.
 */
export function getFontFamilyForCodePoint(
  cp: number,
  cjkPreference: 'cjk-jp' | 'cjk-kr' | 'cjk-sc' = 'cjk-sc'
): FontFamilyKey {
  // Indic scripts
  if (cp >= 0x0c00 && cp <= 0x0c7f) return 'telugu';
  if ((cp >= 0x0900 && cp <= 0x097f) || (cp >= 0xa8e0 && cp <= 0xa8ff) || (cp >= 0x1cd0 && cp <= 0x1cff)) {
    return 'devanagari';
  }
  if ((cp >= 0x0b80 && cp <= 0x0bff) || (cp >= 0x11fc0 && cp <= 0x11fff)) return 'tamil';
  if (cp >= 0x0c80 && cp <= 0x0cff) return 'kannada';
  if (cp >= 0x0d00 && cp <= 0x0d7f) return 'malayalam';
  if (cp >= 0x0980 && cp <= 0x09ff) return 'bengali';
  if (cp >= 0x0a80 && cp <= 0x0aff) return 'gujarati';
  if (cp >= 0x0a00 && cp <= 0x0a7f) return 'gurmukhi';
  if (cp >= 0x0b00 && cp <= 0x0b7f) return 'oriya';
  if (cp >= 0x0d80 && cp <= 0x0dff) return 'sinhala';

  // Right-to-left scripts (Arabic, Persian, Urdu, Hebrew)
  if (
    (cp >= 0x0600 && cp <= 0x06ff) ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0x08a0 && cp <= 0x08ff) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  ) {
    return 'arabic';
  }
  if ((cp >= 0x0590 && cp <= 0x05ff) || (cp >= 0xfb1d && cp <= 0xfb4f)) return 'hebrew';

  // Southeast Asian scripts
  if (cp >= 0x0e00 && cp <= 0x0e7f) return 'thai';
  if (cp >= 0x0e80 && cp <= 0x0eff) return 'lao';
  if ((cp >= 0x1780 && cp <= 0x17ff) || (cp >= 0x19e0 && cp <= 0x19ff)) return 'khmer';
  if ((cp >= 0x1000 && cp <= 0x109f) || (cp >= 0xaa60 && cp <= 0xaa7f) || (cp >= 0xa9e0 && cp <= 0xa9ff)) {
    return 'myanmar';
  }

  // Other world scripts
  if ((cp >= 0x0530 && cp <= 0x058f) || (cp >= 0xfb13 && cp <= 0xfb17)) return 'armenian';
  if ((cp >= 0x10a0 && cp <= 0x10ff) || (cp >= 0x2d00 && cp <= 0x2d2f) || (cp >= 0x1c90 && cp <= 0x1cbf)) {
    return 'georgian';
  }
  if ((cp >= 0x1200 && cp <= 0x139f) || (cp >= 0x2d80 && cp <= 0x2ddf) || (cp >= 0xab00 && cp <= 0xab2f)) {
    return 'ethiopic';
  }

  // Korean Hangul
  if (
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0x1100 && cp <= 0x11ff) ||
    (cp >= 0x3130 && cp <= 0x318f) ||
    (cp >= 0xa960 && cp <= 0xa97f) ||
    (cp >= 0xd7b0 && cp <= 0xd7ff)
  ) {
    return 'cjk-kr';
  }

  // Japanese Kana
  if ((cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff) || (cp >= 0xff65 && cp <= 0xff9f)) {
    return 'cjk-jp';
  }

  // CJK Unified Ideographs, CJK Symbols/Punctuation, Fullwidth forms
  if (
    (cp >= 0x2e80 && cp <= 0x2eff) ||
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0x3100 && cp <= 0x312f) ||
    (cp >= 0x3200 && cp <= 0x32ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff64) ||
    (cp >= 0xffe0 && cp <= 0xffef) ||
    (cp >= 0x20000 && cp <= 0x2ebef)
  ) {
    return cjkPreference;
  }

  // Mathematical Operators, Supplemental Math, Arrows, Letterlike, Math Alphanumeric
  if (
    (cp >= 0x2190 && cp <= 0x21ff) || // Arrows
    (cp >= 0x2200 && cp <= 0x22ff) || // Mathematical Operators (±√∑∫≠≤≥∞≈≡...)
    (cp >= 0x27c0 && cp <= 0x27ef) || // Misc Math Symbols-A
    (cp >= 0x2900 && cp <= 0x29ff) || // Supplemental Arrows-B & Misc Math Symbols-B
    (cp >= 0x2a00 && cp <= 0x2aff) || // Supplemental Mathematical Operators
    (cp >= 0x2100 && cp <= 0x214f) || // Letterlike Symbols (ℏ, ℓ, ℝ, ℕ, ℤ, ℚ, ℂ, ℃)
    (cp >= 0x1d400 && cp <= 0x1d7ff) || // Mathematical Alphanumeric Symbols
    cp === 0x2032 || // prime ′
    cp === 0x2033 || // double prime ″
    cp === 0x2034 || // triple prime ‴
    cp === 0x2212 // minus sign −
  ) {
    return 'math';
  }

  // Misc technical, geometric shapes, dingbats, box drawing
  if (
    (cp >= 0x2300 && cp <= 0x23ff) ||
    (cp >= 0x2500 && cp <= 0x259f) ||
    (cp >= 0x25a0 && cp <= 0x25ff) ||
    (cp >= 0x2600 && cp <= 0x26ff) ||
    (cp >= 0x2700 && cp <= 0x27bf)
  ) {
    return 'symbols';
  }

  // Default: Noto Sans covers Latin, Extended Latin, Cyrillic, Greek, punctuation,
  // currency (₹ € £ ¥ ₩ ₿...), superscripts/subscripts, common fractions, basic math (± × ÷)
  return 'latin';
}

export function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0x3100 && cp <= 0x31ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ebef) ||
    (cp >= 0x3000 && cp <= 0x303f) ||
    (cp >= 0xff00 && cp <= 0xff64)
  );
}

/**
 * Detects whether a character is a strong RTL character per Unicode UAX #9.
 */
function isStrongRtlChar(cp: number): boolean {
  return (
    (cp >= 0x0590 && cp <= 0x05ff) || // Hebrew
    (cp >= 0x0600 && cp <= 0x06ff) || // Arabic/Urdu/Persian
    (cp >= 0x0700 && cp <= 0x074f) || // Syriac
    (cp >= 0x0750 && cp <= 0x077f) || // Arabic Supplement
    (cp >= 0x0780 && cp <= 0x07bf) || // Thaana
    (cp >= 0x08a0 && cp <= 0x08ff) || // Arabic Extended-A
    (cp >= 0xfb1d && cp <= 0xfdff) || // Hebrew/Arabic Presentation Forms-A
    (cp >= 0xfe70 && cp <= 0xfefc) // Arabic Presentation Forms-B
  );
}

function isStrongLtrChar(cp: number): boolean {
  if (cp >= 0x41 && cp <= 0x5a) return true;
  if (cp >= 0x61 && cp <= 0x7a) return true;
  if (cp >= 0x00c0 && cp <= 0x02ff) return true; // Latin Extended
  if (cp >= 0x0370 && cp <= 0x058f) return true; // Greek, Cyrillic, Armenian
  if (cp >= 0x0900 && cp <= 0x10ff) return true; // Indic, Thai, Lao, Tibetan, Myanmar, Georgian
  if (cp >= 0x1200 && cp <= 0x139f) return true; // Ethiopic
  if (cp >= 0x1780 && cp <= 0x17ff) return true; // Khmer
  if (cp >= 0x3040 && cp <= 0x9fff) return true; // CJK / Kana
  if (cp >= 0xac00 && cp <= 0xd7af) return true; // Hangul
  return false;
}

/**
 * First-strong-character BiDi base direction detection (UAX #9 rule P2/P3).
 */
export function detectBaseDirection(text: string): 'ltr' | 'rtl' {
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    if (cp > 0xffff) i++;
    if (isStrongRtlChar(cp)) return 'rtl';
    if (isStrongLtrChar(cp)) return 'ltr';
  }
  return 'ltr';
}

/**
 * Returns true if the text contains any script requiring extra vertical clearance
 * (Telugu/Indic guninthalu/ottulu/matras, Arabic/Urdu harakat, Thai/Khmer/Myanmar marks, tall math).
 */
export function needsTallLineHeightForText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    if (cp > 0xffff) i++;
    const key = getFontFamilyForCodePoint(cp);
    if (FONT_REGISTRY[key].needsTallLineHeight) return true;
  }
  return false;
}

/**
 * Checks if a text run uses Indic/Arabic/complex shaping scripts where bold/italic
 * fall back cleanly without synthetic clipping.
 */
export function getPreferredCjkFamily(text: string): 'cjk-jp' | 'cjk-kr' | 'cjk-sc' {
  return detectCjkPreference(text);
}

/**
 * Splits a string into user-perceived grapheme clusters so wrapping NEVER splits
 * Telugu ottulu/guninthalu, Hindi matras, combining marks, ZWJ sequences, or surrogate pairs.
 */
export function segmentGraphemes(text: string): string[] {
  if (!text) return [];
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(seg.segment(text), (s) => s.segment);
  }
  // Safe fallback: preserve surrogate pairs + combining marks (Mn/Mc/Me) + ZWJ/ZWNJ
  const out: string[] = [];
  let current = '';
  for (const ch of Array.from(text)) {
    const cp = ch.codePointAt(0) ?? 0;
    const isJoinerOrMark =
      cp === 0x200c ||
      cp === 0x200d ||
      (cp >= 0x0300 && cp <= 0x036f) ||
      (cp >= 0x0900 && cp <= 0x0903) ||
      (cp >= 0x093a && cp <= 0x094f) ||
      (cp >= 0x0c00 && cp <= 0x0c04) ||
      (cp >= 0x0c3e && cp <= 0x0c56) ||
      (cp >= 0x0c62 && cp <= 0x0c63);
    if (current && isJoinerOrMark) {
      current += ch;
    } else {
      if (current) out.push(current);
      current = ch;
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * Splits a text run into pure script segments for HarfBuzz shaping and OOXML font assignment.
 * Neutral characters (spaces, ASCII digits, basic punctuation) stay attached to the active
 * font when possible to preserve natural kerning and contextual shaping.
 */
export function splitTextIntoScriptRuns(
  text: string,
  cjkPreference?: 'cjk-jp' | 'cjk-kr' | 'cjk-sc'
): Array<{ text: string; family: FontFamilyKey }> {
  if (!text) return [];
  const pref = cjkPreference ?? detectCjkPreference(text);
  const runs: Array<{ text: string; family: FontFamilyKey }> = [];

  const isAttachableNeutral = (cp: number): boolean => {
    return (
      cp === 0x20 || // space
      cp === 0x200c || // ZWNJ
      cp === 0x200d || // ZWJ
      cp === 0x0964 || // Devanagari danda (kept with Indic below if Devanagari)
      cp === 0x0965
    );
  };

  let curFamily: FontFamilyKey | null = null;
  let curText = '';

  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    const ch = String.fromCodePoint(cp);
    if (cp > 0xffff) i++;

    let fam: FontFamilyKey;
    if ((cp === 0x200c || cp === 0x200d) && curFamily !== null) {
      // Keep ZWJ/ZWNJ glued to the preceding Indic/Arabic script run!
      fam = curFamily;
    } else if (cp === 0x20 && curFamily === 'arabic') {
      // Keep spaces inside Arabic runs for smooth RTL shaping
      fam = 'arabic';
    } else if (isAttachableNeutral(cp) && cp === 0x20) {
      fam = 'latin';
    } else {
      fam = getFontFamilyForCodePoint(cp, pref);
    }

    if (curFamily === fam) {
      curText += ch;
    } else {
      if (curText && curFamily) {
        runs.push({ text: curText, family: curFamily });
      }
      curFamily = fam;
      curText = ch;
    }
  }

  if (curText && curFamily) {
    runs.push({ text: curText, family: curFamily });
  }

  return runs;
}

/**
 * Returns the primary script family for an entire string (used for DOCX metadata & UI).
 */
export function collectRequiredFontFamilies(text: string): Set<FontFamilyKey> {
  const pref = detectCjkPreference(text);
  const families = new Set<FontFamilyKey>(['latin']);
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) ?? 0;
    if (cp > 0xffff) i++;
    families.add(getFontFamilyForCodePoint(cp, pref));
  }
  return families;
}

/**
 * Selects the best available font variant URL for a given family.
 */
export function resolveFontUrl(
  family: FontFamilyKey,
  bold: boolean,
  italic: boolean
): { url: string; usedBold: boolean; usedItalic: boolean; needsSyntheticOblique: boolean } {
  const spec = FONT_REGISTRY[family];
  if (bold && italic && spec.urls.boldItalic) {
    return { url: spec.urls.boldItalic, usedBold: true, usedItalic: true, needsSyntheticOblique: false };
  }
  if (bold && spec.urls.bold) {
    return {
      url: spec.urls.bold,
      usedBold: true,
      usedItalic: false,
      needsSyntheticOblique: italic && !spec.isRtl,
    };
  }
  if (italic && spec.urls.italic) {
    return { url: spec.urls.italic, usedBold: false, usedItalic: true, needsSyntheticOblique: false };
  }
  return {
    url: spec.urls.regular,
    usedBold: false,
    usedItalic: false,
    needsSyntheticOblique: italic && !spec.isRtl,
  };
}
