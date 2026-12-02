import React, { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  isAbortError,
  recognizeImageLiveText,
  type LiveTextResult,
} from '@/services/liveTextService';

export interface LiveTextStatus {
  state: 'idle' | 'scanning' | 'refining' | 'ready' | 'empty' | 'error';
  fullText: string;
  lineCount: number;
  error?: string;
}

export interface LiveTextOverlayProps {
  imageId: string;
  imageUrl: string;
  enabled: boolean; // true = selectable text layer active; false = pointer-events-none (for pan/zoom)
  onStatusChange?: (status: LiveTextStatus) => void;
}

const LIVE_TEXT_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif';

let measureCtx: CanvasRenderingContext2D | null = null;

function measureTextWidth(text: string, fontSizePx: number): number {
  if (!text) return 0;
  if (typeof document === 'undefined') return text.length * fontSizePx * 0.55;
  if (!measureCtx) {
    const canvas = document.createElement('canvas');
    measureCtx = canvas.getContext('2d');
  }
  if (!measureCtx) return text.length * fontSizePx * 0.55;
  measureCtx.font = `400 ${fontSizePx}px ${LIVE_TEXT_FONT_FAMILY}`;
  return measureCtx.measureText(text).width;
}

function clampScaleX(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(2.5, Math.max(0.35, scale));
}

const LIVE_TEXT_SCOPED_STYLES = `
.fm-live-text-layer {
  user-select: text;
  -webkit-user-select: text;
  font-family: ${LIVE_TEXT_FONT_FAMILY};
}

.fm-live-text-layer ::selection {
  background: rgba(0, 122, 255, 0.36);
  color: transparent;
}

.fm-live-text-layer ::-moz-selection {
  background: rgba(0, 122, 255, 0.36);
  color: transparent;
}

@keyframes fmLiveTextScanSweep {
  0% {
    opacity: 0;
    transform: translate3d(0, -18%, 0);
  }
  12% {
    opacity: 1;
  }
  88% {
    opacity: 0.9;
  }
  100% {
    opacity: 0;
    transform: translate3d(0, 118%, 0);
  }
}

@keyframes fmLiveTextReadyPulse {
  0% {
    opacity: 0;
    box-shadow: inset 0 0 0 1.5px rgba(0, 122, 255, 0), inset 0 0 24px rgba(0, 122, 255, 0);
  }
  35% {
    opacity: 1;
    box-shadow: inset 0 0 0 1.5px rgba(0, 122, 255, 0.55), inset 0 0 28px rgba(0, 122, 255, 0.16);
  }
  100% {
    opacity: 0;
    box-shadow: inset 0 0 0 1.5px rgba(0, 122, 255, 0), inset 0 0 24px rgba(0, 122, 255, 0);
  }
}

.fm-live-text-scan-beam {
  animation: fmLiveTextScanSweep 1.35s cubic-bezier(0.22, 1, 0.36, 1) forwards;
  will-change: transform, opacity;
}

.fm-live-text-ready-pulse {
  animation: fmLiveTextReadyPulse 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
  will-change: opacity;
}

@media (prefers-reduced-motion: reduce) {
  .fm-live-text-scan-beam,
  .fm-live-text-ready-pulse {
    animation: none !important;
    opacity: 0 !important;
  }
}
`;

