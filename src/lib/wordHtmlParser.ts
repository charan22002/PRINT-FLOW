import { generateImageId } from './imageUtils';
import type {
  BoxStyle,
  DocumentImage,
  ImageWrapMode,
  RichBoxData,
  RichTableCell,
  RichTableRow,
  SupportedImageMime,
  TextAlign,
} from './types';

export interface ParsedWordClipboardResult {
  canonicalText: string;
  images: Record<string, DocumentImage>;
  boxes: Record<string, RichBoxData>;
  hasRichContent: boolean;
}

const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  orange: '#FFA500',
  purple: '#800080',
  pink: '#FFC0CB',
  cyan: '#00FFFF',
  aqua: '#00FFFF',
  magenta: '#FF00FF',
  fuchsia: '#FF00FF',
  gray: '#808080',
  grey: '#808080',
  darkgray: '#A9A9A9',
  darkgrey: '#A9A9A9',
  lightgray: '#D3D3D3',
  lightgrey: '#D3D3D3',
  silver: '#C0C0C0',
  maroon: '#800000',
  navy: '#000080',
  teal: '#008080',
  olive: '#808000',
  lime: '#00FF00',
  gold: '#FFD700',
  brown: '#A52A2A',
  coral: '#FF7F50',
  salmon: '#FA8072',
  khaki: '#F0E68C',
  indigo: '#4B0082',
  violet: '#EE82EE',
  turquoise: '#40E0D0',
  darkblue: '#00008B',
  darkgreen: '#006400',
  darkred: '#8B0000',
  darkorange: '#FF8C00',
  darkviolet: '#9400D3',
  darkcyan: '#008B8B',
  lightblue: '#ADD8E6',
  lightgreen: '#90EE90',
  lightyellow: '#FFFFE0',
  lightcyan: '#E0FFFF',
  lightcoral: '#F08080',
  aliceblue: '#F0F8FF',
  beige: '#F5F5DC',
  ivory: '#FFFFF0',
  lavender: '#E6E6FA',
  linen: '#FAF0E6',
  mistyrose: '#FFE4E1',
  moccasin: '#FFE4B5',
  oldlace: '#FDF5E6',
  papayawhip: '#FFEFD5',
  peachpuff: '#FFDAB9',
  seashell: '#FFF5EE',
  wheat: '#F5DEB3',
  whitesmoke: '#F5F5F5',
  windowtext: '#14100D',
  window: '#FFFFFF',
};

const WORD_FONT_SIZE_MAP: Record<number, number> = {
  1: 8,
  2: 10,
  3: 12,
  4: 14,
  5: 18,
  6: 24,
  7: 36,
};

let boxIdCounter = 0;
export function generateBoxId(): string {
  boxIdCounter += 1;
  return `box_${Date.now().toString(36)}_${boxIdCounter.toString(36)}`;
}

function byteToHex(v: number): string {
  return Math.max(0, Math.min(255, Math.round(v)))
    .toString(16)
    .toUpperCase()
    .padStart(2, '0');
}

/**
 * Safely parses any CSS / Microsoft Word color into normalized `#RRGGBB` hex.
 * Returns undefined for transparent / invalid values.
 */
export function normalizeCssColor(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (
    !s ||
    s === 'transparent' ||
    s === 'none' ||
    s === 'inherit' ||
    s === 'initial' ||
    s === 'auto' ||
    s === 'unset'
  ) {
    return undefined;
  }

  // Named color
  if (NAMED_COLORS[s]) {
    return NAMED_COLORS[s];
  }

  // #RGB or #RRGGBB or #RGBA or #RRGGBBAA
  const hexMatch = s.match(/^#([0-9a-f]{3,8})$/i);
  if (hexMatch) {
    const h = hexMatch[1];
    if (h.length === 3) {
      return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toUpperCase();
    }
    if (h.length === 4) {
      if (parseInt(h[3] + h[3], 16) < 16) return undefined;
      return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toUpperCase();
    }
    if (h.length === 6) {
      return `#${h}`.toUpperCase();
    }
    if (h.length === 8) {
      const alpha = parseInt(h.slice(6, 8), 16) / 255;
      if (alpha < 0.05) return undefined;
      const r = parseInt(h.slice(0, 2), 16);
      const g = parseInt(h.slice(2, 4), 16);
      const b = parseInt(h.slice(4, 6), 16);
      // Composite alpha against white paper
      return `#${byteToHex(r * alpha + 255 * (1 - alpha))}${byteToHex(g * alpha + 255 * (1 - alpha))}${byteToHex(b * alpha + 255 * (1 - alpha))}`;
    }
  }

  // rgb(r, g, b) / rgba(r, g, b, a)
  const rgbMatch = s.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)(?:\s*[,/]\s*(\d*(?:\.\d+)?))?\s*\)$/i
  );
  if (rgbMatch) {
    const r = Number.parseFloat(rgbMatch[1]);
    const g = Number.parseFloat(rgbMatch[2]);
    const b = Number.parseFloat(rgbMatch[3]);
    const a = rgbMatch[4] !== undefined ? Number.parseFloat(rgbMatch[4]) : 1;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || a < 0.05) {
      return undefined;
    }
    const alpha = Math.max(0, Math.min(1, a));
    return `#${byteToHex(r * alpha + 255 * (1 - alpha))}${byteToHex(g * alpha + 255 * (1 - alpha))}${byteToHex(b * alpha + 255 * (1 - alpha))}`;
  }

  return undefined;
}

