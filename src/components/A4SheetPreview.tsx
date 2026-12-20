import { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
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
}

/**
 * Pixel-accurate proportional A4 preview sheet (210 mm × 297 mm) supporting
 * both 4-up (2×2) and 6-up (2×3) grids and 1/2 flowing vertical columns.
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

  const rowsArray = Array.from({ length: geometry.rows }, (_, r) => r);
  const gridOrderText = rowsArray
    .map((r) => `${fmtSlotNum(slots[r * 2])} | ${fmtSlotNum(slots[r * 2 + 1])}`)
    .join('  ·  ');

  const padX = geometry.padXPt * scale;
  const padTop = geometry.padTopPt * scale;
  const padBottom = geometry.padBottomPt * scale;
  const cellW = geometry.cellWidthPt * scale;
  const cellH = geometry.cellHeightPt * scale;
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
          className="a4-sheet-shadow relative aspect-[210/297] overflow-hidden rounded-[6px] bg-[#FAF8F5] select-none"
          style={{ width: `${Math.round(zoom * 100)}%`, minWidth: '100%' }}
        >
        <div
          className={`relative grid h-full w-full grid-cols-2 ${
            geometry.rows === 3 ? 'grid-rows-3' : 'grid-rows-2'
          }`}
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
              <button
                key={`${slot.side}-${slot.position}`}
                type="button"
                onClick={() => onSelectSlot(slot)}
                onMouseEnter={() => onHoverPage(slot.pageNumber)}
                onMouseLeave={() => onHoverPage(null)}
                onFocus={() => onHoverPage(slot.pageNumber)}
                onBlur={() => onHoverPage(null)}
                aria-label={`Inspect ${slot.side} page ${slot.pageNumber}${slot.page.isBlank ? ' (blank)' : ''}`}
                className={`group relative overflow-hidden text-left transition-colors duration-150 focus:outline-none ${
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

                    {/* Exact positioned lines matching PDF coordinates */}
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
                                } ${span.underline ? 'underline decoration-[0.8px] underline-offset-[1.2px]' : ''}`}
                              >
                                {span.text}
                              </span>
                            );
                          })}
                        </span>
                      );
                    })}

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
                  <span
                    className={`pointer-events-none absolute top-1.5 right-1.5 rounded px-1.5 py-0.5 font-mono text-[9px] font-medium tabular-nums transition-opacity duration-150 ${
                      isActive
                        ? 'bg-[#161316]/88 text-white opacity-100'
                        : 'bg-[#161316]/72 text-white opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {slot.side === 'front'
                      ? `P${slot.pageNumber} · Back ${slot.physicalBackPageNumber}`
                      : `P${slot.pageNumber} · Behind ${slot.physicalBackPageNumber}`}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Vertical center dashed cut line + edge crop ticks */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 border-l border-dashed border-[#B7AFA9]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-1/2 h-2 -translate-x-1/2 border-l border-[#7D736D]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1/2 h-2 -translate-x-1/2 border-l border-[#7D736D]"
        />

        {/* Horizontal dashed cut lines for every row divider (1 line for 2×2, 2 lines for 2×3) */}
        {Array.from({ length: geometry.rows - 1 }, (_, i) => {
          const topPct = ((i + 1) / geometry.rows) * 100;
          return (
            <div key={i}>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 -translate-y-1/2 border-t border-dashed border-[#B7AFA9]"
                style={{ top: `${topPct}%` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-0 w-2 -translate-y-1/2 border-t border-[#7D736D]"
                style={{ top: `${topPct}%` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute right-0 w-2 -translate-y-1/2 border-t border-[#7D736D]"
                style={{ top: `${topPct}%` }}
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
            ? rowsArray
                .map((r) => `${fmtSlotNum(slots[r * 2])} | ${fmtSlotNum(slots[r * 2 + 1])}`)
                .join(' · ')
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
