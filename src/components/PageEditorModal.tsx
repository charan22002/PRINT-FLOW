import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Copy,
  ImagePlus,
  Italic,
  Minus,
  Plus,
  Redo2,
  TextSelect,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import {
  RichTextEditor,
  type ActiveFormatState,
  type RichTextEditorHandle,
} from './RichTextEditor';
import type { DocumentImage, RichBoxData, TextAlign } from '../lib/types';

const FONT_SIZE_OPTIONS = [
  5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48,
] as const;

function snapFontSize(value: number): number {
  let closest: number = FONT_SIZE_OPTIONS[0];
  let best = Math.abs(value - closest);
  for (const opt of FONT_SIZE_OPTIONS) {
    const diff = Math.abs(value - opt);
    if (diff < best) {
      best = diff;
      closest = opt;
    }
  }
  return closest;
}

interface PageEditorSnapshot {
  text: string;
  images: Record<string, DocumentImage>;
  boxes: Record<string, RichBoxData>;
}

interface PageEditorModalProps {
  isOpen: boolean;
  pageNumber: number;
  subtitle: string;
  initialCanonicalText: string;
  initialImages: Record<string, DocumentImage>;
  initialBoxes: Record<string, RichBoxData>;
  baseFontSizePt: number;
  onClose: () => void;
  onSave: (
    editedCanonicalText: string,
    nextImages: Record<string, DocumentImage>,
    nextBoxes: Record<string, RichBoxData>
  ) => void;
}

/**
 * Responsive page-wise editing modal reusing the core RichTextEditor.
 * Includes local Undo/Redo, Bold/Italic/Underline, Font Size, Text Alignment,
 * Image Upload/Paste/Drag-Drop/Resize/Move/Replace/Delete, Select All, and Copy.
 */
