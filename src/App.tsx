import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  ImagePlus,
  Italic,
  Loader2,
  MessageCircle,
  Minus,
  Plus,
  Redo2,
  TextSelect,
  Trash2,
  Underline,
  Undo2,
} from 'lucide-react';
import { Header } from './components/Header';
import { A4SheetPreview } from './components/A4SheetPreview';
import { NormalPagePreview } from './components/NormalPagePreview';
import { CutSequenceSection } from './components/CutSequenceSection';
import { FloatingFormulasBackground } from './components/FloatingFormulasBackground';
import { ScrollNavButtons } from './components/ScrollNavButtons';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PageInspectorModal } from './components/PageInspectorModal';
import { PageEditorModal } from './components/PageEditorModal';
import { RenameDownloadModal } from './components/RenameDownloadModal';
import { WhatsAppShareModal } from './components/WhatsAppShareModal';
import {
  RichTextEditor,
  type ActiveFormatState,
  type RichTextEditorHandle,
} from './components/RichTextEditor';
import {
  buildDocumentPlan,
  getDefaultSequence,
  replaceLogicalPageInDocument,
  serializePageToCanonical,
  validateSequenceTemplate,
} from './lib/imposition';
import {
  DOCX_MIME_TYPE,
  PDF_MIME_TYPE,
  generatePrintPdf,
  triggerBrowserDownload,
} from './lib/pdfGenerator';
import { generatePrintDocx } from './lib/docxGenerator';
import type {
  DocumentImage,
  DocumentMode,
  ImposedSlot,
  LogicalPage,
  PageColumns,
  PagesPerSheet,
  RichBoxData,
  TextAlign,
} from './lib/types';

interface EditorSnapshot {
  text: string;
  images: Record<string, DocumentImage>;
  boxes: Record<string, RichBoxData>;
}

interface EditorHistoryState {
  past: EditorSnapshot[];
  present: EditorSnapshot;
  future: EditorSnapshot[];
}

const MAX_HISTORY_ENTRIES = 80;
const TYPING_COALESCE_MS = 600;

type ThemeMode = 'dark' | 'light';

const STORAGE_KEY_TEXT = 'printflow_draft_text_v1';
const STORAGE_KEY_THEME = 'printflow_theme_v1';
const STORAGE_KEY_MODE = 'printflow_document_mode_v1';
const STORAGE_KEY_FONT_SIZE_NORMAL = 'printflow_font_size_normal_v1';
const STORAGE_KEY_FONT_SIZE_MICRO = 'printflow_font_size_micro_v2';
const STORAGE_KEY_LAYOUT = 'printflow_pages_per_sheet_v1';
const STORAGE_KEY_COLUMNS = 'printflow_page_columns_v1';
const STORAGE_KEY_SEQ_4 = 'printflow_cut_sequence_4_v1';
const STORAGE_KEY_SEQ_6 = 'printflow_cut_sequence_6_v1';
const MIN_FONT_SIZE = 5;
const MAX_FONT_SIZE = 48;
const NORMAL_DEFAULT_FONT_SIZE = 9;
const MICRO_DEFAULT_FONT_SIZE = 6;
const FONT_SIZE_OPTIONS = [
  5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 48,
] as const;

function snapToFontSizeOption(value: number): number {
  let closest: number = FONT_SIZE_OPTIONS[0];
  let bestDiff = Math.abs(value - closest);
  for (const option of FONT_SIZE_OPTIONS) {
    const diff = Math.abs(value - option);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = option;
    }
  }
  return closest;
}

function clearLegacySavedDraft(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY_TEXT);
  } catch {
    // Ignore storage access errors in restricted iframes
  }
}

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_THEME);
    if (saved === 'light') return 'light';
  } catch {
    // Ignore
  }
  return 'dark';
}

function readInitialMode(): DocumentMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_MODE);
    if (saved === 'normal') return 'normal';
  } catch {
    // Ignore
  }
  return 'xerox';
}

function readInitialFontSizeForMode(mode: DocumentMode): number {
  const key = mode === 'normal' ? STORAGE_KEY_FONT_SIZE_NORMAL : STORAGE_KEY_FONT_SIZE_MICRO;
  const fallback = mode === 'normal' ? NORMAL_DEFAULT_FONT_SIZE : MICRO_DEFAULT_FONT_SIZE;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved !== null) {
      const parsed = Number(saved);
      if (Number.isFinite(parsed) && parsed >= MIN_FONT_SIZE && parsed <= MAX_FONT_SIZE) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return fallback;
}

function readInitialLayout(): PagesPerSheet {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_LAYOUT);
    if (saved === '6') return 6;
  } catch {
    // Ignore
  }
  return 4;
}

function readInitialColumns(): PageColumns {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY_COLUMNS);
    if (saved === '2') return 2;
  } catch {
    // Ignore
  }
  return 1;
}

const LEGACY_DEFAULT_SEQ_6: readonly number[] = [1, 8, 2, 7, 3, 10, 4, 9, 5, 12, 6, 11];

function isLegacyDefaultSequence6(seq: readonly number[]): boolean {
  return (
    seq.length === LEGACY_DEFAULT_SEQ_6.length &&
    seq.every((n, idx) => n === LEGACY_DEFAULT_SEQ_6[idx])
  );
}

function readSavedSequence(layout: PagesPerSheet): number[] {
  const key = layout === 6 ? STORAGE_KEY_SEQ_6 : STORAGE_KEY_SEQ_4;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && validateSequenceTemplate(parsed).isValid) {
        if (layout === 6 && isLegacyDefaultSequence6(parsed)) {
          return getDefaultSequence(6);
        }
        return parsed;
      }
    }
  } catch {
    // Ignore
  }
  return getDefaultSequence(layout);
}

