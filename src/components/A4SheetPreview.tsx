import { useEffect, useRef, useState } from 'react';
import { Pencil, ZoomIn, ZoomOut } from 'lucide-react';
import { RichPageLines } from './RichPageLines';
import type { ImposedSlot, PageColumns, PageGeometry } from '../lib/types';

const ZOOM_STEPS = [1, 1.4, 1.8] as const;

interface A4SheetPreviewProps {
  label: string;
  sublabel: string;
  slots: ImposedSlot[];
  geometry: PageGeometry;
  pageColumns: PageColumns;
  highlightedPage: number | null;
  onHoverPage: (pageNumber: number | null) => void;
  onSelectSlot: (slot: ImposedSlot) => void;
  onEditPage?: (slot: ImposedSlot) => void;
}

/**
 * Pixel-accurate proportional A4 preview sheet supporting A4 Landscape 4-up (2×2)
 * and 6-up (3×2) grids inside safe 5 mm printer margins and 1/2 flowing columns.
 */
export function A4SheetPreview({
  label,
  sublabel,
  slots,
  geometry,
  pageColumns,
  highlightedPage,
  onHoverPage,
  onSelectSlot,
  onEditPage,
}: A4SheetPreviewProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number>(0.68);
  const [zoomIdx, setZoomIdx] = useState<number>(0);

  const zoom = ZOOM_STEPS[zoomIdx];

  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;

    const updateScale = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) {
        setScale(width / geometry.sheetWidthPt);
      }
    };

    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, [geometry.sheetWidthPt, zoom]);

  const fmtSlotNum = (slot: ImposedSlot | undefined) =>
    !slot || slot.page.isUnusedGridSlot ? '–' : String(slot.pageNumber);

  const cols = geometry.cols;
  const rows = geometry.rows;
  const isLandscape = geometry.orientation === 'landscape' || geometry.sheetWidthPt > geometry.sheetHeightPt;
  const rowsArray = Array.from({ length: rows }, (_, r) => r);
  const colsArray = Array.from({ length: cols }, (_, c) => c);
  const formatRowOrder = (r: number) =>
    colsArray.map((c) => fmtSlotNum(slots[r * cols + c])).join(' | ');
  const gridOrderText = rowsArray.map((r) => formatRowOrder(r)).join('  ·  ');

  const padX = geometry.padXPt * scale;
  const padTop = geometry.padTopPt * scale;
  const padBottom = geometry.padBottomPt * scale;
  const cellW = geometry.cellWidthPt * scale;
  const cellH = geometry.cellHeightPt * scale;
  const gridWidthPt = geometry.cols * geometry.cellWidthPt;
  const gridHeightPt = geometry.rows * geometry.cellHeightPt;
  const offsetXPt = Math.max(0, (geometry.sheetWidthPt - gridWidthPt) / 2);
  const offsetYPt = Math.max(0, (geometry.sheetHeightPt - gridHeightPt) / 2);
  const offsetXPx = offsetXPt * scale;
  const offsetYPx = offsetYPt * scale;
  const gridWidthPx = gridWidthPt * scale;
  const gridHeightPx = gridHeightPt * scale;
  const footerRuleBottom = geometry.footerRuleBottomPt * scale;
  const footerTextBottom = geometry.footerTextBottomPt * scale;
  const footerFontSize = geometry.footerFontSizePt * scale;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* Clean unboxed sheet caption with safe mobile zoom controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h3 className="pf-text-primary text-base font-semibold tracking-tight">{label}</h3>
          <span className="pf-text-secondary text-xs">{sublabel}</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="pf-text-secondary hidden font-mono text-xs tabular-nums sm:inline">
            {gridOrderText}
          </span>
          <div className="pf-control inline-flex items-center gap-0.5 rounded-lg border p-0.5">
            <button
              type="button"
              onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
              disabled={zoomIdx === 0}
              aria-label={`Zoom out ${label}`}
              className="pf-text-secondary flex h-6 w-6 touch-manipulation items-center justify-center rounded transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-35"
            >
              <ZoomOut className="h-3 w-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setZoomIdx(0)}
              title="Reset zoom"
              className="pf-text-primary min-w-[36px] px-0.5 text-center font-mono text-[10px] tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
              disabled={zoomIdx === ZOOM_STEPS.length - 1}
              aria-label={`Zoom in ${label}`}
              className="pf-text-secondary flex h-6 w-6 touch-manipulation items-center justify-center rounded transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-35"
            >
              <ZoomIn className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Exact A4 aspect ratio sheet canvas inside overflow-safe zoom wrapper */}
      <div className="printflow-scroll w-full overflow-x-auto pb-1.5">
        <div
          ref={sheetRef}
          className={`a4-sheet-shadow relative overflow-hidden rounded-[6px] bg-[#FAF8F5] ${
            isLandscape ? 'aspect-[297/210]' : 'aspect-[210/297]'
          }`}
          style={{ width: `${Math.round(zoom * 100)}%`, minWidth: '100%' }}
        >
        <div
          className="absolute grid"
          style={{
            left: `${offsetXPx}px`,
            top: `${offsetYPx}px`,
            width: `${gridWidthPx}px`,
            height: `${gridHeightPx}px`,
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
          }}
        >
          {slots.map((slot) => {
            const isActive =
              highlightedPage !== null &&
              (highlightedPage === slot.pageNumber ||
                highlightedPage === slot.physicalBackPageNumber);
            const isExactTarget = highlightedPage === slot.pageNumber;
            const isPartnerTarget =
              highlightedPage !== null && highlightedPage === slot.physicalBackPageNumber;
            const hasRightCol =
              pageColumns === 2 && slot.page.lines.some((line) => line.columnIndex === 1);

            return (
              <div
                key={`${slot.side}-${slot.position}`}
                role="button"
                tabIndex={0}
                onClick={() => {
                  // Allow highlighting & copying text directly from preview without triggering modal
                  if (window.getSelection()?.toString().trim()) return;
                  onSelectSlot(slot);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectSlot(slot);
                  }
                }}
                onMouseEnter={() => onHoverPage(slot.pageNumber)}
                onMouseLeave={() => onHoverPage(null)}
                onFocus={() => onHoverPage(slot.pageNumber)}
                onBlur={() => onHoverPage(null)}
                aria-label={`Inspect ${slot.side} page ${slot.pageNumber}${slot.page.isBlank ? ' (blank)' : ''}`}
                className={`group relative cursor-pointer overflow-hidden text-left transition-colors duration-150 focus:outline-none ${
                  isExactTarget
                    ? 'bg-[#FF6D29]/[0.11] ring-2 ring-inset ring-[#FF6D29]'
                    : isPartnerTarget
                      ? 'bg-[#453027]/[0.09] ring-1 ring-inset ring-[#FF6D29]/65'
                      : 'hover:bg-[#453027]/[0.04]'
                }`}
              >
                {!slot.page.isBlank ? (
                  <div className="pointer-events-none absolute inset-0">
                    {/* Subtle vertical column divider when Two Columns is active */}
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

                    {/* Exact positioned lines, boxes, tables, and images matching PDF coordinates */}
                    <RichPageLines
                      lines={slot.page.lines}
                      scale={scale}
                      padTopPx={padTop}
                      pointerEventsAutoText={true}
                      underlineThicknessPx={0.8}
                      underlineOffsetPx={1.2}
                    />

                    {/* Footer rule */}
                    <span
                      className="absolute bg-[#D7D0CB]"
                      style={{
                        left: `${padX}px`,
                        width: `${Math.max(0, cellW - padX * 2)}px`,
                        bottom: `${footerRuleBottom}px`,
                        height: '1px',
                      }}
                    />

                    {/* Centered page number */}
                    <span
                      className="a4-cell-text tabular-nums absolute left-0 right-0 text-center text-[#6F6661]"
                      style={{
                        bottom: `${footerTextBottom}px`,
                        fontSize: `${Math.max(5.5, footerFontSize)}px`,
                        lineHeight: 1,
                      }}
                    >
                      {slot.pageNumber}
                    </span>
                  </div>
                ) : (
                  <div className="pointer-events-none relative flex h-full w-full flex-col items-center justify-center gap-1 text-[#9E9590]">
                    {!slot.page.isUnusedGridSlot ? (
                      <>
                        <span
                          className="font-mono tabular-nums"
                          style={{ fontSize: `${Math.max(9, cellH * 0.048)}px` }}
                        >
                          {slot.pageNumber}
                        </span>
                        <span style={{ fontSize: `${Math.max(7, cellH * 0.036)}px` }}>
                          Blank page
                        </span>
                      </>
                    ) : (
                      <span style={{ fontSize: `${Math.max(7, cellH * 0.036)}px` }}>
                        Unused
                      </span>
                    )}
                  </div>
                )}

                {!slot.page.isUnusedGridSlot && (
                  <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1">
                    <span
                      className={`pointer-events-none hidden rounded px-1.5 py-0.5 font-mono text-[9px] font-medium tabular-nums transition-opacity duration-150 sm:inline ${
                        isActive
                          ? 'bg-[#161316]/88 text-white opacity-100'
                          : 'bg-[#161316]/72 text-white opacity-0 group-hover:opacity-100'
                      }`}
                    >
                      {slot.side === 'front'
                        ? `P${slot.pageNumber} · Back ${slot.physicalBackPageNumber}`
                        : `P${slot.pageNumber} · Behind ${slot.physicalBackPageNumber}`}
                    </span>
                    {onEditPage && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditPage(slot);
                        }}
                        title={`Edit Page ${slot.pageNumber}`}
                        aria-label={`Edit Page ${slot.pageNumber}`}
                        className="flex h-6 w-6 items-center justify-center rounded-md bg-[#161316]/85 text-[#FF6D29] shadow-sm transition-all hover:bg-[#FF6D29] hover:text-[#161316] focus:opacity-100 sm:opacity-85 sm:group-hover:opacity-100"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Vertical dashed cut lines + edge crop ticks for every column divider */}
        {Array.from({ length: cols - 1 }, (_, i) => {
          const leftPx = offsetXPx + (i + 1) * cellW;
          const tickPx = Math.min(8, Math.max(4, offsetYPx * 0.7 || 8));
          return (
            <div key={`v-${i}`}>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -translate-x-1/2 border-l border-dashed border-[#B7AFA9]"
                style={{ left: `${leftPx}px`, top: `${offsetYPx}px`, height: `${gridHeightPx}px` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -translate-x-1/2 border-l border-[#7D736D]"
                style={{ left: `${leftPx}px`, top: `${Math.max(0, offsetYPx - tickPx)}px`, height: `${tickPx}px` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -translate-x-1/2 border-l border-[#7D736D]"
                style={{ left: `${leftPx}px`, top: `${offsetYPx + gridHeightPx}px`, height: `${tickPx}px` }}
              />
            </div>
          );
        })}

        {/* Horizontal dashed cut lines + edge crop ticks for every row divider */}
        {Array.from({ length: rows - 1 }, (_, i) => {
          const topPx = offsetYPx + (i + 1) * cellH;
          const tickPx = Math.min(8, Math.max(4, offsetXPx * 0.7 || 8));
          return (
            <div key={`h-${i}`}>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -translate-y-1/2 border-t border-dashed border-[#B7AFA9]"
                style={{ top: `${topPx}px`, left: `${offsetXPx}px`, width: `${gridWidthPx}px` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -translate-y-1/2 border-t border-[#7D736D]"
                style={{ top: `${topPx}px`, left: `${Math.max(0, offsetXPx - tickPx)}px`, width: `${tickPx}px` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -translate-y-1/2 border-t border-[#7D736D]"
                style={{ top: `${topPx}px`, left: `${offsetXPx + gridWidthPx}px`, width: `${tickPx}px` }}
              />
            </div>
          );
        })}
        </div>
      </div>

      {/* Physical flip guide line below sheet */}
      <div className="pf-text-secondary flex items-center justify-between gap-2 px-0.5 text-xs">
        <span className="truncate">
          {label === 'Front Side'
            ? rowsArray.map((r) => formatRowOrder(r)).join(' · ')
            : slots
                .map((s) =>
                  s.page.isUnusedGridSlot ? 'Unused' : `Behind ${s.physicalBackPageNumber}`
                )
                .join(' · ')}
        </span>
        <span className="pf-text-muted hidden shrink-0 sm:inline">Click a page to inspect</span>
      </div>
    </div>
  );
}
