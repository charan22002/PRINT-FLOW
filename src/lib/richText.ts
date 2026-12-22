import {
  makeBoxMarker,
  makeImageMarker,
  parseDocumentBlocks,
  parseInlineFormatting,
} from './imposition';
import { detectBaseDirection } from './unicodeFonts';
import { normalizeCssColor, sanitizeFontFamily } from './wordHtmlParser';
import type { BoxStyle, DocumentImage, InlineSpan, RichBoxData, TextAlign } from './types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

function buildSafeBoxInlineCss(style: BoxStyle): string {
  const parts: string[] = [];
  if (style.bgColor) parts.push(`background-color: ${style.bgColor}`);

  const defW = style.borderWidthPt ?? 0;
  const defC = style.borderColor ?? '#CFC6BE';
  const topW = style.borderTopWidthPt ?? defW;
  const rightW = style.borderRightWidthPt ?? defW;
  const bottomW = style.borderBottomWidthPt ?? defW;
  const leftW = style.borderLeftWidthPt ?? defW;

  const topC = style.borderTopColor ?? defC;
  const rightC = style.borderRightColor ?? defC;
  const bottomC = style.borderBottomColor ?? defC;
  const leftC = style.borderLeftColor ?? defC;

  parts.push(`border-top: ${topW}pt solid ${topW > 0 ? topC : 'transparent'}`);
  parts.push(`border-right: ${rightW}pt solid ${rightW > 0 ? rightC : 'transparent'}`);
  parts.push(`border-bottom: ${bottomW}pt solid ${bottomW > 0 ? bottomC : 'transparent'}`);
  parts.push(`border-left: ${leftW}pt solid ${leftW > 0 ? leftC : 'transparent'}`);

  const padX = style.paddingXPt ?? 9;
  const padY = style.paddingYPt ?? 6;
  parts.push(`padding: ${padY}pt ${padX}pt`);
  if (style.borderRadiusPt) parts.push(`border-radius: ${style.borderRadiusPt}pt`);
  parts.push('margin: 0.5rem 0');
  parts.push('color: #1F1A17');
  return parts.join('; ');
}

function spansToHtml(spans: InlineSpan[]): string {
  return spans
    .map((span) => {
      let html = escapeHtml(span.text);
      if (span.script === 'sup') html = `<sup>${html}</sup>`;
      if (span.script === 'sub') html = `<sub>${html}</sub>`;
      if (span.underline) html = `<u>${html}</u>`;
      if (span.italic) html = `<em>${html}</em>`;
      if (span.bold) html = `<strong>${html}</strong>`;

      const styles: string[] = [];
      const dataAttrs: string[] = [];
      if (span.fontSizePt !== undefined) {
        styles.push(`font-size: ${span.fontSizePt}pt`);
        dataAttrs.push(`data-fs="${span.fontSizePt}"`);
      }
      if (span.color) {
        styles.push(`color: ${span.color}`);
        dataAttrs.push(`data-c="${escapeAttr(span.color)}"`);
      }
      if (span.highlight) {
        styles.push(`background-color: ${span.highlight}`);
        styles.push('border-radius: 2px');
        styles.push('padding: 0 1px');
        dataAttrs.push(`data-bg="${escapeAttr(span.highlight)}"`);
      }
      if (span.fontFamily) {
        const safeFf = sanitizeFontFamily(span.fontFamily);
        if (safeFf) {
          styles.push(`font-family: '${safeFf}', 'Noto Sans', sans-serif`);
          dataAttrs.push(`data-ff="${escapeAttr(safeFf)}"`);
        }
      }
      if (styles.length > 0) {
        html = `<span ${dataAttrs.join(' ')} style="${styles.join('; ')};">${html}</span>`;
      }
      return html;
    })
    .join('');
}