/** Sanitizes a CSS font-family declaration into one safe, readable font name. */
export function sanitizeFontFamily(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const first = raw.split(',')[0]?.trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!first) return undefined;
  // Strip unsafe characters; allow letters, digits, spaces, hyphens
  const cleaned = first.replace(/[^A-Za-z0-9\s-]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > 48) return undefined;
  const lower = cleaned.toLowerCase();
  if (lower === 'inherit' || lower === 'initial' || lower === 'unset') return undefined;
  return cleaned;
}

/** Parses CSS length values into points (pt). */
export function parseCssLengthPt(raw: string | undefined | null): number | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (!s || s === '0' || s === 'none' || s === 'auto') return s === '0' ? 0 : undefined;
  const keywordWidths: Record<string, number> = {
    thin: 0.75,
    medium: 1.5,
    thick: 2.5,
  };
  if (keywordWidths[s] !== undefined) return keywordWidths[s];

  const m = s.match(/^(-?\d+(?:\.\d+)?)(pt|px|in|cm|mm|em|rem)?$/);
  if (!m) return undefined;
  const val = Number.parseFloat(m[1]);
  if (!Number.isFinite(val)) return undefined;
  const unit = m[2] || 'px';
  switch (unit) {
    case 'pt':
      return val;
    case 'px':
      return Number(((val * 72) / 96).toFixed(2));
    case 'in':
      return Number((val * 72).toFixed(2));
    case 'cm':
      return Number(((val * 72) / 2.54).toFixed(2));
    case 'mm':
      return Number(((val * 72) / 25.4).toFixed(2));
    case 'em':
    case 'rem':
      return Number((val * 10.5).toFixed(2));
    default:
      return undefined;
  }
}

/** Parses an inline CSS declaration string into a lowercase key->value record safely. */
function parseStyleAttr(rawStyle: string | null | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  if (!rawStyle) return map;
  const decls = rawStyle.split(';');
  for (const decl of decls) {
    const colon = decl.indexOf(':');
    if (colon <= 0) continue;
    const key = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!key || !val) continue;
    // Drop unsafe CSS values containing url() or expression()
    if (/url\s*\(|expression\s*\(|javascript:|behavior:/i.test(val)) continue;
    map[key] = val;
  }
  return map;
}

/** Parses a CSS border shorthand like `3pt solid #FF6D29` or `1px solid rgb(0, 0, 0)`. */
function parseBorderShorthand(raw: string | undefined): {
  widthPt?: number;
  color?: string;
  isNone?: boolean;
} {
  if (!raw) return {};
  const s = raw.trim();
  if (/^(none|0|hidden)$/i.test(s)) return { isNone: true, widthPt: 0 };

  let widthPt: number | undefined;
  let color: string | undefined;

  // Match rgb()/rgba() first so commas inside parentheses aren't broken
  const rgbToken = s.match(/rgba?\([^)]+\)/i);
  let rest = s;
  if (rgbToken) {
    color = normalizeCssColor(rgbToken[0]);
    rest = rest.replace(rgbToken[0], ' ');
  }

  const tokens = rest.split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    const tl = tok.toLowerCase();
    if (tl === 'none' || tl === 'hidden') return { isNone: true, widthPt: 0 };
    if (
      tl === 'solid' ||
      tl === 'dashed' ||
      tl === 'dotted' ||
      tl === 'double' ||
      tl === 'groove' ||
      tl === 'ridge' ||
      tl === 'inset' ||
      tl === 'outset'
    ) {
      continue;
    }
    if (widthPt === undefined) {
      const len = parseCssLengthPt(tok);
      if (len !== undefined && len >= 0) {
        widthPt = Math.min(12, len);
        continue;
      }
    }
    if (!color) {
      const c = normalizeCssColor(tok);
      if (c) color = c;
    }
  }

  return { widthPt, color, isNone: widthPt === 0 };
}

