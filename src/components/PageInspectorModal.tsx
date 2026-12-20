import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Repeat2, X } from 'lucide-react';
import type { ImposedSlot, PageColumns, PageGeometry } from '../lib/types';

interface PageInspectorModalProps {
  slot: ImposedSlot | null;
  geometry: PageGeometry;
  pageColumns: PageColumns;
  sheetNumber: number;
  totalPages: number;
  onClose: () => void;
  onNavigatePage: (pageNumber: number) => void;
}

export function PageInspectorModal({
  slot,
  geometry,
  pageColumns,
  sheetNumber,
  totalPages,
  onClose,
  onNavigatePage,
}: PageInspectorModalProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number>(1.3);

  useEffect(() => {
    if (!slot) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft' && slot.pageNumber > 1) {
        onNavigatePage(slot.pageNumber - 1);
      }
      if (event.key === 'ArrowRight' && slot.pageNumber < totalPages) {
        onNavigatePage(slot.pageNumber + 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [slot, totalPages, onClose, onNavigatePage]);

  useEffect(() => {
    if (!slot) return;
    const el = cardRef.current;
    if (!el) return;

    const updateScale = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) {
        setScale(width / geometry.cellWidthPt);
      }
    };

    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, [slot, geometry.cellWidthPt]);

  if (!slot) return null;

  const padX = geometry.padXPt * scale;
  const padTop = geometry.padTopPt * scale;
  const padBottom = geometry.padBottomPt * scale;
  const footerRuleBottom = geometry.footerRuleBottomPt * scale;
  const footerTextBottom = geometry.footerTextBottomPt * scale;
  const footerFontSize = geometry.footerFontSizePt * scale;
  const hasRightCol =
    pageColumns === 2 && slot.page.lines.some((line) => line.columnIndex === 1);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Page ${slot.pageNumber} inspection view`}
      className="pf-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="panel-surface flex max-h-[94vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pf-divider flex items-center justify-between gap-4 border-b px-5 py-3.5">
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h2 className="pf-text-primary text-base font-semibold tabular-nums">
              Page {slot.pageNumber}
            </h2>
            <span className="pf-text-secondary truncate text-xs">
              {slot.side === 'front' ? 'Front Side' : 'Back Side'} · {slot.position} · Sheet{' '}
              {sheetNumber}
              {pageColumns === 2 ? ' · 2 Columns' : ''}
              {slot.page.isBlank ? ' · Blank' : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close page preview"
            className="pf-text-secondary flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="printflow-scroll pf-modal-stage flex flex-1 items-start justify-center overflow-auto p-5 sm:p-6">
          <div
            ref={cardRef}
            className="a4-sheet-shadow relative w-full max-w-[390px] overflow-hidden rounded-[6px] bg-[#FAF8F5]"
            style={{ aspectRatio: `${geometry.cellWidthPt} / ${geometry.cellHeightPt}` }}
          >
            {!slot.page.isBlank ? (
              <div className="relative h-full w-full">
                {hasRightCol && (
                  <span
                    aria-hidden="true"
                    className="absolute left-1/2 -translate-x-1/2 bg-[#E3DDDA]"
                    style={{
                      top: `${Math.max(0, padTop - 2 * scale)}px`,
                      bottom: `${Math.max(0, padBottom - 4 * scale)}px`,
                      width: '1px',
                    }}
                  />
                )}

                {slot.page.lines.map((line, idx) => {
                  const leftPx = line.xFromLeftPt * scale;
                  const topPx = padTop + line.yFromTopPt * scale;
                  const colWidthPx = line.columnWidthPt * scale;
                  const fontSizePx = line.fontSizePt * scale;
                  const lineHeightPx = line.lineHeightPt * scale;

                  if (line.kind === 'divider') {
                    return (
                      <span
                        key={idx}
                        className="a4-cell-text absolute text-center text-[#756C67]"
                        style={{
                          left: `${leftPx}px`,
                          width: `${colWidthPx}px`,
                          top: `${topPx}px`,
                          fontSize: `${fontSizePx}px`,
                          lineHeight: `${lineHeightPx}px`,
                        }}
                      >
                        {line.text}
                      </span>
                    );
                  }

                  return (
                    <span
                      key={idx}
                      className="a4-cell-text absolute whitespace-pre text-[#1F1A17]"
                      style={{
                        left: `${leftPx}px`,
                        top: `${topPx}px`,
                        fontSize: `${fontSizePx}px`,
                        lineHeight: `${lineHeightPx}px`,
                      }}
                    >
                      {line.runs.map((span, sIdx) => {
                        const spanSizePt =
                          span.fontSizePt ?? line.baseFontSizePt ?? line.fontSizePt;
                        return (
                          <span
                            key={sIdx}
                            style={{
                              fontSize: `${spanSizePt * scale}px`,
                              lineHeight: 1,
                            }}
                            className={`${span.bold ? 'font-bold text-[#14100E]' : 'font-normal'} ${
                              span.italic ? 'italic' : ''
                            } ${span.underline ? 'underline decoration-[0.9px] underline-offset-[1.5px]' : ''}`}
                          >
                            {span.text}
                          </span>
                        );
                      })}
                    </span>
                  );
                })}

                <span
                  className="absolute bg-[#D7D0CB]"
                  style={{
                    left: `${padX}px`,
                    right: `${padX}px`,
                    bottom: `${footerRuleBottom}px`,
                    height: '1px',
                  }}
                />
                <span
                  className="a4-cell-text tabular-nums absolute left-0 right-0 text-center text-[#6F6661]"
                  style={{
                    bottom: `${footerTextBottom}px`,
                    fontSize: `${footerFontSize}px`,
                    lineHeight: 1,
                  }}
                >
                  {slot.pageNumber}
                </span>
              </div>
            ) : (
              <div className="relative flex h-full w-full flex-col items-center justify-center gap-2 text-[#8C837E]">
                <span className="font-mono text-2xl tabular-nums">{slot.pageNumber}</span>
                <span className="text-sm font-medium">Blank page</span>
                <span className="max-w-[220px] text-center text-xs text-[#9E9590]">
                  Added automatically to complete the final duplex sheet.
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="pf-divider flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigatePage(slot.pageNumber - 1)}
              disabled={slot.pageNumber <= 1}
              className="pf-chip inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </button>
            <button
              type="button"
              onClick={() => onNavigatePage(slot.pageNumber + 1)}
              disabled={slot.pageNumber >= totalPages}
              className="pf-chip inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => onNavigatePage(slot.physicalBackPageNumber)}
            className="pf-accent-surface pf-accent-text inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors hover:bg-[#FF6D29]/20"
          >
            <Repeat2 className="h-3.5 w-3.5" />
            Flip to Page {slot.physicalBackPageNumber}
          </button>
        </div>
      </div>
    </div>
  );
}
