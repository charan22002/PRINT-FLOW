import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  GripVertical,
  Pencil,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  deriveCardPairsFromSequence,
  getDefaultSequence,
  validateSequenceTemplate,
} from '../lib/imposition';
import type { DuplexSheet, ImposedSlot, PagesPerSheet, ValidationReport } from '../lib/types';

interface DraftItem {
  id: string;
  raw: string;
}

interface CutSequenceSectionProps {
  sheet: DuplexSheet;
  pagesPerSheet: PagesPerSheet;
  sequenceTemplate: number[];
  validation: ValidationReport;
  slotByPageNumber: Map<number, ImposedSlot>;
  highlightedPage: number | null;
  onHoverPage: (pageNumber: number | null) => void;
  onInspectPage: (pageNumber: number) => void;
  onSaveSequence: (newSequence: number[]) => void;
}

function makeDraftItems(seq: readonly number[], seedRef: React.MutableRefObject<number>): DraftItem[] {
  return seq.map((num) => ({
    id: `seq-${++seedRef.current}`,
    raw: String(num),
  }));
}

function previewGridsFromDraft(validSeq: number[], pagesPerSheet: PagesPerSheet) {
  const pairs = deriveCardPairsFromSequence(validSeq);
  const rows = pagesPerSheet === 6 ? 3 : 2;
  const frontNums: string[] = [];
  const backNums: string[] = [];

  for (let r = 0; r < rows; r++) {
    const left = pairs[r * 2];
    const right = pairs[r * 2 + 1];
    frontNums.push(left ? String(left.front) : '–', right ? String(right.front) : '–');
    backNums.push(left ? String(left.back) : '–', right ? String(right.back) : '–');
  }

  return { pairs, front: frontNums.join(', '), back: backNums.join(', ') };
}

