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
  imageRef?: React.RefObject<HTMLImageElement | null>;
  retryToken?: number;
  onStatusChange?: (status: LiveTextStatus) => void;
}

interface RenderedImageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function computeRenderedImageRect(
  img: HTMLImageElement | null,
  fallbackContainer: HTMLElement | null
): RenderedImageRect {
  if (img) {
    const boxW = img.clientWidth;
    const boxH = img.clientHeight;
    if (boxW > 0 && boxH > 0) {
      const natW = img.naturalWidth;
      const natH = img.naturalHeight;
      const baseLeft = img.offsetLeft;
      const baseTop = img.offsetTop;

      if (natW > 0 && natH > 0) {
        // Compute exact painted bitmap rect inside <img> (eliminates any object-contain letterbox drift)
        const scale = Math.min(boxW / natW, boxH / natH);
        const renderedW = natW * scale;
        const renderedH = natH * scale;
        const padX = (boxW - renderedW) / 2;
        const padY = (boxH - renderedH) / 2;
        return {
          left: baseLeft + padX,
          top: baseTop + padY,
          width: renderedW,
          height: renderedH,
        };
      }

      return { left: baseLeft, top: baseTop, width: boxW, height: boxH };
    }
  }

  if (fallbackContainer) {
    return {
      left: 0,
      top: 0,
      width: fallbackContainer.clientWidth,
      height: fallbackContainer.clientHeight,
    };
  }

  return { left: 0, top: 0, width: 0, height: 0 };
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

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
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
`;

export const LiveTextOverlay: React.FC<LiveTextOverlayProps> = ({
  imageId,
  imageUrl,
  enabled,
  imageRef,
  retryToken = 0,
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
  const [imageRect, setImageRect] = useState<RenderedImageRect>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });

  const emitStatus = (next: LiveTextStatus) => {
    setStatus(next);
    onStatusChangeRef.current?.(next);
  };

  // Observe exact painted <img> pixel bounds (pre-transform, accounting for any object-contain letterboxing)
  useEffect(() => {
    const container = containerRef.current;
    const img =
      imageRef?.current ||
      (container?.parentElement?.querySelector('img') as HTMLImageElement | null) ||
      null;

    const updateRect = () => {
      const next = computeRenderedImageRect(img, container);
      setImageRect((prev) =>
        Math.abs(prev.left - next.left) < 0.25 &&
        Math.abs(prev.top - next.top) < 0.25 &&
        Math.abs(prev.width - next.width) < 0.25 &&
        Math.abs(prev.height - next.height) < 0.25
          ? prev
          : next
      );
    };

    updateRect();

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateRect) : null;
    if (observer) {
      if (img) observer.observe(img);
      if (container) observer.observe(container);
    }
    if (img) {
      img.addEventListener('load', updateRect);
    }
    window.addEventListener('resize', updateRect);

    return () => {
      observer?.disconnect();
      if (img) img.removeEventListener('load', updateRect);
      window.removeEventListener('resize', updateRect);
    };
  }, [imageRef, imageUrl]);

  // Run Live Text OCR silently in the background whenever imageId, imageUrl, or retryToken changes
  useEffect(() => {
    if (!imageUrl) {
      setResult(null);
      emitStatus({ state: 'idle', fullText: '', lineCount: 0 });
      return;
    }

    const controller = new AbortController();
    let latestResult: LiveTextResult | null = null;

    setResult(null);
    emitStatus({ state: 'scanning', fullText: '', lineCount: 0 });

    void recognizeImageLiveText(imageId, imageUrl, {
      signal: controller.signal,
      forceRefresh: retryToken > 0,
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
    };
  }, [imageId, imageUrl, retryToken]);

  // Keyboard shortcut: Ctrl+Shift+C / Cmd+Shift+C copies fullText
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        const text = status.fullText.trim();
        if (!text) return;
        e.preventDefault();
        e.stopPropagation();
        void copyTextToClipboard(text).then((ok) => {
          if (ok) {
            toast.success('Đã sao chép toàn bộ chữ từ ảnh', { id: 'live-text-copy' });
          } else {
            toast.error('Không thể sao chép văn bản.');
          }
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [status.fullText]);

  const renderedLines = useMemo(() => {
    if (!result || result.lines.length === 0 || result.hasAccurateBBoxes === false) return [];
    const widthPx = imageRect.width;
    const heightPx = imageRect.height;
    if (widthPx <= 0 || heightPx <= 0) return [];

    return result.lines.map((line, lineIdx) => {
      const lineLeftPct = line.bbox.x0 * 100;
      const lineTopPct = line.bbox.y0 * 100;
      const lineWidthNorm = Math.max(0.002, line.bbox.x1 - line.bbox.x0);
      const lineHeightNorm = Math.max(0.002, line.bbox.y1 - line.bbox.y0);
      const lineWidthPct = lineWidthNorm * 100;
      const lineHeightPct = lineHeightNorm * 100;

      const fontSizePx = Math.max(6, lineHeightNorm * heightPx * 0.9);

      const words =
        line.words.length > 0
          ? line.words.map((word, wordIdx) => {
              const isLast = wordIdx === line.words.length - 1;
              const wordWidthNorm = Math.max(0.001, word.bbox.x1 - word.bbox.x0);
              const wordHeightNorm = Math.max(0.001, word.bbox.y1 - word.bbox.y0);
              const relLeftPct = ((word.bbox.x0 - line.bbox.x0) / lineWidthNorm) * 100;
              const relTopPct = ((word.bbox.y0 - line.bbox.y0) / lineHeightNorm) * 100;
              const relHeightPct = (wordHeightNorm / lineHeightNorm) * 100;
              const wordFontSizePx = Math.max(6, wordHeightNorm * heightPx * 0.9);
              const targetWordPx = wordWidthNorm * widthPx;
              const measuredPx = measureTextWidth(word.text, wordFontSizePx);
              const scaleX =
                targetWordPx > 0 && measuredPx > 0
                  ? clampScaleX(targetWordPx / measuredPx)
                  : 1;

              return {
                key: `${lineIdx}-${wordIdx}`,
                text: word.text,
                trailingSpace: !isLast,
                leftPct: Math.max(0, Math.min(100, relLeftPct)),
                topPct: Math.max(0, Math.min(100, relTopPct)),
                heightPct: Math.max(20, Math.min(100, relHeightPct)),
                fontSizePx: wordFontSizePx,
                scaleX,
              };
            })
          : null;

      const lineTargetPx = lineWidthNorm * widthPx;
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
  }, [result, imageRect.width, imageRect.height]);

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
      onDoubleClick={(e) => {
        if (isInteractive) e.stopPropagation();
      }}
      style={
        imageRect.width > 0 && imageRect.height > 0
          ? {
              left: `${imageRect.left}px`,
              top: `${imageRect.top}px`,
              width: `${imageRect.width}px`,
              height: `${imageRect.height}px`,
            }
          : undefined
      }
      className={
        isInteractive
          ? 'fm-live-text-layer absolute overflow-hidden pointer-events-auto cursor-text z-10'
          : 'fm-live-text-layer absolute overflow-hidden pointer-events-none select-none z-10'
      }
    >
      <style>{LIVE_TEXT_SCOPED_STYLES}</style>

      {/* Transparent selectable text layer locked 1:1 to painted image pixels */}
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
                <React.Fragment key={word.key}>
                  <span
                    style={{
                      position: 'absolute',
                      left: `${word.leftPct}%`,
                      top: `${word.topPct}%`,
                      height: `${word.heightPct}%`,
                      fontSize: `${word.fontSizePx}px`,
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
                  {word.trailingSpace && (
                    <span
                      style={{
                        position: 'absolute',
                        left: `${word.leftPct}%`,
                        top: `${word.topPct}%`,
                        fontSize: '1px',
                        lineHeight: 1,
                        color: 'transparent',
                        pointerEvents: 'none',
                      }}
                    >
                      {' '}
                    </span>
                  )}
                </React.Fragment>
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