export function PageEditorModal({
  isOpen,
  pageNumber,
  subtitle,
  initialCanonicalText,
  initialImages,
  initialBoxes,
  baseFontSizePt,
  onClose,
  onSave,
}: PageEditorModalProps) {
  const editorRef = useRef<RichTextEditorHandle>(null);
  const [history, setHistory] = useState<{
    past: PageEditorSnapshot[];
    present: PageEditorSnapshot;
    future: PageEditorSnapshot[];
  }>(() => ({
    past: [],
    present: {
      text: initialCanonicalText,
      images: { ...initialImages },
      boxes: { ...initialBoxes },
    },
    future: [],
  }));
  const [formatState, setFormatState] = useState<ActiveFormatState>({
    bold: false,
    italic: false,
    underline: false,
    fontSizePt: baseFontSizePt,
  });
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [sessionKey, setSessionKey] = useState(0);
  const lastTypingCommitRef = useRef<number>(0);

  // Reset modal session cleanly whenever opened for a page
  useEffect(() => {
    if (!isOpen) return;
    setHistory({
      past: [],
      present: {
        text: initialCanonicalText,
        images: { ...initialImages },
        boxes: { ...initialBoxes },
      },
      future: [],
    });
    setLocalNotice(null);
    setSessionKey((k) => k + 1);
    lastTypingCommitRef.current = 0;
  }, [isOpen, pageNumber, initialCanonicalText, initialImages, initialBoxes]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  const handleTextChange = useCallback((nextText: string, commitImmediately = false) => {
    const now = Date.now();
    setHistory((prev) => {
      if (prev.present.text === nextText) return prev;
      const shouldCoalesce = !commitImmediately && now - lastTypingCommitRef.current < 600 && prev.past.length > 0;
      lastTypingCommitRef.current = now;
      if (shouldCoalesce) {
        return {
          past: prev.past,
          present: { ...prev.present, text: nextText },
          future: [],
        };
      }
      return {
        past: [...prev.past.slice(-60), prev.present],
        present: { ...prev.present, text: nextText },
        future: [],
      };
    });
  }, []);

  const handleImagesChange = useCallback(
    (
      updater: (prev: Record<string, DocumentImage>) => Record<string, DocumentImage>,
      nextText?: string
    ) => {
      setHistory((prev) => {
        const nextImages = updater(prev.present.images);
        const resolvedText = nextText !== undefined ? nextText : prev.present.text;
        return {
          past: [...prev.past.slice(-60), prev.present],
          present: { ...prev.present, text: resolvedText, images: nextImages },
          future: [],
        };
      });
      lastTypingCommitRef.current = 0;
    },
    []
  );

  const handleBoxesChange = useCallback(
    (
      updater: (prev: Record<string, RichBoxData>) => Record<string, RichBoxData>,
      nextText?: string
    ) => {
      setHistory((prev) => {
        const nextBoxes = updater(prev.present.boxes);
        const resolvedText = nextText !== undefined ? nextText : prev.present.text;
        return {
          past: [...prev.past.slice(-60), prev.present],
          present: { ...prev.present, text: resolvedText, boxes: nextBoxes },
          future: [],
        };
      });
      lastTypingCommitRef.current = 0;
    },
    []
  );

  const handleRichImport = useCallback(
    (
      nextText: string,
      addedImages: Record<string, DocumentImage>,
      addedBoxes: Record<string, RichBoxData>
    ) => {
      setHistory((prev) => ({
        past: [...prev.past.slice(-60), prev.present],
        present: {
          text: nextText,
          images: { ...prev.present.images, ...addedImages },
          boxes: { ...prev.present.boxes, ...addedBoxes },
        },
        future: [],
      }));
      lastTypingCommitRef.current = 0;
    },
    []
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      const nextPast = prev.past.slice(0, -1);
      editorRef.current?.replaceContent(previous.text, previous.images, previous.boxes);
      lastTypingCommitRef.current = 0;
      return {
        past: nextPast,
        present: previous,
        future: [prev.present, ...prev.future.slice(0, 60)],
      };
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      const nextFuture = prev.future.slice(1);
      editorRef.current?.replaceContent(next.text, next.images, next.boxes);
      lastTypingCommitRef.current = 0;
      return {
        past: [...prev.past.slice(-60), prev.present],
        present: next,
        future: nextFuture,
      };
    });
  }, []);

  const handleStepSize = (delta: number) => {
    const cur = snapFontSize(formatState.fontSizePt);
    const idx = FONT_SIZE_OPTIONS.indexOf(cur as (typeof FONT_SIZE_OPTIONS)[number]);
    const nextIdx = Math.min(FONT_SIZE_OPTIONS.length - 1, Math.max(0, idx + delta));
    editorRef.current?.applyFontSize(FONT_SIZE_OPTIONS[nextIdx]);
  };

  const handleCopyAll = async () => {
    editorRef.current?.selectAll();
    const sel = window.getSelection();
    const plain = sel?.toString() || history.present.text;
    try {
      await navigator.clipboard.writeText(plain);
      setLocalNotice('Copied page content');
      window.setTimeout(() => setLocalNotice(null), 1800);
    } catch {
      try {
        document.execCommand('copy');
        setLocalNotice('Copied page content');
        window.setTimeout(() => setLocalNotice(null), 1800);
      } catch {
        setLocalNotice('Select text and press Ctrl+C to copy');
      }
    }
  };

  const handleSave = () => {
    const latestText = editorRef.current?.getCanonicalText() ?? history.present.text;
    const latestBoxes = editorRef.current?.getBoxesSnapshot() ?? history.present.boxes;
    onSave(latestText, history.present.images, latestBoxes);
  };

  if (!isOpen) return null;

  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;
  const activeSize = snapFontSize(formatState.fontSizePt);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Edit Page ${pageNumber}`}
      className="pf-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="panel-surface flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="pf-divider flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="pf-text-primary text-base font-semibold tabular-nums">
              Editing <span className="text-[#FF6D29]">Page {pageNumber}</span>
            </h2>
            <span className="pf-text-secondary truncate text-xs">{subtitle}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close page editor"
            className="pf-text-secondary flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Dedicated Page Editor Toolbar */}
        <div className="pf-strip flex flex-wrap items-center gap-1.5 border-b px-3 py-2 sm:gap-2 sm:px-5">
          {/* Undo / Redo */}
          <div className="pf-control inline-flex items-center gap-0.5 rounded-lg border p-0.5">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="pf-text-secondary flex h-8 w-8 items-center justify-center rounded-md hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
              className="pf-text-secondary flex h-8 w-8 items-center justify-center rounded-md hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Bold / Italic / Underline */}
          <div className="pf-control inline-flex items-center gap-0.5 rounded-lg border p-0.5">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editorRef.current?.applyFormat('bold')}
              aria-pressed={formatState.bold}
              title="Bold"
              aria-label="Bold"
              className={`flex h-8 w-8 items-center justify-center rounded-md ${
                formatState.bold
                  ? 'bg-[#FF6D29] text-[#161316]'
                  : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
              }`}
            >
              <Bold className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editorRef.current?.applyFormat('italic')}
              aria-pressed={formatState.italic}
              title="Italic"
              aria-label="Italic"
              className={`flex h-8 w-8 items-center justify-center rounded-md ${
                formatState.italic
                  ? 'bg-[#FF6D29] text-[#161316]'
                  : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
              }`}
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editorRef.current?.applyFormat('underline')}
              aria-pressed={formatState.underline}
              title="Underline"
              aria-label="Underline"
              className={`flex h-8 w-8 items-center justify-center rounded-md ${
                formatState.underline
                  ? 'bg-[#FF6D29] text-[#161316]'
                  : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
              }`}
            >
              <Underline className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Font Size */}
          <div className="pf-control inline-flex items-center gap-0.5 rounded-lg border p-0.5">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleStepSize(-1)}
              disabled={activeSize <= FONT_SIZE_OPTIONS[0]}
              aria-label="Decrease font size"
              className="pf-text-secondary flex h-8 w-7 items-center justify-center rounded-md hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-35"
            >
              <Minus className="h-3 w-3" />
            </button>
            <select
              aria-label="Font size"
              value={activeSize}
              onChange={(e) => editorRef.current?.applyFontSize(Number(e.target.value))}
              className="pf-text-primary h-8 cursor-pointer rounded-md bg-transparent px-1 text-center font-mono text-xs tabular-nums focus:outline-none"
            >
              {FONT_SIZE_OPTIONS.map((sz) => (
                <option
                  key={sz}
                  value={sz}
                  className="bg-[var(--pf-control-bg)] text-[var(--pf-text)]"
                >
                  {sz}
                </option>
              ))}
            </select>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handleStepSize(1)}
              disabled={activeSize >= FONT_SIZE_OPTIONS[FONT_SIZE_OPTIONS.length - 1]}
              aria-label="Increase font size"
              className="pf-text-secondary flex h-8 w-7 items-center justify-center rounded-md hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-35"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

          {/* Text Alignment */}
          <div className="pf-control inline-flex items-center gap-0.5 rounded-lg border p-0.5">
            {(['left', 'center', 'right', 'justify'] as TextAlign[]).map((alignOpt) => {
              const Icon =
                alignOpt === 'left'
                  ? AlignLeft
                  : alignOpt === 'center'
                    ? AlignCenter
                    : alignOpt === 'right'
                      ? AlignRight
                      : AlignJustify;
              const isActive = formatState.align === alignOpt;
              return (
                <button
                  key={alignOpt}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => editorRef.current?.applyAlignment(alignOpt)}
                  title={`Align ${alignOpt}`}
                  aria-label={`Align ${alignOpt}`}
                  aria-pressed={isActive}
                  className={`flex h-8 w-8 items-center justify-center rounded-md ${
                    isActive
                      ? 'bg-[#FF6D29] text-[#161316]'
                      : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              );
            })}
          </div>

          {/* Image Insert + Select All + Copy */}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editorRef.current?.triggerImagePicker()}
            title="Insert image (PNG, JPG, WEBP)"
            className="pf-chip inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium hover:border-[#FF6D29]/60"
          >
            <ImagePlus className="pf-accent-text h-3.5 w-3.5" />
            <span className="hidden sm:inline">Image</span>
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editorRef.current?.selectAll()}
            title="Select all page content"
            className="pf-chip inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium"
          >
            <TextSelect className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Select All</span>
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleCopyAll()}
            title="Copy page content"
            className="pf-chip inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium"
          >
            <Copy className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Copy</span>
          </button>
        </div>

        {/* Editable Body */}
        <div className="printflow-scroll flex-1 overflow-y-auto">
          <RichTextEditor
            key={`${pageNumber}-${sessionKey}`}
            ref={editorRef}
            editorId={`page-editor-${pageNumber}`}
            ariaLabel={`Edit content of page ${pageNumber}`}
            initialCanonicalText={initialCanonicalText}
            images={history.present.images}
            boxes={history.present.boxes}
            baseFontSizePt={baseFontSizePt}
            onCanonicalChange={handleTextChange}
            onImagesChange={handleImagesChange}
            onBoxesChange={handleBoxesChange}
            onRichImport={handleRichImport}
            onFormatStateChange={setFormatState}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onError={(msg) => setLocalNotice(msg)}
            minHeightClassName="min-h-[260px] sm:min-h-[360px]"
          />
        </div>

        {/* Footer Actions */}
        <div className="pf-divider flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">
          <span className="pf-text-muted min-w-0 truncate text-xs">
            {localNotice ?? 'Changes automatically repaginate while keeping reading order.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="pf-chip inline-flex min-h-[38px] items-center rounded-lg border px-4 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#FF6D29] px-5 text-xs font-semibold text-[#161316] transition-colors hover:bg-[#FF8043]"
            >
              <Check className="h-3.5 w-3.5" />
              Save Page
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