export function CutSequenceSection({
  sheet,
  pagesPerSheet,
  sequenceTemplate,
  validation,
  slotByPageNumber,
  highlightedPage,
  onHoverPage,
  onInspectPage,
  onSaveSequence,
}: CutSequenceSectionProps) {
  const idSeedRef = useRef(0);
  const [isEditing, setIsEditing] = useState(false);
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const defaultSeq = useMemo(() => getDefaultSequence(pagesPerSheet), [pagesPerSheet]);

  useEffect(() => {
    setIsEditing(false);
    setDragIndex(null);
    setDragOverIndex(null);
  }, [pagesPerSheet]);

  const openEditor = () => {
    setDraftItems(makeDraftItems(sequenceTemplate, idSeedRef));
    setDragIndex(null);
    setDragOverIndex(null);
    setIsEditing(true);
  };

  const handleCancel = () => {
    setIsEditing(false);
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const draftAnalysis = useMemo(() => {
    if (!isEditing) return null;

    const parsedNumbers: number[] = [];
    let hasBlankOrNonInt = false;

    for (const item of draftItems) {
      const trimmed = item.raw.trim();
      if (!/^\d+$/.test(trimmed)) {
        hasBlankOrNonInt = true;
        parsedNumbers.push(NaN);
      } else {
        parsedNumbers.push(Number.parseInt(trimmed, 10));
      }
    }

    const baseCheck = validateSequenceTemplate(parsedNumbers);
    const errors = [...baseCheck.errors];
    if (hasBlankOrNonInt && !errors.some((e) => e.includes('whole number'))) {
      errors.unshift('Enter a valid whole number starting from 1 in every position.');
    }

    const isValid = !hasBlankOrNonInt && baseCheck.isValid;
    const preview = isValid ? previewGridsFromDraft(parsedNumbers, pagesPerSheet) : null;

    return {
      isValid,
      errors,
      parsedNumbers,
      preview,
      duplicateSet: new Set(baseCheck.duplicates),
    };
  }, [draftItems, isEditing, pagesPerSheet]);

  const handleUpdateItemRaw = (id: string, value: string) => {
    if (value !== '' && !/^\d+$/.test(value)) return;
    setDraftItems((prev) => prev.map((item) => (item.id === id ? { ...item, raw: value } : item)));
  };

  const handleAddPosition = () => {
    setDraftItems((prev) => {
      const existing = new Set(
        prev
          .map((item) => Number.parseInt(item.raw, 10))
          .filter((n) => Number.isInteger(n) && n >= 1)
      );
      let nextNum = 1;
      while (existing.has(nextNum)) {
        nextNum += 1;
      }
      return [...prev, { id: `seq-${++idSeedRef.current}`, raw: String(nextNum) }];
    });
  };

  const handleRemovePosition = (id: string) => {
    setDraftItems((prev) => {
      if (prev.length <= 2) return prev;
      return prev.filter((item) => item.id !== id);
    });
  };

  const handleResetDefault = () => {
    setDraftItems(makeDraftItems(defaultSeq, idSeedRef));
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const handleDropOnIndex = (targetIdx: number) => {
    if (dragIndex === null || dragIndex === targetIdx) {
      setDragIndex(null);
      setDragOverIndex(null);
      return;
    }

    setDraftItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(dragIndex, 1);
      if (!moved) return prev;
      copy.splice(targetIdx, 0, moved);
      return copy;
    });

    setDragIndex(null);
    setDragOverIndex(null);
  };

  const handleSave = () => {
    if (!draftAnalysis?.isValid) return;
    onSaveSequence(draftAnalysis.parsedNumbers);
    setIsEditing(false);
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const activePairs = sheet.physicalCardPairs.filter((pair) => !pair.isUnused);
  const isCustomSequence =
    sequenceTemplate.length !== defaultSeq.length ||
    sequenceTemplate.some((n, idx) => n !== defaultSeq[idx]);

  return (
    <section id="sequence" className="mt-12 scroll-mt-24">
      <div className="panel-surface rounded-2xl px-4 py-5 sm:px-7 sm:py-6">
        {/* Header Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="pf-text-primary text-base font-semibold">
              {isEditing
                ? 'Edit Cut Reading Sequence'
                : `Cut Reading Sequence · Sheet ${sheet.sheetNumber}`}
            </h2>
            <span className="pf-text-muted text-xs">
              {isEditing
                ? 'Repeating pattern starting from page 1'
                : `Repeats every ${sequenceTemplate.length} logical pages${isCustomSequence ? ' · Custom' : ''}`}
            </span>
          </div>

          {!isEditing ? (
            <button
              type="button"
              onClick={openEditor}
              className="pf-chip inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium hover:border-[#FF6D29]/60"
            >
              <Pencil className="pf-accent-text h-3.5 w-3.5" aria-hidden="true" />
              Edit
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleResetDefault}
                className="pf-chip inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Default
              </button>
              <button
                type="button"
                onClick={handleCancel}
                className="pf-chip inline-flex min-h-[34px] items-center whitespace-nowrap rounded-lg border px-3 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={!draftAnalysis?.isValid}
                className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#FF6D29] px-3.5 text-xs font-semibold text-[#161316] transition-colors hover:bg-[#FF8043] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Save
              </button>
            </div>
          )}
        </div>

        {/* View Mode: Interactive Read-Only Sequence */}
        {!isEditing && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 sm:gap-2">
            {sheet.cutSequence.map((pageNum, idx) => {
              const slot = slotByPageNumber.get(pageNum);
              const isBlank = slot?.page.isBlank ?? false;
              const isHighlighted = highlightedPage === pageNum;
              const isPartnerHighlighted =
                highlightedPage !== null && slot?.physicalBackPageNumber === highlightedPage;

              return (
                <div key={`${sheet.sheetNumber}-${pageNum}`} className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onMouseEnter={() => onHoverPage(pageNum)}
                    onMouseLeave={() => onHoverPage(null)}
                    onFocus={() => onHoverPage(pageNum)}
                    onBlur={() => onHoverPage(null)}
                    onClick={() => onInspectPage(pageNum)}
                    className={`inline-flex min-h-[38px] min-w-[44px] items-center justify-center rounded-lg border px-2.5 font-mono text-sm font-medium tabular-nums transition-all duration-150 ${
                      isHighlighted
                        ? 'border-[#FF6D29] bg-[#FF6D29] text-[#161316]'
                        : isPartnerHighlighted
                          ? 'pf-accent-surface pf-text-primary border-[#FF6D29]/70'
                          : isBlank
                            ? 'pf-control pf-text-muted border opacity-75 hover:border-[#FF6D29]/50 hover:text-[var(--pf-text)]'
                            : 'pf-control pf-text-primary border hover:border-[#FF6D29]/60'
                    }`}
                    title={
                      isBlank ? `Page ${pageNum} (blank padding)` : `Inspect page ${pageNum}`
                    }
                  >
                    {pageNum}
                  </button>
                  {idx < sheet.cutSequence.length - 1 && (
                    <ArrowRight className="pf-text-muted h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Edit Mode: Drag-and-drop, numeric edit, add/remove positions */}
        {isEditing && draftAnalysis && (
          <div className="mt-4">
            <p className="pf-text-secondary mb-3 text-xs">
              Drag handles to reorder, type new page numbers, or add and remove positions.
              Consecutive pairs form each physical card front and back.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              {draftItems.map((item, idx) => {
                const parsed = Number.parseInt(item.raw, 10);
                const isInvalidNum =
                  item.raw.trim() === '' ||
                  !Number.isInteger(parsed) ||
                  parsed < 1 ||
                  parsed > draftItems.length ||
                  draftAnalysis.duplicateSet.has(parsed);
                const isDragging = dragIndex === idx;
                const isDragOver = dragOverIndex === idx && dragIndex !== idx;

                return (
                  <div key={item.id} className="flex items-center gap-1.5">
                    <div
                      draggable
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOverIndex !== idx) setDragOverIndex(idx);
                      }}
                      onDragLeave={() => {
                        if (dragOverIndex === idx) setDragOverIndex(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOnIndex(idx);
                      }}
                      onDragEnd={() => {
                        setDragIndex(null);
                        setDragOverIndex(null);
                      }}
                      className={`group flex items-center rounded-lg border px-1.5 py-1 transition-all duration-150 ${
                        isDragging
                          ? 'pf-accent-surface opacity-50'
                          : isDragOver
                            ? 'pf-accent-surface ring-1 ring-[#FF6D29]'
                            : isInvalidNum
                              ? 'border-red-500/60 bg-red-500/12'
                              : 'pf-control hover:border-[#FF6D29]/50'
                      }`}
                    >
                      <span
                        className="pf-text-muted flex cursor-grab items-center pr-1 active:cursor-grabbing"
                        title="Drag to reorder"
                        aria-hidden="true"
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </span>

                      <input
                        type="text"
                        inputMode="numeric"
                        value={item.raw}
                        onChange={(e) => handleUpdateItemRaw(item.id, e.target.value)}
                        aria-label={`Sequence position ${idx + 1}`}
                        className="pf-text-primary w-9 bg-transparent text-center font-mono text-sm font-medium tabular-nums focus:outline-none"
                      />

                      {draftItems.length > 2 && (
                        <button
                          type="button"
                          onClick={() => handleRemovePosition(item.id)}
                          aria-label={`Remove position ${idx + 1}`}
                          title="Remove position"
                          className="pf-text-muted ml-0.5 flex h-5 w-5 items-center justify-center rounded transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    {idx < draftItems.length - 1 && (
                      <ArrowRight
                        className="pf-text-muted h-3 w-3 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={handleAddPosition}
                className="pf-chip inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-dashed px-3 text-xs font-medium hover:border-[#FF6D29]/70"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add
              </button>
            </div>

            {/* Live draft calculation or error feedback */}
            {draftAnalysis.isValid && draftAnalysis.preview ? (
              <div className="pf-accent-surface mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border px-3.5 py-2.5 text-xs">
                <span className="pf-text-primary inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="pf-accent-text h-3.5 w-3.5" aria-hidden="true" />
                  Valid sequence
                </span>
                <span className="pf-text-secondary">
                  Card pairs:{' '}
                  <span className="pf-text-primary font-mono tabular-nums">
                    {draftAnalysis.preview.pairs.map((p) => `${p.front}/${p.back}`).join(' · ')}
                  </span>
                </span>
                <span className="pf-text-secondary">
                  Front:{' '}
                  <span className="pf-text-primary font-mono tabular-nums">
                    {draftAnalysis.preview.front}
                  </span>
                </span>
                <span className="pf-text-secondary">
                  Back:{' '}
                  <span className="pf-text-primary font-mono tabular-nums">
                    {draftAnalysis.preview.back}
                  </span>
                </span>
              </div>
            ) : (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/12 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" aria-hidden="true" />
                <div>
                  <span className="font-medium">Invalid sequence. </span>
                  <span>{draftAnalysis.errors.join(' ')}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Divider */}
        <div className="pf-divider my-5 border-t" />

        {/* Live Validation Summary & Calculated Physical Card Backs */}
        <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex items-start gap-2.5">
            {validation.everyPageAppearsOnce ? (
              <CheckCircle2
                className="pf-accent-text mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-500"
                aria-hidden="true"
              />
            )}
            <div>
              <div className="pf-text-primary font-medium">Unique page coverage</div>
              <div className="pf-text-secondary mt-0.5 tabular-nums">
                Pages 1–{validation.totalPaddedPages} placed once ({validation.blankPageCount} blank)
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5">
            {validation.allWordsPreserved ? (
              <CheckCircle2
                className="pf-accent-text mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-500"
                aria-hidden="true"
              />
            )}
            <div>
              <div className="pf-text-primary font-medium">No dropped content</div>
              <div className="pf-text-secondary mt-0.5 tabular-nums">
                {validation.outputWordCount.toLocaleString()} of{' '}
                {validation.inputWordCount.toLocaleString()} words kept intact
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 sm:col-span-2 lg:col-span-1">
            {validation.duplexOrientationValid && validation.cutSequenceValid ? (
              <CheckCircle2
                className="pf-accent-text mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-red-500"
                aria-hidden="true"
              />
            )}
            <div>
              <div className="pf-text-primary font-medium">Card pairing (front / back)</div>
              <div className="pf-text-secondary mt-0.5 font-mono tabular-nums">
                {activePairs.map((pair) => `${pair.front}/${pair.back}`).join(' · ')}
              </div>
            </div>
          </div>
        </div>

        {validation.warnings.length > 0 && (
          <div className="pf-accent-surface pf-text-primary mt-4 rounded-lg border px-3.5 py-2.5 text-xs">
            {validation.warnings.join(' ')}
          </div>
        )}
      </div>
    </section>
  );
}
