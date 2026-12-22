import bidiFactory from 'bidi-js';
import fontkit from '@pdf-lib/fontkit';
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setLineWidth,
  setStrokingColor,
  type PDFFont,
} from 'pdf-lib';
import type { InlineSpan, PageLine } from './types';
import {
  FONT_REGISTRY,
  getFontFamilyForCodePoint,
  getPreferredCjkFamily,
  resolveFontUrl,
  type FontFamilyKey,
} from './unicodeFonts';

const bidi = bidiFactory();

type HarfBuzzModuleType = typeof import('harfbuzzjs');

export type FontByteLoader = (url: string) => Promise<Uint8Array>;

interface LoadedHarfBuzzFont {
  cacheKey: string;
  url: string;
  family: FontFamilyKey;
  bytes: Uint8Array;
  blob: InstanceType<HarfBuzzModuleType['Blob']>;
  face: InstanceType<HarfBuzzModuleType['Face']>;
  hbFont: InstanceType<HarfBuzzModuleType['Font']>;
  upem: number;
  usedBold: boolean;
  usedItalic: boolean;
  needsSyntheticOblique: boolean;
}

interface EmbeddedPdfFontEntry {
  hbEntry: LoadedHarfBuzzFont;
  pdfFont: PDFFont;
  resourceName: string;
}

export interface ShapedGlyph {
  gid: number;
  xPt: number;
  yPt: number;
  xAdvancePt: number;
}

export interface ShapedCluster {
  /** Exact original logical Unicode text represented by this shaped glyph cluster */
  actualText: string;
  /** Exact PDF font resource name used to shape THIS cluster (tracks fallbacks accurately!) */
  resourceName: string;
  glyphs: ShapedGlyph[];
}

export interface PositionedShapedRun {
  fontSizePt: number;
  baselineShiftPt: number;
  bold: boolean;
  underline: boolean;
  color?: string;
  highlight?: string;
  needsSyntheticOblique: boolean;
  isRtl: boolean;
  startXPt: number;
  widthPt: number;
  clusters: ShapedCluster[];
}

export interface ShapedLineLayout {
  runs: PositionedShapedRun[];
  totalWidthPt: number;
  isRtl: boolean;
}

let cachedHbPromise: Promise<HarfBuzzModuleType> | null = null;
const fontBytesCache = new Map<string, Promise<Uint8Array | null>>();
const hbFontCache = new Map<string, LoadedHarfBuzzFont>();

const FALLBACK_CHAIN: FontFamilyKey[] = [
  'latin',
  'math',
  'symbols',
  'symbols2',
  'cjk-sc',
  'cjk-jp',
  'cjk-kr',
];

async function getHarfBuzz(): Promise<HarfBuzzModuleType> {
  if (!cachedHbPromise) {
    cachedHbPromise = import('harfbuzzjs').catch((err) => {
      cachedHbPromise = null;
      throw err;
    });
  }
  return cachedHbPromise;
}

function isValidFontBinary(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const tag =
    ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  // TTF (0x00010000), OTF ('OTTO'), TrueType ('true'), TTC ('ttcf'), WOFF ('wOFF'), WOFF2 ('wOF2')
  return (
    tag === 0x00010000 ||
    tag === 0x4f54544f ||
    tag === 0x74727565 ||
    tag === 0x74746366 ||
    tag === 0x774f4646 ||
    tag === 0x774f4632
  );
}

function isValidWasmBinary(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  );
}