function buildImageFigureHtml(img: DocumentImage | undefined, imageId: string): string {
  if (!img) {
    return `<figure contenteditable="false" data-block="image" data-image-id="${escapeAttr(imageId)}" class="pf-img-block"></figure>`;
  }
  const widthPct = Math.round(Math.min(100, Math.max(15, (img.widthFraction || 0.65) * 100)));
  const align = img.align || 'center';
  const wrap = img.wrap || 'block';
  const justify =
    align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';
  const offsetPct = Math.round((img.offsetXFraction ?? 0) * 35);
  const wrapBadge =
    wrap === 'left'
      ? 'float:left;margin:0.2rem 0.75rem 0.4rem 0;max-width:50%;'
      : wrap === 'right'
        ? 'float:right;margin:0.2rem 0 0.4rem 0.75rem;max-width:50%;'
        : `display:flex;justify-content:${justify};margin:0.5rem 0;`;
  return `<figure contenteditable="false" data-block="image" data-image-id="${escapeAttr(img.id)}" data-align="${align}" data-wrap="${wrap}" style="${wrapBadge}user-select:none;" class="pf-img-block"><div class="pf-img-wrap" style="width:${wrap === 'block' ? `${widthPct}%` : '100%'};max-width:100%;transform:translateX(${offsetPct}%);"><img src="${escapeAttr(img.dataUrl)}" alt="${escapeAttr(img.alt || 'Image')}" draggable="false" style="width:100%;height:auto;display:block;border-radius:6px;" /></div></figure>`;
}

function buildBoxHtml(
  box: RichBoxData | undefined,
  boxId: string,
  images: Record<string, DocumentImage>
): string {
  if (!box) return '';

  if (box.kind === 'table' && box.rows && box.rows.length > 0) {
    const rowsHtml = box.rows
      .map((row) => {
        const cellsHtml = row.cells
          .map((cell) => {
            const tag = cell.isHeader ? 'th' : 'td';
            const mergedStyle: BoxStyle = {
              borderColor: cell.style?.borderColor ?? box.style.borderColor ?? '#CFC6BE',
              borderWidthPt: cell.style?.borderWidthPt ?? box.style.borderWidthPt ?? 0.6,
              bgColor:
                cell.style?.bgColor ??
                (cell.isHeader ? '#F2ECE6' : box.style.bgColor ?? '#FFFFFF'),
              paddingXPt: cell.style?.paddingXPt ?? box.style.paddingXPt ?? 6,
              paddingYPt: cell.style?.paddingYPt ?? box.style.paddingYPt ?? 4,
            };
            const css = buildSafeBoxInlineCss(mergedStyle) + (cell.align ? `; text-align: ${cell.align}` : '');
            const spanAttr = cell.colSpan && cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : '';
            const inner = canonicalTextToEditorHtml(cell.content || '', images, {});
            return `<${tag}${spanAttr} style="${css}; vertical-align: top;">${inner || '<br>'}</${tag}>`;
          })
          .join('');
        return `<tr>${cellsHtml}</tr>`;
      })
      .join('');
    return `<div data-block="table" data-box-id="${escapeAttr(boxId)}" class="pf-rich-table-wrap" style="margin:0.55rem 0;overflow-x:auto;"><table style="width:100%;border-collapse:collapse;background:#FFFFFF;color:#1F1A17;border-radius:4px;overflow:hidden;"><tbody>${rowsHtml}</tbody></table></div>`;
  }

  const boxStyle: BoxStyle = {
    ...box.style,
    bgColor: box.style.bgColor ?? '#FAF4EF',
  };
  const css = buildSafeBoxInlineCss(boxStyle);
  const iconImg = box.iconImageId ? images[box.iconImageId] : undefined;
  const iconHtml = iconImg
    ? `<div contenteditable="false" data-box-icon-id="${escapeAttr(iconImg.id)}" style="flex:0 0 auto;width:24px;margin-top:2px;"><img src="${escapeAttr(iconImg.dataUrl)}" alt="${escapeAttr(iconImg.alt || '')}" draggable="false" style="width:24px;height:auto;display:block;border-radius:4px;" /></div>`
    : '';
  const innerHtml = canonicalTextToEditorHtml(box.content || '', images, {});
  return `<div data-block="box" data-box-id="${escapeAttr(boxId)}" class="pf-rich-box" style="${css};display:flex;align-items:flex-start;gap:8px;border-radius:${boxStyle.borderRadiusPt ?? 4}px;">${iconHtml}<div class="pf-rich-box-body" style="flex:1 1 auto;min-width:0;">${innerHtml || '<p><br></p>'}</div></div>`;
}