export const LiveTextOverlay: React.FC<LiveTextOverlayProps> = ({
  imageId,
  imageUrl,
  enabled,
  onStatusChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const [result, setResult] = useState<LiveTextResult | null>(null);
  const [status, setStatus] = useState<LiveTextStatus>({
    state: 'idle',
    fullText: '',
    lineCount: 0,
  });
  const [showReadyPulse, setShowReadyPulse] = useState(false);
  const [overlaySize, setOverlaySize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const emitStatus = (next: LiveTextStatus) => {
    setStatus(next);
    onStatusChangeRef.current?.(next);
  };

  // Observe rendered overlay dimensions (independent of CSS transform zoom)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setOverlaySize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height }
      );
    };

    updateSize();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Run Live Text OCR automatically whenever imageId or imageUrl changes
  useEffect(() => {
    if (!imageUrl) {
      setResult(null);
      setShowReadyPulse(false);
      emitStatus({ state: 'idle', fullText: '', lineCount: 0 });
      return;
    }

    const controller = new AbortController();
    let latestResult: LiveTextResult | null = null;
    let pulseTimer: number | null = null;

    setResult(null);
    setShowReadyPulse(false);
    emitStatus({ state: 'scanning', fullText: '', lineCount: 0 });

    const triggerReadyPulse = () => {
      setShowReadyPulse(true);
      if (pulseTimer !== null) window.clearTimeout(pulseTimer);
      pulseTimer = window.setTimeout(() => {
        setShowReadyPulse(false);
      }, 560);
    };

    void recognizeImageLiveText(imageId, imageUrl, {
      signal: controller.signal,
      onRawResult: (raw) => {
        if (controller.signal.aborted) return;
        latestResult = raw;
        setResult(raw);
        if (raw.lines.length === 0) {
          emitStatus({ state: 'empty', fullText: '', lineCount: 0 });
        } else {
          emitStatus({
            state: 'ready',
            fullText: raw.fullText,
            lineCount: raw.lines.length,
          });
          triggerReadyPulse();
        }
      },
      onRefiningStart: () => {
        if (controller.signal.aborted || !latestResult || latestResult.lines.length === 0) return;
        emitStatus({
          state: 'refining',
          fullText: latestResult.fullText,
          lineCount: latestResult.lines.length,
        });
      },
      onRefinedResult: (refined) => {
        if (controller.signal.aborted) return;
        latestResult = refined;
        setResult(refined);
        emitStatus({
          state: refined.lines.length > 0 ? 'ready' : 'empty',
          fullText: refined.fullText,
          lineCount: refined.lines.length,
        });
      },
      onRefiningEnd: () => {
        if (controller.signal.aborted || !latestResult) return;
        emitStatus({
          state: latestResult.lines.length > 0 ? 'ready' : 'empty',
          fullText: latestResult.fullText,
          lineCount: latestResult.lines.length,
        });
      },
    }).catch((err: unknown) => {
      if (controller.signal.aborted || isAbortError(err)) return;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể nhận diện văn bản trên ảnh.';
      emitStatus({
        state: 'error',
        fullText: '',
        lineCount: 0,
        error: message,
      });
    });

    return () => {
      controller.abort();
      if (pulseTimer !== null) window.clearTimeout(pulseTimer);
    };
  }, [imageId, imageUrl]);

  // Keyboard shortcut: Ctrl+Shift+C / Cmd+Shift+C copies fullText
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        const text = status.fullText.trim();
        if (!text) return;
        e.preventDefault();
        e.stopPropagation();
        if (navigator.clipboard?.writeText) {
          void navigator.clipboard
            .writeText(text)
            .then(() => {
              toast.success('Đã sao chép toàn bộ chữ từ ảnh');
            })
            .catch(() => {
              toast.error('Không thể sao chép văn bản.');
            });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [status.fullText]);

  const renderedLines = useMemo(() => {
    if (!result || result.lines.length === 0) return [];
    const widthPx = overlaySize.width;
    const heightPx = overlaySize.height;

    return result.lines.map((line, lineIdx) => {
      const lineLeftPct = line.bbox.x0 * 100;
      const lineTopPct = line.bbox.y0 * 100;
      const lineWidthNorm = Math.max(0.002, line.bbox.x1 - line.bbox.x0);
      const lineHeightNorm = Math.max(0.002, line.bbox.y1 - line.bbox.y0);
      const lineWidthPct = lineWidthNorm * 100;
      const lineHeightPct = lineHeightNorm * 100;

      const fontSizePx =
        heightPx > 0 ? Math.max(8, lineHeightNorm * heightPx * 0.88) : 14;

      const words =
        line.words.length > 0
          ? line.words.map((word, wordIdx) => {
              const isLast = wordIdx === line.words.length - 1;
              const wordWidthNorm = Math.max(0.001, word.bbox.x1 - word.bbox.x0);
              const relLeftPct = ((word.bbox.x0 - line.bbox.x0) / lineWidthNorm) * 100;
              const relWidthPct = (wordWidthNorm / lineWidthNorm) * 100;
              const targetWordPx = widthPx > 0 ? wordWidthNorm * widthPx : 0;
              const measuredPx = measureTextWidth(word.text, fontSizePx);
              const scaleX =
                targetWordPx > 0 && measuredPx > 0
                  ? clampScaleX(targetWordPx / measuredPx)
                  : 1;

              return {
                key: `${lineIdx}-${wordIdx}`,
                text: isLast ? word.text : `${word.text} `,
                leftPct: Math.max(0, Math.min(100, relLeftPct)),
                widthPct: Math.max(0.5, Math.min(100, relWidthPct)),
                scaleX,
              };
            })
          : null;

      const lineTargetPx = widthPx > 0 ? lineWidthNorm * widthPx : 0;
      const lineMeasuredPx = words ? 0 : measureTextWidth(line.text, fontSizePx);
      const lineScaleX =
        !words && lineTargetPx > 0 && lineMeasuredPx > 0
          ? clampScaleX(lineTargetPx / lineMeasuredPx)
          : 1;

      return {
        key: `line-${lineIdx}`,
        text: line.text,
        leftPct: lineLeftPct,
        topPct: lineTopPct,
        widthPct: lineWidthPct,
        heightPct: lineHeightPct,
        fontSizePx,
        lineScaleX,
        words,
      };
    });
  }, [result, overlaySize.width, overlaySize.height]);

  const hasText = renderedLines.length > 0;
  const isInteractive = enabled && hasText;

  return (
    <div
      ref={containerRef}
      aria-label="Live Text selectable overlay"
      data-live-text-state={status.state}
      onMouseDown={(e) => {
        if (isInteractive) e.stopPropagation();
      }}
      onClick={(e) => {
        if (isInteractive) e.stopPropagation();
      }}
      className={
        isInteractive
          ? 'fm-live-text-layer absolute inset-0 overflow-hidden pointer-events-auto cursor-text z-10'
          : 'fm-live-text-layer absolute inset-0 overflow-hidden pointer-events-none select-none z-10'
      }
    >
      <style>{LIVE_TEXT_SCOPED_STYLES}</style>

      {/* One-shot GPU scan shimmer while OCR is scanning */}
      {status.state === 'scanning' && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <div
            className="fm-live-text-scan-beam absolute inset-x-0 top-0 h-[28%]"
            style={{
              background:
                'linear-gradient(180deg, rgba(0, 122, 255, 0) 0%, rgba(0, 122, 255, 0.16) 55%, rgba(120, 195, 255, 0.36) 92%, rgba(255, 255, 255, 0.65) 100%)',
              borderBottom: '1.5px solid rgba(120, 195, 255, 0.75)',
            }}
          />
        </div>
      )}

      {/* Subtle ready pulse when text becomes selectable */}
      {showReadyPulse && (
        <div
          aria-hidden="true"
          className="fm-live-text-ready-pulse pointer-events-none absolute inset-0 rounded-[inherit]"
        />
      )}

      {/* Transparent selectable text layer */}
      {hasText &&
        renderedLines.map((line) => (
          <div
            key={line.key}
            style={{
              position: 'absolute',
              left: `${line.leftPct}%`,
              top: `${line.topPct}%`,
              width: `${line.widthPct}%`,
              height: `${line.heightPct}%`,
              fontSize: `${line.fontSizePx}px`,
              lineHeight: 1,
              color: 'transparent',
              whiteSpace: 'pre',
              pointerEvents: isInteractive ? 'auto' : 'none',
            }}
          >
            {line.words ? (
              line.words.map((word) => (
                <span
                  key={word.key}
                  style={{
                    position: 'absolute',
                    left: `${word.leftPct}%`,
                    top: 0,
                    height: '100%',
                    display: 'inline-block',
                    color: 'transparent',
                    whiteSpace: 'pre',
                    transformOrigin: 'left top',
                    transform: `scaleX(${word.scaleX})`,
                    lineHeight: 1,
                  }}
                >
                  {word.text}
                </span>
              ))
            ) : (
              <span
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  height: '100%',
                  display: 'inline-block',
                  color: 'transparent',
                  whiteSpace: 'pre',
                  transformOrigin: 'left top',
                  transform: `scaleX(${line.lineScaleX})`,
                  lineHeight: 1,
                }}
              >
                {line.text}
              </span>
            )}
          </div>
        ))}
    </div>
  );
};
