import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ImagePlus,
  Minus,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  canonicalTextToEditorHtml,
  editorDomToCanonicalText,
  syncBoxesFromEditorDom,
} from '../lib/richText';
import {
  ACCEPTED_IMAGE_TYPES,
  extractImageFilesFromDataTransfer,
  readImageFileAsDocumentImage,
} from '../lib/imageUtils';
import { parseWordClipboardHtml } from '../lib/wordHtmlParser';
import type { DocumentImage, ImageWrapMode, RichBoxData, TextAlign } from '../lib/types';

export interface ActiveFormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontSizePt: number;
  align?: TextAlign;
}

export interface RichTextEditorHandle {
  applyFormat: (style: 'bold' | 'italic' | 'underline') => void;
  applyFontSize: (sizePt: number) => void;
  applyAlignment: (align: TextAlign) => void;
  insertImageFiles: (files: File[]) => Promise<void>;
  triggerImagePicker: () => void;
  selectAll: () => void;
  getCanonicalText: () => string;
  getBoxesSnapshot: () => Record<string, RichBoxData>;
  replaceContent: (
    canonicalText: string,
    images?: Record<string, DocumentImage>,
    boxes?: Record<string, RichBoxData>
  ) => void;
  focus: () => void;
}

interface RichTextEditorProps {
  initialCanonicalText: string;
  images: Record<string, DocumentImage>;
  boxes?: Record<string, RichBoxData>;
  baseFontSizePt: number;
  onCanonicalChange: (nextText: string, commitImmediately?: boolean) => void;
  onImagesChange: (
    updater: (prev: Record<string, DocumentImage>) => Record<string, DocumentImage>,
    nextText?: string
  ) => void;
  onBoxesChange?: (
    updater: (prev: Record<string, RichBoxData>) => Record<string, RichBoxData>,
    nextText?: string
  ) => void;
  onRichImport?: (
    nextText: string,
    addedImages: Record<string, DocumentImage>,
    addedBoxes: Record<string, RichBoxData>
  ) => void;
  onFormatStateChange: (state: ActiveFormatState) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onError?: (message: string) => void;
  placeholder?: string;
  minHeightClassName?: string;
  editorId?: string;
  ariaLabel?: string;
}

function parseSizeFromElement(el: HTMLElement): number | null {
  const dataFs = el.dataset?.fs;
  if (dataFs) {
    const parsed = Number.parseFloat(dataFs);
    if (Number.isFinite(parsed) && parsed >= 5 && parsed <= 72) return parsed;
  }
  const inlineFs = el.style?.fontSize;
  if (inlineFs) {
    const match = inlineFs.trim().match(/^(\d+(?:\.\d+)?)(pt|px)$/i);
    if (match) {
      const value = Number.parseFloat(match[1]);
      const unit = match[2].toLowerCase();
      const pt = unit === 'px' ? Number(((value * 72) / 96).toFixed(1)) : value;
      if (Number.isFinite(pt) && pt >= 5 && pt <= 72) return pt;
    }
  }
  return null;
}

function unwrapNestedFontSizes(container: HTMLElement): void {
  const nested = Array.from(
    container.querySelectorAll<HTMLElement>('span[data-fs], font, span[style*="font-size"]')
  );
  for (let i = nested.length - 1; i >= 0; i--) {
    const node = nested[i];
    if (!node.parentNode) continue;
    const isFontTag = node.tagName.toLowerCase() === 'font';
    const hasFs = node.hasAttribute('data-fs') || Boolean(node.style?.fontSize);
    if (!isFontTag && !hasFs) continue;

    node.removeAttribute('data-fs');
    if (node.style) node.style.fontSize = '';

    const hasOtherStyle =
      node.style &&
      (node.style.fontWeight || node.style.fontStyle || node.style.textDecoration);
    const hasClass = node.classList.length > 0;
    if (isFontTag || (!hasOtherStyle && !hasClass)) {
      const parent = node.parentNode;
      while (node.firstChild) {
        parent.insertBefore(node.firstChild, node);
      }
      parent.removeChild(node);
    }
  }
}

function findClosestBlockElement(node: Node | null, root: HTMLElement): HTMLElement | null {
  let curr: Node | null = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  while (curr && curr !== root) {
    if (curr.nodeType === Node.ELEMENT_NODE) {
      const el = curr as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (
        tag === 'p' ||
        tag === 'h1' ||
        tag === 'h2' ||
        tag === 'h3' ||
        tag === 'div' ||
        tag === 'li' ||
        tag === 'blockquote'
      ) {
        return el;
      }
    }
    curr = curr.parentNode;
  }
  return null;
}

