import type {
  Annotation,
  PathAnnotation,
  Point,
  ShapeAnnotation,
  TextAnnotation,
} from './types';

export function hexToRgba(hex: string, alpha: number): string {
  const cleanHex = hex.replace('#', '');
  let r = 0;
  let g = 0;
  let b = 0;
  if (cleanHex.length === 3) {
    r = parseInt(cleanHex[0] + cleanHex[0], 16);
    g = parseInt(cleanHex[1] + cleanHex[1], 16);
    b = parseInt(cleanHex[2] + cleanHex[2], 16);
  } else if (cleanHex.length === 6) {
    r = parseInt(cleanHex.substring(0, 2), 16);
    g = parseInt(cleanHex.substring(2, 4), 16);
    b = parseInt(cleanHex.substring(4, 6), 16);
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  size: number
): void {
  const angle = Math.atan2(toY - fromY, toX - fromX);
  const headLength = Math.max(14, size * 2.8);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(
    toX - headLength * Math.cos(angle - Math.PI / 6),
    toY - headLength * Math.sin(angle - Math.PI / 6)
  );
  ctx.lineTo(
    toX - headLength * Math.cos(angle + Math.PI / 6),
    toY - headLength * Math.sin(angle + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.fill();
  ctx.restore();
}

export function distToSegment(p: Point, v: Point, w: Point): number {
  const l2 = (w.x - v.x) ** 2 + (w.y - v.y) ** 2;
  if (l2 === 0) return Math.hypot(p.x - v.x, p.y - v.y);
  let t = ((p.x - v.x) * (w.x - v.x) + (p.y - v.y) * (w.y - v.y)) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (v.x + t * (w.x - v.x)), p.y - (v.y + t * (w.y - v.y)));
}

export const MIN_TEXT_BOX_WIDTH = 48;
const DEFAULT_FONT_FAMILY =
  '"SF Pro Display", "SF Pro Text", "SF Pro", -apple-system, BlinkMacSystemFont, sans-serif';

export function getCanvasInvScale(canvas: HTMLCanvasElement | null): number {
  if (!canvas || canvas.width <= 0) return 1;
  const rect = canvas.getBoundingClientRect();
  if (!rect || rect.width <= 0) return 1;
  return canvas.width / rect.width;
}

export function buildTextFont(style: {
  fontSize?: number;
  fontFamily?: string;
  isBold?: boolean;
  isItalic?: boolean;
}): string {
  const fontSize = style.fontSize || 24;
  const weight = style.isBold ? '700' : '500';
  const fontStyle = style.isItalic ? 'italic' : 'normal';
  const family = style.fontFamily || DEFAULT_FONT_FAMILY;
  return `${fontStyle} ${weight} ${fontSize}px ${family}`;
}

export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth?: number
): string[] {
  const paragraphs = text.split('\n');
  if (maxWidth == null || maxWidth <= 0) {
    return paragraphs;
  }

  const wrapped: string[] = [];

  const breakLongWord = (word: string) => {
    let chunk = '';
    for (const ch of word) {
      if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
        wrapped.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    return chunk;
  };

  for (const para of paragraphs) {
    if (para === '') {
      wrapped.push('');
      continue;
    }
    if (ctx.measureText(para).width <= maxWidth) {
      wrapped.push(para);
      continue;
    }

    const tokens = para.match(/\S+\s*|\s+/g) || [para];
    let currentLine = '';

    for (const token of tokens) {
      const candidate = currentLine + token;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else if (!currentLine) {
        currentLine = breakLongWord(token);
      } else {
        wrapped.push(currentLine.replace(/\s+$/, ''));
        const trimmedToken = token.replace(/^\s+/, '');
        if (!trimmedToken) {
          currentLine = '';
        } else if (ctx.measureText(trimmedToken).width <= maxWidth) {
          currentLine = trimmedToken;
        } else {
          currentLine = breakLongWord(trimmedToken);
        }
      }
    }

    if (currentLine !== '' || wrapped.length === 0) {
      wrapped.push(currentLine);
    }
  }

  return wrapped;
}

export function measureTextBox(
  ctx: CanvasRenderingContext2D,
  t: TextAnnotation
): { textW: number; textH: number; lines: string[]; lineHeight: number } {
  const fontSize = t.fontSize || 24;
  const lineHeight = fontSize * 1.35;
  ctx.font = buildTextFont(t);

  if (t.width != null && t.width > 0) {
    const boxW = Math.max(MIN_TEXT_BOX_WIDTH, t.width);
    const lines = wrapTextLines(ctx, t.text, boxW);
    return {
      textW: boxW,
      textH: Math.max(1, lines.length) * lineHeight,
      lines,
      lineHeight,
    };
  }

  const lines = wrapTextLines(ctx, t.text);
  let maxW = 0;
  for (const l of lines) {
    const w = ctx.measureText(l).width;
    if (w > maxW) maxW = w;
  }
  return {
    textW: Math.max(MIN_TEXT_BOX_WIDTH, Math.ceil(maxW)),
    textH: Math.max(1, lines.length) * lineHeight,
    lines,
    lineHeight,
  };
}

export function measureInlineTextAutoWidth(
  canvas: HTMLCanvasElement | null,
  text: string,
  style: {
    fontSize: number;
    fontFamily: string;
    isBold: boolean;
    isItalic: boolean;
  },
  maxAvailableWidth: number
): number {
  const safeMax = Math.max(MIN_TEXT_BOX_WIDTH, Math.floor(maxAvailableWidth));
  const ctx = canvas?.getContext('2d');
  if (!ctx) return Math.min(safeMax, Math.max(MIN_TEXT_BOX_WIDTH, 120));

  ctx.save();
  ctx.font = buildTextFont(style);
  const sample = text.length > 0 ? text : 'Nhập văn bản...';
  let maxW = 0;
  for (const line of sample.split('\n')) {
    const w = ctx.measureText(line).width;
    if (w > maxW) maxW = w;
  }
  ctx.restore();

  // Add small caret breathing room so single-line typing doesn't prematurely wrap
  return Math.min(safeMax, Math.max(MIN_TEXT_BOX_WIDTH, Math.ceil(maxW) + 8));
}

export function isHitResizeHandle(
  canvas: HTMLCanvasElement | null,
  pt: Point,
  t: TextAnnotation
): boolean {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return false;
  const invScale = getCanvasInvScale(canvas);
  const padX = 10 * invScale;
  const padY = 6 * invScale;
  const { textW, textH } = measureTextBox(ctx, t);
  const handleX = t.x + textW + padX;
  const handleY = t.y + textH + padY;
  return Math.hypot(pt.x - handleX, pt.y - handleY) <= 14 * invScale;
}

export function isHitTextCloseBtn(
  canvas: HTMLCanvasElement | null,
  pt: Point,
  t: TextAnnotation
): boolean {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return false;
  const invScale = getCanvasInvScale(canvas);
  const padX = 10 * invScale;
  const padY = 6 * invScale;
  const { textW } = measureTextBox(ctx, t);
  const closeX = t.x + textW + padX;
  const closeY = t.y - padY;
  return Math.hypot(pt.x - closeX, pt.y - closeY) <= 14 * invScale;
}

export function getShapeVisualBounds(shape: ShapeAnnotation): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const rawX = Math.min(shape.startX, shape.endX);
  const rawY = Math.min(shape.startY, shape.endY);
  const rawW = Math.abs(shape.endX - shape.startX);
  const rawH = Math.abs(shape.endY - shape.startY);
  const halfStroke = (shape.strokeWidth || 0) / 2;

  if (shape.shapeVariant === 'star') {
    const cx = rawX + rawW / 2;
    const cy = rawY + rawH / 2;
    const outerR = Math.min(rawW, rawH) / 2;
    // Exact tight visual bounds of a 5-pointed star oriented with top vertex at -90°
    const halfW = outerR * Math.sin((2 * Math.PI) / 5); // outerR * 0.9511
    const topExtent = outerR;
    const bottomExtent = outerR * Math.cos(Math.PI / 5); // outerR * 0.8090
    return {
      x: cx - halfW - halfStroke,
      y: cy - topExtent - halfStroke,
      w: halfW * 2 + halfStroke * 2,
      h: topExtent + bottomExtent + halfStroke * 2,
    };
  }

  return {
    x: rawX - halfStroke,
    y: rawY - halfStroke,
    w: rawW + halfStroke * 2,
    h: rawH + halfStroke * 2,
  };
}

export function findAnnotationAt(
  canvas: HTMLCanvasElement | null,
  annotations: Annotation[],
  pt: Point
): Annotation | null {
  const invScale = getCanvasInvScale(canvas);
  const threshold = 12 * invScale;
  for (let i = annotations.length - 1; i >= 0; i--) {
    const a = annotations[i];
    if (a.type === 'pen' || a.type === 'highlighter') {
      const path = a as PathAnnotation;
      for (let j = 0; j < path.points.length - 1; j++) {
        if (distToSegment(pt, path.points[j], path.points[j + 1]) < threshold + a.strokeWidth) {
          return a;
        }
      }
    } else if (a.type === 'rect') {
      const bounds = getShapeVisualBounds(a as ShapeAnnotation);
      if (
        pt.x >= bounds.x - threshold &&
        pt.x <= bounds.x + bounds.w + threshold &&
        pt.y >= bounds.y - threshold &&
        pt.y <= bounds.y + bounds.h + threshold
      ) {
        return a;
      }
    } else if (a.type === 'arrow') {
      const shape = a as ShapeAnnotation;
      if (
        distToSegment(pt, { x: shape.startX, y: shape.startY }, { x: shape.endX, y: shape.endY }) <
        threshold + a.strokeWidth
      ) {
        return a;
      }
    } else if (a.type === 'text') {
      const t = a as TextAnnotation;
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        const { textW, textH } = measureTextBox(ctx, t);
        const pad = 8 * invScale;
        if (
          pt.x >= t.x - pad &&
          pt.x <= t.x + textW + pad &&
          pt.y >= t.y - pad &&
          pt.y <= t.y + textH + pad
        ) {
          return a;
        }
      }
    }
  }
  return null;
}

