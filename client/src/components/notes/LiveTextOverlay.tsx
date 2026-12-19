import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { SFSquareOnSquare } from '@/components/ui/AppleIcon';
import { motionTokens } from '@/lib/motion';
import {
  extractSmartChipsFromText,
  extractTabularTextFromLines,
  getCachedLiveTextSync,
  isAbortError,
  recognizeImageLiveText,
  type LiveTextEngine,
  type LiveTextResult,
  type SmartOcrChip,
} from '@/services/liveTextService';

export interface LiveTextStatus {
  state: 'idle' | 'scanning' | 'refining' | 'ready' | 'empty' | 'error';
  fullText: string;
  lineCount: number;
  tabularText?: string;
  engine?: LiveTextEngine;
  smartChips?: SmartOcrChip[];
  error?: string;
}

export interface LiveTextOverlayProps {
  imageId: string;
  imageUrl: string;
  enabled: boolean; // true = selectable text layer active; false = pointer-events-none (for pan/zoom)
  highlightAll?: boolean; // true = Zalo-style spotlight overlay illuminating all detected text blocks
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

interface SelectionPillState {
  text: string;
  left: number;
  top: number;
  placement: 'above' | 'below';
}

function statusFromLiveTextResult(res: LiveTextResult): LiveTextStatus {
  const hasText = res.lines.length > 0 || res.fullText.trim().length > 0;
  return {
    state: hasText ? 'ready' : 'empty',
    fullText: res.fullText,
    lineCount: res.lines.length,
    tabularText: hasText ? extractTabularTextFromLines(res.lines) || res.fullText : '',
    engine: res.engine,
    smartChips: hasText ? extractSmartChipsFromText(res.fullText) : [],
  };
}

const LIVE_TEXT_SCOPED_STYLES = `
.fm-live-text-layer {
  user-select: text;
  -webkit-user-select: text;
  font-family: ${LIVE_TEXT_FONT_FAMILY};
}

.fm-live-text-layer ::selection {
  background: rgba(10, 132, 255, 0.42);
  color: transparent;
}

.fm-live-text-layer ::-moz-selection {
  background: rgba(10, 132, 255, 0.42);
  color: transparent;
}

.fm-live-text-line {
  box-sizing: border-box;
  border-radius: 3px;
  transition: background-color ${motionTokens.duration.micro}ms ${motionTokens.easing.smooth};
}

.fm-live-text-layer[data-interactive="true"] .fm-live-text-line[data-copied="true"] {
  background-color: rgba(48, 209, 88, 0.24);
}

@keyframes fmLiveTextScanSweep {
  0% { transform: translate3d(-100%, 0, 0); }
  100% { transform: translate3d(200%, 0, 0); }
}

.fm-live-text-scan-bar {
  animation: fmLiveTextScanSweep 1.35s ${motionTokens.easing.fluid} infinite;
}

@media (prefers-reduced-motion: reduce) {
  .fm-live-text-scan-bar {
    animation: none;
  }
}
`;

const SPOTLIGHT_MIN_PAD_X = 5;
const SPOTLIGHT_MAX_PAD_X = 11;
const SPOTLIGHT_MIN_PAD_Y = 3;
const SPOTLIGHT_MAX_PAD_Y = 6.5;

export const LiveTextOverlay: React.FC<LiveTextOverlayProps> = ({
  imageId,
  imageUrl,
  enabled,
  highlightAll = false,
  imageRef,
  retryToken = 0,
  onStatusChange,
}) => {
  const rawMaskId = useId();
  const spotlightMaskId = useMemo(
    () => `fm-live-text-spotlight-${rawMaskId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [rawMaskId]
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const lastDblClickAtRef = useRef(0);
  const copiedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 0ms Instant Hydration from synchronous memory cache (zero "Đang đọc..." flash)
  const [result, setResult] = useState<LiveTextResult | null>(() =>
    imageUrl && retryToken === 0 ? getCachedLiveTextSync(imageId, imageUrl) : null
  );
  const [status, setStatus] = useState<LiveTextStatus>(() => {
    if (!imageUrl) return { state: 'idle', fullText: '', lineCount: 0 };
    const cached = retryToken === 0 ? getCachedLiveTextSync(imageId, imageUrl) : null;
    if (cached) return statusFromLiveTextResult(cached);
    return { state: 'scanning', fullText: '', lineCount: 0 };
  });
  const [selectionPill, setSelectionPill] = useState<SelectionPillState | null>(null);
  const [copiedLineKey, setCopiedLineKey] = useState<string | null>(null);
  const [imageRect, setImageRect] = useState<RenderedImageRect>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });

  const emitStatus = useCallback((next: LiveTextStatus) => {
    setStatus(next);
    onStatusChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    return () => {
      if (copiedFlashTimerRef.current) {
        clearTimeout(copiedFlashTimerRef.current);
      }
    };
  }, []);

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
    setSelectionPill(null);
    setCopiedLineKey(null);

    if (!imageUrl) {
      setResult(null);
      emitStatus({ state: 'idle', fullText: '', lineCount: 0 });
      return;
    }

    const controller = new AbortController();
    const syncCached = retryToken === 0 ? getCachedLiveTextSync(imageId, imageUrl) : null;
    let latestResult: LiveTextResult | null = syncCached;

    if (syncCached) {
      // 0ms instant hydration — zero "Đang đọc..." flash
      setResult(syncCached);
      emitStatus(statusFromLiveTextResult(syncCached));
      if (syncCached.refined && (syncCached.engine !== 'gemini' || (syncCached.bboxCalibrated && syncCached.wordPixelSnapped))) {
        return () => {
          controller.abort();
        };
      }
    } else {
      setResult(null);
      emitStatus({ state: 'scanning', fullText: '', lineCount: 0 });
    }

    void recognizeImageLiveText(imageId, imageUrl, {
      signal: controller.signal,
      forceRefresh: retryToken > 0,
      onRawResult: (raw) => {
        if (controller.signal.aborted) return;
        latestResult = raw;
        setResult(raw);
        emitStatus(statusFromLiveTextResult(raw));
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
        emitStatus(statusFromLiveTextResult(refined));
      },
      onRefiningEnd: () => {
        if (controller.signal.aborted || !latestResult) return;
        emitStatus(statusFromLiveTextResult(latestResult));
      },
    }).catch((err: unknown) => {
      if (controller.signal.aborted || isAbortError(err)) return;
      // If we already have a synchronous cached result, keep showing it instead of erroring
      if (latestResult) return;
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
  }, [imageId, imageUrl, retryToken, emitStatus]);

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

      const lineLeftPx = line.bbox.x0 * widthPx;
      const lineTopPx = line.bbox.y0 * heightPx;
      const lineTargetPx = lineWidthNorm * widthPx;
      const lineHeightPx = lineHeightNorm * heightPx;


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

      const lineMeasuredPx = words ? 0 : measureTextWidth(line.text, fontSizePx);
      const lineScaleX =
        !words && lineTargetPx > 0 && lineMeasuredPx > 0
          ? clampScaleX(lineTargetPx / lineMeasuredPx)
          : 1;

      const padX = Math.max(SPOTLIGHT_MIN_PAD_X, Math.min(SPOTLIGHT_MAX_PAD_X, lineHeightPx * 0.34));
      const padY = Math.max(SPOTLIGHT_MIN_PAD_Y, Math.min(SPOTLIGHT_MAX_PAD_Y, lineHeightPx * 0.24));
      const cutoutX = Math.max(0, lineLeftPx - padX);
      const cutoutY = Math.max(0, lineTopPx - padY);
      const cutoutW = Math.min(widthPx - cutoutX, lineTargetPx + padX * 2);
      const cutoutH = Math.min(heightPx - cutoutY, lineHeightPx + padY * 2);
      const cutoutRadius = Math.max(4, Math.min(8, cutoutH * 0.32));

      return {
        key: `line-${lineIdx}`,
        text: line.text,
        leftPct: lineLeftPct,
        topPct: lineTopPct,
        widthPct: lineWidthPct,
        heightPct: lineHeightPct,
        cutoutX,
        cutoutY,
        cutoutW,
        cutoutH,
        cutoutRadius,
        fontSizePx,
        lineScaleX,
        words,
      };
    });
  }, [result, imageRect.width, imageRect.height]);

  const hasText = renderedLines.length > 0;
  const isInteractive = enabled && hasText;

  // Detect drag-to-select inside .fm-live-text-layer and position Floating Copy Pill
  const updateSelectionPill = useCallback(() => {
    if (!isInteractive || !containerRef.current) {
      setSelectionPill(null);
      return;
    }
    // Suppress pill immediately after a double-click instant cell copy
    if (Date.now() - lastDblClickAtRef.current < 260) {
      setSelectionPill(null);
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionPill(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const container = containerRef.current;
    const isInside =
      container.contains(range.commonAncestorContainer) ||
      (sel.anchorNode !== null && container.contains(sel.anchorNode)) ||
      (sel.focusNode !== null && container.contains(sel.focusNode));

    if (!isInside) {
      setSelectionPill(null);
      return;
    }

    const selectedText = sel.toString().replace(/[ \t]+\n/g, '\n').trim();
    if (!selectedText) {
      setSelectionPill(null);
      return;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionPill(null);
      return;
    }

    const viewportW = window.innerWidth;
    const clampedLeft = Math.max(72, Math.min(viewportW - 72, rect.left + rect.width / 2));
    const showBelow = rect.top < 76;
    const top = showBelow ? rect.bottom + 10 : rect.top - 10;

    setSelectionPill({
      text: selectedText,
      left: clampedLeft,
      top,
      placement: showBelow ? 'below' : 'above',
    });
  }, [isInteractive]);

  useEffect(() => {
    if (!isInteractive) {
      setSelectionPill(null);
      return;
    }

    const handlePointerUp = () => {
      // Wait a microtask so browser finalizes selection range on mouseup/touchend
      window.requestAnimationFrame(updateSelectionPill);
    };

    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setSelectionPill(null);
        return;
      }
      updateSelectionPill();
    };

    const handleViewportShift = () => {
      setSelectionPill(null);
    };

    document.addEventListener('mouseup', handlePointerUp);
    document.addEventListener('touchend', handlePointerUp);
    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('wheel', handleViewportShift, { passive: true });
    window.addEventListener('resize', handleViewportShift);

    return () => {
      document.removeEventListener('mouseup', handlePointerUp);
      document.removeEventListener('touchend', handlePointerUp);
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('wheel', handleViewportShift);
      window.removeEventListener('resize', handleViewportShift);
    };
  }, [isInteractive, updateSelectionPill]);

  const handleCopySelectionPill = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (!selectionPill?.text) return;

      const textToCopy = selectionPill.text;
      void copyTextToClipboard(textToCopy).then((ok) => {
        if (ok) {
          toast.success('Đã sao chép văn bản', { id: 'live-text-copy' });
          window.getSelection()?.removeAllRanges();
          setSelectionPill(null);
        } else {
          toast.error('Không thể sao chép văn bản.');
        }
      });
    },
    [selectionPill]
  );

  const handleDoubleClickLine = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, lineKey: string, lineText: string) => {
      if (!isInteractive) return;
      e.preventDefault();
      e.stopPropagation();

      const cellText = lineText.trim();
      if (!cellText) return;

      lastDblClickAtRef.current = Date.now();
      window.getSelection()?.removeAllRanges();
      setSelectionPill(null);

      setCopiedLineKey(lineKey);
      if (copiedFlashTimerRef.current) clearTimeout(copiedFlashTimerRef.current);
      copiedFlashTimerRef.current = setTimeout(() => setCopiedLineKey(null), 320);

      void copyTextToClipboard(cellText).then((ok) => {
        if (ok) {
          const preview = cellText.length > 36 ? `${cellText.slice(0, 36)}…` : cellText;
          toast.success(`Đã sao chép: ${preview}`, { id: 'live-text-copy' });
        } else {
          toast.error('Không thể sao chép văn bản.');
        }
      });
    },
    [isInteractive]
  );

  return (
    <>
      <div
        ref={containerRef}
        aria-label="Live Text selectable overlay"
        data-live-text-state={status.state}
        data-interactive={isInteractive ? 'true' : 'false'}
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

        {/* Subtle Apple Intelligence top shimmer ONLY while an uncached image is actively scanning */}
        {enabled && status.state === 'scanning' && imageRect.width > 0 && imageRect.height > 0 && (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[2.5px] overflow-hidden pointer-events-none select-none z-20"
          >
            <div className="fm-live-text-scan-bar h-full w-1/2 bg-gradient-to-r from-transparent via-[#0A84FF] to-transparent opacity-90" />
          </div>
        )}

        {/* Toggleable Zalo-style Spotlight Overlay (only visible when user enables Highlight All Text) */}
        {isInteractive && imageRect.width > 0 && imageRect.height > 0 && (
          <svg
            aria-hidden="true"
            width={imageRect.width}
            height={imageRect.height}
            viewBox={`0 0 ${imageRect.width} ${imageRect.height}`}
            preserveAspectRatio="none"
            className={`absolute inset-0 w-full h-full pointer-events-none select-none transition-opacity duration-200 ease-spring will-change-[opacity] ${
              highlightAll ? 'opacity-100' : 'opacity-0'
            }`}
            style={{ transform: 'translateZ(0)' }}
          >
            <defs>
              <mask id={spotlightMaskId}>
                <rect x="0" y="0" width={imageRect.width} height={imageRect.height} fill="white" />
                {renderedLines.map((line) => (
                  <rect
                    key={line.key}
                    x={line.cutoutX}
                    y={line.cutoutY}
                    width={line.cutoutW}
                    height={line.cutoutH}
                    rx={line.cutoutRadius}
                    ry={line.cutoutRadius}
                    fill="black"
                  />
                ))}
              </mask>
            </defs>
            <rect
              x="0"
              y="0"
              width={imageRect.width}
              height={imageRect.height}
              fill="rgba(0, 0, 0, 0.42)"
              mask={`url(#${spotlightMaskId})`}
            />
            {renderedLines.map((line) => (
              <rect
                key={`ring-${line.key}`}
                x={line.cutoutX}
                y={line.cutoutY}
                width={line.cutoutW}
                height={line.cutoutH}
                rx={line.cutoutRadius}
                ry={line.cutoutRadius}
                fill="none"
                stroke="rgba(255, 255, 255, 0.22)"
                strokeWidth="0.85"
              />
            ))}
          </svg>
        )}

        {/* Transparent selectable text layer locked 1:1 to painted image pixels */}
        {hasText &&
          renderedLines.map((line) => (
            <div
              key={line.key}
              className="fm-live-text-line"
              data-copied={copiedLineKey === line.key ? 'true' : undefined}
              onDoubleClick={(e) => handleDoubleClickLine(e, line.key, line.text)}
              title={isInteractive ? 'Nhấp đúp để sao chép nhanh' : undefined}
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

      {/* Floating Apple Dark Glass Copy Pill on text selection */}
      {isInteractive &&
        selectionPill &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="toolbar"
            aria-label="Sao chép văn bản đã chọn"
            style={{
              position: 'fixed',
              left: `${selectionPill.left}px`,
              top: `${selectionPill.top}px`,
              transform:
                selectionPill.placement === 'above'
                  ? 'translate(-50%, -100%)'
                  : 'translate(-50%, 0)',
            }}
            onMouseDown={(e) => {
              // Preserve browser text selection while clicking the copy pill
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => e.stopPropagation()}
            className="z-[10010] pointer-events-auto select-none"
          >
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={handleCopySelectionPill}
              className="apple-popover-tc flex items-center gap-1.5 px-3 py-1.5 bg-[#16161b]/95 hover:bg-[#1f1f26] backdrop-blur-2xl border border-white/15 rounded-full shadow-2xl text-white text-[12px] font-medium tracking-[-0.01em] active:scale-95 transition-[transform,background-color] duration-150 cursor-pointer whitespace-nowrap"
            >
              <SFSquareOnSquare size={12.5} className="text-[#60A5FA] shrink-0" />
              <span>Sao chép</span>
              <span className="text-[10.5px] font-mono text-white/55 pl-0.5">
                {selectionPill.text.length}
              </span>
            </button>
          </div>,
          document.body
        )}
    </>
  );
};
