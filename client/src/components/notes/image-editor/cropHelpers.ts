import type {
  Annotation,
  PathAnnotation,
  ShapeAnnotation,
  TextAnnotation,
} from './types';

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type CropDragMode = 'move' | 'nw' | 'ne' | 'se' | 'sw' | 'n' | 'e' | 's' | 'w';

export const CROP_ASPECT_PRESETS: ReadonlyArray<{ label: string; value: number | null }> = [
  { label: 'Tự do', value: null },
  { label: '1:1', value: 1 },
  { label: '4:3', value: 4 / 3 },
  { label: '16:9', value: 16 / 9 },
];

const DEFAULT_MIN_CROP_PX = 24;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

export function isSameAspectRatio(a: number | null, b: number | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return Math.abs(a - b) < 1e-4;
}

export function getRotatedCanvasSize(
  naturalSize: { w: number; h: number },
  rotation: number
): { w: number; h: number } {
  const isRot90 = rotation === 90 || rotation === 270;
  return {
    w: isRot90 ? naturalSize.h : naturalSize.w,
    h: isRot90 ? naturalSize.w : naturalSize.h,
  };
}

/**
 * Create a clean initial crop box covering the full image bounds
 * (or the maximum centered rectangle matching the requested aspect ratio).
 */
export function createInitialCropBox(
  canvasW: number,
  canvasH: number,
  aspectRatio: number | null = null
): CropRect {
  const safeW = Math.max(1, Math.round(canvasW));
  const safeH = Math.max(1, Math.round(canvasH));

  if (!aspectRatio) {
    return {
      x: 0,
      y: 0,
      w: safeW,
      h: safeH,
    };
  }

  let w = safeW;
  let h = w / aspectRatio;
  if (h > safeH) {
    h = safeH;
    w = h * aspectRatio;
  }
  w = clamp(Math.round(w), 1, safeW);
  h = clamp(Math.round(h), 1, safeH);

  return {
    x: Math.round((safeW - w) / 2),
    y: Math.round((safeH - h) / 2),
    w,
    h,
  };
}

/**
 * Immediately adjust the crop box to strictly match a selected aspect ratio,
 * preserving its center and staying cleanly within [0, canvasW] x [0, canvasH].
 */
export function applyAspectRatioToCropBox(
  currentBox: CropRect,
  canvasW: number,
  canvasH: number,
  aspectRatio: number | null
): CropRect {
  if (!aspectRatio || canvasW <= 0 || canvasH <= 0) {
    return clampCropBox(currentBox, canvasW, canvasH);
  }

  const minSize = Math.min(DEFAULT_MIN_CROP_PX, canvasW, canvasH);
  const cx = currentBox.x + currentBox.w / 2;
  const cy = currentBox.y + currentBox.h / 2;

  // Preserve visual area when switching between presets so the box doesn't shrink on repeated clicks
  const currentArea = Math.max(minSize * minSize, currentBox.w * currentBox.h);
  let w = Math.sqrt(currentArea * aspectRatio);
  let h = w / aspectRatio;

  // Clamp strictly inside canvas bounds while preserving exact aspect ratio
  if (w > canvasW) {
    w = canvasW;
    h = w / aspectRatio;
  }
  if (h > canvasH) {
    h = canvasH;
    w = h * aspectRatio;
  }

  // Enforce minimum dimensions
  const minW = Math.min(canvasW, Math.max(minSize, minSize * aspectRatio));
  const minH = Math.min(canvasH, Math.max(minSize, minSize / aspectRatio));
  if (w < minW) {
    w = minW;
    h = w / aspectRatio;
  }
  if (h < minH) {
    h = minH;
    w = h * aspectRatio;
  }
  if (w > canvasW) {
    w = canvasW;
    h = w / aspectRatio;
  }
  if (h > canvasH) {
    h = canvasH;
    w = h * aspectRatio;
  }

  const finalW = Math.max(1, Math.min(canvasW, Math.round(w)));
  const finalH = Math.max(1, Math.min(canvasH, Math.round(h)));
  const x = Math.round(clamp(cx - finalW / 2, 0, canvasW - finalW));
  const y = Math.round(clamp(cy - finalH / 2, 0, canvasH - finalH));

  return { x, y, w: finalW, h: finalH };
}

export function clampCropBox(box: CropRect, canvasW: number, canvasH: number): CropRect {
  const safeW = Math.max(1, Math.round(canvasW));
  const safeH = Math.max(1, Math.round(canvasH));
  const minSize = Math.min(DEFAULT_MIN_CROP_PX, safeW, safeH);

  const w = Math.round(clamp(box.w, minSize, safeW));
  const h = Math.round(clamp(box.h, minSize, safeH));
  const x = Math.round(clamp(box.x, 0, safeW - w));
  const y = Math.round(clamp(box.y, 0, safeH - h));

  return { x, y, w, h };
}

/**
 * Compute the next crop rectangle for any drag handle (move, 4 corners, 4 edges).
 * Strictly enforces canvas bounds and, when locked, exact aspect ratio for ALL handles.
 */