export default function App() {
  const [history, setHistory] = useState<EditorHistoryState>(() => ({
    past: [],
    present: { text: '', images: {}, boxes: {} },
    future: [],
  }));
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [documentMode, setDocumentMode] = useState<DocumentMode>(readInitialMode);
  const [baseFontSizes, setBaseFontSizes] = useState<Record<DocumentMode, number>>(() => ({
    normal: readInitialFontSizeForMode('normal'),
    xerox: readInitialFontSizeForMode('xerox'),
  }));
  const fontSizePt = baseFontSizes[documentMode];
  const [pagesPerSheet, setPagesPerSheet] = useState<PagesPerSheet>(readInitialLayout);
  const [pageColumns, setPageColumns] = useState<PageColumns>(readInitialColumns);
  const [sequencesByLayout, setSequencesByLayout] = useState<Record<PagesPerSheet, number[]>>(
    () => ({
      4: readSavedSequence(4),
      6: readSavedSequence(6),
    })
  );
  const [activeSheetIdx, setActiveSheetIdx] = useState<number>(0);
  const [activeNormalPageIdx, setActiveNormalPageIdx] = useState<number>(0);
  const [highlightedPage, setHighlightedPage] = useState<number | null>(null);
  const [inspectedPageNumber, setInspectedPageNumber] = useState<number | null>(null);
  const [editingPageNumber, setEditingPageNumber] = useState<number | null>(null);
  const [renameModalFormat, setRenameModalFormat] = useState<'pdf' | 'docx' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [preferredPdfName, setPreferredPdfName] = useState<string>('');
  const [preferredDocxName, setPreferredDocxName] = useState<string>('');
  const [isShareModalOpen, setIsShareModalOpen] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isExportingDocx, setIsExportingDocx] = useState<boolean>(false);
  const [selectionState, setSelectionState] = useState<ActiveFormatState>(() => ({
    bold: false,
    italic: false,
    underline: false,
    fontSizePt: readInitialFontSizeForMode(readInitialMode()),
  }));
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null
  );
  const editorRef = useRef<RichTextEditorHandle>(null);
  const historyRef = useRef<EditorHistoryState>(history);
  const lastTypingCommitRef = useRef<number>(0);
  const exportInFlightRef = useRef<boolean>(false);

  historyRef.current = history;

  const text = history.present.text;
  const images = history.present.images;
  const boxes = history.present.boxes;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const isNormalMode = documentMode === 'normal';
  const activeSequence = sequencesByLayout[pagesPerSheet];

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#161316' : '#FFFFFF');
    }
    try {
      window.localStorage.setItem(STORAGE_KEY_THEME, theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  useEffect(() => {
    clearLegacySavedDraft();
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_MODE, documentMode);
    } catch {
      // Ignore
    }
  }, [documentMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_FONT_SIZE_NORMAL, String(baseFontSizes.normal));
      window.localStorage.setItem(STORAGE_KEY_FONT_SIZE_MICRO, String(baseFontSizes.xerox));
    } catch {
      // Ignore quota errors
    }
  }, [baseFontSizes]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_LAYOUT, String(pagesPerSheet));
    } catch {
      // Ignore
    }
  }, [pagesPerSheet]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_COLUMNS, String(pageColumns));
    } catch {
      // Ignore
    }
  }, [pageColumns]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_SEQ_4, JSON.stringify(sequencesByLayout[4]));
      window.localStorage.setItem(STORAGE_KEY_SEQ_6, JSON.stringify(sequencesByLayout[6]));
    } catch {
      // Ignore
    }
  }, [sequencesByLayout]);

  // Single source of truth: text + images + boxes + mode + fontSize + saved sequence + layout + columns
  const plan = useMemo(
    () =>
      buildDocumentPlan(
        text,
        fontSizePt,
        activeSequence,
        pagesPerSheet,
        pageColumns,
        documentMode,
        images,
        boxes
      ),
    [text, images, boxes, fontSizePt, activeSequence, pagesPerSheet, pageColumns, documentMode]
  );

  const sheetCount = plan.sheets.length;
  const safeSheetIdx = sheetCount > 0 ? Math.min(activeSheetIdx, sheetCount - 1) : 0;
  const currentSheet = plan.sheets[safeSheetIdx] ?? null;

  const normalPageCount = plan.contentPages.length;
  const safeNormalPageIdx =
    normalPageCount > 0 ? Math.min(activeNormalPageIdx, normalPageCount - 1) : 0;
  const currentNormalPage = plan.contentPages[safeNormalPageIdx] ?? null;

  useEffect(() => {
    if (activeSheetIdx !== safeSheetIdx) {
      setActiveSheetIdx(safeSheetIdx);
    }
  }, [activeSheetIdx, safeSheetIdx]);

  useEffect(() => {
    if (activeNormalPageIdx !== safeNormalPageIdx) {
      setActiveNormalPageIdx(safeNormalPageIdx);
    }
  }, [activeNormalPageIdx, safeNormalPageIdx]);

  useEffect(() => {
    if (!feedback) return;
    const duration = feedback.kind === 'error' ? 9000 : 5000;
    const timer = window.setTimeout(() => setFeedback(null), duration);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const { slotByPageNumber, sheetIdxByPageNumber } = useMemo(() => {
    const slotMap = new Map<number, ImposedSlot>();
    const idxMap = new Map<number, number>();
    plan.sheets.forEach((sheet, idx) => {
      for (const slot of sheet.front) {
        if (!slot.page.isUnusedGridSlot) {
          slotMap.set(slot.pageNumber, slot);
          idxMap.set(slot.pageNumber, idx);
        }
      }
      for (const slot of sheet.back) {
        if (!slot.page.isUnusedGridSlot) {
          slotMap.set(slot.pageNumber, slot);
          idxMap.set(slot.pageNumber, idx);
        }
      }
    });
    return { slotByPageNumber: slotMap, sheetIdxByPageNumber: idxMap };
  }, [plan.sheets]);

  const inspectedSlot =
    !isNormalMode && inspectedPageNumber !== null
      ? slotByPageNumber.get(inspectedPageNumber) ?? null
      : null;
  const inspectedSheetNumber =
    inspectedPageNumber !== null ? (sheetIdxByPageNumber.get(inspectedPageNumber) ?? 0) + 1 : 1;

  const canDownload =
    plan.validation.allChecksPassed &&
    (isNormalMode ? plan.contentPages.length > 0 : plan.sheets.length > 0);

  const buildExportBlob = useCallback(
    async (format: 'pdf' | 'docx'): Promise<{ blob: Blob; mimeType: string }> => {
      if (format === 'pdf') {
        const pdfBytes = await generatePrintPdf(plan);
        const buffer = pdfBytes.buffer.slice(
          pdfBytes.byteOffset,
          pdfBytes.byteOffset + pdfBytes.byteLength
        ) as ArrayBuffer;
        return { blob: new Blob([buffer], { type: PDF_MIME_TYPE }), mimeType: PDF_MIME_TYPE };
      }
      const docxBlob = await generatePrintDocx(plan);
      const safeDocx =
        docxBlob.type === DOCX_MIME_TYPE
          ? docxBlob
          : new Blob([docxBlob], { type: DOCX_MIME_TYPE });
      return { blob: safeDocx, mimeType: DOCX_MIME_TYPE };
    },
    [plan]
  );

  const buildExportFile = useCallback(
    async (format: 'pdf' | 'docx', filename: string): Promise<File> => {
      const { blob, mimeType } = await buildExportBlob(format);
      return new File([blob], filename, { type: mimeType });
    },
    [buildExportBlob]
  );

  const handleConfirmDownload = useCallback(
    async (finalFilename: string) => {
      const format = renameModalFormat;
      if (!format || !canDownload || exportInFlightRef.current) return;

      exportInFlightRef.current = true;
      if (format === 'pdf') setIsExportingPdf(true);
      if (format === 'docx') setIsExportingDocx(true);
      setDownloadError(null);
      setFeedback(null);

      try {
        const { blob, mimeType } = await buildExportBlob(format);
        if (format === 'pdf') {
          setPreferredPdfName(finalFilename.replace(/\.pdf$/i, ''));
        } else {
          setPreferredDocxName(finalFilename.replace(/\.docx$/i, ''));
        }
        triggerBrowserDownload(blob, finalFilename, mimeType);
        setRenameModalFormat(null);
        setDownloadError(null);
        setFeedback({
          kind: 'success',
          message: isNormalMode
            ? `Downloaded ${finalFilename} (${plan.contentPages.length} A4 page${plan.contentPages.length === 1 ? '' : 's'}, Normal).`
            : `Downloaded ${finalFilename} (${plan.sheets.length * 2} A4 sides, ${plan.pagesPerSheet} pages/sheet, Micro Layout).`,
        });
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : `Unable to generate ${format.toUpperCase()}. Please try again.`;
        console.error(`[PrintFlow] ${format.toUpperCase()} export failed:`, err);
        setDownloadError(message);
        setFeedback({
          kind: 'error',
          message,
        });
      } finally {
        exportInFlightRef.current = false;
        setIsExportingPdf(false);
        setIsExportingDocx(false);
      }
    },
    [renameModalFormat, canDownload, buildExportBlob, isNormalMode, plan.contentPages.length, plan.sheets.length, plan.pagesPerSheet]
  );

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const activeFontSizeOption = snapToFontSizeOption(selectionState.fontSizePt);

  const handleApplyFontSizeOption = (nextSize: number) => {
    if (text.trim().length === 0) {
      setBaseFontSizes((prev) => ({ ...prev, [documentMode]: nextSize }));
    }
    editorRef.current?.applyFontSize(nextSize);
  };

  const handleStepSelectionFontSize = (direction: -1 | 1) => {
    const currentIdx = FONT_SIZE_OPTIONS.indexOf(
      activeFontSizeOption as (typeof FONT_SIZE_OPTIONS)[number]
    );
    const nextIdx = Math.min(
      FONT_SIZE_OPTIONS.length - 1,
      Math.max(0, currentIdx + direction)
    );
    handleApplyFontSizeOption(FONT_SIZE_OPTIONS[nextIdx]);
  };

  const handleCanonicalChange = useCallback((nextText: string, commitImmediately = false) => {
    const now = Date.now();
    setHistory((prev) => {
      if (prev.present.text === nextText) return prev;
      const shouldCoalesce =
        !commitImmediately &&
        now - lastTypingCommitRef.current < TYPING_COALESCE_MS &&
        prev.past.length > 0;
      lastTypingCommitRef.current = now;
      if (shouldCoalesce) {
        return {
          past: prev.past,
          present: { ...prev.present, text: nextText },
          future: [],
        };
      }
      return {
        past: [...prev.past.slice(-(MAX_HISTORY_ENTRIES - 1)), prev.present],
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
          past: [...prev.past.slice(-(MAX_HISTORY_ENTRIES - 1)), prev.present],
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
          past: [...prev.past.slice(-(MAX_HISTORY_ENTRIES - 1)), prev.present],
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
        past: [...prev.past.slice(-(MAX_HISTORY_ENTRIES - 1)), prev.present],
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
    const current = historyRef.current;
    if (current.past.length === 0) return;
    const previous = current.past[current.past.length - 1];
    const nextPast = current.past.slice(0, -1);
    const nextHistory: EditorHistoryState = {
      past: nextPast,
      present: previous,
      future: [current.present, ...current.future.slice(0, MAX_HISTORY_ENTRIES - 1)],
    };
    historyRef.current = nextHistory;
    lastTypingCommitRef.current = 0;
    setHistory(nextHistory);
    editorRef.current?.replaceContent(previous.text, previous.images, previous.boxes);
  }, []);

  const handleRedo = useCallback(() => {
    const current = historyRef.current;
    if (current.future.length === 0) return;
    const next = current.future[0];
    const nextFuture = current.future.slice(1);
    const nextHistory: EditorHistoryState = {
      past: [...current.past.slice(-(MAX_HISTORY_ENTRIES - 1)), current.present],
      present: next,
      future: nextFuture,
    };
    historyRef.current = nextHistory;
    lastTypingCommitRef.current = 0;
    setHistory(nextHistory);
    editorRef.current?.replaceContent(next.text, next.images, next.boxes);
  }, []);

  // Global keyboard shortcuts for Undo/Redo when page editor modal & text inputs aren't focused
  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (editingPageNumber !== null || renameModalFormat !== null || isShareModalOpen) return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (target.isContentEditable) return; // RichTextEditor handles its own shortcuts
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [editingPageNumber, renameModalFormat, isShareModalOpen, handleUndo, handleRedo]);

  const handleChangeMode = (nextMode: DocumentMode) => {
    if (nextMode === documentMode) return;
    setDocumentMode(nextMode);
    setSelectionState((prev) => ({
      ...prev,
      fontSizePt: baseFontSizes[nextMode],
    }));
    setActiveSheetIdx(0);
    setActiveNormalPageIdx(0);
    setHighlightedPage(null);
    setInspectedPageNumber(null);
    setEditingPageNumber(null);
  };

  const handleChangeLayout = (nextLayout: PagesPerSheet) => {
    if (nextLayout === pagesPerSheet) return;
    setPagesPerSheet(nextLayout);
    setActiveSheetIdx(0);
    setHighlightedPage(null);
    setInspectedPageNumber(null);
    setEditingPageNumber(null);
  };

  const handleChangeColumns = (nextColumns: PageColumns) => {
    if (nextColumns === pageColumns) return;
    setPageColumns(nextColumns);
    setActiveSheetIdx(0);
    setHighlightedPage(null);
    setInspectedPageNumber(null);
    setEditingPageNumber(null);
  };

  const handleNavigateInspectedPage = useCallback(
    (pageNumber: number) => {
      if (!slotByPageNumber.has(pageNumber)) return;
      setInspectedPageNumber(pageNumber);
      const targetSheetIdx = sheetIdxByPageNumber.get(pageNumber);
      if (targetSheetIdx !== undefined) {
        setActiveSheetIdx(targetSheetIdx);
      }
    },
    [slotByPageNumber, sheetIdxByPageNumber]
  );

  const handleSelectSlot = useCallback((slot: ImposedSlot) => {
    if (slot.page.isUnusedGridSlot) return;
    setInspectedPageNumber(slot.pageNumber);
  }, []);

  const handleEditSlot = useCallback((slot: ImposedSlot) => {
    if (slot.page.isUnusedGridSlot) return;
    setInspectedPageNumber(null);
    setEditingPageNumber(slot.pageNumber);
  }, []);

  const handleEditNormalPage = useCallback((page: LogicalPage) => {
    setEditingPageNumber(page.pageNumber);
  }, []);

  const editingTarget = useMemo(() => {
    if (editingPageNumber === null) return null;
    if (isNormalMode) {
      const targetPage = plan.contentPages.find((p) => p.pageNumber === editingPageNumber);
      if (!targetPage) return null;
      return {
        pageNumber: targetPage.pageNumber,
        subtitle: `A4 Portrait · ${targetPage.pageNumber} / ${plan.contentPages.length}`,
        initialCanonicalText: serializePageToCanonical(targetPage),
      };
    }
    const slot = slotByPageNumber.get(editingPageNumber);
    if (!slot || slot.page.isUnusedGridSlot) return null;
    const sheetNum = (sheetIdxByPageNumber.get(editingPageNumber) ?? 0) + 1;
    const sideLabel = slot.side === 'front' ? 'Front Side' : 'Back Side';
    return {
      pageNumber: slot.pageNumber,
      subtitle: `${sideLabel} · ${slot.position} · Sheet ${sheetNum}`,
      initialCanonicalText: serializePageToCanonical(slot.page),
    };
  }, [editingPageNumber, isNormalMode, plan.contentPages, slotByPageNumber, sheetIdxByPageNumber]);

  const handleSavePageEdit = useCallback(
    (
      editedCanonical: string,
      nextPageImages: Record<string, DocumentImage>,
      nextPageBoxes: Record<string, RichBoxData>
    ) => {
      if (editingPageNumber === null) return;
      const mergedText = replaceLogicalPageInDocument(plan, editingPageNumber, editedCanonical);
      const current = historyRef.current;
      const mergedImages = { ...current.present.images, ...nextPageImages };
      const mergedBoxes = { ...current.present.boxes, ...nextPageBoxes };
      const nextHistory: EditorHistoryState = {
        past: [...current.past.slice(-(MAX_HISTORY_ENTRIES - 1)), current.present],
        present: { text: mergedText, images: mergedImages, boxes: mergedBoxes },
        future: [],
      };
      historyRef.current = nextHistory;
      lastTypingCommitRef.current = 0;
      setHistory(nextHistory);
      editorRef.current?.replaceContent(mergedText, mergedImages, mergedBoxes);
      setEditingPageNumber(null);
      setFeedback({
        kind: 'success',
        message: `Updated Page ${editingPageNumber}. Previews, PDF, and Word exports are synchronized.`,
      });
    },
    [editingPageNumber, plan]
  );

  const handleSaveSequence = useCallback(
    (nextSequence: number[]) => {
      const check = validateSequenceTemplate(nextSequence);
      if (!check.isValid) {
        setFeedback({
          kind: 'error',
          message: check.errors.join(' '),
        });
        return;
      }
      setSequencesByLayout((prev) => ({
        ...prev,
        [pagesPerSheet]: [...nextSequence],
      }));
      setHighlightedPage(null);
      setInspectedPageNumber(null);
      setEditingPageNumber(null);
      setActiveSheetIdx(0);
      setFeedback({
        kind: 'success',
        message: `Saved cut sequence (${nextSequence.join(' → ')}). Previews, card backs, PDF, and Word exports updated.`,
      });
    },
    [pagesPerSheet]
  );

  const handleClearText = () => {
    const current = historyRef.current;
    if (
      !current.present.text &&
      Object.keys(current.present.images).length === 0 &&
      Object.keys(current.present.boxes).length === 0
    ) {
      return;
    }
    const nextHistory: EditorHistoryState = {
      past: [...current.past.slice(-(MAX_HISTORY_ENTRIES - 1)), current.present],
      present: { text: '', images: {}, boxes: {} },
      future: [],
    };
    historyRef.current = nextHistory;
    lastTypingCommitRef.current = 0;
    setHistory(nextHistory);
    editorRef.current?.replaceContent('', {}, {});
    setActiveSheetIdx(0);
    setActiveNormalPageIdx(0);
    setHighlightedPage(null);
    setInspectedPageNumber(null);
    setEditingPageNumber(null);
    setSelectionState({
      bold: false,
      italic: false,
      underline: false,
      fontSizePt,
    });
    setFeedback(null);
  };

  return (
    <div id="top" className="relative flex min-h-[100dvh] w-full max-w-full flex-col overflow-x-clip">
      <FloatingFormulasBackground />
      <ScrollNavButtons />
      <OfflineIndicator />

      <div className="relative z-10 flex min-h-[100dvh] w-full max-w-full flex-col">
        <Header
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onDownloadPdf={() => {
            setDownloadError(null);
            setRenameModalFormat('pdf');
          }}
          onDownloadWord={() => {
            setDownloadError(null);
            setRenameModalFormat('docx');
          }}
          canDownload={canDownload}
          isExportingPdf={isExportingPdf}
          isExportingDocx={isExportingDocx}
          showSequenceLink={!isNormalMode}
        />

        <main className="mx-auto w-full max-w-6xl flex-1 pb-24 pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] sm:px-6 sm:pb-24 lg:px-8">
          {/* Hero */}
          <section className="pt-5 pb-5 sm:pt-14 sm:pb-11">
            <div className="max-w-3xl">
              <p className="pf-accent-text mb-2.5 text-xs font-medium tracking-[0.02em] sm:mb-3 sm:text-sm">
                Paste. Arrange. Print. Cut. Read.
              </p>
              <h1 className="pf-text-primary text-balance text-[clamp(1.85rem,4.8vw,3.75rem)] font-bold leading-[1.08] tracking-[-0.03em]">
                Make Your Stories Print Ready.
              </h1>
              <p className="pf-text-secondary mt-3 max-w-xl text-sm leading-relaxed sm:mt-4 sm:text-lg">
                Paste your content. Get perfectly arranged pages.
              </p>
              <div className="pf-text-muted mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:mt-6 sm:gap-x-3 sm:text-[13px]">
                <span>A4 Paper</span>
                <span aria-hidden="true">·</span>
                {isNormalMode ? (
                  <>
                    <span>Normal</span>
                    <span aria-hidden="true">·</span>
                    <span>1 Page Per Sheet</span>
                    <span aria-hidden="true">·</span>
                    <span>Standard Margins</span>
                  </>
                ) : (
                  <>
                    <span>Micro Layout</span>
                    <span aria-hidden="true">·</span>
                    <span>{pagesPerSheet} Pages Per Sheet</span>
                    <span aria-hidden="true">·</span>
                    <span>{pageColumns === 2 ? 'Two Columns' : 'One Column'}</span>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* Section 1: Editor */}
          <section id="editor" className="scroll-mt-24">
            <div className="panel-surface overflow-hidden rounded-2xl">
              {/* Document Type Selector Strip */}
              <div className="pf-strip flex flex-col gap-2 border-b px-3.5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-6 sm:py-3.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5">
                  <span className="pf-text-muted text-xs font-medium">Document Type</span>
                  <div
                    className="pf-control grid w-full grid-cols-2 items-center gap-1 rounded-lg border p-1 sm:inline-flex sm:w-auto"
                    role="group"
                    aria-label="Document type"
                  >
                    <button
                      type="button"
                      onClick={() => handleChangeMode('normal')}
                      aria-pressed={isNormalMode}
                      className={`min-h-[34px] touch-manipulation whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors duration-150 sm:min-h-[32px] sm:px-3.5 ${
                        isNormalMode
                          ? 'bg-[#FF6D29] text-[#161316]'
                          : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                      }`}
                    >
                      Normal
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangeMode('xerox')}
                      aria-pressed={!isNormalMode}
                      className={`min-h-[34px] touch-manipulation whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors duration-150 sm:min-h-[32px] sm:px-3.5 ${
                        !isNormalMode
                          ? 'bg-[#FF6D29] text-[#161316]'
                          : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                      }`}
                    >
                      Micro Layout
                    </button>
                  </div>
                </div>

                <span className="pf-text-muted text-[11px] sm:text-xs">
                  {isNormalMode
                    ? '1 full A4 page per sheet · Standard printing'
                    : `${pagesPerSheet} pages per sheet · Duplex cut order`}
                </span>
              </div>

              {/* Editor Toolbar — clean minimal header */}
              <div className="pf-divider flex flex-col gap-2.5 border-b px-3.5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-6">
                <h2 className="pf-text-primary text-sm font-semibold">
                  Story &amp; Document Editor
                </h2>

                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-2.5">
                  {/* Undo / Redo */}
                  <div
                    className="pf-control inline-flex items-center gap-0.5 rounded-lg border p-0.5"
                    role="group"
                    aria-label="History controls"
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleUndo}
                      disabled={!canUndo}
                      aria-label="Undo"
                      title="Undo (Ctrl+Z)"
                      className="pf-text-secondary flex h-9 w-9 touch-manipulation items-center justify-center rounded-md transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:cursor-not-allowed disabled:opacity-35 sm:h-8 sm:w-8"
                    >
                      <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleRedo}
                      disabled={!canRedo}
                      aria-label="Redo"
                      title="Redo (Ctrl+Y)"
                      className="pf-text-secondary flex h-9 w-9 touch-manipulation items-center justify-center rounded-md transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:cursor-not-allowed disabled:opacity-35 sm:h-8 sm:w-8"
                    >
                      <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Live Formatting Toolbar: Bold, Italic, Underline, Font Size - / +, Alignment */}
                  <div
                    className="pf-control inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border p-0.5"
                    role="toolbar"
                    aria-label="Text formatting"
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.applyFormat('bold')}
                      aria-label="Bold"
                      aria-pressed={selectionState.bold}
                      title="Bold"
                      className={`flex h-9 w-9 touch-manipulation items-center justify-center rounded-md transition-colors sm:h-8 sm:w-8 ${
                        selectionState.bold
                          ? 'bg-[#FF6D29] text-[#161316]'
                          : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                      }`}
                    >
                      <Bold className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.applyFormat('italic')}
                      aria-label="Italic"
                      aria-pressed={selectionState.italic}
                      title="Italic"
                      className={`flex h-9 w-9 touch-manipulation items-center justify-center rounded-md transition-colors sm:h-8 sm:w-8 ${
                        selectionState.italic
                          ? 'bg-[#FF6D29] text-[#161316]'
                          : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                      }`}
                    >
                      <Italic className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.applyFormat('underline')}
                      aria-label="Underline"
                      aria-pressed={selectionState.underline}
                      title="Underline"
                      className={`flex h-9 w-9 touch-manipulation items-center justify-center rounded-md transition-colors sm:h-8 sm:w-8 ${
                        selectionState.underline
                          ? 'bg-[#FF6D29] text-[#161316]'
                          : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                      }`}
                    >
                      <Underline className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--pf-border-strong)] sm:mx-1" />

                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleStepSelectionFontSize(-1)}
                      disabled={activeFontSizeOption <= FONT_SIZE_OPTIONS[0]}
                      aria-label="Decrease font size"
                      title="Decrease font size"
                      className="pf-text-secondary flex h-9 w-8 touch-manipulation items-center justify-center rounded-md transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:cursor-not-allowed disabled:opacity-35 sm:h-8 sm:w-7"
                    >
                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <select
                      aria-label="Font size"
                      title="Font size"
                      value={activeFontSizeOption}
                      onChange={(e) => handleApplyFontSizeOption(Number(e.target.value))}
                      className="pf-text-primary h-9 cursor-pointer touch-manipulation rounded-md bg-transparent px-1 text-center font-mono text-xs tabular-nums focus:outline-none focus-visible:ring-1 focus-visible:ring-[#FF6D29] sm:h-8"
                    >
                      {FONT_SIZE_OPTIONS.map((size) => (
                        <option
                          key={size}
                          value={size}
                          className="bg-[var(--pf-control-bg)] text-[var(--pf-text)]"
                        >
                          {size}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleStepSelectionFontSize(1)}
                      disabled={
                        activeFontSizeOption >= FONT_SIZE_OPTIONS[FONT_SIZE_OPTIONS.length - 1]
                      }
                      aria-label="Increase font size"
                      title="Increase font size"
                      className="pf-text-secondary flex h-9 w-8 touch-manipulation items-center justify-center rounded-md transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:cursor-not-allowed disabled:opacity-35 sm:h-8 sm:w-7"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[var(--pf-border-strong)] sm:mx-1" />

                    {(['left', 'center', 'right', 'justify'] as TextAlign[]).map((alignOpt) => {
                      const Icon =
                        alignOpt === 'left'
                          ? AlignLeft
                          : alignOpt === 'center'
                            ? AlignCenter
                            : alignOpt === 'right'
                              ? AlignRight
                              : AlignJustify;
                      const isActive = selectionState.align === alignOpt;
                      return (
                        <button
                          key={alignOpt}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => editorRef.current?.applyAlignment(alignOpt)}
                          aria-label={`Align ${alignOpt}`}
                          aria-pressed={isActive}
                          title={`Align ${alignOpt}`}
                          className={`flex h-9 w-9 touch-manipulation items-center justify-center rounded-md transition-colors sm:h-8 sm:w-8 ${
                            isActive
                              ? 'bg-[#FF6D29] text-[#161316]'
                              : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.triggerImagePicker()}
                      title="Insert image (PNG, JPG, JPEG, WEBP)"
                      className="pf-chip inline-flex min-h-[38px] touch-manipulation items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium hover:border-[#FF6D29]/60 sm:min-h-[36px] sm:px-3"
                    >
                      <ImagePlus className="pf-accent-text h-3.5 w-3.5" aria-hidden="true" />
                      <span>Image</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editorRef.current?.selectAll()}
                      disabled={text.length === 0 && Object.keys(images).length === 0}
                      title="Select all content"
                      className="pf-chip inline-flex min-h-[38px] touch-manipulation items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-35 sm:min-h-[36px]"
                    >
                      <TextSelect className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Select All</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearText}
                      disabled={text.length === 0 && Object.keys(images).length === 0}
                      className="pf-chip inline-flex min-h-[38px] touch-manipulation items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-35 sm:min-h-[36px]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Clear
                    </button>
                  </div>
                </div>
              </div>

              {/* WYSIWYG Rich Text Editor */}
              <RichTextEditor
                ref={editorRef}
                initialCanonicalText=""
                images={images}
                boxes={boxes}
                baseFontSizePt={fontSizePt}
                onCanonicalChange={handleCanonicalChange}
                onImagesChange={handleImagesChange}
                onBoxesChange={handleBoxesChange}
                onRichImport={handleRichImport}
                onFormatStateChange={setSelectionState}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onError={(message) => setFeedback({ kind: 'error', message })}
              />

              {/* Micro Layout Independent Options Strip */}
              {!isNormalMode && (
                <div className="pf-strip flex flex-col gap-3 border-t px-3.5 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:px-6">
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5">
                    <span className="pf-text-muted text-xs font-medium">Page Layout</span>
                    <div
                      className="pf-control grid w-full grid-cols-2 items-center gap-1 rounded-lg border p-1 sm:inline-flex sm:w-auto"
                      role="group"
                      aria-label="Pages per A4 sheet"
                    >
                      <button
                        type="button"
                        onClick={() => handleChangeLayout(4)}
                        aria-pressed={pagesPerSheet === 4}
                        className={`min-h-[34px] touch-manipulation whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors duration-150 sm:min-h-[32px] ${
                          pagesPerSheet === 4
                            ? 'bg-[#FF6D29] text-[#161316]'
                            : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                        }`}
                      >
                        4 Pages (2×2)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChangeLayout(6)}
                        aria-pressed={pagesPerSheet === 6}
                        className={`min-h-[34px] touch-manipulation whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors duration-150 sm:min-h-[32px] ${
                          pagesPerSheet === 6
                            ? 'bg-[#FF6D29] text-[#161316]'
                            : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                        }`}
                      >
                        6 Pages (3×2)
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5">
                    <span className="pf-text-muted text-xs font-medium">Page Columns</span>
                    <div
                      className="pf-control grid w-full grid-cols-2 items-center gap-1 rounded-lg border p-1 sm:inline-flex sm:w-auto"
                      role="group"
                      aria-label="Columns per logical page"
                    >
                      <button
                        type="button"
                        onClick={() => handleChangeColumns(1)}
                        aria-pressed={pageColumns === 1}
                        className={`min-h-[34px] touch-manipulation whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors duration-150 sm:min-h-[32px] ${
                          pageColumns === 1
                            ? 'bg-[#FF6D29] text-[#161316]'
                            : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                        }`}
                      >
                        One Column
                      </button>
                      <button
                        type="button"
                        onClick={() => handleChangeColumns(2)}
                        aria-pressed={pageColumns === 2}
                        className={`min-h-[34px] touch-manipulation whitespace-nowrap rounded-md px-3 text-xs font-medium transition-colors duration-150 sm:min-h-[32px] ${
                          pageColumns === 2
                            ? 'bg-[#FF6D29] text-[#161316]'
                            : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                        }`}
                      >
                        Two Columns
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Unboxed Live Summary Bar */}
              <div className="pf-summary grid grid-cols-2 gap-x-6 gap-y-3 border-t px-4 py-4 sm:grid-cols-4 sm:px-6">
                <div>
                  <div className="pf-text-muted text-xs">Total Pages</div>
                  <div className="pf-text-primary mt-0.5 font-mono text-lg font-medium tabular-nums">
                    {plan.validation.contentPageCount}
                  </div>
                </div>
                <div>
                  <div className="pf-text-muted text-xs">
                    {isNormalMode ? 'Paper Format' : 'A4 Sheets'}
                  </div>
                  <div className="pf-text-primary mt-0.5 font-mono text-lg font-medium tabular-nums">
                    {isNormalMode ? (
                      'A4'
                    ) : (
                      <>
                        {plan.validation.sheetCount}
                        <span className="pf-text-muted ml-1.5 font-sans text-xs font-normal">
                          ({pagesPerSheet} / side)
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div>
                  <div className="pf-text-muted text-xs">
                    {isNormalMode ? 'Layout' : 'Blank Padding'}
                  </div>
                  <div className="pf-text-primary mt-0.5 font-mono text-lg font-medium tabular-nums">
                    {isNormalMode ? '1 / Page' : plan.validation.blankPageCount}
                  </div>
                </div>
                <div>
                  <div className="pf-text-muted text-xs">Words Preserved</div>
                  <div className="pf-text-primary mt-0.5 font-mono text-lg font-medium tabular-nums">
                    {plan.validation.outputWordCount.toLocaleString()}
                    <span className="pf-text-muted ml-1 font-sans text-xs font-normal">
                      / {plan.validation.inputWordCount.toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Section 2: Preview */}
          <section id="preview" className="mt-14 scroll-mt-24 sm:mt-16">
            <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <h2 className="pf-text-primary text-2xl font-semibold tracking-[-0.02em] sm:text-[28px]">
                  {isNormalMode ? 'Document Preview' : 'Sheet Preview'}
                </h2>
                <p className="pf-text-secondary mt-1 text-sm">
                  {isNormalMode
                    ? currentNormalPage
                      ? `A4 Portrait · 1 Page Per Sheet · Standard Margins · ${normalPageCount} Page${normalPageCount === 1 ? '' : 's'}`
                      : 'Paste text above to preview your A4 document.'
                    : currentSheet
                      ? `A4 Landscape / ${pagesPerSheet} Pages Per Sheet (${pagesPerSheet === 6 ? '3×2' : '2×2'}) · ${pageColumns === 2 ? 'Two Columns' : 'One Column'} · Pages ${Math.min(...currentSheet.cutSequence)}–${Math.max(...currentSheet.cutSequence)}`
                      : 'Paste text above to generate A4 front and back previews.'}
                </p>
              </div>

              {isNormalMode && normalPageCount > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveNormalPageIdx((prev) => Math.max(0, prev - 1))}
                    disabled={safeNormalPageIdx === 0}
                    aria-label="Previous page"
                    className="pf-chip flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>

                  <div
                    className="printflow-scroll pf-control flex max-w-[65vw] items-center gap-1 overflow-x-auto rounded-lg border p-1 sm:max-w-[420px]"
                    role="tablist"
                    aria-label="Document pages"
                  >
                    {plan.contentPages.map((pg, idx) => {
                      const isSelected = idx === safeNormalPageIdx;
                      return (
                        <button
                          key={pg.pageNumber}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          onClick={() => setActiveNormalPageIdx(idx)}
                          className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium tabular-nums transition-colors duration-150 ${
                            isSelected
                              ? 'bg-[#FF6D29] text-[#161316]'
                              : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                          }`}
                        >
                          Page {pg.pageNumber}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setActiveNormalPageIdx((prev) => Math.min(normalPageCount - 1, prev + 1))
                    }
                    disabled={safeNormalPageIdx >= normalPageCount - 1}
                    aria-label="Next page"
                    className="pf-chip flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}

              {!isNormalMode && plan.sheets.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveSheetIdx((prev) => Math.max(0, prev - 1))}
                    disabled={safeSheetIdx === 0}
                    aria-label="Previous sheet"
                    className="pf-chip flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>

                  <div
                    className="printflow-scroll pf-control flex max-w-[65vw] items-center gap-1 overflow-x-auto rounded-lg border p-1 sm:max-w-[420px]"
                    role="tablist"
                    aria-label="A4 Sheets"
                  >
                    {plan.sheets.map((sheet, idx) => {
                      const isSelected = idx === safeSheetIdx;
                      return (
                        <button
                          key={sheet.sheetNumber}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          onClick={() => setActiveSheetIdx(idx)}
                          className={`shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium tabular-nums transition-colors duration-150 ${
                            isSelected
                              ? 'bg-[#FF6D29] text-[#161316]'
                              : 'pf-text-secondary hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]'
                          }`}
                        >
                          Sheet {sheet.sheetNumber}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setActiveSheetIdx((prev) => Math.min(plan.sheets.length - 1, prev + 1))
                    }
                    disabled={safeSheetIdx >= plan.sheets.length - 1}
                    aria-label="Next sheet"
                    className="pf-chip flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {isNormalMode ? (
              currentNormalPage ? (
                <NormalPagePreview
                  page={currentNormalPage}
                  geometry={plan.geometry}
                  totalPages={normalPageCount}
                  onEditPage={handleEditNormalPage}
                />
              ) : (
                <div className="panel-surface flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
                  <FileText className="pf-text-muted h-8 w-8" aria-hidden="true" />
                  <p className="pf-text-primary mt-4 text-base font-medium">Your editor is empty</p>
                  <p className="pf-text-secondary mt-1.5 max-w-sm text-sm">
                    Paste or type your content above to preview your A4 pages.
                  </p>
                </div>
              )
            ) : currentSheet ? (
              <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-2 lg:gap-10">
                <A4SheetPreview
                  label="Front Side"
                  sublabel={`Sheet ${currentSheet.sheetNumber} · Print first`}
                  slots={currentSheet.front}
                  geometry={plan.geometry}
                  pageColumns={pageColumns}
                  highlightedPage={highlightedPage}
                  onHoverPage={setHighlightedPage}
                  onSelectSlot={handleSelectSlot}
                  onEditPage={handleEditSlot}
                />
                <A4SheetPreview
                  label="Back Side"
                  sublabel={`Sheet ${currentSheet.sheetNumber} · Flip on long edge`}
                  slots={currentSheet.back}
                  geometry={plan.geometry}
                  pageColumns={pageColumns}
                  highlightedPage={highlightedPage}
                  onHoverPage={setHighlightedPage}
                  onSelectSlot={handleSelectSlot}
                  onEditPage={handleEditSlot}
                />
              </div>
            ) : (
              <div className="panel-surface flex flex-col items-center justify-center rounded-2xl px-6 py-16 text-center">
                <FileText className="pf-text-muted h-8 w-8" aria-hidden="true" />
                <p className="pf-text-primary mt-4 text-base font-medium">Your editor is empty</p>
                <p className="pf-text-secondary mt-1.5 max-w-sm text-sm">
                  Paste or type your content above to preview the exact duplex A4 arrangement.
                </p>
              </div>
            )}
          </section>

          {/* Section 3: Editable Cut Reading Sequence (Micro Layout only) */}
          {!isNormalMode && currentSheet && (
            <CutSequenceSection
              sheet={currentSheet}
              pagesPerSheet={pagesPerSheet}
              sequenceTemplate={activeSequence}
              validation={plan.validation}
              slotByPageNumber={slotByPageNumber}
              highlightedPage={highlightedPage}
              onHoverPage={setHighlightedPage}
              onInspectPage={handleNavigateInspectedPage}
              onSaveSequence={handleSaveSequence}
            />
          )}

          {/* Bottom Actions — Single Download PDF & Download Word buttons + WhatsApp Share */}
          <section className="mt-10 flex flex-col items-center justify-center gap-4 text-center sm:mt-12">
            <div className="flex w-full max-w-lg flex-col items-stretch gap-3 sm:w-auto sm:max-w-none sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={() => {
                  setDownloadError(null);
                  setRenameModalFormat('pdf');
                }}
                disabled={!canDownload || isExportingPdf || isExportingDocx}
                className="inline-flex min-h-[48px] items-center justify-center gap-2.5 whitespace-nowrap rounded-xl bg-[#FF6D29] px-7 text-sm font-semibold text-[#161316] shadow-[0_14px_34px_-12px_rgba(255,109,41,0.65)] transition-all duration-150 hover:bg-[#FF8043] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
              >
                {isExportingPdf ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{isExportingPdf ? 'Generating PDF...' : 'Download PDF'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDownloadError(null);
                  setRenameModalFormat('docx');
                }}
                disabled={!canDownload || isExportingPdf || isExportingDocx}
                className="pf-secondary-btn inline-flex min-h-[48px] items-center justify-center gap-2.5 whitespace-nowrap rounded-xl border px-7 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isExportingDocx ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{isExportingDocx ? 'Generating Word...' : 'Download Word'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsShareModalOpen(true)}
                disabled={!canDownload || isExportingPdf || isExportingDocx}
                className="pf-chip inline-flex min-h-[48px] items-center justify-center gap-2.5 whitespace-nowrap rounded-xl border px-6 text-sm font-semibold hover:border-[#FF6D29]/55 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6D29] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--pf-bg)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <MessageCircle className="pf-accent-text h-4 w-4 shrink-0" aria-hidden="true" />
                <span>WhatsApp Share</span>
              </button>
            </div>

            {text.trim().length > 0 && !plan.validation.allChecksPassed && (
              <p role="alert" className="text-xs font-medium text-red-500">
                {plan.validation.warnings[0] ?? 'Fix the layout or page sequence warning before downloading.'}
              </p>
            )}

            <p className="pf-text-muted text-xs">
              {isNormalMode
                ? 'Standard A4 portrait pages · Print single-sided or double-sided normally.'
                : 'Print double-sided on A4 Landscape · Safe 5 mm printer margins · Cut along dashed lines.'}
            </p>

            {feedback && (
              <div
                role="status"
                aria-live="polite"
                className={`mt-1 inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium ${
                  feedback.kind === 'success'
                    ? 'pf-accent-surface pf-text-primary'
                    : 'border-red-500/40 bg-red-500/12 text-red-700 dark:text-red-200'
                }`}
              >
                {feedback.kind === 'success' ? (
                  <CheckCircle2 className="pf-accent-text h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-500" aria-hidden="true" />
                )}
                <span>{feedback.message}</span>
              </div>
            )}
          </section>
        </main>

        <footer className="pf-divider border-t pt-6 pb-[calc(1.75rem+env(safe-area-inset-bottom))]">
          <div className="pf-text-secondary mx-auto flex max-w-6xl flex-col items-center justify-center gap-1.5 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] text-center text-xs sm:px-6 lg:px-8">
            <p>© 2026 CJ PrintFlow. All Rights Reserved.</p>
            <p>
              Developed by <span className="font-medium text-[#FF6D29]">Eeswar_Charan</span>
            </p>
          </div>
        </footer>

        <PageInspectorModal
          slot={inspectedSlot}
          geometry={plan.geometry}
          pageColumns={pageColumns}
          sheetNumber={inspectedSheetNumber}
          totalPages={plan.validation.totalPaddedPages}
          onClose={() => setInspectedPageNumber(null)}
          onNavigatePage={handleNavigateInspectedPage}
          onEditPage={handleEditSlot}
        />

        <PageEditorModal
          isOpen={editingTarget !== null}
          pageNumber={editingTarget?.pageNumber ?? 1}
          subtitle={editingTarget?.subtitle ?? ''}
          initialCanonicalText={editingTarget?.initialCanonicalText ?? ''}
          initialImages={images}
          initialBoxes={boxes}
          baseFontSizePt={fontSizePt}
          onClose={() => setEditingPageNumber(null)}
          onSave={handleSavePageEdit}
        />

        <RenameDownloadModal
          format={renameModalFormat}
          defaultPdfName={preferredPdfName}
          defaultDocxName={preferredDocxName}
          isBusy={isExportingPdf || isExportingDocx}
          errorMessage={downloadError}
          onClose={() => {
            setDownloadError(null);
            setRenameModalFormat(null);
          }}
          onConfirm={handleConfirmDownload}
        />

        <WhatsAppShareModal
          isOpen={isShareModalOpen}
          defaultPdfName={preferredPdfName}
          onPdfFilenameChange={(name) =>
            setPreferredPdfName(name.replace(/\.pdf$/i, ''))
          }
          onClose={() => setIsShareModalOpen(false)}
          onBuildFile={buildExportFile}
        />
      </div>
    </div>
  );
}