/**
 * Converts canonical PrintFlow markup into safe, visually faithful editable HTML
 * including colors, highlights, font families, spacing, lists, bordered boxes, tables, and images.
 */
export function canonicalTextToEditorHtml(
  rawText: string,
  images: Record<string, DocumentImage> = {},
  boxes: Record<string, RichBoxData> = {}
): string {
  const { blocks } = parseDocumentBlocks(rawText);
  if (blocks.length === 0) return '';

  return blocks
    .map((block) => {
      if ((block.kind === 'box' || block.kind === 'table') && block.boxId) {
        return buildBoxHtml(boxes[block.boxId], block.boxId, images);
      }
      if (block.kind === 'image' && block.imageId) {
        return buildImageFigureHtml(images[block.imageId], block.imageId);
      }
      if (block.kind === 'divider') {
        return `<p data-block="divider">---</p>`;
      }
      const dir = detectBaseDirection(block.text);
      const dirAttr = dir === 'rtl' ? ' dir="auto"' : ' dir="auto"';
      const cssParts: string[] = [];
      const dataParts: string[] = [];
      if (block.align) {
        dataParts.push(`data-align="${block.align}"`);
        cssParts.push(`text-align: ${block.align}`);
      }
      if (block.lineHeightMult !== undefined) {
        dataParts.push(`data-ls="${block.lineHeightMult}"`);
        cssParts.push(`line-height: ${block.lineHeightMult}`);
      }
      if (block.spaceBeforePt !== undefined) {
        dataParts.push(`data-sb="${block.spaceBeforePt}"`);
        cssParts.push(`margin-top: ${block.spaceBeforePt}pt`);
      }
      if (block.spaceAfterPt !== undefined) {
        dataParts.push(`data-sa="${block.spaceAfterPt}"`);
        cssParts.push(`margin-bottom: ${block.spaceAfterPt}pt`);
      }
      const attrStr =
        (dataParts.length ? ` ${dataParts.join(' ')}` : '') +
        (cssParts.length ? ` style="${cssParts.join('; ')};"` : '');

      if (block.kind === 'heading1') {
        const spans = parseInlineFormatting(block.text, false);
        return `<h1 data-block="h1"${dirAttr}${attrStr}>${spansToHtml(spans)}</h1>`;
      }
      if (block.kind === 'heading2') {
        const spans = parseInlineFormatting(block.text, false);
        return `<h2 data-block="h2"${dirAttr}${attrStr}>${spansToHtml(spans)}</h2>`;
      }
      if (block.kind === 'listItem') {
        const spans = parseInlineFormatting(block.text, false);
        const indentPad = (block.listIndentLevel ?? 0) * 16;
        const marker = escapeHtml(block.listMarker || '•');
        const listStyle = indentPad ? `padding-left: ${indentPad}px;` : '';
        return `<p data-block="list" data-marker="${marker}" data-indent="${block.listIndentLevel ?? 0}"${dirAttr}${dataParts.length ? ` ${dataParts.join(' ')}` : ''} style="${cssParts.join('; ')};${listStyle}">${marker} ${spansToHtml(spans)}</p>`;
      }
      const spans = parseInlineFormatting(block.text, false);
      return `<p${dirAttr}${attrStr}>${spansToHtml(spans) || '<br>'}</p>`;
    })
    .join('');
}

interface StyleFlags {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontSizePt?: number;
  script?: 'sup' | 'sub';
  color?: string;
  highlight?: string;
  fontFamily?: string;
}