async function defaultFetchFontBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch asset ${url}: HTTP ${response.status}`);
  }
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new Error(`Asset ${url} returned HTML instead of a binary font/WASM file.`);
  }
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const lowerUrl = url.toLowerCase();
  if (lowerUrl.includes('.wasm') && !isValidWasmBinary(bytes)) {
    throw new Error(`Invalid WASM binary received from ${url}.`);
  }
  if ((lowerUrl.includes('.ttf') || lowerUrl.includes('.otf')) && !isValidFontBinary(bytes)) {
    throw new Error(`Invalid font binary received from ${url}.`);
  }
  return bytes;
}

async function loadFontBytesCached(
  url: string,
  loader: FontByteLoader
): Promise<Uint8Array | null> {
  let pending = fontBytesCache.get(url);
  if (!pending) {
    pending = loader(url).catch(() => {
      fontBytesCache.delete(url);
      return null;
    });
    fontBytesCache.set(url, pending);
  }
  return pending;
}

/* -------------------------------------------------------------------------- */
/* Minimal HarfBuzz WASM Subsetter (pins CJK wght=400/700 & drops unused glyphs) */
/* -------------------------------------------------------------------------- */

interface HbSubsetExports {
  memory: WebAssembly.Memory;
  malloc: (size: number) => number;
  free: (ptr: number) => void;
  hb_blob_create: (data: number, length: number, mode: number, userData: number, destroy: number) => number;
  hb_blob_destroy: (blob: number) => void;
  hb_blob_get_length: (blob: number) => number;
  hb_blob_get_data: (blob: number, lenPtr: number) => number;
  hb_face_create: (blob: number, index: number) => number;
  hb_face_destroy: (face: number) => void;
  hb_face_reference_blob: (face: number) => number;
  hb_subset_input_create_or_fail: () => number;
  hb_subset_input_destroy: (input: number) => void;
  hb_subset_input_unicode_set: (input: number) => number;
  hb_subset_input_pin_axis_location: (input: number, face: number, tag: number, value: number) => number;
  hb_set_add: (set: number, cp: number) => void;
  hb_subset_or_fail: (face: number, input: number) => number;
}

let subsetWasmPromise: Promise<HbSubsetExports | null> | null = null;

function hbTag(str: string): number {
  return (
    (str.charCodeAt(0) << 24) |
    (str.charCodeAt(1) << 16) |
    (str.charCodeAt(2) << 8) |
    str.charCodeAt(3)
  );
}

async function getHbSubset(loader: FontByteLoader): Promise<HbSubsetExports | null> {
  if (!subsetWasmPromise) {
    subsetWasmPromise = (async () => {
      try {
        const wasmBytes = await loader('/wasm/harfbuzz-subset.wasm');
        const module = await WebAssembly.compile(wasmBytes as BufferSource);
        const imports: WebAssembly.Imports = {};
        for (const imp of WebAssembly.Module.imports(module)) {
          if (!imports[imp.module]) imports[imp.module] = {};
          const ns = imports[imp.module] as Record<string, WebAssembly.ImportValue>;
          if (imp.kind === 'function') {
            ns[imp.name] = () => 0;
          }
        }
        const instance = await WebAssembly.instantiate(module, imports);
        const ex = instance.exports as unknown as HbSubsetExports;
        if (typeof ex.hb_subset_or_fail !== 'function' || typeof ex.malloc !== 'function') {
          return null;
        }
        return ex;
      } catch {
        subsetWasmPromise = null;
        return null;
      }
    })();
  }
  return subsetWasmPromise;
}

/**
 * Uses harfbuzz-subset.wasm to:
 * 1. Subset a large CJK TrueType variable font down to ONLY the Unicode code points in the document
 *    (shrinking 10–17 MB CJK fonts down to ~15–60 KB!), AND
 * 2. Pin the `wght` axis to `400` (Regular) or `700` (Bold) so strokes look crisp instead of Thin `100`!
 */
async function subsetAndPinFont(
  fontBytes: Uint8Array,
  codePoints: Set<number>,
  weight: number,
  loader: FontByteLoader
): Promise<Uint8Array> {
  const hbSub = await getHbSubset(loader);
  if (!hbSub || codePoints.size === 0) return fontBytes;

  let fontPtr = 0;
  let blob = 0;
  let face = 0;
  let input = 0;
  let subFace = 0;
  let subBlob = 0;

  try {
    fontPtr = hbSub.malloc(fontBytes.byteLength);
    new Uint8Array(hbSub.memory.buffer, fontPtr, fontBytes.byteLength).set(fontBytes);
    blob = hbSub.hb_blob_create(fontPtr, fontBytes.byteLength, 2 /* READONLY_MAY_MAKE_WRITABLE */, 0, 0);
    face = hbSub.hb_face_create(blob, 0);
    input = hbSub.hb_subset_input_create_or_fail();
    if (!input) return fontBytes;

    const unicodeSet = hbSub.hb_subset_input_unicode_set(input);
    // Include ASCII space & basic punctuation alongside document code points
    hbSub.hb_set_add(unicodeSet, 0x20);
    for (const cp of codePoints) {
      hbSub.hb_set_add(unicodeSet, cp);
    }

    hbSub.hb_subset_input_pin_axis_location(input, face, hbTag('wght'), weight);

    subFace = hbSub.hb_subset_or_fail(face, input);
    if (!subFace) return fontBytes;

    subBlob = hbSub.hb_face_reference_blob(subFace);
    const outLen = hbSub.hb_blob_get_length(subBlob);
    if (outLen <= 0) return fontBytes;

    const dataPtr = hbSub.hb_blob_get_data(subBlob, 0);
    return new Uint8Array(hbSub.memory.buffer.slice(dataPtr, dataPtr + outLen));
  } catch {
    return fontBytes;
  } finally {
    if (subBlob) hbSub.hb_blob_destroy(subBlob);
    if (subFace) hbSub.hb_face_destroy(subFace);
    if (input) hbSub.hb_subset_input_destroy(input);
    if (face) hbSub.hb_face_destroy(face);
    if (blob) hbSub.hb_blob_destroy(blob);
    if (fontPtr) hbSub.free(fontPtr);
  }
}

function encodeUtf16BeHexWithBom(text: string): string {
  // PDF spec ISO 32000-1 §7.9.2.2: UTF-16BE string starting with BOM FEFF
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) {
    hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return hex;
}

function encodeGidHex(gid: number): string {
  return (gid & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

function formatNum(value: number): string {
  return value.toFixed(3).replace(/\.?0+$/, '') || '0';
}

export function hexToPdfRgb(hex: string | undefined): ReturnType<typeof rgb> | null {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

/**
 * Manages HarfBuzz shaping, automatic multi-script font fallback, Unicode BiDi reordering,
 * and embedded CIDFontType2 fonts with /ActualText searchability for a single PDFDocument.
 */
export class UnicodePdfRenderer {
  private readonly pdfDoc: PDFDocument;
  private readonly loader: FontByteLoader;
  private readonly embeddedByUrl = new Map<string, EmbeddedPdfFontEntry>();
  private readonly hbByUrl = new Map<string, LoadedHarfBuzzFont>();
  private hb: HarfBuzzModuleType | null = null;
  private fontSeq = 0;

  constructor(pdfDoc: PDFDocument, customLoader?: FontByteLoader) {
    this.pdfDoc = pdfDoc;
    this.loader = customLoader ?? defaultFetchFontBytes;
    this.pdfDoc.registerFontkit(fontkit);
  }

  async init(): Promise<void> {
    if (!this.hb) {
      this.hb = await getHarfBuzz();
    }
    const latin = await this.ensureFont('latin', false, false);
    if (!latin) {
      throw new Error('Could not load the PDF text font (Noto Sans). Please check your connection and try again.');
    }
  }

  private async ensureFont(
    family: FontFamilyKey,
    bold: boolean,
    italic: boolean,
    subsetCodePoints?: Set<number>
  ): Promise<EmbeddedPdfFontEntry | null> {
    const isEastAsia = FONT_REGISTRY[family].isEastAsia;
    const resolved = resolveFontUrl(family, bold, italic);
    const cacheKey = isEastAsia ? `${resolved.url}#${bold ? 700 : 400}` : resolved.url;

    const existing = this.embeddedByUrl.get(cacheKey);
    if (existing) return existing;

    const rawBytes = await loadFontBytesCached(resolved.url, this.loader);
    if (!rawBytes) {
      if (bold || italic) {
        return this.ensureFont(family, false, false, subsetCodePoints);
      }
      return null;
    }

    // For large CJK variable TrueType fonts, subset & pin wght axis to 400 (Regular) or 700 (Bold)!
    let finalBytes = rawBytes;
    const shouldReuseGlobalHbCache = !isEastAsia;
    if (isEastAsia && subsetCodePoints && subsetCodePoints.size > 0) {
      finalBytes = await subsetAndPinFont(rawBytes, subsetCodePoints, bold ? 700 : 400, this.loader);
    }

    const hb = this.hb ?? (await getHarfBuzz());
    this.hb = hb;

    let hbEntry = shouldReuseGlobalHbCache
      ? this.hbByUrl.get(cacheKey) ?? hbFontCache.get(cacheKey)
      : this.hbByUrl.get(cacheKey);

    try {
      if (!hbEntry) {
        const hbBytes = finalBytes.slice();
        const blob = new hb.Blob(hbBytes);
        const face = new hb.Face(blob, 0);
        const hbFont = new hb.Font(face);
        hbEntry = {
          cacheKey,
          url: resolved.url,
          family,
          bytes: hbBytes,
          blob,
          face,
          hbFont,
          upem: face.upem || 1000,
          usedBold: isEastAsia ? bold : resolved.usedBold,
          usedItalic: resolved.usedItalic,
          needsSyntheticOblique: resolved.needsSyntheticOblique,
        };
        if (shouldReuseGlobalHbCache) hbFontCache.set(cacheKey, hbEntry);
        this.hbByUrl.set(cacheKey, hbEntry);
      }

      // Embed with subset: false so CIDFontType2 GIDs match HarfBuzz GIDs 1-to-1
      // (CJK fonts are already HarfBuzz-subsetted above down to ~15–60 KB!).
      // Pass a copied Uint8Array so HarfBuzz and pdf-lib never share a mutable/detached buffer.
      const pdfFont = await this.pdfDoc.embedFont(finalBytes.slice(), { subset: false });
      const resourceName = `PF${this.fontSeq++}`;
      const entry: EmbeddedPdfFontEntry = { hbEntry, pdfFont, resourceName };
      this.embeddedByUrl.set(cacheKey, entry);
      return entry;
    } catch (err) {
      if (bold || italic) {
        return this.ensureFont(family, false, false, subsetCodePoints);
      }
      if (family !== 'latin') {
        return null;
      }
      throw err;
    }
  }

  /**
   * Preloads every Noto font family required by the text content in parallel.
   * For CJK fonts, collects the exact code points used so the embedded font stays tiny!
   */
  async preloadForText(allText: string): Promise<void> {
    await this.init();
    const neededFamilies = new Set<FontFamilyKey>(['latin']);
    const cjkCodePoints = new Map<FontFamilyKey, Set<number>>();

    const addCjkCodePoint = (fam: FontFamilyKey, cp: number) => {
      let set = cjkCodePoints.get(fam);
      if (!set) {
        set = new Set<number>();
        cjkCodePoints.set(fam, set);
      }
      set.add(cp);
    };

    const isSharedCjkRange = (cp: number): boolean =>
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
      (cp >= 0x20000 && cp <= 0x2ebef);

    let hasSharedCjk = false;
    const lines = allText.split(/\r?\n/);

    for (const line of lines) {
      const lineCjkPref = getPreferredCjkFamily(line);
      for (let i = 0; i < line.length; i++) {
        const cp = line.codePointAt(i) ?? 0;
        if (cp > 0xffff) i++;
        const fam = getFontFamilyForCodePoint(cp, lineCjkPref);
        neededFamilies.add(fam);
        if (FONT_REGISTRY[fam].isEastAsia) {
          addCjkCodePoint(fam, cp);
        }
        // Always collect shared Han/CJK symbols into cjk-sc so Simplified-Chinese-only
        // glyphs (e.g. 这, 语, 测, 试) have a guaranteed fallback on mixed JP/CN/KR lines.
        if (isSharedCjkRange(cp)) {
          hasSharedCjk = true;
          addCjkCodePoint('cjk-sc', cp);
        }
      }
    }

    if (hasSharedCjk) {
      neededFamilies.add('cjk-sc');
    }

    const strictlyNeeded = new Set<FontFamilyKey>(neededFamilies);

    if (allText.match(/[^\x00-\x7f]/)) {
      neededFamilies.add('math');
      neededFamilies.add('symbols');
      neededFamilies.add('symbols2');
    }

    const tasks: Array<Promise<{ fam: FontFamilyKey; isPrimary: boolean; entry: EmbeddedPdfFontEntry | null }>> = [];
    for (const fam of neededFamilies) {
      const spec = FONT_REGISTRY[fam];
      const subsetSet = cjkCodePoints.get(fam);
      const isStrict = strictlyNeeded.has(fam);
      tasks.push(
        this.ensureFont(fam, false, false, subsetSet).then((entry) => ({
          fam,
          isPrimary: isStrict,
          entry,
        }))
      );
      if (spec.isEastAsia) {
        tasks.push(
          this.ensureFont(fam, true, false, subsetSet).then((entry) => ({
            fam,
            isPrimary: false,
            entry,
          }))
        );
      } else {
        if (spec.urls.bold) {
          tasks.push(
            this.ensureFont(fam, true, false).then((entry) => ({ fam, isPrimary: false, entry }))
          );
        }
        if (spec.urls.italic) {
          tasks.push(
            this.ensureFont(fam, false, true).then((entry) => ({ fam, isPrimary: false, entry }))
          );
        }
        if (spec.urls.boldItalic) {
          tasks.push(
            this.ensureFont(fam, true, true).then((entry) => ({ fam, isPrimary: false, entry }))
          );
        }
      }
    }

    const results = await Promise.all(tasks);
    const missingRequired = results.find((r) => r.isPrimary && !r.entry);
    if (missingRequired) {
      const name = FONT_REGISTRY[missingRequired.fam].familyName;
      throw new Error(`Could not load required font (${name}) for PDF export. Please check your connection and retry.`);
    }
  }

  private getEmbeddedFontSync(
    family: FontFamilyKey,
    bold: boolean,
    italic: boolean
  ): EmbeddedPdfFontEntry | null {
    const spec = FONT_REGISTRY[family];
    const resolved = resolveFontUrl(family, bold, italic);
    const cacheKey = spec.isEastAsia ? `${resolved.url}#${bold ? 700 : 400}` : resolved.url;
    const exact = this.embeddedByUrl.get(cacheKey);
    if (exact) return exact;
    const regularKey = spec.isEastAsia ? `${spec.urls.regular}#400` : spec.urls.regular;
    return (
      this.embeddedByUrl.get(regularKey) ??
      this.embeddedByUrl.get(FONT_REGISTRY.latin.urls.regular) ??
      null
    );
  }

  private findFallbackFontForCodePoint(
    cp: number,
    bold: boolean,
    italic: boolean,
    excludeCacheKey: string
  ): EmbeddedPdfFontEntry | null {
    for (const fam of FALLBACK_CHAIN) {
      const candidate = this.getEmbeddedFontSync(fam, bold, italic);
      if (!candidate || candidate.hbEntry.cacheKey === excludeCacheKey) continue;
      if (this.hasGlyph(candidate.hbEntry, cp)) {
        return candidate;
      }
    }
    return null;
  }

  private hasGlyph(entry: LoadedHarfBuzzFont, cp: number): boolean {
    if (!this.hb) return false;
    const buf = new this.hb.Buffer();
    buf.add(cp, 0);
    buf.guessSegmentProperties();
    this.hb.shape(entry.hbFont, buf);
    const infos = buf.getGlyphInfos();
    return infos.length > 0 && infos[0].codepoint !== 0;
  }

  /**
   * Shapes a contiguous text segment with HarfBuzz 15.0 using exact UTF-16 cluster indices.
   * Each shaped cluster carries its OWN font resourceName so fallback glyphs always draw
   * with the exact font that produced their GID!
   */
  private shapeWithHarfBuzz(
    text: string,
    entry: EmbeddedPdfFontEntry,
    isRtl: boolean,
    fontSizePt: number,
    bold: boolean,
    italic: boolean,
    fallbackDepth = 0
  ): { clusters: ShapedCluster[]; widthPt: number } {
    const hb = this.hb;
    if (!hb || !text) {
      return { clusters: [], widthPt: 0 };
    }

    const buf = new hb.Buffer();
    for (let i = 0; i < text.length; ) {
      const cp = text.codePointAt(i) ?? 0;
      buf.add(cp, i);
      i += cp > 0xffff ? 2 : 1;
    }

    const spec = FONT_REGISTRY[entry.hbEntry.family];
    buf.setDirection(isRtl ? hb.Direction.RTL : hb.Direction.LTR);
    if (spec.hbScript) {
      buf.setScript(spec.hbScript);
    } else {
      buf.guessSegmentProperties();
      buf.setDirection(isRtl ? hb.Direction.RTL : hb.Direction.LTR);
    }

    hb.shape(entry.hbEntry.hbFont, buf);
    const infos = buf.getGlyphInfos();
    const positions = buf.getGlyphPositions();
    const scale = fontSizePt / entry.hbEntry.upem;

    // Collect distinct sorted cluster boundaries so every glyph cluster maps back to exact Unicode text
    const uniqueClusters = Array.from(new Set(infos.map((g) => g.cluster))).sort((a, b) => a - b);
    const clusterTextMap = new Map<number, string>();
    for (let idx = 0; idx < uniqueClusters.length; idx++) {
      const start = uniqueClusters[idx];
      const end = idx + 1 < uniqueClusters.length ? uniqueClusters[idx + 1] : text.length;
      clusterTextMap.set(start, text.slice(start, end));
    }

    const clusters: ShapedCluster[] = [];
    let cursorXPt = 0;
    let cursorYPt = 0;

    let i = 0;
    while (i < infos.length) {
      const clusterId = infos[i].cluster;
      const clusterGlyphs: ShapedGlyph[] = [];
      let hasMissing = false;

      while (i < infos.length && infos[i].cluster === clusterId) {
        const info = infos[i];
        const pos = positions[i];
        if (info.codepoint === 0) hasMissing = true;
        const xPt = cursorXPt + pos.xOffset * scale;
        const yPt = cursorYPt + pos.yOffset * scale;
        const xAdvancePt = pos.xAdvance * scale;
        clusterGlyphs.push({
          gid: info.codepoint,
          xPt,
          yPt,
          xAdvancePt,
        });
        cursorXPt += xAdvancePt;
        cursorYPt += pos.yAdvance * scale;
        i++;
      }

      const actualText = clusterTextMap.get(clusterId) ?? '';

      // If this glyph is missing (.notdef) in the primary font, re-shape with exact fallback font
      if (hasMissing && fallbackDepth < 2 && actualText) {
        const firstCp = actualText.codePointAt(0) ?? 0;
        const fb = this.findFallbackFontForCodePoint(
          firstCp,
          bold,
          italic,
          entry.hbEntry.cacheKey
        );
        if (fb) {
          const clusterAdvance = clusterGlyphs.reduce((s, g) => s + g.xAdvancePt, 0);
          cursorXPt -= clusterAdvance;
          const reshaped = this.shapeWithHarfBuzz(
            actualText,
            fb,
            isRtl,
            fontSizePt,
            bold,
            italic,
            fallbackDepth + 1
          );
          for (const rc of reshaped.clusters) {
            clusters.push({
              actualText: rc.actualText,
              // CRITICAL: preserve the fallback font's own resourceName so GIDs match!
              resourceName: rc.resourceName,
              glyphs: rc.glyphs.map((g) => ({
                ...g,
                xPt: g.xPt + cursorXPt,
              })),
            });
          }
          cursorXPt += reshaped.widthPt;
          continue;
        }
      }

      clusters.push({
        actualText,
        resourceName: entry.resourceName,
        glyphs: clusterGlyphs,
      });
    }

    return { clusters, widthPt: cursorXPt };
  }

  /**
   * Computes full Unicode BiDi reordering + script segmentation + HarfBuzz shaping for a line.
   */
  shapeLine(line: PageLine, baseLineSizePt: number): ShapedLineLayout {
    const lineText = line.runs.map((r) => r.text).join('');
    if (!lineText) {
      return { runs: [], totalWidthPt: 0, isRtl: line.direction === 'rtl' };
    }

    const isRtlParagraph = line.direction === 'rtl';
    const cjkPref = getPreferredCjkFamily(lineText);

    // Map every UTF-16 code unit index to its InlineSpan style and primary font family
    const charMeta: Array<{
      span: InlineSpan;
      fontFamily: FontFamilyKey;
    }> = [];
    for (const span of line.runs) {
      for (let i = 0; i < span.text.length; ) {
        const cp = span.text.codePointAt(i) ?? 0;
        const len = cp > 0xffff ? 2 : 1;
        let fam = getFontFamilyForCodePoint(cp, cjkPref);
        if ((cp === 0x200c || cp === 0x200d) && charMeta.length > 0) {
          fam = charMeta[charMeta.length - 1].fontFamily;
        } else if (
          cp === 0x20 &&
          isRtlParagraph &&
          charMeta.length > 0 &&
          charMeta[charMeta.length - 1].fontFamily === 'arabic'
        ) {
          fam = 'arabic';
        }
        for (let k = 0; k < len; k++) {
          charMeta.push({ span, fontFamily: fam });
        }
        i += len;
      }
    }

    // Run UAX #9 Unicode BiDi algorithm
    const embeddingLevels = bidi.getEmbeddingLevels(lineText, isRtlParagraph ? 'rtl' : 'ltr');
    const visualIndices = bidi.getReorderedIndices(lineText, embeddingLevels);
    const levels = embeddingLevels.levels;

    // Group visual indices into contiguous logical runs sharing (direction, style, fontFamily)
    interface VisualChunk {
      start: number;
      end: number; // exclusive
      isRtl: boolean;
      span: InlineSpan;
      fontFamily: FontFamilyKey;
    }

    const visualChunks: VisualChunk[] = [];
    let v = 0;
    while (v < visualIndices.length) {
      const idx = visualIndices[v];
      const level = levels[idx] ?? (isRtlParagraph ? 1 : 0);
      const isRtlRun = level % 2 === 1;
      const meta = charMeta[idx];

      let start = idx;
      let end = idx + 1;
      v++;

      while (v < visualIndices.length) {
        const nextIdx = visualIndices[v];
        const nextLevel = levels[nextIdx] ?? (isRtlParagraph ? 1 : 0);
        const nextIsRtl = nextLevel % 2 === 1;
        const nextMeta = charMeta[nextIdx];

        const sameStyle =
          nextIsRtl === isRtlRun &&
          nextMeta.fontFamily === meta.fontFamily &&
          nextMeta.span.bold === meta.span.bold &&
          nextMeta.span.italic === meta.span.italic &&
          nextMeta.span.underline === meta.span.underline &&
          nextMeta.span.fontSizePt === meta.span.fontSizePt &&
          nextMeta.span.script === meta.span.script &&
          nextMeta.span.color === meta.span.color &&
          nextMeta.span.highlight === meta.span.highlight &&
          nextMeta.span.fontFamily === meta.span.fontFamily;

        const isAdjacent = isRtlRun ? nextIdx === start - 1 : nextIdx === end;
        if (!sameStyle || !isAdjacent) break;

        if (isRtlRun) {
          start = nextIdx;
        } else {
          end = nextIdx + 1;
        }
        v++;
      }

      visualChunks.push({
        start,
        end,
        isRtl: isRtlRun,
        span: meta.span,
        fontFamily: meta.fontFamily,
      });
    }

    // Shape each visual chunk with HarfBuzz & place left-to-right.
    // NOTE: Do NOT call bidi.getMirroredCharacter() here — HarfBuzz natively mirrors
    // paired brackets ( ) [ ] { } < > when shaping with Direction.RTL!
    const runs: PositionedShapedRun[] = [];
    let cursorXPt = 0;

    for (const chunk of visualChunks) {
      const sliceText = lineText.slice(chunk.start, chunk.end);
      if (!sliceText) continue;

      const entry = this.getEmbeddedFontSync(
        chunk.fontFamily,
        chunk.span.bold,
        chunk.span.italic
      );
      if (!entry) continue;

      const rawSpanSize = chunk.span.fontSizePt ?? baseLineSizePt;
      const fontSizePt = chunk.span.script ? rawSpanSize * 0.68 : rawSpanSize;
      const baselineShiftPt =
        chunk.span.script === 'sup'
          ? rawSpanSize * 0.34
          : chunk.span.script === 'sub'
            ? -rawSpanSize * 0.18
            : 0;

      const { clusters, widthPt } = this.shapeWithHarfBuzz(
        sliceText,
        entry,
        chunk.isRtl,
        fontSizePt,
        chunk.span.bold,
        chunk.span.italic
      );

      runs.push({
        fontSizePt,
        baselineShiftPt,
        bold: chunk.span.bold,
        underline: chunk.span.underline,
        color: chunk.span.color,
        highlight: chunk.span.highlight,
        needsSyntheticOblique: chunk.span.italic && entry.hbEntry.needsSyntheticOblique,
        isRtl: chunk.isRtl,
        startXPt: cursorXPt,
        widthPt,
        clusters,
      });

      cursorXPt += widthPt;
    }

    return {
      runs,
      totalWidthPt: cursorXPt,
      isRtl: isRtlParagraph,
    };
  }

  /**
   * Registers all used Noto embedded fonts on the given PDF page's resource dictionary.
   */
  attachFontsToPage(page: PDFPage): void {
    const fontDict = page.node.normalizedEntries().Font;
    for (const entry of this.embeddedByUrl.values()) {
      const pdfName = PDFName.of(entry.resourceName);
      if (!fontDict.has(pdfName)) {
        fontDict.set(pdfName, entry.pdfFont.ref);
      }
    }
  }

  /**
   * Draws a shaped multilingual line directly into the PDF content stream using
   * HarfBuzz GIDs + exact GPOS offsets + /ActualText UTF-16BE spans for 100%
   * searchable, selectable, copy-pastable Unicode text.
   */
  drawShapedLine(
    page: PDFPage,
    line: PageLine,
    xLeftPt: number,
    baselineYPt: number,
    columnWidthPt: number,
    colorHeading: ReturnType<typeof rgb>,
    colorPrimary: ReturnType<typeof rgb>,
    alignCenter = false
  ): void {
    const baseLineSize = line.baseFontSizePt ?? line.fontSizePt;
    const layout = this.shapeLine(line, baseLineSize);
    if (layout.runs.length === 0) return;

    let originX = xLeftPt;
    if (alignCenter || line.align === 'center') {
      originX = xLeftPt + Math.max(0, (columnWidthPt - layout.totalWidthPt) / 2);
    } else if (line.align === 'right') {
      originX = xLeftPt + Math.max(0, columnWidthPt - layout.totalWidthPt);
    } else if (line.align === 'left') {
      originX = xLeftPt;
    } else if (layout.isRtl) {
      originX = xLeftPt + Math.max(0, columnWidthPt - layout.totalWidthPt);
    }

    this.attachFontsToPage(page);
    const ops: PDFOperator[] = [];

    for (const run of layout.runs) {
      const color = hexToPdfRgb(run.color) ?? (run.bold ? colorHeading : colorPrimary);
      const highlightRgb = hexToPdfRgb(run.highlight);
      const runX = originX + run.startXPt;
      const runY = baselineYPt + run.baselineShiftPt;
      const shear = run.needsSyntheticOblique ? '0.18' : '0';

      ops.push(pushGraphicsState());

      // Draw text highlight rectangle behind glyphs when present
      if (highlightRgb && run.widthPt > 0) {
        const hlBottom = runY - run.fontSizePt * 0.22;
        const hlHeight = run.fontSizePt * 1.15;
        ops.push(setFillingColor(highlightRgb));
        ops.push(
          PDFOperator.of(PDFOperatorNames.AppendRectangle, [
            PDFNumber.of(Number(formatNum(runX))),
            PDFNumber.of(Number(formatNum(hlBottom))),
            PDFNumber.of(Number(formatNum(run.widthPt))),
            PDFNumber.of(Number(formatNum(hlHeight))),
          ])
        );
        ops.push(PDFOperator.of(PDFOperatorNames.FillNonZero));
      }

      ops.push(setFillingColor(color));

      for (const cluster of run.clusters) {
        if (cluster.glyphs.length === 0) continue;

        const hasActualText = cluster.actualText.length > 0;
        if (hasActualText) {
          const actualTextHex = PDFHexString.of(encodeUtf16BeHexWithBom(cluster.actualText));
          const propsDict = this.pdfDoc.context.obj({
            ActualText: actualTextHex,
          });
          ops.push(
            PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
              PDFName.of('Span'),
              propsDict as unknown as PDFHexString,
            ])
          );
        }

        ops.push(PDFOperator.of(PDFOperatorNames.BeginText));
        ops.push(
          PDFOperator.of(PDFOperatorNames.SetFontAndSize, [
            PDFName.of(cluster.resourceName),
            PDFNumber.of(Number(formatNum(run.fontSizePt))),
          ])
        );

        for (const glyph of cluster.glyphs) {
          if (glyph.gid === 0 && cluster.actualText.trim() === '') continue;
          const gx = runX + glyph.xPt;
          const gy = runY + glyph.yPt;
          ops.push(
            PDFOperator.of(PDFOperatorNames.SetTextMatrix, [
              PDFNumber.of(1),
              PDFNumber.of(0),
              PDFNumber.of(Number(shear)),
              PDFNumber.of(1),
              PDFNumber.of(Number(formatNum(gx))),
              PDFNumber.of(Number(formatNum(gy))),
            ])
          );
          ops.push(
            PDFOperator.of(PDFOperatorNames.ShowText, [
              PDFHexString.of(encodeGidHex(glyph.gid)),
            ])
          );
        }

        ops.push(PDFOperator.of(PDFOperatorNames.EndText));

        if (hasActualText) {
          ops.push(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
        }
      }

      if (run.underline && run.widthPt > 0) {
        const underlineY = runY - Math.max(0.85, run.fontSizePt * 0.13);
        const thickness = Math.max(0.45, run.fontSizePt * 0.065);
        ops.push(setStrokingColor(color));
        ops.push(setLineWidth(thickness));
        ops.push(
          PDFOperator.of(PDFOperatorNames.MoveTo, [
            PDFNumber.of(Number(formatNum(runX))),
            PDFNumber.of(Number(formatNum(underlineY))),
          ])
        );
        ops.push(
          PDFOperator.of(PDFOperatorNames.LineTo, [
            PDFNumber.of(Number(formatNum(runX + run.widthPt))),
            PDFNumber.of(Number(formatNum(underlineY))),
          ])
        );
        ops.push(PDFOperator.of(PDFOperatorNames.StrokePath));
      }

      ops.push(popGraphicsState());
    }

    page.pushOperators(...ops);
  }

  /**
   * Draws simple ASCII footer text (e.g. centered page number) using the embedded Noto Sans font.
   */
  drawFooterNumber(
    page: PDFPage,
    text: string,
    cellX: number,
    cellWidthPt: number,
    baselineYPt: number,
    fontSizePt: number,
    color: ReturnType<typeof rgb>
  ): void {
    const fakeLine: PageLine = {
      text,
      runs: [{ text, bold: false, italic: false, underline: false }],
      kind: 'paragraph',
      columnIndex: 0,
      xFromLeftPt: 0,
      columnWidthPt: cellWidthPt,
      yFromTopPt: 0,
      fontSizePt,
      baseFontSizePt: fontSizePt,
      lineHeightPt: fontSizePt * 1.2,
      isBold: false,
      startsBlock: true,
      direction: 'ltr',
    };
    this.drawShapedLine(page, fakeLine, cellX, baselineYPt, cellWidthPt, color, color, true);
  }
}
