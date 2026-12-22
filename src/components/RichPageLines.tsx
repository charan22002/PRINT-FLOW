import type { PageLine } from '../lib/types';

interface RichPageLinesProps {
  lines: PageLine[];
  scale: number;
  padTopPx: number;
  pointerEventsAutoText?: boolean;
  underlineThicknessPx?: number;
  underlineOffsetPx?: number;
}

/**
 * Shared layered line renderer for A4SheetPreview, NormalPagePreview, and PageInspectorModal.
 * Pass 1 draws box/table fills and per-side borders behind text and icons.
 * Pass 2 draws images (including box icons and floated images), dividers, and rich Unicode text.
 */
export function RichPageLines({
  lines,
  scale,
  padTopPx,
  pointerEventsAutoText = true,
  underlineThicknessPx = 0.85,
  underlineOffsetPx = 1.3,
}: RichPageLinesProps) {
  const textPointerClass = pointerEventsAutoText ? 'pointer-events-auto select-text' : 'select-text';

  return (
    <>
      {/* Pass 1: Background fills and per-side borders for boxes and table cells */}
      {lines.map((line, idx) => {
        if (!line.boxRect) return null;
        const rect = line.boxRect;
        const st = rect.style;
        const defW = st.borderWidthPt ?? 0;
        const defC = st.borderColor ?? '#CFC6BE';
        const topW = (st.borderTopWidthPt ?? defW) * scale;
        const rightW = (st.borderRightWidthPt ?? defW) * scale;
        const bottomW = (st.borderBottomWidthPt ?? defW) * scale;
        const leftW = (st.borderLeftWidthPt ?? defW) * scale;

        return (
          <div
            key={`box-${idx}`}
            aria-hidden="true"
            className="pointer-events-none absolute box-border"
            style={{
              left: `${rect.xPt * scale}px`,
              top: `${padTopPx + rect.yPt * scale}px`,
              width: `${rect.widthPt * scale}px`,
              height: `${rect.heightPt * scale}px`,
              backgroundColor: st.bgColor || 'transparent',
              borderTop: topW > 0 ? `${Math.max(0.6, topW)}px solid ${st.borderTopColor ?? defC}` : 'none',
              borderRight:
                rightW > 0 ? `${Math.max(0.6, rightW)}px solid ${st.borderRightColor ?? defC}` : 'none',
              borderBottom:
                bottomW > 0 ? `${Math.max(0.6, bottomW)}px solid ${st.borderBottomColor ?? defC}` : 'none',
              borderLeft:
                leftW > 0 ? `${Math.max(0.6, leftW)}px solid ${st.borderLeftColor ?? defC}` : 'none',
              borderRadius: st.borderRadiusPt ? `${st.borderRadiusPt * scale}px` : undefined,
            }}
          />
        );
      })}

      {/* Pass 2: Images, dividers, and styled text spans */}
      {lines.map((line, idx) => {
        if (line.kind === 'box' || line.kind === 'table') return null;

        const leftPx = line.xFromLeftPt * scale;
        const topPx = padTopPx + line.yFromTopPt * scale;
        const colWidthPx = line.columnWidthPt * scale;
        const fontSizePx = line.fontSizePt * scale;
        const lineHeightPx = line.lineHeightPt * scale;

        if (line.kind === 'image' && line.image) {
          const imgW = (line.imageWidthPt ?? line.columnWidthPt) * scale;
          const imgH = (line.imageHeightPt ?? line.lineHeightPt) * scale;
          const imgOffsetX = (line.imageXOffsetPt ?? 0) * scale;
          return (
            <img
              key={idx}
              src={line.image.dataUrl}
              alt={line.image.alt || ''}
              draggable={false}
              className="pointer-events-none absolute object-contain"
              style={{
                left: `${leftPx + imgOffsetX}px`,
                top: `${topPx}px`,
                width: `${imgW}px`,
                height: `${imgH}px`,
              }}
            />
          );
        }

        if (line.kind === 'divider') {
          return (
            <span
              key={idx}
              className={`a4-cell-text absolute text-center text-[#756C67] ${textPointerClass}`}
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

        const isRtl = line.direction === 'rtl';
        const resolvedAlign = line.align ?? (isRtl ? 'right' : 'left');
        return (
          <span
            key={idx}
            dir={isRtl ? 'rtl' : 'ltr'}
            className={`a4-cell-text absolute whitespace-pre text-[#1F1A17] ${textPointerClass}`}
            style={{
              left: `${leftPx}px`,
              width: `${colWidthPx}px`,
              top: `${topPx}px`,
              fontSize: `${fontSizePx}px`,
              lineHeight: `${lineHeightPx}px`,
              textAlign: resolvedAlign,
              unicodeBidi: 'plaintext',
            }}
          >
            {line.runs.map((span, sIdx) => {
              const baseSpanPt = span.fontSizePt ?? line.baseFontSizePt ?? line.fontSizePt;
              const spanSizePt = span.script ? baseSpanPt * 0.68 : baseSpanPt;
              return (
                <span
                  key={sIdx}
                  style={{
                    fontSize: `${spanSizePt * scale}px`,
                    lineHeight: 1,
                    color: span.color || (span.bold ? '#14100E' : '#1F1A17'),
                    backgroundColor: span.highlight || undefined,
                    borderRadius: span.highlight ? `${Math.max(1, 1.5 * scale)}px` : undefined,
                    fontFamily: span.fontFamily
                      ? `'${span.fontFamily}', 'Noto Sans', sans-serif`
                      : undefined,
                    textDecorationLine: span.underline ? 'underline' : undefined,
                    textDecorationThickness: span.underline ? `${underlineThicknessPx}px` : undefined,
                    textUnderlineOffset: span.underline ? `${underlineOffsetPx}px` : undefined,
                    verticalAlign:
                      span.script === 'sup'
                        ? 'super'
                        : span.script === 'sub'
                          ? 'sub'
                          : 'baseline',
                  }}
                  className={`${span.bold ? 'font-bold' : 'font-normal'} ${
                    span.italic ? 'italic' : ''
                  }`}
                >
                  {span.text}
                </span>
              );
            })}
          </span>
        );
      })}
    </>
  );
}
