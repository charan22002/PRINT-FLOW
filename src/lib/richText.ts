import { parseDocumentBlocks, parseInlineFormatting } from './imposition';
import type { InlineSpan } from './types';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function spansToHtml(spans: InlineSpan[]): string {
  return spans
    .map((span) => {
      let html = escapeHtml(span.text);
      if (span.underline) html = `<u>${html}</u>`;
      if (span.italic) html = `<em>${html}</em>`;
      if (span.bold) html = `<strong>${html}</strong>`;
      if (span.fontSizePt !== undefined) {
        html = `<span data-fs="${span.fontSizePt}" style="font-size: ${span.fontSizePt}pt;">${html}</span>`;
      }
      return html;
    })
    .join('');
}

/**
 * Converts canonical PrintFlow markup (`# Heading`, `## Subtitle`, `---`, `**bold**`,
 * `*italic*`, `<u>underline</u>`, `<fs=N>text</fs>`) into safe, editable HTML.
 */
export function canonicalTextToEditorHtml(rawText: string): string {
  const { blocks } = parseDocumentBlocks(rawText);
  if (blocks.length === 0) return '';

  return blocks
    .map((block) => {
      if (block.kind === 'divider') {
        return `<p data-block="divider">---</p>`;
      }
      if (block.kind === 'heading1') {
        const spans = parseInlineFormatting(block.text, false);
        return `<h1 data-block="h1">${spansToHtml(spans)}</h1>`;
      }
      if (block.kind === 'heading2') {
        const spans = parseInlineFormatting(block.text, false);
        return `<h2 data-block="h2">${spansToHtml(spans)}</h2>`;
      }
      const spans = parseInlineFormatting(block.text, false);
      return `<p>${spansToHtml(spans) || '<br>'}</p>`;
    })
    .join('');
}

interface StyleFlags {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontSizePt?: number;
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
    prev.fontSizePt === style.fontSizePt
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
    target.push(nextSpan);
  }
}

function serializeSpansToMarkup(spans: InlineSpan[]): string {
  return spans
    .map((span) => {
      if (!span.text) return '';
      // Keep leading/trailing whitespace outside inline markers so round-trip parsing stays crisp
      const match = span.text.match(/^(\s*)([\s\S]*?)(\s*)$/);
      if (!match || !match[2]) return span.text;
      const [, leading, core, trailing] = match;
      let out = core;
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
  'hr',
]);

/**
 * Serializes a contentEditable editor root into canonical PrintFlow markup while preserving
 * headings, paragraphs, dividers, bold, italic, underline, and per-span font sizes.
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

    if (tag === 'hr' || el.dataset.block === 'divider') {
      outputBlocks.push('---');
      return;
    }

    const hasNestedBlocks = Array.from(el.childNodes).some(
      (n) =>
        n.nodeType === Node.ELEMENT_NODE &&
        BLOCK_TAGS.has((n as HTMLElement).tagName.toLowerCase())
    );

    if (hasNestedBlocks && (tag === 'div' || tag === 'blockquote')) {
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
          }
        : mergeStyleFromElement(el, parentStyle);

    const collect = (node: Node, style: StyleFlags) => {
      if (node.nodeType === Node.TEXT_NODE) {
        appendSpan(blockSpans, node.textContent || '', style);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const childEl = node as HTMLElement;
      const childTag = childEl.tagName.toLowerCase();
      if (childTag === 'br') {
        const lineText = serializeSpansToMarkup(blockSpans).trim();
        blockSpans.length = 0;
        if (lineText) {
          pushTypedLine(tag, lineText, outputBlocks);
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
      pushTypedLine(tag, finalLine, outputBlocks);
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

function pushTypedLine(tag: string, text: string, outputBlocks: string[]) {
  if (/^([-*_])\1{2,}$/.test(text)) {
    outputBlocks.push('---');
    return;
  }
  if (tag === 'h1') {
    outputBlocks.push(text.startsWith('# ') ? text : `# ${text}`);
    return;
  }
  if (tag === 'h2' || tag === 'h3') {
    outputBlocks.push(text.startsWith('## ') ? text : `## ${text}`);
    return;
  }
  outputBlocks.push(text);
}