function parseFontSizeFromElement(el: HTMLElement): number | undefined {
  const dataFs = el.dataset?.fs;
  if (dataFs) {
    const parsed = Number.parseFloat(dataFs);
    if (Number.isFinite(parsed) && parsed >= 6 && parsed <= 72) return parsed;
  }

  const inlineFs = el.style?.fontSize;
  if (inlineFs) {
    const match = inlineFs.trim().match(/^(\d+(?:\.\d+)?)(pt|px)$/i);
    if (match) {
      const value = Number.parseFloat(match[1]);
      const unit = match[2].toLowerCase();
      const pt = unit === 'px' ? Number(((value * 72) / 96).toFixed(1)) : value;
      if (Number.isFinite(pt) && pt >= 6 && pt <= 72) return pt;
    }
  }

  return undefined;
}

function mergeStyleFromElement(el: HTMLElement, parent: StyleFlags): StyleFlags {
  const tag = el.tagName.toLowerCase();
  const next: StyleFlags = { ...parent };

  if (tag === 'strong' || tag === 'b') next.bold = true;
  if (tag === 'em' || tag === 'i') next.italic = true;
  if (tag === 'u') next.underline = true;
  if (tag === 'sup') next.script = 'sup';
  if (tag === 'sub') next.script = 'sub';

  const vAlign = el.style?.verticalAlign?.toLowerCase();
  if (vAlign === 'super') next.script = 'sup';
  if (vAlign === 'sub') next.script = 'sub';

  const fontWeight = el.style?.fontWeight?.toLowerCase();
  if (fontWeight === 'bold' || fontWeight === 'bolder' || Number(fontWeight) >= 600) {
    next.bold = true;
  } else if (fontWeight === 'normal' || fontWeight === '400') {
    next.bold = false;
  }

  const fontStyle = el.style?.fontStyle?.toLowerCase();
  if (fontStyle === 'italic' || fontStyle === 'oblique') {
    next.italic = true;
  } else if (fontStyle === 'normal') {
    next.italic = false;
  }

  const textDec = (el.style?.textDecoration || el.style?.textDecorationLine || '').toLowerCase();
  if (textDec.includes('underline')) {
    next.underline = true;
  } else if (textDec === 'none') {
    next.underline = false;
  }

  const parsedSize = parseFontSizeFromElement(el);
  if (parsedSize !== undefined) {
    next.fontSizePt = parsedSize;
  }

  const c = normalizeCssColor(el.dataset?.c || el.style?.color);
  if (c && el.hasAttribute('data-c')) {
    next.color = c;
  } else if (c && tag === 'span' && el.style?.color) {
    next.color = c;
  }

  const bg = normalizeCssColor(el.dataset?.bg || el.style?.backgroundColor);
  if (bg && bg !== '#FFFFFF' && (el.hasAttribute('data-bg') || (tag === 'span' && el.style?.backgroundColor))) {
    next.highlight = bg;
  }

  const ff = sanitizeFontFamily(el.dataset?.ff || (el.hasAttribute('data-ff') ? el.style?.fontFamily : undefined));
  if (ff) next.fontFamily = ff;

  return next;
}

function appendSpan(target: InlineSpan[], text: string, style: StyleFlags) {
  if (!text) return;
  const cleaned = text.replace(/\u00A0/g, ' ').replace(/\u200B/g, '');
  if (!cleaned) return;
  const prev = target[target.length - 1];
  if (
    prev &&
    prev.bold === style.bold &&
    prev.italic === style.italic &&
    prev.underline === style.underline &&
    prev.fontSizePt === style.fontSizePt &&
    prev.script === style.script &&
    prev.color === style.color &&
    prev.highlight === style.highlight &&
    prev.fontFamily === style.fontFamily
  ) {
    prev.text += cleaned;
  } else {
    const nextSpan: InlineSpan = {
      text: cleaned,
      bold: style.bold,
      italic: style.italic,
      underline: style.underline,
    };
    if (style.fontSizePt !== undefined) nextSpan.fontSizePt = style.fontSizePt;
    if (style.script !== undefined) nextSpan.script = style.script;
    if (style.color !== undefined) nextSpan.color = style.color;
    if (style.highlight !== undefined) nextSpan.highlight = style.highlight;
    if (style.fontFamily !== undefined) nextSpan.fontFamily = style.fontFamily;
    target.push(nextSpan);
  }
}

