import React, { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import {
  type CropDragMode,
  type CropRect,
  computeResizedCropBox,
} from './cropHelpers';

interface CropOverlayProps {
  cropBox: CropRect;
  canvasW: number;
  canvasH: number;
  aspectRatio: number | null;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  liveCropBoxRef: React.MutableRefObject<CropRect | null>;
  onCommit: (nextBox: CropRect) => void;
}

interface ActiveDragState {
  pointerId: number;
  mode: CropDragMode;
  startClientX: number;
  startClientY: number;
  scaleX: number;
  scaleY: number;
  initialBox: CropRect;
  latestClientX: number;
  latestClientY: number;
}

const SCRIM_BG = 'rgba(0, 0, 0, 0.58)';

export const CropOverlay: React.FC<CropOverlayProps> = React.memo(
  ({
    cropBox,
    canvasW,
    canvasH,
    aspectRatio,
    canvasRef,
    liveCropBoxRef,
    onCommit,
  }) => {
    const [activeDragMode, setActiveDragMode] = useState<CropDragMode | null>(null);

    // Direct DOM refs for 60-120fps zero-re-render drag updates
    const scrimTopRef = useRef<HTMLDivElement | null>(null);
    const scrimBottomRef = useRef<HTMLDivElement | null>(null);
    const scrimLeftRef = useRef<HTMLDivElement | null>(null);
    const scrimRightRef = useRef<HTMLDivElement | null>(null);
    const frameRef = useRef<HTMLDivElement | null>(null);
    const dimensionPillRef = useRef<HTMLSpanElement | null>(null);

    const dragRef = useRef<ActiveDragState | null>(null);
    const rafIdRef = useRef<number | null>(null);
    const currentBoxRef = useRef<CropRect>(cropBox);

    // Cancel any pending rAF on unmount
    useEffect(() => {
      return () => {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
      };
    }, []);

    const applyBoxToDom = useCallback(
      (box: CropRect) => {
        if (canvasW <= 0 || canvasH <= 0) return;

        const leftPct = (box.x / canvasW) * 100;
        const topPct = (box.y / canvasH) * 100;
        const widthPct = (box.w / canvasW) * 100;
        const heightPct = (box.h / canvasH) * 100;
        const rightStartPct = leftPct + widthPct;
        const bottomStartPct = topPct + heightPct;

        if (frameRef.current) {
          frameRef.current.style.left = `${leftPct}%`;
          frameRef.current.style.top = `${topPct}%`;
          frameRef.current.style.width = `${widthPct}%`;
          frameRef.current.style.height = `${heightPct}%`;
        }
        if (scrimTopRef.current) {
          scrimTopRef.current.style.height = `${topPct}%`;
        }
        if (scrimBottomRef.current) {
          scrimBottomRef.current.style.top = `${bottomStartPct}%`;
        }
        if (scrimLeftRef.current) {
          scrimLeftRef.current.style.top = `${topPct}%`;
          scrimLeftRef.current.style.height = `${heightPct}%`;
          scrimLeftRef.current.style.width = `${leftPct}%`;
        }
        if (scrimRightRef.current) {
          scrimRightRef.current.style.top = `${topPct}%`;
          scrimRightRef.current.style.height = `${heightPct}%`;
          scrimRightRef.current.style.left = `${rightStartPct}%`;
        }
        if (dimensionPillRef.current) {
          dimensionPillRef.current.textContent = `${Math.round(box.w)} × ${Math.round(box.h)} px`;
        }
      },
      [canvasW, canvasH]
    );

    // Keep refs & DOM styles synced when cropBox prop changes externally (e.g. aspect preset or rotation)
    useEffect(() => {
      currentBoxRef.current = cropBox;
      liveCropBoxRef.current = cropBox;
      applyBoxToDom(cropBox);
    }, [cropBox, liveCropBoxRef, applyBoxToDom]);

    const flushDragFrame = useCallback(() => {
      rafIdRef.current = null;
      const drag = dragRef.current;
      if (!drag) return;

      const dx = (drag.latestClientX - drag.startClientX) * drag.scaleX;
      const dy = (drag.latestClientY - drag.startClientY) * drag.scaleY;

      const nextBox = computeResizedCropBox(
        drag.initialBox,
        drag.mode,
        dx,
        dy,
        canvasW,
        canvasH,
        aspectRatio
      );

      currentBoxRef.current = nextBox;
      liveCropBoxRef.current = nextBox;
      applyBoxToDom(nextBox);
    }, [canvasW, canvasH, aspectRatio, applyBoxToDom, liveCropBoxRef]);

    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>, mode: CropDragMode) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        const canvas = canvasRef.current;
        if (!canvas || canvasW <= 0 || canvasH <= 0) return;

        e.stopPropagation();
        e.preventDefault();

        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        // Read scale once at drag start to avoid layout thrashing on pointermove
        const scaleX = canvasW / rect.width;
        const scaleY = canvasH / rect.height;

        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Pointer capture may fail in synthetic test events
        }

        dragRef.current = {
          pointerId: e.pointerId,
          mode,
          startClientX: e.clientX,
          startClientY: e.clientY,
          scaleX,
          scaleY,
          initialBox: { ...currentBoxRef.current },
          latestClientX: e.clientX,
          latestClientY: e.clientY,
        };

        setActiveDragMode(mode);
      },
      [canvasRef, canvasW, canvasH]
    );

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;

        e.stopPropagation();
        drag.latestClientX = e.clientX;
        drag.latestClientY = e.clientY;

        if (rafIdRef.current === null) {
          rafIdRef.current = requestAnimationFrame(flushDragFrame);
        }
      },
      [flushDragFrame]
    );

    const finishDrag = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== e.pointerId) return;

        e.stopPropagation();
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }

        // Compute final exact box for the release point
        const dx = (e.clientX - drag.startClientX) * drag.scaleX;
        const dy = (e.clientY - drag.startClientY) * drag.scaleY;
        const finalBox = computeResizedCropBox(
          drag.initialBox,
          drag.mode,
          dx,
          dy,
          canvasW,
          canvasH,
          aspectRatio
        );

        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Safe fallback
        }

        dragRef.current = null;
        currentBoxRef.current = finalBox;
        liveCropBoxRef.current = finalBox;
        applyBoxToDom(finalBox);
        setActiveDragMode(null);
        onCommit(finalBox);
      },
      [canvasW, canvasH, aspectRatio, applyBoxToDom, liveCropBoxRef, onCommit]
    );

    if (canvasW <= 0 || canvasH <= 0) return null;

    const leftPct = (cropBox.x / canvasW) * 100;
    const topPct = (cropBox.y / canvasH) * 100;
    const widthPct = (cropBox.w / canvasW) * 100;
    const heightPct = (cropBox.h / canvasH) * 100;
    const isDragging = activeDragMode !== null;

    const handleProps = (mode: CropDragMode) => ({
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => handlePointerDown(e, mode),
      onPointerMove: handlePointerMove,
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
    });

    return (
      <>
        {/* 4-rect dark scrim clipped to canvas corners (GPU-light, zero 9999px box-shadow repaint) */}
        <div
          aria-hidden="true"
          className="absolute inset-0 overflow-hidden rounded-[11px] pointer-events-none select-none z-10"
        >
          <div
            ref={scrimTopRef}
            style={{
              backgroundColor: SCRIM_BG,
              top: 0,
              left: 0,
              right: 0,
              height: `${topPct}%`,
            }}
            className="absolute"
          />
          <div
            ref={scrimBottomRef}
            style={{
              backgroundColor: SCRIM_BG,
              top: `${topPct + heightPct}%`,
              left: 0,
              right: 0,
              bottom: 0,
            }}
            className="absolute"
          />
          <div
            ref={scrimLeftRef}
            style={{
              backgroundColor: SCRIM_BG,
              top: `${topPct}%`,
              height: `${heightPct}%`,
              left: 0,
              width: `${leftPct}%`,
            }}
            className="absolute"
          />
          <div
            ref={scrimRightRef}
            style={{
              backgroundColor: SCRIM_BG,
              top: `${topPct}%`,
              height: `${heightPct}%`,
              left: `${leftPct + widthPct}%`,
              right: 0,
            }}
            className="absolute"
          />
        </div>

        {/* Unclipped interactive crop frame & Apple-style L-corner + edge midpoint handles */}
        <div className="absolute inset-0 pointer-events-none select-none z-20">
          <div
            ref={frameRef}
            style={{
              left: `${leftPct}%`,
              top: `${topPct}%`,
              width: `${widthPct}%`,
              height: `${heightPct}%`,
            }}
            className="absolute border border-white/95 shadow-[0_0_0_1px_rgba(0,0,0,0.32)]"
          >
            {/* Subtle Rule-of-Thirds grid lines — smoothly revealed while dragging/resizing */}
            <div
              aria-hidden="true"
              className={cn(
                'absolute inset-0 pointer-events-none transition-opacity duration-150 ease-spring',
                isDragging ? 'opacity-100' : 'opacity-0'
              )}
            >
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/50 shadow-[0_0_2px_rgba(0,0,0,0.4)]" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/50 shadow-[0_0_2px_rgba(0,0,0,0.4)]" />
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/50 shadow-[0_0_2px_rgba(0,0,0,0.4)]" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/50 shadow-[0_0_2px_rgba(0,0,0,0.4)]" />
            </div>

            {/* Compact Live Dimension Pill in Apple Liquid Glass */}
            <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
              <span
                ref={dimensionPillRef}
                className={cn(
                  'inline-flex items-center px-2.5 py-0.5 rounded-full bg-black/60 backdrop-blur-xl border border-white/20 text-white text-[11px] font-mono font-medium tabular-nums tracking-tight whitespace-nowrap shadow-[0_4px_14px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.22)] transition-transform duration-150 ease-spring',
                  isDragging && 'scale-105 bg-black/75 border-white/30'
                )}
              >
                {Math.round(cropBox.w)} × {Math.round(cropBox.h)} px
              </span>
            </div>

            {/* Move / Pan interior area */}
            <div
              {...handleProps('move')}
              role="presentation"
              aria-label="Di chuyển vùng cắt"
              className="absolute inset-0 cursor-move pointer-events-auto touch-none z-10"
            />

            {/* 4 Edge Midpoint Handles (generous >= 28px hit areas) */}
            <div
              {...handleProps('n')}
              role="presentation"
              aria-label="Kéo cạnh trên"
              className="absolute -top-3.5 left-1/2 -translate-x-1/2 w-12 h-7 flex items-center justify-center cursor-ns-resize pointer-events-auto touch-none z-20 group"
            >
              <span className="w-7 h-[3.5px] rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring group-hover:scale-110" />
            </div>
            <div
              {...handleProps('s')}
              role="presentation"
              aria-label="Kéo cạnh dưới"
              className="absolute -bottom-3.5 left-1/2 -translate-x-1/2 w-12 h-7 flex items-center justify-center cursor-ns-resize pointer-events-auto touch-none z-20 group"
            >
              <span className="w-7 h-[3.5px] rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring group-hover:scale-110" />
            </div>
            <div
              {...handleProps('w')}
              role="presentation"
              aria-label="Kéo cạnh trái"
              className="absolute -left-3.5 top-1/2 -translate-y-1/2 w-7 h-12 flex items-center justify-center cursor-ew-resize pointer-events-auto touch-none z-20 group"
            >
              <span className="w-[3.5px] h-7 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring group-hover:scale-110" />
            </div>
            <div
              {...handleProps('e')}
              role="presentation"
              aria-label="Kéo cạnh phải"
              className="absolute -right-3.5 top-1/2 -translate-y-1/2 w-7 h-12 flex items-center justify-center cursor-ew-resize pointer-events-auto touch-none z-20 group"
            >
              <span className="w-[3.5px] h-7 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring group-hover:scale-110" />
            </div>

            {/* 4 Apple-style Thick L-Shaped Corner Handles (32x32px hit areas >= 24px) */}
            <div
              {...handleProps('nw')}
              role="presentation"
              aria-label="Kéo góc trên trái"
              className="absolute -top-[15px] -left-[15px] w-8 h-8 cursor-nwse-resize pointer-events-auto touch-none z-30 group"
            >
              <span className="absolute top-[12px] left-[12px] w-[18px] h-[3.5px] bg-white rounded-[1.5px] shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring origin-top-left group-hover:scale-110" />
              <span className="absolute top-[12px] left-[12px] w-[3.5px] h-[18px] bg-white rounded-[1.5px] shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring origin-top-left group-hover:scale-110" />
            </div>
            <div
              {...handleProps('ne')}
              role="presentation"
              aria-label="Kéo góc trên phải"
              className="absolute -top-[15px] -right-[15px] w-8 h-8 cursor-nesw-resize pointer-events-auto touch-none z-30 group"
            >
              <span className="absolute top-[12px] right-[12px] w-[18px] h-[3.5px] bg-white rounded-[1.5px] shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring origin-top-right group-hover:scale-110" />
              <span className="absolute top-[12px] right-[12px] w-[3.5px] h-[18px] bg-white rounded-[1.5px] shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring origin-top-right group-hover:scale-110" />
            </div>
            <div
              {...handleProps('sw')}
              role="presentation"
              aria-label="Kéo góc dưới trái"
              className="absolute -bottom-[15px] -left-[15px] w-8 h-8 cursor-nesw-resize pointer-events-auto touch-none z-30 group"
            >
              <span className="absolute bottom-[12px] left-[12px] w-[18px] h-[3.5px] bg-white rounded-[1.5px] shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring origin-bottom-left group-hover:scale-110" />
              <span className="absolute bottom-[12px] left-[12px] w-[3.5px] h-[18px] bg-white rounded-[1.5px] shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring origin-bottom-left group-hover:scale-110" />
            </div>
            <div
              {...handleProps('se')}
              role="presentation"
              aria-label="Kéo góc dưới phải"
              className="absolute -bottom-[15px] -right-[15px] w-8 h-8 cursor-nwse-resize pointer-events-auto touch-none z-30 group"
            >
              <span className="absolute bottom-[12px] right-[12px] w-[18px] h-[3.5px] bg-white rounded-[1.5px] shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring origin-bottom-right group-hover:scale-110" />
              <span className="absolute bottom-[12px] right-[12px] w-[3.5px] h-[18px] bg-white rounded-[1.5px] shadow-[0_1px_3px_rgba(0,0,0,0.6)] transition-transform duration-150 ease-spring origin-bottom-right group-hover:scale-110" />
            </div>
          </div>
        </div>
      </>
    );
  }
);