export function renderEditorCanvas(params: {
  canvas: HTMLCanvasElement;
  img: HTMLImageElement;
  naturalSize: { w: number; h: number };
  rotation: number;
  annotations: Annotation[];
  selectedAnnotationId: string | null;
  hiddenAnnotationId?: string | null;
  extraAnnotation?: Annotation | null;
}): void {
  const {
    canvas,
    img,
    naturalSize,
    rotation,
    annotations,
    selectedAnnotationId,
    hiddenAnnotationId,
    extraAnnotation,
  } = params;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const isRotated90or270 = rotation === 90 || rotation === 270;
  const targetW = isRotated90or270 ? naturalSize.h : naturalSize.w;
  const targetH = isRotated90or270 ? naturalSize.w : naturalSize.h;

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.clearRect(0, 0, targetW, targetH);

  ctx.save();
  ctx.translate(targetW / 2, targetH / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -naturalSize.w / 2, -naturalSize.h / 2, naturalSize.w, naturalSize.h);
  ctx.restore();

  const invScale = getCanvasInvScale(canvas);
  const allToDraw = extraAnnotation ? [...annotations, extraAnnotation] : annotations;

  for (const item of allToDraw) {
    if (hiddenAnnotationId && item.id === hiddenAnnotationId) continue;

    if (item.type === 'pen') {
      const path = item as PathAnnotation;
      if (path.points.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = path.color;
      ctx.lineWidth = path.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(path.points[0].x, path.points[0].y);
      for (let i = 1; i < path.points.length; i++) {
        ctx.lineTo(path.points[i].x, path.points[i].y);
      }
      ctx.stroke();
      ctx.restore();
    } else if (item.type === 'highlighter') {
      const path = item as PathAnnotation;
      if (path.points.length < 2) continue;
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.strokeStyle = hexToRgba(path.color, 0.45);
      ctx.lineWidth = Math.max(16, path.strokeWidth * 3);
      ctx.lineCap = 'square';
      ctx.lineJoin = 'bevel';
      ctx.beginPath();
      ctx.moveTo(path.points[0].x, path.points[0].y);
      for (let i = 1; i < path.points.length; i++) {
        ctx.lineTo(path.points[i].x, path.points[i].y);
      }
      ctx.stroke();
      ctx.restore();
    } else if (item.type === 'rect') {
      const shape = item as ShapeAnnotation;
      ctx.save();
      ctx.strokeStyle = shape.color;
      ctx.lineWidth = shape.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const x = Math.min(shape.startX, shape.endX);
      const y = Math.min(shape.startY, shape.endY);
      const w = Math.abs(shape.endX - shape.startX);
      const h = Math.abs(shape.endY - shape.startY);
      const variant = shape.shapeVariant || 'rect';

      ctx.beginPath();
      if (variant === 'roundRect') {
        ctx.roundRect(x, y, w, h, Math.min(16, w / 4, h / 4));
      } else if (variant === 'circle' || variant === 'ellipse') {
        ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
      } else if (variant === 'triangle') {
        ctx.moveTo(x + w / 2, y);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x, y + h);
        ctx.closePath();
      } else if (variant === 'star') {
        const cx = x + w / 2;
        const cy = y + h / 2;
        const outerR = Math.min(w, h) / 2;
        const innerR = outerR * 0.42;
        const points = 5;
        for (let pIdx = 0; pIdx < points * 2; pIdx++) {
          const r = pIdx % 2 === 0 ? outerR : innerR;
          const angle = (pIdx * Math.PI) / points - Math.PI / 2;
          const px = cx + r * Math.cos(angle);
          const py = cy + r * Math.sin(angle);
          if (pIdx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      } else {
        ctx.rect(x, y, w, h);
      }
      ctx.stroke();
      ctx.restore();
    } else if (item.type === 'arrow') {
      const shape = item as ShapeAnnotation;
      ctx.save();
      ctx.strokeStyle = shape.color;
      ctx.lineWidth = shape.strokeWidth;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(shape.startX, shape.startY);
      ctx.lineTo(shape.endX, shape.endY);
      ctx.stroke();
      drawArrowhead(ctx, shape.startX, shape.startY, shape.endX, shape.endY, shape.strokeWidth);
      ctx.restore();
    } else if (item.type === 'text') {
      const textItem = item as TextAnnotation;
      if (!textItem.text.trim()) continue;

      ctx.save();
      const { textW: boxW, lines, lineHeight } = measureTextBox(ctx, textItem);
      const align = textItem.textAlign || 'left';
      ctx.textAlign = align;

      const lineX =
        align === 'center'
          ? textItem.x + boxW / 2
          : align === 'right'
          ? textItem.x + boxW
          : textItem.x;

      const eff = textItem.effects;
      if (eff?.blurEnabled && (eff.blurRadius || 0) > 0) {
        ctx.filter = `blur(${eff.blurRadius}px)`;
      } else {
        ctx.filter = 'none';
      }

      if (eff?.shadowEnabled) {
        const angleRad = ((eff.shadowAngle || 45) * Math.PI) / 180;
        const dist = eff.shadowOffset || 2;
        ctx.shadowColor = eff.shadowColor || 'rgba(0,0,0,0.7)';
        ctx.shadowBlur = eff.shadowBlur ?? 4;
        ctx.shadowOffsetX = Math.round(dist * Math.cos(angleRad));
        ctx.shadowOffsetY = Math.round(dist * Math.sin(angleRad));
      } else {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
      }

      if (eff?.strokeEnabled && (eff.strokeWidth || 0) > 0) {
        ctx.strokeStyle = eff.strokeColor || '#000000';
        ctx.lineWidth = (eff.strokeWidth || 2) * 2;
        ctx.lineJoin = 'round';
        ctx.textBaseline = 'top';
        lines.forEach((line, index) => {
          ctx.strokeText(line, lineX, textItem.y + index * lineHeight);
        });
      }

      ctx.fillStyle = textItem.color;
      ctx.textBaseline = 'top';
      lines.forEach((line, index) => {
        ctx.fillText(line, lineX, textItem.y + index * lineHeight);
      });
      ctx.restore();
    }

    if (selectedAnnotationId === item.id) {
      ctx.save();
      const pad = 6 * invScale;
      ctx.strokeStyle = '#007AFF';
      ctx.lineWidth = 1.5 * invScale;

      if (item.type === 'rect') {
        ctx.setLineDash([5 * invScale, 5 * invScale]);
        const bounds = getShapeVisualBounds(item as ShapeAnnotation);
        ctx.beginPath();
        ctx.roundRect(
          bounds.x - pad,
          bounds.y - pad,
          bounds.w + pad * 2,
          bounds.h + pad * 2,
          6 * invScale
        );
        ctx.stroke();
      } else if (item.type === 'text') {
        const t = item as TextAnnotation;
        const { textW, textH } = measureTextBox(ctx, t);
        const padX = 10 * invScale;
        const padY = 6 * invScale;
        const boxX = t.x - padX;
        const boxY = t.y - padY;
        const boxW = textW + padX * 2;
        const boxH = textH + padY * 2;

        // Unified Apple #0A84FF selection frame (1:1 match with inline editing DOM box)
        ctx.fillStyle = 'rgba(10, 132, 255, 0.06)';
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, boxW, boxH, 10 * invScale);
        ctx.fill();

        ctx.strokeStyle = '#0A84FF';
        ctx.lineWidth = 1.5 * invScale;
        ctx.stroke();

        // Bottom-right circular resize handle (exact 12px Apple Keynote handle)
        const handleRadius = 6 * invScale;
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(boxX + boxW, boxY + boxH, handleRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0A84FF';
        ctx.lineWidth = 2 * invScale;
        ctx.stroke();

        // Top-right Apple Dark Studio close badge (16px diameter, subtle & cohesive)
        const closeX = boxX + boxW;
        const closeY = boxY;
        const closeRadius = 8 * invScale;
        ctx.fillStyle = 'rgba(22, 22, 27, 0.92)';
        ctx.beginPath();
        ctx.arc(closeX, closeY, closeRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = 1.2 * invScale;
        ctx.stroke();

        const crossHalf = 2.8 * invScale;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 1.5 * invScale;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(closeX - crossHalf, closeY - crossHalf);
        ctx.lineTo(closeX + crossHalf, closeY + crossHalf);
        ctx.moveTo(closeX + crossHalf, closeY - crossHalf);
        ctx.lineTo(closeX - crossHalf, closeY + crossHalf);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}