function serializeSpansToMarkup(spans: InlineSpan[]): string {
  return spans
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
      if (span.bold) out = `**${out}**`;
      return `${leading}${out}${trailing}`;
    })
    .join('');
}

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'blockquote',
  'tr',
  'hr',
  'figure',
  'table',
]);

function readElementAlign(el: HTMLElement): TextAlign | undefined {
  const dataAlign = (el.dataset?.align || '').toLowerCase();
  if (
    dataAlign === 'left' ||
    dataAlign === 'center' ||
    dataAlign === 'right' ||
    dataAlign === 'justify'
  ) {
    return dataAlign;
  }
  const styleAlign = (el.style?.textAlign || '').toLowerCase();
  if (
    styleAlign === 'left' ||
    styleAlign === 'center' ||
    styleAlign === 'right' ||
    styleAlign === 'justify'
  ) {
    return styleAlign;
  }
  return undefined;
}

function readBlockSpacingMeta(el: HTMLElement) {
  const ls = el.dataset?.ls ? Number.parseFloat(el.dataset.ls) : undefined;
  const sb = el.dataset?.sb ? Number.parseFloat(el.dataset.sb) : undefined;
  const sa = el.dataset?.sa ? Number.parseFloat(el.dataset.sa) : undefined;
  return {
    lineHeightMult: ls !== undefined && Number.isFinite(ls) ? ls : undefined,
    spaceBeforePt: sb !== undefined && Number.isFinite(sb) ? sb : undefined,
    spaceAfterPt: sa !== undefined && Number.isFinite(sa) ? sa : undefined,
  };
}

/**
 * Serializes a contentEditable editor root into canonical PrintFlow markup while preserving
 * ALL Unicode scripts, colors, highlights, font families, spacing, lists, boxes, tables, and images.
 */