function parseBoxStyleFromDecl(decl: Record<string, string>, el?: HTMLElement): BoxStyle | null {
  const style: BoxStyle = {};
  let hasVisual = false;

  const bgRaw =
    decl['background-color'] ||
    decl['background'] ||
    decl['mso-shading'] ||
    el?.getAttribute('bgcolor') ||
    undefined;
  const bg = normalizeCssColor(bgRaw);
  if (bg && bg !== '#FFFFFF') {
    style.bgColor = bg;
    hasVisual = true;
  }

  // General border shorthand + per-side overrides (including MS Word mso-border-*-alt)
  const applyBorder = (
    rawVal: string | undefined,
    side: 'all' | 'top' | 'right' | 'bottom' | 'left'
  ) => {
    if (!rawVal) return;
    const parsed = parseBorderShorthand(rawVal);
    if (parsed.isNone) {
      if (side === 'all') style.borderWidthPt = 0;
      else if (side === 'top') style.borderTopWidthPt = 0;
      else if (side === 'right') style.borderRightWidthPt = 0;
      else if (side === 'bottom') style.borderBottomWidthPt = 0;
      else if (side === 'left') style.borderLeftWidthPt = 0;
      return;
    }
    const w = parsed.widthPt !== undefined ? Math.max(0.5, parsed.widthPt) : undefined;
    const c = parsed.color;
    if (side === 'all') {
      if (w !== undefined) style.borderWidthPt = w;
      if (c) style.borderColor = c;
    } else if (side === 'top') {
      if (w !== undefined) style.borderTopWidthPt = w;
      if (c) style.borderTopColor = c;
    } else if (side === 'right') {
      if (w !== undefined) style.borderRightWidthPt = w;
      if (c) style.borderRightColor = c;
    } else if (side === 'bottom') {
      if (w !== undefined) style.borderBottomWidthPt = w;
      if (c) style.borderBottomColor = c;
    } else if (side === 'left') {
      if (w !== undefined) style.borderLeftWidthPt = w;
      if (c) style.borderLeftColor = c;
    }
    if ((w !== undefined && w > 0) || c) hasVisual = true;
  };

  applyBorder(decl['border'], 'all');
  applyBorder(decl['border-top'] || decl['mso-border-top-alt'], 'top');
  applyBorder(decl['border-right'] || decl['mso-border-right-alt'], 'right');
  applyBorder(decl['border-bottom'] || decl['mso-border-bottom-alt'], 'bottom');
  applyBorder(decl['border-left'] || decl['mso-border-left-alt'], 'left');

  // Individual border-*-color / width
  const sideColor = (key: string) => normalizeCssColor(decl[key]);
  if (sideColor('border-color')) {
    style.borderColor = sideColor('border-color');
    hasVisual = true;
  }
  if (sideColor('border-top-color')) style.borderTopColor = sideColor('border-top-color');
  if (sideColor('border-right-color')) style.borderRightColor = sideColor('border-right-color');
  if (sideColor('border-bottom-color')) style.borderBottomColor = sideColor('border-bottom-color');
  if (sideColor('border-left-color')) {
    style.borderLeftColor = sideColor('border-left-color');
    hasVisual = true;
  }

  const bw = parseCssLengthPt(decl['border-width']);
  if (bw !== undefined && bw > 0) {
    style.borderWidthPt = Math.min(12, bw);
    hasVisual = true;
  }
  const btw = parseCssLengthPt(decl['border-top-width']);
  if (btw !== undefined) style.borderTopWidthPt = Math.min(12, btw);
  const brw = parseCssLengthPt(decl['border-right-width']);
  if (brw !== undefined) style.borderRightWidthPt = Math.min(12, brw);
  const bbw = parseCssLengthPt(decl['border-bottom-width']);
  if (bbw !== undefined) style.borderBottomWidthPt = Math.min(12, bbw);
  const blw = parseCssLengthPt(decl['border-left-width']);
  if (blw !== undefined && blw > 0) {
    style.borderLeftWidthPt = Math.min(12, blw);
    hasVisual = true;
  }

  // Default border color when width > 0 without explicit color
  if (
    hasVisual &&
    (style.borderWidthPt || style.borderLeftWidthPt || style.borderTopWidthPt || style.borderRightWidthPt || style.borderBottomWidthPt) &&
    !style.borderColor &&
    !style.borderLeftColor &&
    !style.borderTopColor &&
    !style.borderRightColor &&
    !style.borderBottomColor
  ) {
    style.borderColor = '#C9C0B9';
  }

  // Padding
  const padAll = parseCssLengthPt(decl['padding']);
  const padLeft = parseCssLengthPt(decl['padding-left']);
  const padRight = parseCssLengthPt(decl['padding-right']);
  const padTop = parseCssLengthPt(decl['padding-top']);
  const padBottom = parseCssLengthPt(decl['padding-bottom']);
  if (padLeft !== undefined || padRight !== undefined || padAll !== undefined) {
    style.paddingXPt = Math.min(28, Math.max(4, padLeft ?? padRight ?? padAll ?? 8));
  }
  if (padTop !== undefined || padBottom !== undefined || padAll !== undefined) {
    style.paddingYPt = Math.min(24, Math.max(3, padTop ?? padBottom ?? padAll ?? 6));
  }

  const rad = parseCssLengthPt(decl['border-radius']);
  if (rad !== undefined && rad > 0) {
    style.borderRadiusPt = Math.min(16, rad);
  }

  if (!hasVisual) return null;

  // Give sensible padding when Word only emitted border/background without explicit padding
  if (style.paddingXPt === undefined) style.paddingXPt = 9;
  if (style.paddingYPt === undefined) style.paddingYPt = 6;
  return style;
}

/** Validates whether a parsed box style actually renders visible background or border lines. */
function hasVisibleBoxDecoration(style: BoxStyle | null | undefined): style is BoxStyle {
  if (!style) return false;
  if (style.bgColor && style.bgColor !== '#FFFFFF') return true;
  if (
    (style.borderWidthPt ?? 0) > 0 ||
    (style.borderTopWidthPt ?? 0) > 0 ||
    (style.borderRightWidthPt ?? 0) > 0 ||
    (style.borderBottomWidthPt ?? 0) > 0 ||
    (style.borderLeftWidthPt ?? 0) > 0
  ) {
    return true;
  }
  return false;
}