export function computeResizedCropBox(
  init: CropRect,
  mode: CropDragMode,
  dx: number,
  dy: number,
  canvasW: number,
  canvasH: number,
  aspectRatio: number | null
): CropRect {
  if (canvasW <= 0 || canvasH <= 0) return init;

  const minSize = Math.min(DEFAULT_MIN_CROP_PX, canvasW, canvasH);

  // 1. Move (pan) inside bounds
  if (mode === 'move') {
    const x = clamp(init.x + dx, 0, canvasW - init.w);
    const y = clamp(init.y + dy, 0, canvasH - init.h);
    return {
      x: Math.round(x),
      y: Math.round(y),
      w: Math.round(init.w),
      h: Math.round(init.h),
    };
  }

  // 2. Freeform resize (no aspect ratio lock)
  if (!aspectRatio) {
    let left = init.x;
    let top = init.y;
    let right = init.x + init.w;
    let bottom = init.y + init.h;

    if (mode.includes('w')) {
      left = clamp(init.x + dx, 0, right - minSize);
    }
    if (mode.includes('e')) {
      right = clamp(init.x + init.w + dx, left + minSize, canvasW);
    }
    if (mode.includes('n')) {
      top = clamp(init.y + dy, 0, bottom - minSize);
    }
    if (mode.includes('s')) {
      bottom = clamp(init.y + init.h + dy, top + minSize, canvasH);
    }

    return {
      x: Math.round(left),
      y: Math.round(top),
      w: Math.max(1, Math.round(right - left)),
      h: Math.max(1, Math.round(bottom - top)),
    };
  }

  // 3. Aspect-ratio locked resize
  const isCorner = mode.length === 2;

  if (isCorner) {
    const anchorX = mode.includes('w') ? init.x + init.w : init.x;
    const anchorY = mode.includes('n') ? init.y + init.h : init.y;

    const availW = mode.includes('w') ? anchorX : canvasW - anchorX;
    const availH = mode.includes('n') ? anchorY : canvasH - anchorY;

    const rawW = mode.includes('w') ? init.w - dx : init.w + dx;
    const rawH = mode.includes('n') ? init.h - dy : init.h + dy;

    // Choose whichever axis changed more proportionally so diagonal dragging feels natural
    const relW = Math.abs(rawW - init.w) / Math.max(1, init.w);
    const relH = Math.abs(rawH - init.h) / Math.max(1, init.h);
    const desiredW = relW >= relH ? rawW : rawH * aspectRatio;

    const maxFitW = Math.min(availW, availH * aspectRatio);
    const minFitW = Math.min(maxFitW, Math.max(minSize, minSize * aspectRatio));
    const w = clamp(desiredW, minFitW, maxFitW);
    const h = w / aspectRatio;

    const x = mode.includes('w') ? anchorX - w : anchorX;
    const y = mode.includes('n') ? anchorY - h : anchorY;

    return {
      x: Math.round(clamp(x, 0, canvasW - Math.max(1, Math.round(w)))),
      y: Math.round(clamp(y, 0, canvasH - Math.max(1, Math.round(h)))),
      w: Math.max(1, Math.round(w)),
      h: Math.max(1, Math.round(h)),
    };
  }

  // Edge handles with aspect ratio lock (expand/contract symmetrically on perpendicular axis)
  if (mode === 'n' || mode === 's') {
    const anchorY = mode === 'n' ? init.y + init.h : init.y;
    const availH = mode === 'n' ? anchorY : canvasH - anchorY;
    const rawH = mode === 'n' ? init.h - dy : init.h + dy;
    const cx = init.x + init.w / 2;

    const maxFitH = Math.min(availH, canvasW / aspectRatio);
    const minFitH = Math.min(maxFitH, Math.max(minSize, minSize / aspectRatio));
    const h = clamp(rawH, minFitH, maxFitH);
    const w = h * aspectRatio;

    const x = clamp(cx - w / 2, 0, canvasW - w);
    const y = mode === 'n' ? anchorY - h : anchorY;

    return {
      x: Math.round(x),
      y: Math.round(clamp(y, 0, canvasH - Math.max(1, Math.round(h)))),
      w: Math.max(1, Math.round(w)),
      h: Math.max(1, Math.round(h)),
    };
  }

  // mode === 'w' || mode === 'e'
  const anchorX = mode === 'w' ? init.x + init.w : init.x;
  const availW = mode === 'w' ? anchorX : canvasW - anchorX;
  const rawW = mode === 'w' ? init.w - dx : init.w + dx;
  const cy = init.y + init.h / 2;

  const maxFitW = Math.min(availW, canvasH * aspectRatio);
  const minFitW = Math.min(maxFitW, Math.max(minSize, minSize * aspectRatio));
  const w = clamp(rawW, minFitW, maxFitW);
  const h = w / aspectRatio;

  const x = mode === 'w' ? anchorX - w : anchorX;
  const y = clamp(cy - h / 2, 0, canvasH - h);

  return {
    x: Math.round(clamp(x, 0, canvasW - Math.max(1, Math.round(w)))),
    y: Math.round(y),
    w: Math.max(1, Math.round(w)),
    h: Math.max(1, Math.round(h)),
  };
}