export function editorDomToCanonicalText(root: HTMLElement): string {
  const outputBlocks: string[] = [];
  let inlineBuffer: InlineSpan[] = [];

  const flushInlineBuffer = (prefix = '') => {
    const raw = serializeSpansToMarkup(inlineBuffer);
    inlineBuffer = [];
    const trimmed = raw.trim();
    if (!trimmed) return;
    outputBlocks.push(prefix ? `${prefix}${trimmed}` : trimmed);
  };

  const walkInline = (node: Node, style: StyleFlags) => {
    if (node.nodeType === Node.TEXT_NODE) {
      appendSpan(inlineBuffer, node.textContent || '', style);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'br') {
      flushInlineBuffer();
      return;
    }

    if (BLOCK_TAGS.has(tag)) {
      flushInlineBuffer();
      walkBlock(el, style);
      return;
    }

    const nextStyle = mergeStyleFromElement(el, style);
    for (const child of Array.from(el.childNodes)) {
      walkInline(child, nextStyle);
    }
  };

  const walkBlock = (el: HTMLElement, parentStyle: StyleFlags) => {
    const tag = el.tagName.toLowerCase();

    if (el.dataset?.boxId && (el.dataset.block === 'box' || el.dataset.block === 'table')) {
      outputBlocks.push(makeBoxMarker(el.dataset.boxId));
      return;
    }

    if (tag === 'figure' && (el.dataset.block === 'image' || el.dataset.imageId)) {
      const id = el.dataset.imageId;
      if (id) {
        outputBlocks.push(makeImageMarker(id));
      }
      return;
    }

    if (tag === 'hr' || el.dataset.block === 'divider') {
      outputBlocks.push('---');
      return;
    }

    const hasNestedBlocks = Array.from(el.childNodes).some(
      (n) =>
        n.nodeType === Node.ELEMENT_NODE &&
        BLOCK_TAGS.has((n as HTMLElement).tagName.toLowerCase())
    );

    if (
      hasNestedBlocks &&
      (tag === 'div' || tag === 'blockquote' || tag === 'table' || tag === 'tbody' || tag === 'thead')
    ) {
      const nextStyle = mergeStyleFromElement(el, parentStyle);
      for (const child of Array.from(el.childNodes)) {
        if (
          child.nodeType === Node.ELEMENT_NODE &&
          BLOCK_TAGS.has((child as HTMLElement).tagName.toLowerCase())
        ) {
          flushInlineBuffer();
          walkBlock(child as HTMLElement, nextStyle);
        } else {
          walkInline(child, nextStyle);
        }
      }
      flushInlineBuffer();
      return;
    }

    const blockSpans: InlineSpan[] = [];
    const baseStyle =
      tag === 'h1' || tag === 'h2' || tag === 'h3'
        ? {
            bold: false,
            italic: false,
            underline: parentStyle.underline,
            fontSizePt: parseFontSizeFromElement(el) ?? parentStyle.fontSizePt,
            color: normalizeCssColor(el.dataset?.c || el.style?.color) ?? parentStyle.color,
            highlight: parentStyle.highlight,
            fontFamily: parentStyle.fontFamily,
          }
        : mergeStyleFromElement(el, parentStyle);

    const align = readElementAlign(el);
    const spacing = readBlockSpacingMeta(el);
    const listIndent = el.dataset?.indent ? Number.parseInt(el.dataset.indent, 10) : 0;

    const collect = (node: Node, style: StyleFlags) => {
      if (node.nodeType === Node.TEXT_NODE) {
        appendSpan(blockSpans, node.textContent || '', style);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const childEl = node as HTMLElement;
      const childTag = childEl.tagName.toLowerCase();
      if (childTag === 'figure' && (childEl.dataset.block === 'image' || childEl.dataset.imageId)) {
        const lineText = serializeSpansToMarkup(blockSpans).trim();
        blockSpans.length = 0;
        if (lineText) {
          pushTypedLine(tag, lineText, outputBlocks, align, spacing, listIndent, el.dataset?.block === 'list');
        }
        if (childEl.dataset.imageId) {
          outputBlocks.push(makeImageMarker(childEl.dataset.imageId));
        }
        return;
      }
      if (childTag === 'br') {
        const lineText = serializeSpansToMarkup(blockSpans).trim();
        blockSpans.length = 0;
        if (lineText) {
          pushTypedLine(tag, lineText, outputBlocks, align, spacing, listIndent, el.dataset?.block === 'list');
        }
        return;
      }
      const nextStyle = mergeStyleFromElement(childEl, style);
      for (const grandChild of Array.from(childEl.childNodes)) {
        collect(grandChild, nextStyle);
      }
    };

    for (const child of Array.from(el.childNodes)) {
      collect(child, baseStyle);
    }

    const finalLine = serializeSpansToMarkup(blockSpans).trim();
    if (finalLine) {
      pushTypedLine(tag, finalLine, outputBlocks, align, spacing, listIndent, el.dataset?.block === 'list');
    }
  };

  const defaultStyle: StyleFlags = { bold: false, italic: false, underline: false };

  for (const child of Array.from(root.childNodes)) {
    if (
      child.nodeType === Node.ELEMENT_NODE &&
      BLOCK_TAGS.has((child as HTMLElement).tagName.toLowerCase())
    ) {
      flushInlineBuffer();
      walkBlock(child as HTMLElement, defaultStyle);
    } else {
      walkInline(child, defaultStyle);
    }
  }
  flushInlineBuffer();

  return outputBlocks.join('\n\n');
}

/**
 * Reads any user edits made directly inside rendered info boxes or tables in the editor DOM
 * and returns an updated `boxes` map without discarding borders, fills, or icons.
 */
export function syncBoxesFromEditorDom(
  root: HTMLElement,
  existingBoxes: Record<string, RichBoxData>
): { boxes: Record<string, RichBoxData>; changed: boolean } {
  const nextBoxes: Record<string, RichBoxData> = { ...existingBoxes };
  let changed = false;

  const boxEls = Array.from(root.querySelectorAll<HTMLElement>('[data-box-id]'));
  for (const el of boxEls) {
    const id = el.dataset.boxId;
    if (!id || !existingBoxes[id]) continue;
    const orig = existingBoxes[id];

    if (orig.kind === 'box') {
      const body = el.querySelector<HTMLElement>('.pf-rich-box-body');
      if (!body) continue;
      const updatedContent = editorDomToCanonicalText(body);
      if (updatedContent !== (orig.content || '')) {
        nextBoxes[id] = { ...orig, content: updatedContent };
        changed = true;
      }
    } else if (orig.kind === 'table' && orig.rows) {
      const trEls = Array.from(el.querySelectorAll<HTMLTableRowElement>('tbody > tr, table > tr'));
      if (trEls.length !== orig.rows.length) continue;
      let tblChanged = false;
      const updatedRows = orig.rows.map((origRow, rIdx) => {
        const cellEls = Array.from(trEls[rIdx].children).filter(
          (c) => c.tagName === 'TD' || c.tagName === 'TH'
        ) as HTMLElement[];
        if (cellEls.length !== origRow.cells.length) return origRow;
        const updatedCells = origRow.cells.map((origCell, cIdx) => {
          const updatedCellContent = editorDomToCanonicalText(cellEls[cIdx]);
          if (updatedCellContent !== origCell.content) {
            tblChanged = true;
            return { ...origCell, content: updatedCellContent };
          }
          return origCell;
        });
        return { cells: updatedCells };
      });
      if (tblChanged) {
        nextBoxes[id] = { ...orig, rows: updatedRows };
        changed = true;
      }
    }
  }

  return { boxes: changed ? nextBoxes : existingBoxes, changed };
}

function pushTypedLine(
  tag: string,
  text: string,
  outputBlocks: string[],
  align: TextAlign | undefined,
  spacing: { lineHeightMult?: number; spaceBeforePt?: number; spaceAfterPt?: number },
  listIndent: number,
  isListDataAttr: boolean
) {
  if (/^([-*_])\1{2,}$/.test(text)) {
    outputBlocks.push('---');
    return;
  }
  let formatted = text;
  if (tag === 'h1') {
    formatted = text.startsWith('# ') ? text : `# ${text}`;
  } else if (tag === 'h2' || tag === 'h3') {
    formatted = text.startsWith('## ') ? text : `## ${text}`;
  } else if (tag === 'li') {
    formatted = `${'  '.repeat(listIndent)}• ${text}`;
  } else if (isListDataAttr && listIndent > 0) {
    formatted = `${'  '.repeat(listIndent)}${text}`;
  }

  const parts: string[] = [];
  if (align) parts.push(`align=${align}`);
  if (spacing.lineHeightMult !== undefined) parts.push(`ls=${spacing.lineHeightMult}`);
  if (spacing.spaceBeforePt !== undefined && spacing.spaceBeforePt > 0) {
    parts.push(`sb=${spacing.spaceBeforePt}`);
  }
  if (spacing.spaceAfterPt !== undefined && spacing.spaceAfterPt > 0) {
    parts.push(`sa=${spacing.spaceAfterPt}`);
  }
  if (parts.length === 0) {
    outputBlocks.push(formatted);
  } else if (parts.length === 1 && align) {
    outputBlocks.push(`<align=${align}>${formatted}</align>`);
  } else {
    outputBlocks.push(`<blk ${parts.join(' ')}>${formatted}</blk>`);
  }
}
