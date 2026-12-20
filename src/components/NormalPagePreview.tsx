import { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import type { LogicalPage, PageGeometry } from '../lib/types';

interface NormalPagePreviewProps {
  page: LogicalPage;
  geometry: PageGeometry;
  totalPages: number;
}

const ZOOM_STEPS = [1, 1.35, 1.75] as const;

/**
 * Pixel-accurate proportional A4 preview for Normal Document Mode
 * (1 logical page per A4 sheet, standard margins, responsive resize + safe zoom).
 */
export function NormalPagePreview({ page, geometry, totalPages }: NormalPagePreviewProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number>(0.9);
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

  const padX = geometry.padXPt * scale;
  const padTop = geometry.padTopPt * scale;
  const sheetW = geometry.sheetWidthPt * scale;
  const footerRuleBottom = geometry.footerRuleBottomPt * scale;
  const footerTextBottom = geometry.footerTextBottomPt * scale;
  const footerFontSize = geometry.footerFontSizePt * scale;

  return (
    <div className="mx-auto flex w-full max-w-[660px] flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h3 className="pf-text-primary text-base font-semibold tracking-tight">
            Page {page.pageNumber}
          </h3>
          <span className="pf-text-secondary text-xs">
            A4 Portrait · {page.pageNumber} / {totalPages}
          </span>
        </div>

        {/* Compact mobile-friendly zoom control */}
        <div className="pf-control inline-flex items-center gap-0.5 rounded-lg border p-0.5">
          <button
            type="button"
            onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
            disabled={zoomIdx === 0}
            aria-label="Zoom out preview"
            className="pf-text-secondary flex h-7 w-7 touch-manipulation items-center justify-center rounded-md transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-35"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setZoomIdx(0)}
            title="Reset zoom"
            className="pf-text-primary min-w-[40px] px-1 text-center font-mono text-[11px] tabular-nums"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
            disabled={zoomIdx === ZOOM_STEPS.length - 1}
            aria-label="Zoom in preview"
            className="pf-text-secondary flex h-7 w-7 touch-manipulation items-center justify-center rounded-md transition-colors hover:bg-[var(--pf-chip-hover)] hover:text-[var(--pf-text)] disabled:opacity-35"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Scrollable zoom frame prevents page-level horizontal overflow on mobile */}
      <div className="printflow-scroll w-full overflow-x-auto pb-2">
        <div
          ref={sheetRef}
          className="a4-sheet-shadow relative aspect-[210/297] overflow-hidden rounded-[6px] bg-[#FAF8F5]"
          style={{ width: `${Math.round(zoom * 100)}%`, minWidth: '100%' }}
        >
          <div className="relative h-full w-full">
            {page.lines.map((line, idx) => {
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
                width: `${Math.max(0, sheetW - padX * 2)}px`,
                bottom: `${footerRuleBottom}px`,
                height: '1px',
              }}
            />

            <span
              className="a4-cell-text tabular-nums absolute left-0 right-0 text-center text-[#6F6661]"
              style={{
                bottom: `${footerTextBottom}px`,
                fontSize: `${Math.max(7, footerFontSize)}px`,
                lineHeight: 1,
              }}
            >
              {page.pageNumber}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