/**
 * Render ONLY the base image (applying current rotation, excluding annotations)
 * sliced cleanly to cropBox and return a PNG data URL.
 */
export function cropBaseImageToDataUrl(
  img: HTMLImageElement,
  naturalSize: { w: number; h: number },
  rotation: number,
  cropBox: CropRect
): { dataUrl: string; width: number; height: number } | null {
  const { w: targetW, h: targetH } = getRotatedCanvasSize(naturalSize, rotation);
  if (targetW <= 0 || targetH <= 0) return null;

  const safeBox = clampCropBox(cropBox, targetW, targetH);
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = safeBox.w;
  cropCanvas.height = safeBox.h;
  const ctx = cropCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.translate(targetW / 2 - safeBox.x, targetH / 2 - safeBox.y);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -naturalSize.w / 2, -naturalSize.h / 2, naturalSize.w, naturalSize.h);
  ctx.restore();

  const dataUrl = cropCanvas.toDataURL('image/png');
  cropCanvas.width = 0;
  cropCanvas.height = 0;

  return {
    dataUrl,
    width: safeBox.w,
    height: safeBox.h,
  };
}

/**
 * Transform/offset existing annotations into the cropped coordinate space,
 * dropping annotations that fall completely outside the cropped region.
 */
export function transformAnnotationsForCrop(
  annotations: Annotation[],
  cropBox: CropRect
): Annotation[] {
  const { x: ox, y: oy, w: cropW, h: cropH } = cropBox;
  const result: Annotation[] = [];

  for (const item of annotations) {
    if (item.type === 'pen' || item.type === 'highlighter') {
      const path = item as PathAnnotation;
      if (path.points.length === 0) continue;

      const pad = Math.max(8, path.strokeWidth * (item.type === 'highlighter' ? 1.5 : 0.6));
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      const shiftedPoints = path.points.map((pt) => {
        const nx = pt.x - ox;
        const ny = pt.y - oy;
        if (nx < minX) minX = nx;
        if (nx > maxX) maxX = nx;
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
        return { x: nx, y: ny };
      });

      const intersects =
        maxX + pad >= 0 && minX - pad <= cropW && maxY + pad >= 0 && minY - pad <= cropH;
      if (intersects) {
        result.push({
          ...path,
          points: shiftedPoints,
        });
      }
    } else if (item.type === 'rect' || item.type === 'arrow') {
      const shape = item as ShapeAnnotation;
      const startX = shape.startX - ox;
      const startY = shape.startY - oy;
      const endX = shape.endX - ox;
      const endY = shape.endY - oy;

      const pad = Math.max(12, shape.strokeWidth * 2);
      const minX = Math.min(startX, endX);
      const maxX = Math.max(startX, endX);
      const minY = Math.min(startY, endY);
      const maxY = Math.max(startY, endY);

      const intersects =
        maxX + pad >= 0 && minX - pad <= cropW && maxY + pad >= 0 && minY - pad <= cropH;
      if (intersects) {
        result.push({
          ...shape,
          startX,
          startY,
          endX,
          endY,
        });
      }
    } else if (item.type === 'text') {
      const textItem = item as TextAnnotation;
      const nx = textItem.x - ox;
      const ny = textItem.y - oy;
      const lineCount = Math.max(1, textItem.text.split('\n').length);
      const estW = Math.max(textItem.width || 120, textItem.fontSize * 2);
      const estH = lineCount * (textItem.fontSize || 24) * 1.35;

      const intersects =
        nx + estW >= 0 && nx <= cropW && ny + estH >= 0 && ny <= cropH;
      if (intersects) {
        result.push({
          ...textItem,
          x: nx,
          y: ny,
        });
      }
    }
  }

  return result;
}

/**
 * Rotate all annotations 90° clockwise in sync with the canvas rotation:
 * (x, y) -> (oldH - y, x)
 */
export function rotateAnnotations90CW(
  annotations: Annotation[],
  oldH: number
): Annotation[] {
  return annotations.map((item) => {
    if (item.type === 'pen' || item.type === 'highlighter') {
      const path = item as PathAnnotation;
      return {
        ...path,
        points: path.points.map((p) => ({
          x: oldH - p.y,
          y: p.x,
        })),
      };
    }
    if (item.type === 'rect' || item.type === 'arrow') {
      const shape = item as ShapeAnnotation;
      return {
        ...shape,
        startX: oldH - shape.startY,
        startY: shape.startX,
        endX: oldH - shape.endY,
        endY: shape.endX,
      };
    }
    const textItem = item as TextAnnotation;
    return {
      ...textItem,
      x: oldH - textItem.y,
      y: textItem.x,
    };
  });
}

/**
 * Rotate a crop rectangle 90° clockwise from (oldW, oldH) into (oldH, oldW).
 */
export function rotateCropBox90CW(
  box: CropRect,
  oldW: number,
  oldH: number
): CropRect {
  return clampCropBox(
    {
      x: oldH - (box.y + box.h),
      y: box.x,
      w: box.h,
      h: box.w,
    },
    oldH,
    oldW
  );
}