/** Strictly allows only safe base64 raster data URLs (PNG/JPEG/WEBP/GIF). */
function extractSafeImageDataUrl(src: string | null | undefined): {
  dataUrl: string;
  mimeType: SupportedImageMime;
} | null {
  if (!src) return null;
  const trimmed = src.trim();
  const match = trimmed.match(/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const subtype = match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  if (!base64 || base64.length < 16) return null;
  // Normalize jpg -> jpeg; gif treated safely as png data URL fallback when possible
  const mimeType: SupportedImageMime =
    subtype === 'png' || subtype === 'gif'
      ? 'image/png'
      : subtype === 'webp'
        ? 'image/webp'
        : 'image/jpeg';
  return {
    dataUrl: `data:${subtype === 'gif' ? 'image/gif' : mimeType};base64,${base64}`,
    mimeType,
  };
}

function registerWordImage(
  imgEl: HTMLImageElement,
  images: Record<string, DocumentImage>,
  defaultWrap?: ImageWrapMode
): DocumentImage | null {
  const safe = extractSafeImageDataUrl(imgEl.getAttribute('src'));
  if (!safe) return null;

  const decl = parseStyleAttr(imgEl.getAttribute('style'));
  const attrW = parseCssLengthPt(imgEl.getAttribute('width')) ?? parseCssLengthPt(decl['width']);
  const attrH = parseCssLengthPt(imgEl.getAttribute('height')) ?? parseCssLengthPt(decl['height']);

  const natW = Math.max(24, Math.round(attrW ? (attrW * 96) / 72 : 320));
  const natH = Math.max(24, Math.round(attrH ? (attrH * 96) / 72 : 200));

  // Estimate widthFraction cleanly relative to typical ~499pt A4 content width
  const widthFraction = attrW
    ? Math.min(1, Math.max(0.15, Number((attrW / 460).toFixed(2))))
    : 0.55;

  const floatVal = (decl['float'] || '').toLowerCase();
  const attrAlign = (imgEl.getAttribute('align') || '').toLowerCase();
  let wrap: ImageWrapMode = defaultWrap ?? 'block';
  let align: 'left' | 'center' | 'right' = 'center';

  if (floatVal === 'left' || attrAlign === 'left') {
    wrap = 'left';
    align = 'left';
  } else if (floatVal === 'right' || attrAlign === 'right') {
    wrap = 'right';
    align = 'right';
  } else if (decl['margin-left'] === 'auto' && decl['margin-right'] === 'auto') {
    align = 'center';
  }

  const docImg: DocumentImage = {
    id: generateImageId(),
    dataUrl: safe.dataUrl,
    mimeType: safe.mimeType,
    naturalWidth: natW,
    naturalHeight: natH,
    widthFraction,
    align,
    wrap,
    alt: (imgEl.getAttribute('alt') || 'Image').slice(0, 80),
  };

  images[docImg.id] = docImg;
  return docImg;
}

interface WordInlineStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontSizePt?: number;
  script?: 'sup' | 'sub';
  color?: string;
  highlight?: string;
  fontFamily?: string;
}

function parseLineHeightMult(raw: string | undefined, refSizePt: number): number | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (!s || s === 'normal' || s === 'inherit') return undefined;
  // Unitless multiplier (e.g. `1.5`)
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const num = Number.parseFloat(s);
    if (Number.isFinite(num) && num >= 0.9 && num <= 3.0) return Number(num.toFixed(2));
  }
  // Percentage (e.g. `150%`)
  const pctMatch = s.match(/^(\d+(?:\.\d+)?)%$/);
  if (pctMatch) {
    const pct = Number.parseFloat(pctMatch[1]) / 100;
    if (pct >= 0.9 && pct <= 3.0) return Number(pct.toFixed(2));
  }
  // Length (e.g. `18pt`, `24px`)
  const lenPt = parseCssLengthPt(s);
  if (lenPt !== undefined && lenPt > 0 && refSizePt > 0) {
    const mult = lenPt / refSizePt;
    if (mult >= 0.9 && mult <= 3.0) return Number(mult.toFixed(2));
  }
  return undefined;
}

function readWordAlign(el: HTMLElement, decl: Record<string, string>): TextAlign | undefined {
  const raw = (decl['text-align'] || el.getAttribute('align') || '').trim().toLowerCase();
  if (raw === 'left' || raw === 'start') return 'left';
  if (raw === 'center' || raw === 'middle') return 'center';
  if (raw === 'right' || raw === 'end') return 'right';
  if (raw === 'justify') return 'justify';
  return undefined;
}

function mergeWordInlineStyle(el: HTMLElement, parent: WordInlineStyle): WordInlineStyle {
  const tag = el.tagName.toLowerCase();
  const decl = parseStyleAttr(el.getAttribute('style'));
  const next: WordInlineStyle = { ...parent };

  if (tag === 'strong' || tag === 'b') next.bold = true;
  if (tag === 'em' || tag === 'i') next.italic = true;
  if (tag === 'u') next.underline = true;
  if (tag === 'sup') next.script = 'sup';
  if (tag === 'sub') next.script = 'sub';
  if (tag === 'mark') next.highlight = next.highlight ?? '#FFF59D';

  const fw = (decl['font-weight'] || '').toLowerCase();
  if (fw === 'bold' || fw === 'bolder' || Number(fw) >= 600) next.bold = true;
  else if (fw === 'normal' || fw === '400') next.bold = false;

  const fsStyle = (decl['font-style'] || '').toLowerCase();
  if (fsStyle === 'italic' || fsStyle === 'oblique') next.italic = true;
  else if (fsStyle === 'normal') next.italic = false;

  const td = (decl['text-decoration'] || decl['text-decoration-line'] || '').toLowerCase();
  if (td.includes('underline')) next.underline = true;
  else if (td === 'none') next.underline = false;

  const va = (decl['vertical-align'] || '').toLowerCase();
  if (va === 'super') next.script = 'sup';
  if (va === 'sub') next.script = 'sub';

  // Font size (CSS or legacy <font size="N">)
  const fsRaw = decl['font-size'];
  if (fsRaw) {
    const pt = parseCssLengthPt(fsRaw);
    if (pt !== undefined && pt >= 5 && pt <= 72) next.fontSizePt = Number(pt.toFixed(1));
  } else if (tag === 'font' && el.hasAttribute('size')) {
    const idx = Number.parseInt(el.getAttribute('size') || '', 10);
    if (WORD_FONT_SIZE_MAP[idx]) next.fontSizePt = WORD_FONT_SIZE_MAP[idx];
  }

  // Font family (CSS or legacy <font face="...">)
  const ff = sanitizeFontFamily(decl['font-family'] || el.getAttribute('face'));
  if (ff) next.fontFamily = ff;

  // Text color (CSS or legacy <font color="...">)
  const fg = normalizeCssColor(decl['color'] || (tag === 'font' ? el.getAttribute('color') : undefined));
  if (fg) next.color = fg;

  // Text highlight / background-color (skip pure white)
  const bg = normalizeCssColor(decl['mso-highlight'] || decl['background-color'] || decl['background']);
  if (bg && bg !== '#FFFFFF') next.highlight = bg;

  return next;
}

