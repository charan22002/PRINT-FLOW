import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { canonicalTextToEditorHtml, editorDomToCanonicalText } from '../lib/richText';

export interface ActiveFormatState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontSizePt: number;
}

export interface RichTextEditorHandle {
  applyFormat: (style: 'bold' | 'italic' | 'underline') => void;
  applyFontSize: (sizePt: number) => void;
  replaceContent: (canonicalText: string) => void;
  focus: () => void;
}

interface RichTextEditorProps {
  initialCanonicalText: string;
  baseFontSizePt: number;
  onCanonicalChange: (nextText: string) => void;
  onFormatStateChange: (state: ActiveFormatState) => void;
  placeholder?: string;
}

function parseSizeFromElement(el: HTMLElement): number | null {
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
  return null;
}

function unwrapNestedFontSizes(container: HTMLElement): void {
  const nested = Array.from(
    container.querySelectorAll<HTMLElement>('span[data-fs], font, span[style*="font-size"]')
  );
  // Process deepest elements first so unwrapping never skips children
  for (let i = nested.length - 1; i >= 0; i--) {
    const node = nested[i];
    if (!node.parentNode) continue;
    const isFontTag = node.tagName.toLowerCase() === 'font';
    const hasFs = node.hasAttribute('data-fs') || Boolean(node.style?.fontSize);
    if (!isFontTag && !hasFs) continue;

    node.removeAttribute('data-fs');
    if (node.style) node.style.fontSize = '';

    // Unwrap element completely if it no longer carries other attributes/styles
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

/**
 * Lightweight WYSIWYG contentEditable editor supporting visual Bold, Italic, Underline,
 * and per-selection / newly-typed Font Size controls while preserving canonical markup.
 */
export const RichTextEditor = forwardRef<RichTextEditorHandle, RichTextEditorProps>(
  function RichTextEditor(
    { initialCanonicalText, baseFontSizePt, onCanonicalChange, onFormatStateChange, placeholder },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const pendingFontSizeRef = useRef<number | null>(null);
    const [isEmpty, setIsEmpty] = useState<boolean>(initialCanonicalText.trim().length === 0);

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
      pendingFontSizeRef.current = detectedSize;
      try {
        onFormatStateChange({
          bold: document.queryCommandState('bold'),
          italic: document.queryCommandState('italic'),
          underline: document.queryCommandState('underline'),
          fontSizePt: detectedSize,
        });
      } catch {
        onFormatStateChange({
          bold: false,
          italic: false,
          underline: false,
          fontSizePt: detectedSize,
        });
      }
    };

    const emitCurrentContent = () => {
      const el = editorRef.current;
      if (!el) return;
      const canonical = editorDomToCanonicalText(el);
      setIsEmpty(canonical.trim().length === 0);
      onCanonicalChange(canonical);
    };

    // Hydrate once on mount so typing cursor never resets on React re-renders
    useEffect(() => {
      const el = editorRef.current;
      if (!el) return;
      el.innerHTML = canonicalTextToEditorHtml(initialCanonicalText);
      setIsEmpty(initialCanonicalText.trim().length === 0);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Track selection changes inside the editor for real-time toolbar button state
    useEffect(() => {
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
      emitCurrentContent();
      syncFormatState();
    };

    const executeFontSize = (rawSizePt: number) => {
      const sizePt = Math.min(72, Math.max(6, Math.round(rawSizePt)));
      const el = editorRef.current;
      if (!el) return;

      const selection = ensureSelectionInEditor();
      if (!selection || selection.rangeCount === 0) return;

      pendingFontSizeRef.current = sizePt;
      const range = selection.getRangeAt(0);

      if (range.collapsed) {
        // If caret is already inside a zero-width placeholder size span, update it in place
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
          onFormatStateChange({
            bold: (() => {
              try {
                return document.queryCommandState('bold');
              } catch {
                return false;
              }
            })(),
            italic: (() => {
              try {
                return document.queryCommandState('italic');
              } catch {
                return false;
              }
            })(),
            underline: (() => {
              try {
                return document.queryCommandState('underline');
              } catch {
                return false;
              }
            })(),
            fontSizePt: sizePt,
          });
          return;
        }

        // Insert a zero-width anchor span so newly typed text inherits this exact font size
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

        onFormatStateChange({
          bold: (() => {
            try {
              return document.queryCommandState('bold');
            } catch {
              return false;
            }
          })(),
          italic: (() => {
            try {
              return document.queryCommandState('italic');
            } catch {
              return false;
            }
          })(),
          underline: (() => {
            try {
              return document.queryCommandState('underline');
            } catch {
              return false;
            }
          })(),
          fontSizePt: sizePt,
        });
        return;
      }

      // Non-collapsed selection: wrap ONLY the selected text in <span data-fs="N" style="font-size: Npt;">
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
        // Fallback when execCommand('fontSize') doesn't produce <font size="7">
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

      // Keep the newly sized text selected so repeated +/- clicks step smoothly
      if (createdSpans.length > 0) {
        const nextRange = document.createRange();
        nextRange.setStartBefore(createdSpans[0]);
        nextRange.setEndAfter(createdSpans[createdSpans.length - 1]);
        selection.removeAllRanges();
        selection.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }

      emitCurrentContent();
      syncFormatState();
    };

    useImperativeHandle(ref, () => ({
      applyFormat: executeFormat,
      applyFontSize: executeFontSize,
      replaceContent: (canonicalText: string) => {
        const el = editorRef.current;
        if (!el) return;
        el.innerHTML = canonicalTextToEditorHtml(canonicalText);
        savedRangeRef.current = null;
        pendingFontSizeRef.current = null;
        setIsEmpty(canonicalText.trim().length === 0);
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
    };

    const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
      const htmlData = e.clipboardData.getData('text/html');
      const plainData = e.clipboardData.getData('text/plain');

      if (!htmlData && !plainData) return;
      e.preventDefault();

      if (htmlData) {
        // Sanitize pasted HTML to keep structure + bold/italic/underline/font-size (no scripts or dark/light colors)
        const parser = new DOMParser();
        const doc = parser.parseFromString(htmlData, 'text/html');
        const tempContainer = document.createElement('div');
        tempContainer.innerHTML = doc.body.innerHTML;
        const canonical = editorDomToCanonicalText(tempContainer);
        const safeHtml = canonicalTextToEditorHtml(canonical);
        if (safeHtml) {
          document.execCommand('insertHTML', false, safeHtml);
          emitCurrentContent();
          syncFormatState();
          return;
        }
      }

      // Plain text paste preserves markdown headings/formatting cleanly when parsed
      const safeHtml = canonicalTextToEditorHtml(plainData);
      if (safeHtml) {
        document.execCommand('insertHTML', false, safeHtml);
      } else {
        document.execCommand('insertText', false, plainData);
      }
      emitCurrentContent();
      syncFormatState();
    };

    return (
      <div className="relative">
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
          id="story-editor"
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Paste stories or document text"
          spellCheck={true}
          onInput={() => {
            emitCurrentContent();
            saveCurrentSelection();
          }}
          onKeyDown={handleKeyDown}
          onKeyUp={syncFormatState}
          onMouseUp={syncFormatState}
          onTouchEnd={syncFormatState}
          onFocus={syncFormatState}
          onPaste={handlePaste}
          className="printflow-scroll rich-editor min-h-[240px] w-full max-w-full resize-y overflow-auto break-words px-3.5 py-4 text-[14px] leading-[1.65] focus:outline-none sm:min-h-[340px] sm:px-6 sm:py-6 sm:text-[15px] sm:leading-[1.7]"
        />
      </div>
    );
  }
);