function createFigureElement(img: DocumentImage): HTMLElement {
  const fig = document.createElement('figure');
  fig.setAttribute('contenteditable', 'false');
  fig.dataset.block = 'image';
  fig.dataset.imageId = img.id;
  fig.dataset.align = img.align || 'center';
  fig.className = 'pf-img-block';
  applyFigureStyles(fig, img);

  const wrap = document.createElement('div');
  wrap.className = 'pf-img-wrap';
  const widthPct = Math.round(Math.min(100, Math.max(15, (img.widthFraction || 0.65) * 100)));
  const offsetPct = Math.round((img.offsetXFraction ?? 0) * 35);
  wrap.style.width = `${widthPct}%`;
  wrap.style.maxWidth = '100%';
  wrap.style.transform = `translateX(${offsetPct}%)`;

  const imageEl = document.createElement('img');
  imageEl.src = img.dataUrl;
  imageEl.alt = img.alt || 'Image';
  imageEl.draggable = false;
  imageEl.style.width = '100%';
  imageEl.style.height = 'auto';
  imageEl.style.display = 'block';
  imageEl.style.borderRadius = '6px';

  wrap.appendChild(imageEl);
  fig.appendChild(wrap);
  return fig;
}

function applyFigureStyles(fig: HTMLElement, img: DocumentImage): void {
  const align = img.align || 'center';
  const wrap: ImageWrapMode = img.wrap || 'block';
  const justify =
    align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';
  fig.dataset.align = align;
  fig.dataset.wrap = wrap;
  fig.style.userSelect = 'none';

  if (wrap === 'left') {
    fig.style.display = 'block';
    fig.style.justifyContent = '';
    fig.style.cssFloat = 'left';
    fig.style.margin = '0.2rem 0.75rem 0.4rem 0';
    fig.style.maxWidth = '55%';
  } else if (wrap === 'right') {
    fig.style.display = 'block';
    fig.style.justifyContent = '';
    fig.style.cssFloat = 'right';
    fig.style.margin = '0.2rem 0 0.4rem 0.75rem';
    fig.style.maxWidth = '55%';
  } else {
    fig.style.cssFloat = 'none';
    fig.style.display = 'flex';
    fig.style.justifyContent = justify;
    fig.style.margin = '0.5rem 0';
    fig.style.maxWidth = '100%';
  }

  const wrapEl = fig.querySelector<HTMLElement>('.pf-img-wrap');
  if (wrapEl) {
    const widthPct = Math.round(Math.min(100, Math.max(15, (img.widthFraction || 0.65) * 100)));
    const offsetPct = wrap === 'block' ? Math.round((img.offsetXFraction ?? 0) * 35) : 0;
    wrapEl.style.width = wrap === 'block' ? `${widthPct}%` : '100%';
    wrapEl.style.maxWidth = '100%';
    wrapEl.style.transform = `translateX(${offsetPct}%)`;
  }
  const imgEl = fig.querySelector<HTMLImageElement>('img');
  if (imgEl && imgEl.src !== img.dataUrl) {
    imgEl.src = img.dataUrl;
  }
}

/**
 * Lightweight WYSIWYG contentEditable editor supporting visual Bold, Italic, Underline,
 * Alignment, per-selection Font Size, Unicode/RTL, copy/paste, drag-and-drop PNG/JPG/JPEG/WEBP
 * images with aspect-ratio resize/move/align/replace/delete, and external Undo/Redo history.
 */