function wrapTextWithInlineStyle(text: string, style: WordInlineStyle): string {
  const cleaned = text.replace(/\u00A0/g, ' ').replace(/\u200B/g, '');
  if (!cleaned) return '';
  const m = cleaned.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!m || !m[2]) return cleaned;
  const [, leading, core, trailing] = m;
  let out = core;
  if (style.script === 'sup') out = `<sup>${out}</sup>`;
  if (style.script === 'sub') out = `<sub>${out}</sub>`;
  if (style.fontFamily) out = `<ff=${style.fontFamily}>${out}</ff>`;
  if (style.highlight) out = `<bg=${style.highlight}>${out}</bg>`;
  if (style.color && style.color !== '#000000' && style.color !== '#14100D') {
    out = `<c=${style.color}>${out}</c>`;
  }
  if (style.fontSizePt !== undefined) out = `<fs=${style.fontSizePt}>${out}</fs>`;
  if (style.underline) out = `<u>${out}</u>`;
  if (style.italic) out = `*${out}*`;
  if (style.bold) out = `**${out}**`;
  return `${leading}${out}${trailing}`;
}

function detectHeadingLevel(el: HTMLElement): 1 | 2 | null {
  const tag = el.tagName.toLowerCase();
  if (tag === 'h1') return 1;
  if (tag === 'h2' || tag === 'h3') return 2;
  if (tag === 'h4' || tag === 'h5' || tag === 'h6') return 2;
  const cls = (el.getAttribute('class') || '').toLowerCase();
  if (/\b(msotitle|msoheading1)\b/.test(cls)) return 1;
  if (/\b(msosubtitle|msoheading2|msoheading3)\b/.test(cls)) return 2;
  return null;
}

function formatBlockWrapper(
  content: string,
  opts: { align?: TextAlign; lineHeightMult?: number; spaceBeforePt?: number; spaceAfterPt?: number }
): string {
  const parts: string[] = [];
  if (opts.align) parts.push(`align=${opts.align}`);
  if (opts.lineHeightMult !== undefined) parts.push(`ls=${opts.lineHeightMult}`);
  if (opts.spaceBeforePt !== undefined && opts.spaceBeforePt > 0) parts.push(`sb=${opts.spaceBeforePt}`);
  if (opts.spaceAfterPt !== undefined && opts.spaceAfterPt > 0) parts.push(`sa=${opts.spaceAfterPt}`);
  if (parts.length === 0) return content;
  // Simple alignment-only stays 100% backwards-compatible with <align=...>
  if (parts.length === 1 && opts.align) {
    return `<align=${opts.align}>${content}</align>`;
  }
  return `<blk ${parts.join(' ')}>${content}</blk>`;
}

function isSameBoxStyle(a: BoxStyle | null | undefined, b: BoxStyle | null | undefined): boolean {
  if (!a || !b) return false;
  return (
    a.bgColor === b.bgColor &&
    a.borderColor === b.borderColor &&
    a.borderLeftColor === b.borderLeftColor &&
    a.borderRightColor === b.borderRightColor &&
    a.borderTopColor === b.borderTopColor &&
    a.borderBottomColor === b.borderBottomColor &&
    a.borderWidthPt === b.borderWidthPt &&
    a.borderLeftWidthPt === b.borderLeftWidthPt &&
    a.borderRightWidthPt === b.borderRightWidthPt
  );
}

/**
 * Strips dangerous elements and Microsoft Office conditional comments from pasted HTML
 * before walking its inert DOM tree.
 */
function preprocessWordHtml(rawHtml: string): string {
  return rawHtml
    // Remove MS Word conditional comments (<!--[if ...]>...<![endif]-->) and normal HTML comments
    .replace(/<!--[\s\S]*?-->/g, '')
    // Remove non-content/dangerous tags completely
    .replace(/<\s*(script|style|xml|head|meta|link|title|iframe|object|embed|form|button|input|textarea|select|noscript)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(meta|link|input|base)\b[^>]*\/?>/gi, '');
}

/**
 * Parses rich HTML copied from Microsoft Word (or Google Docs / web editors) safely
 * into PrintFlow canonical markup + extracted images + bordered boxes & tables.
 */