export const RichTextEditor = forwardRef<RichTextEditorHandle, RichTextEditorProps>(
  function RichTextEditor(
    {
      initialCanonicalText,
      images,
      boxes = {},
      baseFontSizePt,
      onCanonicalChange,
      onImagesChange,
      onBoxesChange,
      onRichImport,
      onFormatStateChange,
      onUndo,
      onRedo,
      onError,
      placeholder,
      minHeightClassName = 'min-h-[240px] sm:min-h-[340px]',
      editorId = 'story-editor',
      ariaLabel = 'Paste stories or document text',
    },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const pendingFontSizeRef = useRef<number | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const replaceInputRef = useRef<HTMLInputElement>(null);
    const replaceTargetIdRef = useRef<string | null>(null);
    const imagesRef = useRef<Record<string, DocumentImage>>(images);
    imagesRef.current = images;
    const boxesRef = useRef<Record<string, RichBoxData>>(boxes);
    boxesRef.current = boxes;

    const [isEmpty, setIsEmpty] = useState<boolean>(initialCanonicalText.trim().length === 0);
    const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
    const [isDragOver, setIsDragOver] = useState<boolean>(false);

    const selectedImage = selectedImageId ? images[selectedImageId] ?? null : null;

    // Keep figure elements in DOM visually synced whenever images map changes (e.g. resize/align/undo)
    useEffect(() => {
      const el = editorRef.current;
      if (!el) return;
      const figs = Array.from(el.querySelectorAll<HTMLElement>('figure[data-image-id]'));
      for (const fig of figs) {
        const id = fig.dataset.imageId;
        if (!id) continue;
        const img = images[id];
        if (img) {
          applyFigureStyles(fig, img);
          const isSelected = id === selectedImageId;
          const wrap = fig.querySelector<HTMLElement>('.pf-img-wrap');
          if (wrap) {
            wrap.style.outline = isSelected ? '2px solid #FF6D29' : '1px solid rgba(255,255,255,0.12)';
            wrap.style.outlineOffset = '2px';
            wrap.style.borderRadius = '8px';
            wrap.style.cursor = 'pointer';
          }
        }
      }
      if (selectedImageId && !images[selectedImageId]) {
        setSelectedImageId(null);
      }
    }, [images, selectedImageId]);

    const detectActiveFontSize = (node: Node | null): number => {
      const el = editorRef.current;
      if (!el || !node) return pendingFontSizeRef.current ?? baseFontSizePt;
      let curr: Node | null = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
      while (curr && curr !== el) {
        if (curr.nodeType === Node.ELEMENT_NODE) {
          const detected = parseSizeFromElement(curr as HTMLElement);
          if (detected !== null) return detected;
        }
        curr = curr.parentNode;
      }
      return pendingFontSizeRef.current ?? baseFontSizePt;
    };

    const detectActiveAlign = (node: Node | null): TextAlign | undefined => {
      const el = editorRef.current;
      if (!el || !node) return undefined;
      const block = findClosestBlockElement(node, el);
      if (!block) return undefined;
      const raw = (block.dataset?.align || block.style?.textAlign || '').toLowerCase();
      if (raw === 'left' || raw === 'center' || raw === 'right' || raw === 'justify') return raw;
      return undefined;
    };

    const saveCurrentSelection = () => {
      const el = editorRef.current;
      if (!el) return;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    };

    const syncFormatState = () => {
      const el = editorRef.current;
      if (!el) return;
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || !el.contains(selection.anchorNode)) {
        return;
      }
      saveCurrentSelection();
      const detectedSize = detectActiveFontSize(selection.anchorNode);
      const detectedAlign = detectActiveAlign(selection.anchorNode);
      pendingFontSizeRef.current = detectedSize;
      try {
        onFormatStateChange({
          bold: document.queryCommandState('bold'),
          italic: document.queryCommandState('italic'),
          underline: document.queryCommandState('underline'),
          fontSizePt: detectedSize,
          align: detectedAlign,
        });
      } catch {
        onFormatStateChange({
          bold: false,
          italic: false,
          underline: false,
          fontSizePt: detectedSize,
          align: detectedAlign,
        });
      }
    };

    const emitCurrentContent = (commitImmediately = false) => {
      const el = editorRef.current;
      if (!el) return;
      const synced = syncBoxesFromEditorDom(el, boxesRef.current);
      if (synced.changed) {
        boxesRef.current = synced.boxes;
        onBoxesChange?.(() => synced.boxes);
      }
      const canonical = editorDomToCanonicalText(el);
      setIsEmpty(canonical.trim().length === 0);
      onCanonicalChange(canonical, commitImmediately);
    };

    // Hydrate once on mount so typing cursor never resets on React re-renders
    useEffect(() => {
      const el = editorRef.current;
      if (!el) return;
      el.innerHTML = canonicalTextToEditorHtml(
        initialCanonicalText,
        imagesRef.current,
        boxesRef.current
      );
      setIsEmpty(initialCanonicalText.trim().length === 0);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const prevBaseFontSizeRef = useRef<number>(baseFontSizePt);
    useEffect(() => {
      if (prevBaseFontSizeRef.current !== baseFontSizePt) {
        prevBaseFontSizeRef.current = baseFontSizePt;
        pendingFontSizeRef.current = null;
      }
      const handleSelectionChange = () => {
        syncFormatState();
      };
      document.addEventListener('selectionchange', handleSelectionChange);
      return () => document.removeEventListener('selectionchange', handleSelectionChange);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [baseFontSizePt]);

    const ensureSelectionInEditor = (): Selection | null => {
      const el = editorRef.current;
      if (!el) return null;
      el.focus({ preventScroll: true });
      const selection = window.getSelection();
      if (!selection) return null;

      if (selection.rangeCount > 0 && el.contains(selection.anchorNode)) {
        return selection;
      }

      if (savedRangeRef.current && el.contains(savedRangeRef.current.commonAncestorContainer)) {
        selection.removeAllRanges();
        selection.addRange(savedRangeRef.current.cloneRange());
        return selection;
      }

      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
      return selection;
    };

    const executeFormat = (style: 'bold' | 'italic' | 'underline') => {
      const selection = ensureSelectionInEditor();
      if (!selection) return;
      document.execCommand(style, false);
      saveCurrentSelection();
      emitCurrentContent(true);
      syncFormatState();
    };

    const executeAlignment = (align: TextAlign) => {
      const el = editorRef.current;
      if (!el) return;

      // If an image is currently selected, align the image directly!
      if (selectedImageId && imagesRef.current[selectedImageId]) {
        if (align !== 'justify') {
          updateSelectedImage({ align });
        }
        return;
      }

      const selection = ensureSelectionInEditor();
      if (!selection || selection.rangeCount === 0) return;

      const range = selection.getRangeAt(0);
      const topBlocks = Array.from(el.childNodes).filter(
        (n) => n.nodeType === Node.ELEMENT_NODE && (n as HTMLElement).tagName.toLowerCase() !== 'figure'
      ) as HTMLElement[];

      let appliedAny = false;
      if (topBlocks.length === 0 && el.textContent?.trim()) {
        // Wrap loose text into a paragraph so alignment can persist cleanly
        const p = document.createElement('p');
        while (el.firstChild) p.appendChild(el.firstChild);
        p.dataset.align = align;
        p.style.textAlign = align;
        el.appendChild(p);
        appliedAny = true;
      } else {
        for (const blk of topBlocks) {
          if (range.intersectsNode(blk)) {
            blk.dataset.align = align;
            blk.style.textAlign = align;
            appliedAny = true;
          }
        }
        if (!appliedAny) {
          const closest = findClosestBlockElement(selection.anchorNode, el);
          if (closest) {
            closest.dataset.align = align;
            closest.style.textAlign = align;
            appliedAny = true;
          }
        }
      }

      if (appliedAny) {
        emitCurrentContent(true);
        syncFormatState();
      }
    };

    const executeFontSize = (rawSizePt: number) => {
      const sizePt = Math.min(72, Math.max(5, Number(rawSizePt.toFixed(1))));
      const el = editorRef.current;
      if (!el) return;

      const selection = ensureSelectionInEditor();
      if (!selection || selection.rangeCount === 0) return;

      pendingFontSizeRef.current = sizePt;
      const range = selection.getRangeAt(0);

      if (range.collapsed) {
        const anchorEl =
          range.startContainer.nodeType === Node.TEXT_NODE
            ? range.startContainer.parentElement
            : (range.startContainer as HTMLElement);
        if (
          anchorEl &&
          anchorEl !== el &&
          anchorEl.tagName.toLowerCase() === 'span' &&
          anchorEl.hasAttribute('data-fs') &&
          (anchorEl.textContent || '').replace(/\u200B/g, '') === ''
        ) {
          anchorEl.dataset.fs = String(sizePt);
          anchorEl.style.fontSize = `${sizePt}pt`;
          const caret = document.createRange();
          caret.selectNodeContents(anchorEl);
          caret.collapse(false);
          selection.removeAllRanges();
          selection.addRange(caret);
          savedRangeRef.current = caret.cloneRange();
          syncFormatState();
          return;
        }

        const span = document.createElement('span');
        span.dataset.fs = String(sizePt);
        span.style.fontSize = `${sizePt}pt`;
        const anchorText = document.createTextNode('\u200B');
        span.appendChild(anchorText);
        range.insertNode(span);

        const caret = document.createRange();
        caret.setStart(anchorText, 1);
        caret.collapse(true);
        selection.removeAllRanges();
        selection.addRange(caret);
        savedRangeRef.current = caret.cloneRange();
        syncFormatState();
        return;
      }

      try {
        document.execCommand('styleWithCSS', false, 'false');
      } catch {
        // Ignore unsupported browsers
      }
      document.execCommand('fontSize', false, '7');

      const fontNodes = Array.from(el.querySelectorAll('font[size="7"]'));
      const createdSpans: HTMLElement[] = [];

      if (fontNodes.length > 0) {
        for (const fontNode of fontNodes) {
          const span = document.createElement('span');
          span.dataset.fs = String(sizePt);
          span.style.fontSize = `${sizePt}pt`;
          while (fontNode.firstChild) {
            span.appendChild(fontNode.firstChild);
          }
          unwrapNestedFontSizes(span);
          fontNode.replaceWith(span);
          createdSpans.push(span);
        }
      } else {
        const activeRange = selection.getRangeAt(0);
        const span = document.createElement('span');
        span.dataset.fs = String(sizePt);
        span.style.fontSize = `${sizePt}pt`;
        const fragment = activeRange.extractContents();
        span.appendChild(fragment);
        unwrapNestedFontSizes(span);
        activeRange.insertNode(span);
        createdSpans.push(span);
      }

      if (createdSpans.length > 0) {
        const nextRange = document.createRange();
        nextRange.setStartBefore(createdSpans[0]);
        nextRange.setEndAfter(createdSpans[createdSpans.length - 1]);
        selection.removeAllRanges();
        selection.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }

      emitCurrentContent(true);
      syncFormatState();
    };

    const insertImageFiles = async (files: File[]) => {
      const el = editorRef.current;
      if (!el || files.length === 0) return;

      const addedImages: DocumentImage[] = [];
      for (const file of files) {
        try {
          const docImg = await readImageFileAsDocumentImage(file);
          addedImages.push(docImg);
        } catch (err) {
          onError?.(err instanceof Error ? err.message : 'Unsupported image file.');
        }
      }
      if (addedImages.length === 0) return;

      // Insert figure element right after the current block (or at end of editor)
      const selection = window.getSelection();
      let anchorBlock: HTMLElement | null = null;
      if (selection && selection.rangeCount > 0 && el.contains(selection.anchorNode)) {
        anchorBlock = findClosestBlockElement(selection.anchorNode, el);
      } else if (
        savedRangeRef.current &&
        el.contains(savedRangeRef.current.commonAncestorContainer)
      ) {
        anchorBlock = findClosestBlockElement(savedRangeRef.current.commonAncestorContainer, el);
      }

      let lastInserted: HTMLElement | null = null;
      let insertRef: Node | null = anchorBlock ? anchorBlock.nextSibling : null;

      for (const docImg of addedImages) {
        const fig = createFigureElement(docImg);
        if (anchorBlock && anchorBlock.parentNode === el) {
          el.insertBefore(fig, insertRef);
          insertRef = fig.nextSibling;
        } else {
          el.appendChild(fig);
        }
        lastInserted = fig;
      }

      // Ensure a trailing empty paragraph exists so typing below the image is effortless
      if (lastInserted && !lastInserted.nextSibling) {
        const trailingP = document.createElement('p');
        trailingP.innerHTML = '<br>';
        el.appendChild(trailingP);
      }

      const nextCanonical = editorDomToCanonicalText(el);
      setIsEmpty(nextCanonical.trim().length === 0);
      setSelectedImageId(addedImages[addedImages.length - 1].id);

      onImagesChange((prev) => {
        const next = { ...prev };
        for (const img of addedImages) {
          next[img.id] = img;
        }
        return next;
      }, nextCanonical);
    };

    const updateSelectedImage = (patch: Partial<DocumentImage>) => {
      if (!selectedImageId) return;
      onImagesChange((prev) => {
        const cur = prev[selectedImageId];
        if (!cur) return prev;
        return {
          ...prev,
          [selectedImageId]: {
            ...cur,
            ...patch,
          },
        };
      });
    };

    const deleteSelectedImage = () => {
      const el = editorRef.current;
      if (!el || !selectedImageId) return;
      const fig = el.querySelector<HTMLElement>(`figure[data-image-id="${selectedImageId}"]`);
      if (fig) fig.remove();
      const idToDelete = selectedImageId;
      setSelectedImageId(null);
      const nextCanonical = editorDomToCanonicalText(el);
      setIsEmpty(nextCanonical.trim().length === 0);
      onImagesChange((prev) => {
        const next = { ...prev };
        delete next[idToDelete];
        return next;
      }, nextCanonical);
    };

    const moveSelectedImage = (direction: 'up' | 'down') => {
      const el = editorRef.current;
      if (!el || !selectedImageId) return;
      const fig = el.querySelector<HTMLElement>(`figure[data-image-id="${selectedImageId}"]`);
      if (!fig || fig.parentNode !== el) return;
      if (direction === 'up' && fig.previousSibling) {
        el.insertBefore(fig, fig.previousSibling);
        emitCurrentContent(true);
      } else if (direction === 'down' && fig.nextSibling) {
        el.insertBefore(fig.nextSibling, fig);
        emitCurrentContent(true);
      }
    };

    const handleReplaceImageFile = async (file: File) => {
      const targetId = replaceTargetIdRef.current ?? selectedImageId;
      if (!targetId) return;
      const current = imagesRef.current[targetId];
      if (!current) return;
      try {
        const fresh = await readImageFileAsDocumentImage(file, {
          widthFraction: current.widthFraction,
          align: current.align,
          offsetXFraction: current.offsetXFraction,
        });
        // Preserve the existing ID so canonical [[IMAGE:id]] references stay intact
        const updated: DocumentImage = { ...fresh, id: targetId };
        onImagesChange((prev) => ({
          ...prev,
          [targetId]: updated,
        }));
      } catch (err) {
        onError?.(err instanceof Error ? err.message : 'Could not replace image.');
      }
    };

    const handleSelectAll = () => {
      const el = editorRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
        savedRangeRef.current = range.cloneRange();
      }
    };

    useImperativeHandle(ref, () => ({
      applyFormat: executeFormat,
      applyFontSize: executeFontSize,
      applyAlignment: executeAlignment,
      insertImageFiles,
      triggerImagePicker: () => fileInputRef.current?.click(),
      selectAll: handleSelectAll,
      getCanonicalText: () => (editorRef.current ? editorDomToCanonicalText(editorRef.current) : ''),
      getBoxesSnapshot: () => {
        const el = editorRef.current;
        if (!el) return boxesRef.current;
        const synced = syncBoxesFromEditorDom(el, boxesRef.current);
        return synced.boxes;
      },
      replaceContent: (
        canonicalText: string,
        nextImages?: Record<string, DocumentImage>,
        nextBoxes?: Record<string, RichBoxData>
      ) => {
        const el = editorRef.current;
        if (!el) return;
        const imgMap = nextImages ?? imagesRef.current;
        const boxMap = nextBoxes ?? boxesRef.current;
        imagesRef.current = imgMap;
        boxesRef.current = boxMap;
        el.innerHTML = canonicalTextToEditorHtml(canonicalText, imgMap, boxMap);
        savedRangeRef.current = null;
        pendingFontSizeRef.current = null;
        setIsEmpty(canonicalText.trim().length === 0);
        setSelectedImageId(null);
        onFormatStateChange({
          bold: false,
          italic: false,
          underline: false,
          fontSizePt: baseFontSizePt,
        });
      },
      focus: () => {
        editorRef.current?.focus();
      },
    }));

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey && onUndo) {
          e.preventDefault();
          onUndo();
          return;
        }
        if ((key === 'y' || (key === 'z' && e.shiftKey)) && onRedo) {
          e.preventDefault();
          onRedo();
          return;
        }
        if (key === 'b') {
          e.preventDefault();
          executeFormat('bold');
          return;
        }
        if (key === 'i') {
          e.preventDefault();
          executeFormat('italic');
          return;
        }
        if (key === 'u') {
          e.preventDefault();
          executeFormat('underline');
          return;
        }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedImageId) {
        e.preventDefault();
        deleteSelectedImage();
      }
    };

    const insertSafeHtmlAtSelection = (safeHtml: string): boolean => {
      const el = editorRef.current;
      if (!el || !safeHtml) return false;
      const selection = ensureSelectionInEditor();
      if (!selection || selection.rangeCount === 0) return false;

      const template = document.createElement('div');
      template.innerHTML = safeHtml;
      const nodes = Array.from(template.childNodes);
      if (nodes.length === 0) return false;

      const range = selection.getRangeAt(0);
      range.deleteContents();

      // If pasting a single plain paragraph inline inside an existing paragraph, unwrap it
      const anchorBlock = findClosestBlockElement(range.startContainer, el);
      const isSingleSimplePara =
        nodes.length === 1 &&
        nodes[0].nodeType === Node.ELEMENT_NODE &&
        (nodes[0] as HTMLElement).tagName.toLowerCase() === 'p' &&
        !(nodes[0] as HTMLElement).dataset?.block &&
        !(nodes[0] as HTMLElement).dataset?.align &&
        !(nodes[0] as HTMLElement).dataset?.ls &&
        !(nodes[0] as HTMLElement).dataset?.sb &&
        !(nodes[0] as HTMLElement).dataset?.sa;

      const frag = document.createDocumentFragment();
      let lastInserted: Node | null = null;

      if (isSingleSimplePara && anchorBlock && anchorBlock.textContent?.trim()) {
        const innerNodes = Array.from(nodes[0].childNodes);
        for (const child of innerNodes) {
          frag.appendChild(child);
          lastInserted = child;
        }
        range.insertNode(frag);
      } else if (
        anchorBlock &&
        anchorBlock.parentNode === el &&
        anchorBlock.textContent?.trim() === ''
      ) {
        for (const node of nodes) {
          frag.appendChild(node);
          lastInserted = node;
        }
        anchorBlock.replaceWith(frag);
      } else if (anchorBlock && anchorBlock.parentNode === el) {
        const nextSibling = anchorBlock.nextSibling;
        for (const node of nodes) {
          frag.appendChild(node);
          lastInserted = node;
        }
        el.insertBefore(frag, nextSibling);
      } else {
        for (const node of nodes) {
          frag.appendChild(node);
          lastInserted = node;
        }
        range.insertNode(frag);
      }

      if (lastInserted) {
        const caret = document.createRange();
        caret.setStartAfter(lastInserted);
        caret.collapse(true);
        selection.removeAllRanges();
        selection.addRange(caret);
        savedRangeRef.current = caret.cloneRange();
      }
      return true;
    };

    const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const htmlData = e.clipboardData.getData('text/html');
      const plainData = e.clipboardData.getData('text/plain');
      const pastedImages = extractImageFilesFromDataTransfer(e.clipboardData);

      // Prefer Word/rich HTML parser whenever HTML is present (preserves boxes, tables, colors, embedded images)
      if (htmlData) {
        const result = parseWordClipboardHtml(htmlData);
        const hasExtractedImages = Object.keys(result.images).length > 0;
        const hasExtractedBoxes = Object.keys(result.boxes).length > 0;

        if (result.canonicalText.trim().length > 0 || hasExtractedImages || hasExtractedBoxes) {
          e.preventDefault();
          const mergedImages = { ...imagesRef.current, ...result.images };
          const mergedBoxes = { ...boxesRef.current, ...result.boxes };
          imagesRef.current = mergedImages;
          boxesRef.current = mergedBoxes;

          const safeHtml = canonicalTextToEditorHtml(
            result.canonicalText,
            mergedImages,
            mergedBoxes
          );
          if (safeHtml) {
            insertSafeHtmlAtSelection(safeHtml);
          }

          const el = editorRef.current;
          if (el) {
            const nextCanonical = editorDomToCanonicalText(el);
            setIsEmpty(nextCanonical.trim().length === 0);
            if (onRichImport && (hasExtractedImages || hasExtractedBoxes)) {
              onRichImport(nextCanonical, result.images, result.boxes);
            } else {
              if (hasExtractedImages) {
                onImagesChange((prev) => ({ ...prev, ...result.images }), nextCanonical);
              }
              if (hasExtractedBoxes) {
                onBoxesChange?.((prev) => ({ ...prev, ...result.boxes }), nextCanonical);
              }
              if (!hasExtractedImages && !hasExtractedBoxes) {
                onCanonicalChange(nextCanonical, true);
              }
            }
          }
          syncFormatState();
          // Also import raw clipboard image files if HTML contained none
          if (pastedImages.length > 0 && !hasExtractedImages) {
            void insertImageFiles(pastedImages);
          }
          return;
        }
      }

      if (pastedImages.length > 0) {
        e.preventDefault();
        void insertImageFiles(pastedImages);
        return;
      }

      if (!plainData) return;
      e.preventDefault();

      const safeHtml = canonicalTextToEditorHtml(plainData, imagesRef.current, boxesRef.current);
      if (safeHtml && insertSafeHtmlAtSelection(safeHtml)) {
        emitCurrentContent(true);
        syncFormatState();
        return;
      }
      document.execCommand('insertText', false, plainData);
      emitCurrentContent(true);
      syncFormatState();
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
      const droppedImages = extractImageFilesFromDataTransfer(e.dataTransfer);
      setIsDragOver(false);
      if (droppedImages.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void insertImageFiles(droppedImages);
      }
    };

    const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const fig = target?.closest?.('figure[data-image-id]') as HTMLElement | null;
      if (fig && fig.dataset.imageId) {
        e.preventDefault();
        setSelectedImageId(fig.dataset.imageId);
        return;
      }
      setSelectedImageId(null);
    };

    const stepImageWidth = (delta: number) => {
      if (!selectedImage) return;
      const nextWidth = Math.min(1, Math.max(0.15, Number((selectedImage.widthFraction + delta).toFixed(2))));
      updateSelectedImage({ widthFraction: nextWidth });
    };

    const nudgeImageX = (delta: number) => {
      if (!selectedImage) return;
      const nextOffset = Math.min(1, Math.max(-1, Number(((selectedImage.offsetXFraction ?? 0) + delta).toFixed(2))));
      updateSelectedImage({ offsetXFraction: nextOffset });
    };

    return (
      <div
        className={`relative ${isDragOver ? 'ring-2 ring-inset ring-[#FF6D29] bg-[#FF6D29]/[0.05]' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            setIsDragOver(true);
          }
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES}
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length > 0) void insertImageFiles(files);
          }}
        />
        <input
          ref={replaceInputRef}
          type="file"
          accept={ACCEPTED_IMAGE_TYPES}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void handleReplaceImageFile(file);
          }}
        />

        {/* Contextual Selected Image Controls (Resize, Align, Move, Replace, Delete) */}
        {selectedImage && (
          <div className="pf-strip flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs sm:px-5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="pf-accent-text mr-1 font-medium">Image</span>
              <div className="pf-control inline-flex items-center gap-0.5 rounded-md border p-0.5">
                <button
                  type="button"
                  onClick={() => stepImageWidth(-0.1)}
                  disabled={selectedImage.widthFraction <= 0.16}
                  title="Decrease image width"
                  aria-label="Decrease image width"
                  className="pf-text-secondary flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-35"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="pf-text-primary min-w-[38px] text-center font-mono text-[11px] tabular-nums">
                  {Math.round(selectedImage.widthFraction * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => stepImageWidth(0.1)}
                  disabled={selectedImage.widthFraction >= 0.99}
                  title="Increase image width"
                  aria-label="Increase image width"
                  className="pf-text-secondary flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-35"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>

              <div className="pf-control inline-flex items-center gap-0.5 rounded-md border p-0.5">
                {(['left', 'center', 'right'] as const).map((alignOpt) => {
                  const Icon =
                    alignOpt === 'left'
                      ? AlignLeft
                      : alignOpt === 'center'
                        ? AlignCenter
                        : AlignRight;
                  return (
                    <button
                      key={alignOpt}
                      type="button"
                      onClick={() => updateSelectedImage({ align: alignOpt, offsetXFraction: 0 })}
                      title={`Align image ${alignOpt}`}
                      aria-label={`Align image ${alignOpt}`}
                      className={`flex h-6 w-6 items-center justify-center rounded ${
                        selectedImage.align === alignOpt
                          ? 'bg-[#FF6D29] text-[#161316]'
                          : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                      }`}
                    >
                      <Icon className="h-3 w-3" />
                    </button>
                  );
                })}
              </div>

              <div className="pf-control inline-flex items-center gap-0.5 rounded-md border p-0.5">
                {(
                  [
                    { mode: 'block', label: 'Block' },
                    { mode: 'left', label: 'Wrap L' },
                    { mode: 'right', label: 'Wrap R' },
                  ] as const
                ).map(({ mode, label }) => {
                  const active = (selectedImage.wrap || 'block') === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        updateSelectedImage({
                          wrap: mode,
                          align: mode === 'block' ? selectedImage.align : mode,
                          offsetXFraction: 0,
                        })
                      }
                      title={
                        mode === 'block'
                          ? 'Place image on its own row'
                          : `Wrap text around image (${mode})`
                      }
                      className={`h-6 rounded px-1.5 text-[10px] font-medium transition-colors ${
                        active
                          ? 'bg-[#FF6D29] text-[#161316]'
                          : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="pf-control inline-flex items-center gap-0.5 rounded-md border p-0.5">
                <button
                  type="button"
                  onClick={() => moveSelectedImage('up')}
                  title="Move image up"
                  aria-label="Move image up"
                  className="pf-text-secondary flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => moveSelectedImage('down')}
                  title="Move image down"
                  aria-label="Move image down"
                  className="pf-text-secondary flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => nudgeImageX(-0.25)}
                  title="Nudge image left"
                  aria-label="Nudge image left"
                  className="pf-text-secondary flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]"
                >
                  <ArrowLeft className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => nudgeImageX(0.25)}
                  title="Nudge image right"
                  aria-label="Nudge image right"
                  className="pf-text-secondary flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]"
                >
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  replaceTargetIdRef.current = selectedImage.id;
                  replaceInputRef.current?.click();
                }}
                className="pf-chip inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium"
              >
                <RefreshCw className="h-3 w-3" />
                Replace
              </button>
              <button
                type="button"
                onClick={deleteSelectedImage}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-red-500/40 bg-red-500/10 px-2 text-[11px] font-medium text-red-400 hover:bg-red-500/20"
              >
                <Trash2 className="h-3 w-3" />
                Delete
              </button>
            </div>
          </div>
        )}

        {isDragOver && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#161316]/65 backdrop-blur-[1px]">
            <div className="flex items-center gap-2 rounded-xl border border-[#FF6D29] bg-[#161316] px-4 py-2.5 text-sm font-medium text-white shadow-lg">
              <ImagePlus className="h-4 w-4 text-[#FF6D29]" />
              Drop PNG, JPG, or WEBP image
            </div>
          </div>
        )}

        {isEmpty && placeholder && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 px-3.5 py-4 text-[14px] leading-[1.65] whitespace-pre-wrap text-[var(--pf-placeholder)] sm:px-6 sm:py-6 sm:text-[15px] sm:leading-[1.7]"
          >
            {placeholder}
          </div>
        )}

        <div
          ref={editorRef}
          id={editorId}
          contentEditable
          suppressContentEditableWarning
          dir="auto"
          role="textbox"
          aria-multiline="true"
          aria-label={ariaLabel}
          spellCheck={true}
          style={{ unicodeBidi: 'plaintext' }}
          onInput={() => {
            emitCurrentContent(false);
            saveCurrentSelection();
          }}
          onClick={handleEditorClick}
          onKeyDown={handleKeyDown}
          onKeyUp={syncFormatState}
          onMouseUp={syncFormatState}
          onTouchEnd={syncFormatState}
          onFocus={syncFormatState}
          onPaste={handlePaste}
          className={`printflow-scroll rich-editor w-full max-w-full resize-y overflow-auto break-words px-3.5 py-4 text-[14px] leading-[1.65] focus:outline-none sm:px-6 sm:py-6 sm:text-[15px] sm:leading-[1.7] ${minHeightClassName}`}
        />
      </div>
    );
  }
);