export function parseWordClipboardHtml(rawHtml: string): ParsedWordClipboardResult {
  const images: Record<string, DocumentImage> = {};
  const boxes: Record<string, RichBoxData> = {};
  const outputBlocks: string[] = [];

  if (!rawHtml || typeof DOMParser === 'undefined') {
    return { canonicalText: '', images, boxes, hasRichContent: false };
  }

  const cleanedHtml = preprocessWordHtml(rawHtml);
  const parser = new DOMParser();
  const doc = parser.parseFromString(cleanedHtml, 'text/html');
  const root = doc.body;

  if (!root) {
    return { canonicalText: '', images, boxes, hasRichContent: false };
  }

  // Track consecutive Word paragraphs that share identical callout border/bg so they merge into ONE box
  let pendingBox: { style: BoxStyle; parts: string[]; iconImageId?: string } | null = null;

  const flushPendingBox = (target: string[]) => {
    if (!pendingBox) return;
    const content = pendingBox.parts.filter((p) => p.trim().length > 0).join('\n\n');
    if (content || pendingBox.iconImageId) {
      const id = generateBoxId();
      boxes[id] = {
        id,
        kind: 'box',
        style: pendingBox.style,
        iconImageId: pendingBox.iconImageId,
        content,
      };
      target.push(`[[BOX:${id}]]`);
    }
    pendingBox = null;
  };

  const collectInlineContent = (
    node: Node,
    style: WordInlineStyle,
    targetBlocks: string[],
    allowImg: boolean
  ): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return wrapTextWithInlineStyle(node.textContent || '', style);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'o:p') {
      if (tag === 'o:p') {
        // Keep text inside <o:p> if any (Word often puts empty &nbsp; spacer inside)
        return Array.from(el.childNodes)
          .map((c) => collectInlineContent(c, style, targetBlocks, allowImg))
          .join('');
      }
      return '';
    }

    if (tag === 'br') {
      return '\n';
    }

    if (tag === 'img' && allowImg) {
      const img = registerWordImage(el as HTMLImageElement, images);
      if (img) {
        return `\n[[IMAGE:${img.id}]]\n`;
      }
      return '';
    }

    const nextStyle = mergeWordInlineStyle(el, style);
    return Array.from(el.childNodes)
      .map((c) => collectInlineContent(c, nextStyle, targetBlocks, allowImg))
      .join('');
  };

  const extractCellContent = (cellEl: HTMLElement): { content: string; style?: BoxStyle; align?: TextAlign; isHeader?: boolean } => {
    const decl = parseStyleAttr(cellEl.getAttribute('style'));
    const cellStyle = parseBoxStyleFromDecl(decl, cellEl) ?? undefined;
    const align = readWordAlign(cellEl, decl);
    const isHeader = cellEl.tagName.toLowerCase() === 'th';

    const localBlocks: string[] = [];
    const baseStyle: WordInlineStyle = {
      bold: isHeader,
      italic: false,
      underline: false,
    };

    const childElements = Array.from(cellEl.childNodes);
    const hasBlockChildren = childElements.some(
      (n) =>
        n.nodeType === Node.ELEMENT_NODE &&
        /^(p|div|h[1-6]|ul|ol|li|blockquote)$/.test((n as HTMLElement).tagName.toLowerCase())
    );

    if (hasBlockChildren) {
      walkContainer(cellEl, baseStyle, localBlocks, false);
    } else {
      const raw = collectInlineContent(cellEl, baseStyle, localBlocks, true);
      for (const seg of raw.split('\n')) {
        const t = seg.trim();
        if (t) localBlocks.push(t);
      }
    }

    return {
      content: localBlocks.join('\n\n'),
      style: cellStyle,
      align,
      isHeader,
    };
  };

  const handleTableElement = (tableEl: HTMLTableElement, targetBlocks: string[]) => {
    flushPendingBox(targetBlocks);
    const trNodes = Array.from(tableEl.querySelectorAll('tr')).filter(
      (tr) => tr.closest('table') === tableEl
    );
    if (trNodes.length === 0) return;

    const tableDecl = parseStyleAttr(tableEl.getAttribute('style'));
    const tableStyle = parseBoxStyleFromDecl(tableDecl, tableEl) ?? {};

    // Extract rows/cells
    const rawRows: Array<{ cells: Array<ReturnType<typeof extractCellContent> & { colSpan?: number }> }> = [];
    for (const tr of trNodes) {
      const cellEls = Array.from(tr.children).filter((c) => {
        const t = c.tagName.toLowerCase();
        return t === 'td' || t === 'th';
      }) as HTMLElement[];
      if (cellEls.length === 0) continue;
      rawRows.push({
        cells: cellEls.map((ce) => ({
          ...extractCellContent(ce),
          colSpan: ce.getAttribute('colspan') ? Math.max(1, Number(ce.getAttribute('colspan'))) : undefined,
        })),
      });
    }
    if (rawRows.length === 0) return;

    // Special case 1: 1×1 bordered/shaded table => Information / Callout Box!
    if (rawRows.length === 1 && rawRows[0].cells.length === 1) {
      const sole = rawRows[0].cells[0];
      const mergedStyle: BoxStyle = {
        ...tableStyle,
        ...(sole.style ?? {}),
      };
      if (hasVisibleBoxDecoration(mergedStyle)) {
        const id = generateBoxId();
        // Check if sole content starts with a small image (icon inside info box!)
        let iconImageId: string | undefined;
        let innerContent = sole.content;
        const firstLineMatch = innerContent.match(/^\[\[IMAGE:([A-Za-z0-9_-]+)\]\]\s*\n*([\s\S]*)$/);
        if (firstLineMatch) {
          const candidateImg = images[firstLineMatch[1]];
          if (candidateImg && candidateImg.widthFraction <= 0.25) {
            iconImageId = candidateImg.id;
            innerContent = firstLineMatch[2].trim();
          }
        }
        boxes[id] = {
          id,
          kind: 'box',
          style: mergedStyle,
          iconImageId,
          content: innerContent,
        };
        targetBlocks.push(`[[BOX:${id}]]`);
        return;
      }
      // Plain unstyled 1×1 wrapper table -> emit content directly
      if (sole.content) targetBlocks.push(sole.content);
      return;
    }

    // Special case 2: 1×2 callout table where col 1 is a small icon/image & col 2 is text!
    if (rawRows.length === 1 && rawRows[0].cells.length === 2) {
      const c0 = rawRows[0].cells[0];
      const c1 = rawRows[0].cells[1];
      const iconMatch = c0.content.trim().match(/^\[\[IMAGE:([A-Za-z0-9_-]+)\]\]$/);
      const mergedStyle: BoxStyle = {
        ...tableStyle,
        ...(c0.style ?? {}),
        ...(c1.style ?? {}),
        bgColor: c1.style?.bgColor ?? c0.style?.bgColor ?? tableStyle.bgColor,
        borderLeftColor: c0.style?.borderLeftColor ?? tableStyle.borderLeftColor ?? tableStyle.borderColor,
        borderLeftWidthPt: c0.style?.borderLeftWidthPt ?? tableStyle.borderLeftWidthPt ?? tableStyle.borderWidthPt,
      };
      if (iconMatch && hasVisibleBoxDecoration(mergedStyle)) {
        const id = generateBoxId();
        boxes[id] = {
          id,
          kind: 'box',
          style: mergedStyle,
          iconImageId: iconMatch[1],
          content: c1.content,
        };
        targetBlocks.push(`[[BOX:${id}]]`);
        return;
      }
    }

    // Standard multi-row/column table!
    const richRows: RichTableRow[] = rawRows.map((r) => ({
      cells: r.cells.map(
        (c): RichTableCell => ({
          content: c.content,
          style: c.style,
          align: c.align,
          colSpan: c.colSpan,
          isHeader: c.isHeader,
        })
      ),
    }));

    const id = generateBoxId();
    boxes[id] = {
      id,
      kind: 'table',
      style: hasVisibleBoxDecoration(tableStyle)
        ? tableStyle
        : { borderWidthPt: 0.75, borderColor: '#CFC6BE', paddingXPt: 6, paddingYPt: 4 },
      rows: richRows,
    };
    targetBlocks.push(`[[BOX:${id}]]`);
  };

  const handleListElement = (
    listEl: HTMLElement,
    parentStyle: WordInlineStyle,
    targetBlocks: string[],
    depth: number
  ) => {
    const isOrdered = listEl.tagName.toLowerCase() === 'ol';
    let counter = Number.parseInt(listEl.getAttribute('start') || '1', 10) || 1;
    const indent = '  '.repeat(Math.min(4, depth));

    for (const child of Array.from(listEl.children)) {
      const childTag = child.tagName.toLowerCase();
      if (childTag === 'ul' || childTag === 'ol') {
        handleListElement(child as HTMLElement, parentStyle, targetBlocks, depth + 1);
        continue;
      }
      if (childTag !== 'li') continue;

      const liEl = child as HTMLElement;
      const decl = parseStyleAttr(liEl.getAttribute('style'));
      const align = readWordAlign(liEl, decl);
      const liStyle = mergeWordInlineStyle(liEl, parentStyle);

      // Extract own inline content (excluding nested ul/ol)
      let rawText = '';
      for (const n of Array.from(liEl.childNodes)) {
        if (
          n.nodeType === Node.ELEMENT_NODE &&
          /^(ul|ol)$/.test((n as HTMLElement).tagName.toLowerCase())
        ) {
          continue;
        }
        rawText += collectInlineContent(n, liStyle, targetBlocks, true);
      }

      const marker = isOrdered ? `${counter++}.` : '•';
      const pieces = rawText.split('\n').map((s) => s.trim()).filter(Boolean);
      if (pieces.length > 0) {
        const firstLine = `${indent}${marker} ${pieces[0]}`;
        targetBlocks.push(formatBlockWrapper(firstLine, { align }));
        for (let i = 1; i < pieces.length; i++) {
          targetBlocks.push(pieces[i]);
        }
      }

      // Recurse nested lists inside this <li>
      for (const n of Array.from(liEl.children)) {
        if (/^(ul|ol)$/.test(n.tagName.toLowerCase())) {
          handleListElement(n as HTMLElement, parentStyle, targetBlocks, depth + 1);
        }
      }
    }
  };

  const walkContainer = (
    container: HTMLElement,
    parentStyle: WordInlineStyle,
    targetBlocks: string[],
    allowMergeBoxes: boolean
  ) => {
    for (const node of Array.from(container.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        const txt = (node.textContent || '').replace(/\u00A0/g, ' ').trim();
        if (txt) {
          flushPendingBox(targetBlocks);
          targetBlocks.push(wrapTextWithInlineStyle(txt, parentStyle));
        }
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;

      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();

      if (tag === 'hr') {
        flushPendingBox(targetBlocks);
        targetBlocks.push('---');
        continue;
      }

      if (tag === 'table') {
        handleTableElement(el as HTMLTableElement, targetBlocks);
        continue;
      }

      if (tag === 'img') {
        flushPendingBox(targetBlocks);
        const img = registerWordImage(el as HTMLImageElement, images);
        if (img) targetBlocks.push(`[[IMAGE:${img.id}]]`);
        continue;
      }

      if (tag === 'ul' || tag === 'ol') {
        flushPendingBox(targetBlocks);
        handleListElement(el, parentStyle, targetBlocks, 0);
        continue;
      }

      const decl = parseStyleAttr(el.getAttribute('style'));
      const boxStyle = parseBoxStyleFromDecl(decl, el);
      const cls = (el.getAttribute('class') || '').toLowerCase();

      // Container elements (div / section / aside / blockquote) with visible border or background => Information Box!
      if (
        (tag === 'div' || tag === 'section' || tag === 'aside' || tag === 'blockquote') &&
        (hasVisibleBoxDecoration(boxStyle) || tag === 'blockquote')
      ) {
        flushPendingBox(targetBlocks);
        const resolvedStyle: BoxStyle = hasVisibleBoxDecoration(boxStyle)
          ? boxStyle
          : {
              borderLeftWidthPt: 3,
              borderLeftColor: '#FF6D29',
              bgColor: '#FAF4EF',
              paddingXPt: 10,
              paddingYPt: 6,
            };
        const innerBlocks: string[] = [];
        walkContainer(el, mergeWordInlineStyle(el, parentStyle), innerBlocks, false);
        let iconImageId: string | undefined;
        let innerContent = innerBlocks.join('\n\n');
        const firstImgMatch = innerContent.match(/^\[\[IMAGE:([A-Za-z0-9_-]+)\]\]\s*\n*([\s\S]*)$/);
        if (firstImgMatch) {
          const candidate = images[firstImgMatch[1]];
          if (candidate && candidate.widthFraction <= 0.25) {
            iconImageId = candidate.id;
            innerContent = firstImgMatch[2].trim();
          }
        }
        if (innerContent || iconImageId) {
          const id = generateBoxId();
          boxes[id] = {
            id,
            kind: 'box',
            style: resolvedStyle,
            iconImageId,
            content: innerContent,
          };
          targetBlocks.push(`[[BOX:${id}]]`);
        }
        continue;
      }

      // Plain container wrapper without box styling -> recurse cleanly
      if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'main' || tag === 'center') {
        const nextStyle = mergeWordInlineStyle(el, parentStyle);
        const hasChildBlocks = Array.from(el.childNodes).some(
          (n) =>
            n.nodeType === Node.ELEMENT_NODE &&
            /^(p|div|h[1-6]|ul|ol|table|blockquote|hr|figure)$/.test(
              (n as HTMLElement).tagName.toLowerCase()
            )
        );
        if (hasChildBlocks) {
          walkContainer(el, nextStyle, targetBlocks, allowMergeBoxes);
          continue;
        }
        // Single-line div behaves like paragraph below
      }

      // Headings, paragraphs, Word list paragraphs, and simple divs
      const headingLvl = detectHeadingLevel(el);
      const isMsoList = /msolistparagraph/.test(cls);
      const nextStyle = mergeWordInlineStyle(el, parentStyle);
      const align = readWordAlign(el, decl) ?? (tag === 'center' ? 'center' : undefined);
      const refSize = nextStyle.fontSizePt ?? 10;
      const lineHeightMult = parseLineHeightMult(decl['line-height'], refSize);
      const rawMarginTop = parseCssLengthPt(decl['margin-top']);
      const rawMarginBottom = parseCssLengthPt(decl['margin-bottom']);
      const spaceBeforePt =
        rawMarginTop !== undefined && rawMarginTop > 0 && rawMarginTop <= 48
          ? Number(rawMarginTop.toFixed(1))
          : undefined;
      const spaceAfterPt =
        rawMarginBottom !== undefined && rawMarginBottom > 0 && rawMarginBottom <= 48
          ? Number(rawMarginBottom.toFixed(1))
          : undefined;

      // Avoid double-wrapping headings in **bold** markers (heading style is already bold)
      const effectiveStyle: WordInlineStyle = headingLvl
        ? { ...nextStyle, bold: false }
        : nextStyle;

      const rawText = collectInlineContent(el, effectiveStyle, targetBlocks, true);
      const lines = rawText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      if (lines.length === 0) {
        if (!allowMergeBoxes) continue;
        // Empty spacer line breaks merged callout boxes only if it has no box style
        if (!hasVisibleBoxDecoration(boxStyle)) {
          flushPendingBox(targetBlocks);
        }
        continue;
      }

      // Format lines into canonical blocks
      const formattedLines: string[] = [];
      for (const ln of lines) {
        if (ln.startsWith('[[IMAGE:')) {
          formattedLines.push(ln);
          continue;
        }
        let body = ln;
        if (headingLvl === 1 && !body.startsWith('# ')) body = `# ${body}`;
        else if (headingLvl === 2 && !body.startsWith('## ')) body = `## ${body}`;
        else if (isMsoList && !/^([•\-*]|\d+[.)]|[a-zA-Z][.)])\s+/.test(body)) {
          body = `• ${body}`;
        }
        formattedLines.push(
          formatBlockWrapper(body, {
            align,
            lineHeightMult,
            spaceBeforePt,
            spaceAfterPt,
          })
        );
      }

      // Merge consecutive Word paragraphs sharing identical box borders/background!
      if (allowMergeBoxes && hasVisibleBoxDecoration(boxStyle)) {
        if (pendingBox && isSameBoxStyle(pendingBox.style, boxStyle)) {
          pendingBox.parts.push(...formattedLines);
        } else {
          flushPendingBox(targetBlocks);
          pendingBox = { style: boxStyle, parts: [...formattedLines] };
        }
      } else {
        flushPendingBox(targetBlocks);
        targetBlocks.push(...formattedLines);
      }
    }
  };

  walkContainer(
    root,
    { bold: false, italic: false, underline: false },
    outputBlocks,
    true
  );
  flushPendingBox(outputBlocks);

  const canonicalText = outputBlocks.join('\n\n');
  const hasRichContent =
    Object.keys(boxes).length > 0 ||
    Object.keys(images).length > 0 ||
    /<(c=|bg=|ff=|fs=|blk |align=|u>|sup>|sub>)/.test(canonicalText) ||
    /\*\*|\*/.test(canonicalText);

  return {
    canonicalText,
    images,
    boxes,
    hasRichContent,
  };
}
