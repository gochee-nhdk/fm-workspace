import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import {
  SFPencil,
  SFHighlighter,
  SFSquare,
  SFArrowRight,
  SFTextformat,
  SFEraser,
  SFArrowClockwise,
  SFCheckmark,
  SFXmark,
  SFTrash,
  SFBold,
  SFItalic,
  SFChevronDown,
  SFEyedropper,
  SFTextAlignleft,
  SFTextAligncenter,
  SFTextAlignright,
  SFSparkles,
} from '@/components/ui/AppleIcon';
import { downloadImage, copyImageToClipboard } from '@/services/noteImageService';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { motionTokens } from '@/lib/motion';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import toast from 'react-hot-toast';
import {
  type AnnotationTool,
  type ShapeVariant,
  type Point,
  type BaseAnnotation,
  type PathAnnotation,
  type ShapeAnnotation,
  type TextEffects,
  type TextAnnotation,
  type Annotation,
  type ImageEditorModalProps,
  PRESET_COLORS,
  FONT_FAMILIES,
} from './image-editor/types';
import {
  MIN_TEXT_BOX_WIDTH,
  getCanvasLogicalSize,
  measureTextBox,
  measureInlineTextAutoWidth,
  isHitResizeHandle as checkHitResizeHandle,
  isHitTextCloseBtn as checkHitTextCloseBtn,
  isHitTextMoveHandle as checkHitTextMoveHandle,
  findAnnotationAt as locateAnnotationAt,
  renderEditorCanvas,
} from './image-editor/canvasHelpers';
import { ImageEditorHeader } from './image-editor/ImageEditorHeader';
import { CropOverlay } from './image-editor/CropOverlay';
import {
  type CropRect,
  CROP_ASPECT_PRESETS,
  isSameAspectRatio,
  getRotatedCanvasSize,
  clampCropBox,
  createInitialCropBox,
  applyAspectRatioToCropBox,
  cropBaseImageToDataUrl,
  transformAnnotationsForCrop,
  rotateAnnotations90CW,
  rotateCropBox90CW,
} from './image-editor/cropHelpers';

interface EditorSnapshot {
  annotations: Annotation[];
  imageUrl: string;
  naturalSize: { w: number; h: number };
  rotation: number;
  hasCropped: boolean;
}

export type {
  AnnotationTool,
  ShapeVariant,
  Point,
  BaseAnnotation,
  PathAnnotation,
  ShapeAnnotation,
  TextEffects,
  TextAnnotation,
  Annotation,
  ImageEditorModalProps,
};

const SPRING_ICON_BTN =
  'touch-manipulation transition-[transform,background-color,color,box-shadow,border-color,opacity] duration-200 ease-spring hover:scale-[1.06] active:scale-[0.90] cursor-pointer';

const SPRING_COMPACT_BTN =
  'touch-manipulation transition-[transform,background-color,color,box-shadow,border-color,opacity] duration-200 ease-spring hover:scale-[1.04] active:scale-[0.92] cursor-pointer';

const SPRING_SWATCH_BTN =
  'touch-manipulation transition-[transform,box-shadow,border-color] duration-200 ease-bounce active:scale-[0.88] cursor-pointer';

export const ImageEditorModal: React.FC<ImageEditorModalProps> = ({
  isOpen,
  onClose,
  image,
  onSave,
}) => {
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit + 10);

  // Lock body scroll while editor modal is active
  useEffect(() => {
    if (shouldRender) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [shouldRender]);

  // Current active tool (toggling off active tool switches directly to 'select' mode)
  const [activeTool, setActiveTool] = useState<AnnotationTool>('pen');
  const [selectedShapeVariant, setSelectedShapeVariant] = useState<ShapeVariant>('rect');
  const [isShapeMenuOpen, setIsShapeMenuOpen] = useState<boolean>(false);
  const shapeMenuRef = useRef<HTMLDivElement>(null);
  const [selectedColor, setSelectedColor] = useState<string>('#EF4444');
  const [selectedStrokeWidth, setSelectedStrokeWidth] = useState<number>(6);
  const strokeWidthDisplayRef = useRef<HTMLSpanElement | null>(null);
  const strokeWidthDotRef = useRef<HTMLSpanElement | null>(null);

  // Advanced Color Picker state
  const [isColorPickerOpen, setIsColorPickerOpen] = useState<boolean>(false);
  const [customHexInput, setCustomHexInput] = useState<string>('#EF4444');
  const colorPickerRef = useRef<HTMLDivElement>(null);

  // Text Typography & Effects state
  const [selectedFontSize, setSelectedFontSize] = useState<number>(24);
  const [selectedFontFamily, setSelectedFontFamily] = useState<string>(FONT_FAMILIES[0].value);
  const [selectedTextAlign, setSelectedTextAlign] = useState<'left' | 'center' | 'right'>('left');
  const [isFontDropdownOpen, setIsFontDropdownOpen] = useState<boolean>(false);
  const fontDropdownRef = useRef<HTMLDivElement>(null);
  const [isBold, setIsBold] = useState<boolean>(true);
  const [isItalic, setIsItalic] = useState<boolean>(false);

  // Text Effects Popover state
  const [isTextEffectsOpen, setIsTextEffectsOpen] = useState<boolean>(false);
  const textEffectsRef = useRef<HTMLDivElement>(null);
  const [textEffects, setTextEffects] = useState<TextEffects>({
    shadowEnabled: false,
    shadowColor: 'rgba(0,0,0,0.7)',
    shadowBlur: 6,
    shadowOffset: 2,
    shadowAngle: 45,
    strokeEnabled: false,
    strokeColor: '#000000',
    strokeWidth: 2,
    blurEnabled: false,
    blurRadius: 0,
  });

  const [rotation, setRotation] = useState<number>(0); // 0, 90, 180, 270

  // Annotation & Undo/Redo Snapshot states (preserves history across crops)
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [history, setHistory] = useState<EditorSnapshot[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const currentImageUrlRef = useRef<string>('');

  // Selected annotation for moving / dragging / resizing in 'select' / 'text' mode
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [isDraggingSelected, setIsDraggingSelected] = useState<boolean>(false);
  const [isResizingText, setIsResizingText] = useState<boolean>(false);
  const dragStartPointRef = useRef<Point | null>(null);
  const dragOriginalAnnotationRef = useRef<Annotation | null>(null);
  const hasDraggedRef = useRef<boolean>(false);

  // Active drawing interaction
  const [isDrawing, setIsDrawing] = useState<boolean>(false);
  const currentPathRef = useRef<Point[]>([]);
  const shapeStartRef = useRef<Point | null>(null);
  const activeAnnotationRef = useRef<Annotation | null>(null);

  // In-image inline direct text editing state
  const [activeInlineText, setActiveInlineText] = useState<{
    id?: string;
    type: 'text';
    canvasX: number;
    canvasY: number;
    width?: number;
    isFixedWidth: boolean;
    text: string;
  } | null>(null);
  const [isInlineColorOpen, setIsInlineColorOpen] = useState<boolean>(false);
  const inlineColorRef = useRef<HTMLDivElement>(null);
  const inlineBoxContainerRef = useRef<HTMLDivElement>(null);
  const inlineFrameRef = useRef<HTMLDivElement>(null);
  const inlineTextValueRef = useRef<string>('');
  const isInlineComposingRef = useRef<boolean>(false);
  const liveDragAnnotationRef = useRef<Annotation | null>(null);
  const canvasDragRafRef = useRef<number>(0);

  // Apple Liquid Glass popover spring enter/exit lifecycle
  const inlineColorPresence = useAnimatedPresence(
    isInlineColorOpen && Boolean(activeInlineText),
    motionTokens.duration.hover
  );
  const shapeMenuPresence = useAnimatedPresence(isShapeMenuOpen, motionTokens.duration.hover);
  const colorPickerPresence = useAnimatedPresence(isColorPickerOpen, motionTokens.duration.hover);
  const fontDropdownPresence = useAnimatedPresence(isFontDropdownOpen, motionTokens.duration.hover);
  const textEffectsPresence = useAnimatedPresence(isTextEffectsOpen, motionTokens.duration.hover);
  const [inlineDragMode, setInlineDragMode] = useState<'move' | 'resize-x' | 'resize-xy' | null>(null);
  const inlineDragStartRef = useRef<{
    clientX: number;
    clientY: number;
    canvasX: number;
    canvasY: number;
    width: number;
    fontSize: number;
  } | null>(null);

  // Loaded Image state
  const [imgLoaded, setImgLoaded] = useState<boolean>(false);
  const [hasCropped, setHasCropped] = useState<boolean>(false);
  const imageElementRef = useRef<HTMLImageElement | null>(null);
  const originalImageUrlRef = useRef<string>('');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const supportsEyeDropper = typeof window !== 'undefined' && 'EyeDropper' in window;

  // Crop states
  const [cropBox, setCropBox] = useState<CropRect | null>(null);
  const liveCropBoxRef = useRef<CropRect | null>(null);
  const [cropAspectRatio, setCropAspectRatio] = useState<number | null>(null);

  // Canvas DOM refs & measured stage interior size (ensures 1:1 exact canvas & CropOverlay bounds)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [isSaving, setIsSaving] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  // Measure canvas workspace stage interior dimensions (excluding padding)
  useEffect(() => {
    if (!shouldRender) return;
    const el = containerRef.current;
    if (!el) return;

    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft || '0') + parseFloat(style.paddingRight || '0');
      const padY = parseFloat(style.paddingTop || '0') + parseFloat(style.paddingBottom || '0');
      const w = Math.max(0, Math.floor(el.clientWidth - padX));
      const h = Math.max(0, Math.floor(el.clientHeight - padY));
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [shouldRender]);

  const isDirty =
    annotations.length > 0 ||
    rotation !== 0 ||
    hasCropped ||
    Boolean(activeInlineText?.text.trim());

  const handleRequestClose = useCallback(() => {
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  }, [isDirty, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDiscardOpen(false);
    }
  }, [isOpen]);

  // Close dropdowns & popovers when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (fontDropdownRef.current && !fontDropdownRef.current.contains(target)) {
        setIsFontDropdownOpen(false);
      }
      if (colorPickerRef.current && !colorPickerRef.current.contains(target)) {
        setIsColorPickerOpen(false);
      }
      if (textEffectsRef.current && !textEffectsRef.current.contains(target)) {
        setIsTextEffectsOpen(false);
      }
      if (shapeMenuRef.current && !shapeMenuRef.current.contains(target)) {
        setIsShapeMenuOpen(false);
      }
      if (inlineColorRef.current && !inlineColorRef.current.contains(target)) {
        setIsInlineColorOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Tool toggle handler: clicking the active tool toggles it off and switches back to 'select' mode
  const handleSelectTool = (tool: AnnotationTool) => {
    if (activeInlineText) {
      commitActiveInlineText();
    }
    if (activeTool === tool && tool !== 'select') {
      setActiveTool('select');
      toast('Đã về chế độ trỏ chuột di chuyển', { icon: '👆', duration: 1500 });
    } else {
      if (tool !== 'crop') {
        setCropBox(null);
        liveCropBoxRef.current = null;
        setCropAspectRatio(null);
      }
      if (tool !== 'select' && tool !== 'text') {
        setSelectedAnnotationId(null);
      }
      setActiveTool(tool);
    }
  };

  const handleColorChange = (col: string) => {
    setSelectedColor(col);
    setCustomHexInput(col);
    if (selectedAnnotationId) {
      const updated = annotations.map((a) => (a.id === selectedAnnotationId ? { ...a, color: col } : a));
      pushState(updated);
    }
  };

  const handleStrokeWidthChange = (val: number) => {
    setSelectedStrokeWidth(val);
    if (strokeWidthDisplayRef.current) {
      strokeWidthDisplayRef.current.textContent = `${val}px`;
    }
    if (strokeWidthDotRef.current) {
      const sz = Math.min(14, Math.max(3, val * 0.5));
      strokeWidthDotRef.current.style.width = `${sz}px`;
      strokeWidthDotRef.current.style.height = `${sz}px`;
    }
    if (selectedAnnotationId) {
      const updated = annotations.map((a) => (a.id === selectedAnnotationId ? { ...a, strokeWidth: val } : a));
      pushState(updated);
    }
  };

  // Load image element
  useEffect(() => {
    if (!isOpen || !image.url) {
      imageCacheRef.current.clear();
      return;
    }

    setImgLoaded(false);
    setHasCropped(false);
    setAnnotations([]);
    setHistory([]);
    setHistoryIndex(0);
    setRotation(0);
    setActiveInlineText(null);
    setIsInlineColorOpen(false);
    setSelectedAnnotationId(null);
    setCropBox(null);
    liveCropBoxRef.current = null;
    setCropAspectRatio(null);
    setActiveTool('select');
    originalImageUrlRef.current = image.url;
    currentImageUrlRef.current = image.url;
    imageCacheRef.current.clear();

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const initSize = { w: img.naturalWidth || 800, h: img.naturalHeight || 600 };
      imageElementRef.current = img;
      imageCacheRef.current.set(image.url, img);
      setNaturalSize(initSize);
      setHistory([
        {
          annotations: [],
          imageUrl: image.url,
          naturalSize: initSize,
          rotation: 0,
          hasCropped: false,
        },
      ]);
      setHistoryIndex(0);
      setImgLoaded(true);
    };
    img.onerror = () => {
      toast.error('Không thể nạp hình ảnh để chỉnh sửa');
    };
    img.src = image.url;
  }, [isOpen, image.url]);

  // Auto-grow inline textarea height to exact DOM scrollHeight so long/wrapped text is NEVER clipped
  const syncInlineTextareaHeight = useCallback(() => {
    const el = inlineTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  // Focus inline textarea when newly opened & initialize uncontrolled IME value ref
  const activeInlineTextIdKey = activeInlineText ? `${activeInlineText.id || 'new'}` : null;
  useEffect(() => {
    if (activeInlineTextIdKey && inlineTextareaRef.current) {
      inlineTextValueRef.current = activeInlineText?.text ?? '';
      isInlineComposingRef.current = false;
      inlineTextareaRef.current.focus();
      syncInlineTextareaHeight();
    }
  }, [activeInlineTextIdKey, syncInlineTextareaHeight]);

  // Keep textarea height in sync whenever width, font size, style, stage size, or text changes
  useEffect(() => {
    if (activeInlineText) {
      syncInlineTextareaHeight();
    }
  }, [
    activeInlineText?.text,
    activeInlineText?.width,
    selectedFontSize,
    selectedFontFamily,
    isBold,
    isItalic,
    stageSize.w,
    stageSize.h,
    syncInlineTextareaHeight,
  ]);

  // Global pointer tracking for zero-lag 120fps GPU inline text box drag-to-move & circular resize handles
  useEffect(() => {
    if (!inlineDragMode) return;
    const start = inlineDragStartRef.current;
    const canvas = canvasRef.current;
    if (!start || !canvas) return;

    // Cache layout metrics ONCE at drag start (eliminates layout thrashing on every mousemove)
    const rect = canvas.getBoundingClientRect();
    const { w: logicalW, h: logicalH } = getCanvasLogicalSize(canvas);
    if (!rect.width || !rect.height || !logicalW || !logicalH) return;
    const scaleX = logicalW / rect.width;
    const scaleY = logicalH / rect.height;
    const invScaleX = rect.width / logicalW;
    const invScaleY = rect.height / logicalH;

    let rafId = 0;
    let latestClientX = start.clientX;
    let latestClientY = start.clientY;
    let finalCanvasX = start.canvasX;
    let finalCanvasY = start.canvasY;
    let finalWidth = start.width;
    let finalFontSize = start.fontSize;
    let hasMoved = false;

    const flushFrame = () => {
      rafId = 0;
      const dxCanvas = (latestClientX - start.clientX) * scaleX;
      const dyCanvas = (latestClientY - start.clientY) * scaleY;

      if (inlineDragMode === 'move') {
        const nextX = Math.max(0, Math.min(logicalW - 40, start.canvasX + dxCanvas));
        const nextY = Math.max(0, Math.min(logicalH - 24, start.canvasY + dyCanvas));
        finalCanvasX = nextX;
        finalCanvasY = nextY;
        const clampedDxScreen = (nextX - start.canvasX) * invScaleX;
        const clampedDyScreen = (nextY - start.canvasY) * invScaleY;
        if (inlineBoxContainerRef.current) {
          inlineBoxContainerRef.current.style.transform = `translate3d(${clampedDxScreen}px, ${clampedDyScreen}px, 0)`;
        }
      } else if (inlineDragMode === 'resize-x') {
        const nextW = Math.max(
          MIN_TEXT_BOX_WIDTH,
          Math.min(logicalW - start.canvasX, Math.round(start.width + dxCanvas))
        );
        finalWidth = nextW;
        if (inlineFrameRef.current) {
          inlineFrameRef.current.style.width = `${Math.max(MIN_TEXT_BOX_WIDTH * invScaleX, nextW * invScaleX) + 20}px`;
        }
        syncInlineTextareaHeight();
      } else if (inlineDragMode === 'resize-xy') {
        const nextW = Math.max(
          MIN_TEXT_BOX_WIDTH,
          Math.min(logicalW - start.canvasX, Math.round(start.width + dxCanvas))
        );
        const nextFont = Math.min(80, Math.max(10, Math.round(start.fontSize + dyCanvas * 0.2)));
        finalWidth = nextW;
        finalFontSize = nextFont;
        if (inlineFrameRef.current) {
          inlineFrameRef.current.style.width = `${Math.max(MIN_TEXT_BOX_WIDTH * invScaleX, nextW * invScaleX) + 20}px`;
        }
        if (inlineTextareaRef.current) {
          inlineTextareaRef.current.style.fontSize = `${Math.max(8, nextFont * invScaleX)}px`;
        }
        syncInlineTextareaHeight();
      }
    };

    const scheduleMove = (clientX: number, clientY: number) => {
      hasMoved = true;
      latestClientX = clientX;
      latestClientY = clientY;
      if (!rafId) {
        rafId = requestAnimationFrame(flushFrame);
      }
    };

    const onMouseMove = (e: MouseEvent) => scheduleMove(e.clientX, e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) scheduleMove(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onEnd = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
        flushFrame();
      }
      if (inlineDragMode === 'move') {
        if (inlineBoxContainerRef.current) {
          inlineBoxContainerRef.current.style.transform = '';
        }
        if (hasMoved) {
          const committedX = finalCanvasX;
          const committedY = finalCanvasY;
          setActiveInlineText((prev) =>
            prev ? { ...prev, canvasX: committedX, canvasY: committedY } : null
          );
        }
      } else if (inlineDragMode === 'resize-x' && hasMoved) {
        const committedW = finalWidth;
        setActiveInlineText((prev) =>
          prev ? { ...prev, width: committedW, isFixedWidth: true } : null
        );
      } else if (inlineDragMode === 'resize-xy' && hasMoved) {
        const committedW = finalWidth;
        const committedFont = finalFontSize;
        setActiveInlineText((prev) =>
          prev ? { ...prev, width: committedW, isFixedWidth: true } : null
        );
        setSelectedFontSize(committedFont);
      }
      setInlineDragMode(null);
      inlineDragStartRef.current = null;
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (inlineBoxContainerRef.current) {
        inlineBoxContainerRef.current.style.transform = '';
      }
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onEnd);
    };
  }, [inlineDragMode]);

  // Handle undo/redo state management (full snapshot history including crops)
  const pushSnapshot = useCallback(
    (snapshot: EditorSnapshot) => {
      setHistory((prev) => {
        const trimmed = prev.slice(0, historyIndex + 1);
        return [...trimmed, snapshot];
      });
      setHistoryIndex((prev) => prev + 1);
      setAnnotations(snapshot.annotations);
    },
    [historyIndex]
  );

  const pushState = useCallback(
    (newAnnotations: Annotation[]) => {
      pushSnapshot({
        annotations: newAnnotations,
        imageUrl: currentImageUrlRef.current || originalImageUrlRef.current,
        naturalSize,
        rotation,
        hasCropped,
      });
    },
    [pushSnapshot, naturalSize, rotation, hasCropped]
  );

  const applySnapshot = useCallback((snap: EditorSnapshot) => {
    setSelectedAnnotationId(null);
    setActiveInlineText(null);
    setIsInlineColorOpen(false);
    setCropBox(null);
    liveCropBoxRef.current = null;
    setCropAspectRatio(null);
    setActiveTool((prev) => (prev === 'crop' ? 'select' : prev));

    const finalize = (imgEl: HTMLImageElement) => {
      imageElementRef.current = imgEl;
      currentImageUrlRef.current = snap.imageUrl;
      setNaturalSize(snap.naturalSize);
      setRotation(snap.rotation);
      setHasCropped(snap.hasCropped);
      setAnnotations(snap.annotations);
    };

    if (snap.imageUrl && snap.imageUrl !== currentImageUrlRef.current) {
      const cached = imageCacheRef.current.get(snap.imageUrl);
      if (cached) {
        finalize(cached);
      } else {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          imageCacheRef.current.set(snap.imageUrl, img);
          finalize(img);
        };
        img.src = snap.imageUrl;
      }
    } else {
      setNaturalSize(snap.naturalSize);
      setRotation(snap.rotation);
      setHasCropped(snap.hasCropped);
      setAnnotations(snap.annotations);
    }
  }, []);

  const handleUndo = useCallback(() => {
    if (historyIndex > 0 && history[historyIndex - 1]) {
      const prevIndex = historyIndex - 1;
      setHistoryIndex(prevIndex);
      applySnapshot(history[prevIndex]);
    }
  }, [history, historyIndex, applySnapshot]);

  const handleRedo = useCallback(() => {
    if (historyIndex < history.length - 1 && history[historyIndex + 1]) {
      const nextIndex = historyIndex + 1;
      setHistoryIndex(nextIndex);
      applySnapshot(history[nextIndex]);
    }
  }, [history, historyIndex, applySnapshot]);

  const handleRotate = useCallback(() => {
    const { w: oldW, h: oldH } = getRotatedCanvasSize(naturalSize, rotation);
    const nextRot = ((rotation + 90) % 360) as 0 | 90 | 180 | 270;

    // Commit any active inline text cleanly before rotating coordinates
    let baseAnnotations = annotations;
    if (activeInlineText) {
      const trimmed = activeInlineText.text.trim();
      if (trimmed) {
        const committedText: TextAnnotation = {
          id:
            activeInlineText.id ||
            'ann_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          type: 'text',
          color: selectedColor,
          strokeWidth: 2,
          x: activeInlineText.canvasX,
          y: activeInlineText.canvasY,
          width: activeInlineText.isFixedWidth ? activeInlineText.width : undefined,
          text: trimmed,
          fontSize: selectedFontSize,
          fontFamily: selectedFontFamily,
          textAlign: selectedTextAlign,
          isBold,
          isItalic,
          effects: { ...textEffects },
        };
        const exists = activeInlineText.id
          ? annotations.some((a) => a.id === activeInlineText.id)
          : false;
        baseAnnotations = exists
          ? annotations.map((a) => (a.id === activeInlineText.id ? committedText : a))
          : [...annotations, committedText];
      } else if (activeInlineText.id) {
        baseAnnotations = annotations.filter((a) => a.id !== activeInlineText.id);
      }
      setActiveInlineText(null);
      setIsInlineColorOpen(false);
    }

    const rotatedAnnotations = rotateAnnotations90CW(baseAnnotations, oldH);
    setRotation(nextRot);
    pushSnapshot({
      annotations: rotatedAnnotations,
      imageUrl: currentImageUrlRef.current || originalImageUrlRef.current,
      naturalSize,
      rotation: nextRot,
      hasCropped,
    });

    if (activeTool === 'crop') {
      const activeBox = liveCropBoxRef.current || cropBox;
      const nextBox = activeBox
        ? rotateCropBox90CW(activeBox, oldW, oldH)
        : createInitialCropBox(oldH, oldW, cropAspectRatio);
      liveCropBoxRef.current = nextBox;
      setCropBox(nextBox);
    }
  }, [
    rotation,
    activeTool,
    naturalSize,
    cropAspectRatio,
    cropBox,
    annotations,
    activeInlineText,
    selectedColor,
    selectedFontSize,
    selectedFontFamily,
    selectedTextAlign,
    isBold,
    isItalic,
    textEffects,
    hasCropped,
    pushSnapshot,
  ]);

  const handleResetOriginal = useCallback(() => {
    if (!originalImageUrlRef.current) return;
    const origUrl = originalImageUrlRef.current;
    const applyReset = (img: HTMLImageElement) => {
      const origSize = { w: img.naturalWidth || 800, h: img.naturalHeight || 600 };
      imageElementRef.current = img;
      currentImageUrlRef.current = origUrl;
      imageCacheRef.current.set(origUrl, img);
      setNaturalSize(origSize);
      setAnnotations([]);
      setHistory([
        {
          annotations: [],
          imageUrl: origUrl,
          naturalSize: origSize,
          rotation: 0,
          hasCropped: false,
        },
      ]);
      setHistoryIndex(0);
      setRotation(0);
      setHasCropped(false);
      setActiveInlineText(null);
      setIsInlineColorOpen(false);
      setSelectedAnnotationId(null);
      setCropBox(null);
      liveCropBoxRef.current = null;
      setCropAspectRatio(null);
      setActiveTool('select');
      toast.success('Đã khôi phục ảnh về trạng thái ban đầu');
    };

    const cached = imageCacheRef.current.get(origUrl);
    if (cached) {
      applyReset(cached);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => applyReset(img);
    img.src = origUrl;
  }, []);

  const handleEnterCropMode = useCallback(() => {
    setSelectedAnnotationId(null);
    setActiveInlineText(null);
    setIsInlineColorOpen(false);
    setCropAspectRatio(null);
    setActiveTool('crop');
    const { w, h } = getRotatedCanvasSize(naturalSize, rotation);
    const initBox = createInitialCropBox(w, h, null);
    liveCropBoxRef.current = initBox;
    setCropBox(initBox);
  }, [naturalSize, rotation]);

  const handleCancelCrop = useCallback(() => {
    setCropBox(null);
    liveCropBoxRef.current = null;
    setCropAspectRatio(null);
    setActiveTool('select');
  }, []);

  const setCropRatio = useCallback(
    (ratio: number | null) => {
      setCropAspectRatio(ratio);
      const baseBox = liveCropBoxRef.current || cropBox;
      if (!baseBox) return;
      const { w: curW, h: curH } = getRotatedCanvasSize(naturalSize, rotation);
      const nextBox = applyAspectRatioToCropBox(baseBox, curW, curH, ratio);
      liveCropBoxRef.current = nextBox;
      setCropBox(nextBox);
    },
    [cropBox, rotation, naturalSize]
  );

  const handleCropBoxCommit = useCallback((nextBox: CropRect) => {
    liveCropBoxRef.current = nextBox;
    setCropBox(nextBox);
  }, []);

  const handleClearAll = useCallback(() => {
    if (annotations.length === 0) return;
    setConfirmClearOpen(true);
  }, [annotations.length]);

  const executeClearAll = useCallback(() => {
    pushState([]);
    setSelectedAnnotationId(null);
    setConfirmClearOpen(false);
    toast.success('Đã xóa tất cả nét vẽ và chú thích trên ảnh');
  }, [pushState]);

  // Draw arrow helper
  // Redraw canvas with full resolution
  const renderCanvas = useCallback(
    (extraAnnotation?: Annotation | null, overrideHiddenId?: string | null) => {
      const canvas = canvasRef.current;
      const img = imageElementRef.current;
      if (!canvas || !img || !imgLoaded) return;

      renderEditorCanvas({
        canvas,
        img,
        naturalSize,
        rotation,
        annotations,
        selectedAnnotationId,
        hiddenAnnotationId: overrideHiddenId ?? activeInlineText?.id ?? null,
        extraAnnotation,
      });
    },
    [annotations, naturalSize, rotation, imgLoaded, selectedAnnotationId, activeInlineText?.id]
  );

  // Trigger render on changes
  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  const handleApplyCrop = useCallback(() => {
    const activeBox = liveCropBoxRef.current || cropBox;
    const baseImg = imageElementRef.current;
    if (!activeBox || !baseImg) return;

    const cropped = cropBaseImageToDataUrl(baseImg, naturalSize, rotation, activeBox);
    if (!cropped) return;

    const transformedAnnotations = transformAnnotationsForCrop(annotations, activeBox);

    const newImg = new Image();
    newImg.crossOrigin = 'anonymous';
    newImg.onload = () => {
      const nextSize = { w: newImg.naturalWidth || cropped.width, h: newImg.naturalHeight || cropped.height };
      imageElementRef.current = newImg;
      currentImageUrlRef.current = cropped.dataUrl;
      imageCacheRef.current.set(cropped.dataUrl, newImg);

      setNaturalSize(nextSize);
      setRotation(0);
      setHasCropped(true);
      setSelectedAnnotationId(null);
      setCropBox(null);
      liveCropBoxRef.current = null;
      setCropAspectRatio(null);
      setActiveTool('select');

      pushSnapshot({
        annotations: transformedAnnotations,
        imageUrl: cropped.dataUrl,
        naturalSize: nextSize,
        rotation: 0,
        hasCropped: true,
      });

      toast.success(`Đã cắt ảnh (${nextSize.w} × ${nextSize.h} px)`);
    };
    newImg.src = cropped.dataUrl;
  }, [cropBox, naturalSize, rotation, annotations, pushSnapshot]);

  const handleFontFamilyChange = (font: string) => {
    setSelectedFontFamily(font);
    if (selectedAnnotationId) {
      const updated = annotations.map((a) =>
        a.id === selectedAnnotationId && a.type === 'text' ? { ...a, fontFamily: font } : a
      );
      pushState(updated);
    }
  };

  const handleToggleBold = () => {
    const nextVal = !isBold;
    setIsBold(nextVal);
    if (selectedAnnotationId) {
      const updated = annotations.map((a) =>
        a.id === selectedAnnotationId && a.type === 'text' ? { ...a, isBold: nextVal } : a
      );
      pushState(updated);
    }
  };

  const handleToggleItalic = () => {
    const nextVal = !isItalic;
    setIsItalic(nextVal);
    if (selectedAnnotationId) {
      const updated = annotations.map((a) =>
        a.id === selectedAnnotationId && a.type === 'text' ? { ...a, isItalic: nextVal } : a
      );
      pushState(updated);
    }
  };

  const handleTextAlignChange = (align: 'left' | 'center' | 'right') => {
    setSelectedTextAlign(align);
    if (selectedAnnotationId) {
      const updated = annotations.map((a) =>
        a.id === selectedAnnotationId && a.type === 'text' ? { ...a, textAlign: align } : a
      );
      pushState(updated);
    }
  };

  const handleFontSizeChange = (nextSize: number) => {
    const clamped = Math.min(80, Math.max(10, Math.round(nextSize)));
    setSelectedFontSize(clamped);
    if (selectedAnnotationId) {
      const updated = annotations.map((a) =>
        a.id === selectedAnnotationId && a.type === 'text' ? { ...a, fontSize: clamped } : a
      );
      pushState(updated);
    }
  };

  const updateTextEffects = (updater: (prev: TextEffects) => TextEffects) => {
    setTextEffects((prev) => {
      const next = updater(prev);
      if (selectedAnnotationId) {
        const updated = annotations.map((a) =>
          a.id === selectedAnnotationId && a.type === 'text' ? { ...a, effects: { ...next } } : a
        );
        pushState(updated);
      }
      return next;
    });
  };

  const syncTextToolbarFromAnnotation = (t: TextAnnotation) => {
    setSelectedColor(t.color);
    setCustomHexInput(t.color);
    setSelectedFontSize(t.fontSize || 24);
    setSelectedFontFamily(t.fontFamily || FONT_FAMILIES[0].value);
    setSelectedTextAlign(t.textAlign || 'left');
    setIsBold(Boolean(t.isBold));
    setIsItalic(Boolean(t.isItalic));
    if (t.effects) {
      setTextEffects((prev) => ({ ...prev, ...t.effects }));
    }
  };

  const startInlineDrag = (
    e: React.MouseEvent | React.TouchEvent,
    mode: 'move' | 'resize-x' | 'resize-xy'
  ) => {
    e.stopPropagation();
    if (!('touches' in e)) e.preventDefault();
    if (!activeInlineText) return;
    const clientX = 'touches' in e ? e.touches[0]?.clientX ?? 0 : e.clientX;
    const clientY = 'touches' in e ? e.touches[0]?.clientY ?? 0 : e.clientY;
    const { w: curCanvasW } = getRotatedCanvasSize(naturalSize, rotation);
    const maxAvailW = Math.max(MIN_TEXT_BOX_WIDTH, curCanvasW - activeInlineText.canvasX - 12);
    const currentWidth =
      activeInlineText.isFixedWidth && activeInlineText.width
        ? activeInlineText.width
        : measureInlineTextAutoWidth(
            canvasRef.current,
            activeInlineText.text,
            {
              fontSize: selectedFontSize,
              fontFamily: selectedFontFamily,
              isBold,
              isItalic,
            },
            maxAvailW
          );
    setInlineDragMode(mode);
    inlineDragStartRef.current = {
      clientX,
      clientY,
      canvasX: activeInlineText.canvasX,
      canvasY: activeInlineText.canvasY,
      width: currentWidth,
      fontSize: selectedFontSize,
    };
  };

  // Convert mouse/touch event coordinates into canvas natural image coordinates
  const getCanvasCoords = (e: React.MouseEvent | React.TouchEvent): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    const { w: logicalW, h: logicalH } = getCanvasLogicalSize(canvas);
    if (!rect.width || !rect.height || !logicalW || !logicalH) return null;
    const clientX = 'touches' in e ? e.touches[0].clientX : (e as React.MouseEvent).clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : (e as React.MouseEvent).clientY;

    const scaleX = logicalW / rect.width;
    const scaleY = logicalH / rect.height;

    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY,
    };
  };

  // Convert canvas coords to viewport screen pixels (for inline textarea overlay positioning)
  const getScreenCoords = (canvasPt: Point): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const { w: logicalW, h: logicalH } = getCanvasLogicalSize(canvas);
    if (!logicalW || !logicalH) return null;
    const scaleX = rect.width / logicalW;
    const scaleY = rect.height / logicalH;
    return {
      x: rect.left + canvasPt.x * scaleX,
      y: rect.top + canvasPt.y * scaleY,
    };
  };

  const isHitResizeHandle = (pt: Point, t: TextAnnotation): boolean =>
    checkHitResizeHandle(canvasRef.current, pt, t);

  const isHitTextCloseBtn = (pt: Point, t: TextAnnotation): boolean =>
    checkHitTextCloseBtn(canvasRef.current, pt, t);

  const isHitTextMoveHandle = (pt: Point, t: TextAnnotation): boolean =>
    checkHitTextMoveHandle(canvasRef.current, pt, t);

  const findAnnotationAt = (pt: Point): Annotation | null =>
    locateAnnotationAt(canvasRef.current, annotations, pt);

  // Erase annotation at coordinate
  const eraseAt = (pt: Point) => {
    const hit = findAnnotationAt(pt);
    if (hit) {
      const remaining = annotations.filter((a) => a.id !== hit.id);
      pushState(remaining);
      if (selectedAnnotationId === hit.id) {
        setSelectedAnnotationId(null);
      }
    }
  };

  // Pointer Down (Start drawing / In-image Text click / Eraser / Select & Move)
  const handlePointerDown = (e: React.MouseEvent | React.TouchEvent) => {
    if (activeTool === 'crop') return;
    const pt = getCanvasCoords(e);
    if (!pt) return;

    // Commit any currently open inline text before starting a new action
    if (activeInlineText) {
      commitActiveInlineText();
      return;
    }

    // ── SELECT / MOVE / RESIZE MODE (and direct interaction with existing text in Text mode) ──
    if (activeTool === 'select' || activeTool === 'text') {
      // Check if clicking close button or resize handle of an already selected text
      if (selectedAnnotationId) {
        const selected = annotations.find((a) => a.id === selectedAnnotationId);
        if (selected && selected.type === 'text' && isHitTextCloseBtn(pt, selected as TextAnnotation)) {
          const remaining = annotations.filter((a) => a.id !== selectedAnnotationId);
          pushState(remaining);
          setSelectedAnnotationId(null);
          toast.success('Đã xóa hộp chữ');
          return;
        }

        if (selected && selected.type === 'text' && isHitTextMoveHandle(pt, selected as TextAnnotation)) {
          setIsDraggingSelected(true);
          hasDraggedRef.current = false;
          dragStartPointRef.current = pt;
          dragOriginalAnnotationRef.current = JSON.parse(JSON.stringify(selected));
          return;
        }

        if (selected && selected.type === 'text' && isHitResizeHandle(pt, selected as TextAnnotation)) {
          const textAnn = selected as TextAnnotation;
          const ctx = canvasRef.current?.getContext('2d');
          const measuredW = ctx ? measureTextBox(ctx, textAnn).textW : textAnn.width || MIN_TEXT_BOX_WIDTH;
          setIsResizingText(true);
          hasDraggedRef.current = false;
          dragStartPointRef.current = pt;
          dragOriginalAnnotationRef.current = {
            ...JSON.parse(JSON.stringify(textAnn)),
            width: textAnn.width ?? measuredW,
          };
          return;
        }
      }

      const hit = findAnnotationAt(pt);

      if (activeTool === 'select') {
        if (hit) {
          setSelectedAnnotationId(hit.id);
          if (hit.type === 'text') {
            syncTextToolbarFromAnnotation(hit as TextAnnotation);
          } else {
            setSelectedColor(hit.color);
            setCustomHexInput(hit.color);
            setSelectedStrokeWidth(hit.strokeWidth);
          }
          setIsDraggingSelected(true);
          hasDraggedRef.current = false;
          dragStartPointRef.current = pt;
          dragOriginalAnnotationRef.current = JSON.parse(JSON.stringify(hit));
        } else {
          setSelectedAnnotationId(null);
        }
        return;
      }

      // activeTool === 'text':
      // Single-click directly on existing text -> select it (show move/resize/delete handles)
      // Double-click -> re-opens inline text editing (handled by handleCanvasDoubleClick)
      if (hit && hit.type === 'text') {
        setSelectedAnnotationId(hit.id);
        syncTextToolbarFromAnnotation(hit as TextAnnotation);
        setIsDraggingSelected(true);
        hasDraggedRef.current = false;
        dragStartPointRef.current = pt;
        dragOriginalAnnotationRef.current = JSON.parse(JSON.stringify(hit));
        return;
      }

      // Clicking empty canvas while an annotation is selected -> immediately deselect & hide box
      if (selectedAnnotationId) {
        setSelectedAnnotationId(null);
        return;
      }

      // Otherwise create a new direct inline text box at clicked point (auto-fit width)
      setIsInlineColorOpen(false);
      setActiveInlineText({
        type: 'text',
        canvasX: pt.x,
        canvasY: pt.y,
        width: undefined,
        isFixedWidth: false,
        text: '',
      });
      return;
    }

    if (activeTool === 'eraser') {
      eraseAt(pt);
      setIsDrawing(true);
      return;
    }

    // DRAWING: Pen, Highlighter, Rect, Arrow
    setIsDrawing(true);
    shapeStartRef.current = pt;

    if (activeTool === 'pen' || activeTool === 'highlighter') {
      currentPathRef.current = [pt];
      const newPathAnnotation: PathAnnotation = {
        id: 'ann_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        type: activeTool,
        color: selectedColor,
        strokeWidth: selectedStrokeWidth,
        points: [pt],
      };
      activeAnnotationRef.current = newPathAnnotation;
      renderCanvas(newPathAnnotation);
    } else if (activeTool === 'rect' || activeTool === 'arrow') {
      const newShapeAnnotation: ShapeAnnotation = {
        id: 'ann_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        type: activeTool,
        shapeVariant: activeTool === 'rect' ? selectedShapeVariant : undefined,
        color: selectedColor,
        strokeWidth: selectedStrokeWidth,
        startX: pt.x,
        startY: pt.y,
        endX: pt.x,
        endY: pt.y,
      };
      activeAnnotationRef.current = newShapeAnnotation;
      renderCanvas(newShapeAnnotation);
    }
  };

  // Pointer Move (Drawing update / Move selected / Resize Text / Continuous Eraser)
  const handlePointerMove = (e: React.MouseEvent | React.TouchEvent) => {
    if (activeTool === 'crop') return;
    const pt = getCanvasCoords(e);
    if (!pt) return;

    // ── RESIZE SELECTED TEXT (Zero-React-Render 120fps Canvas Resize) ──
    if (
      (activeTool === 'select' || activeTool === 'text') &&
      isResizingText &&
      dragStartPointRef.current &&
      dragOriginalAnnotationRef.current
    ) {
      const orig = dragOriginalAnnotationRef.current as TextAnnotation;
      const dx = pt.x - dragStartPointRef.current.x;
      const dy = pt.y - dragStartPointRef.current.y;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        hasDraggedRef.current = true;
      }
      const newWidth = Math.max(MIN_TEXT_BOX_WIDTH, Math.round((orig.width || MIN_TEXT_BOX_WIDTH) + dx));
      const newFontSize = Math.min(80, Math.max(12, Math.round(orig.fontSize + dy * 0.15)));

      liveDragAnnotationRef.current = {
        ...orig,
        width: newWidth,
        fontSize: newFontSize,
      };
      if (!canvasDragRafRef.current) {
        canvasDragRafRef.current = requestAnimationFrame(() => {
          canvasDragRafRef.current = 0;
          if (liveDragAnnotationRef.current) {
            renderCanvas(liveDragAnnotationRef.current, orig.id);
          }
        });
      }
      return;
    }

    // ── MOVE SELECTED ANNOTATION (Zero-React-Render 120fps Canvas Drag) ──
    if (
      (activeTool === 'select' || activeTool === 'text') &&
      isDraggingSelected &&
      dragStartPointRef.current &&
      dragOriginalAnnotationRef.current
    ) {
      const dx = pt.x - dragStartPointRef.current.x;
      const dy = pt.y - dragStartPointRef.current.y;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        hasDraggedRef.current = true;
      }
      const orig = dragOriginalAnnotationRef.current;

      if (orig.type === 'pen' || orig.type === 'highlighter') {
        const pOrig = orig as PathAnnotation;
        liveDragAnnotationRef.current = {
          ...pOrig,
          points: pOrig.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
        };
      } else if (orig.type === 'rect' || orig.type === 'arrow') {
        const sOrig = orig as ShapeAnnotation;
        liveDragAnnotationRef.current = {
          ...sOrig,
          startX: sOrig.startX + dx,
          startY: sOrig.startY + dy,
          endX: sOrig.endX + dx,
          endY: sOrig.endY + dy,
        };
      } else if (orig.type === 'text') {
        const tOrig = orig as TextAnnotation;
        liveDragAnnotationRef.current = {
          ...tOrig,
          x: tOrig.x + dx,
          y: tOrig.y + dy,
        };
      }

      if (!canvasDragRafRef.current) {
        canvasDragRafRef.current = requestAnimationFrame(() => {
          canvasDragRafRef.current = 0;
          if (liveDragAnnotationRef.current) {
            renderCanvas(liveDragAnnotationRef.current, orig.id);
          }
        });
      }
      return;
    }

    if (!isDrawing) return;

    if (activeTool === 'eraser') {
      eraseAt(pt);
      return;
    }

    if (activeTool === 'pen' || activeTool === 'highlighter') {
      currentPathRef.current.push(pt);
      if (activeAnnotationRef.current && 'points' in activeAnnotationRef.current) {
        (activeAnnotationRef.current as PathAnnotation).points = [...currentPathRef.current];
        renderCanvas(activeAnnotationRef.current);
      }
    } else if (activeTool === 'rect' || activeTool === 'arrow') {
      if (activeAnnotationRef.current && 'startX' in activeAnnotationRef.current) {
        const shape = activeAnnotationRef.current as ShapeAnnotation;
        shape.endX = pt.x;
        shape.endY = pt.y;
        renderCanvas(shape);
      }
    }
  };

  // Pointer Up (Commit drawn shape/path or finish dragging/resizing)
  const handlePointerUp = () => {
    if (activeTool === 'crop') return;
    // ── FINISH RESIZING TEXT ──
    if (isResizingText) {
      if (canvasDragRafRef.current) {
        cancelAnimationFrame(canvasDragRafRef.current);
        canvasDragRafRef.current = 0;
      }
      const committed = liveDragAnnotationRef.current;
      liveDragAnnotationRef.current = null;
      setIsResizingText(false);
      dragStartPointRef.current = null;
      dragOriginalAnnotationRef.current = null;
      if (hasDraggedRef.current && committed) {
        hasDraggedRef.current = false;
        const next = annotations.map((item) => (item.id === committed.id ? committed : item));
        pushState(next);
      } else {
        hasDraggedRef.current = false;
      }
      return;
    }

    // ── FINISH DRAGGING IN SELECT / TEXT MODE ──
    if (isDraggingSelected) {
      if (canvasDragRafRef.current) {
        cancelAnimationFrame(canvasDragRafRef.current);
        canvasDragRafRef.current = 0;
      }
      const committed = liveDragAnnotationRef.current;
      liveDragAnnotationRef.current = null;
      setIsDraggingSelected(false);
      dragStartPointRef.current = null;
      dragOriginalAnnotationRef.current = null;
      if (hasDraggedRef.current && committed) {
        hasDraggedRef.current = false;
        const next = annotations.map((item) => (item.id === committed.id ? committed : item));
        pushState(next);
      } else {
        hasDraggedRef.current = false;
      }
      return;
    }

    if (!isDrawing) return;
    setIsDrawing(false);

    if (activeTool === 'eraser') {
      return;
    }

    if (activeAnnotationRef.current) {
      const finished = activeAnnotationRef.current;
      activeAnnotationRef.current = null;
      currentPathRef.current = [];
      shapeStartRef.current = null;

      // Discard trivial click dots for shapes
      if (finished.type === 'rect' || finished.type === 'arrow') {
        const s = finished as ShapeAnnotation;
        if (Math.hypot(s.endX - s.startX, s.endY - s.startY) < 6) {
          renderCanvas(null);
          return;
        }
      }

      pushState([...annotations, finished]);
    }
  };

  // Double-click existing text annotation in select/text mode to re-open inline editing
  // Keeps existing annotation in `annotations` (hidden during render) so cancel/errors never lose data
  const handleCanvasDoubleClick = (e: React.MouseEvent) => {
    if (activeTool !== 'select' && activeTool !== 'text') return;
    const pt = getCanvasCoords(e);
    if (!pt) return;
    const hit = findAnnotationAt(pt);
    if (hit && hit.type === 'text') {
      const t = hit as TextAnnotation;
      syncTextToolbarFromAnnotation(t);
      setSelectedAnnotationId(null);
      setIsInlineColorOpen(false);
      setActiveInlineText({
        id: t.id,
        type: 'text',
        canvasX: t.x,
        canvasY: t.y,
        width: t.width,
        isFixedWidth: typeof t.width === 'number' && t.width > 0,
        text: t.text,
      });
    }
  };

  // Commit typed text in-place and immediately clear selection (Apple Markup behavior)
  const commitActiveInlineText = (): {
    created: TextAnnotation | null;
    nextAnnotations: Annotation[];
  } => {
    if (!activeInlineText) return { created: null, nextAnnotations: annotations };
    const rawValue =
      inlineTextareaRef.current?.value ?? inlineTextValueRef.current ?? activeInlineText.text;
    const trimmed = rawValue.trim();
    let created: TextAnnotation | null = null;
    let nextAnnotations = annotations;

    if (trimmed) {
      created = {
        id: activeInlineText.id || 'ann_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        type: 'text',
        color: selectedColor,
        strokeWidth: 2,
        x: activeInlineText.canvasX,
        y: activeInlineText.canvasY,
        width: activeInlineText.isFixedWidth ? activeInlineText.width : undefined,
        text: trimmed,
        fontSize: selectedFontSize,
        fontFamily: selectedFontFamily,
        textAlign: selectedTextAlign,
        isBold,
        isItalic,
        effects: { ...textEffects },
      };
      const exists = activeInlineText.id
        ? annotations.some((a) => a.id === activeInlineText.id)
        : false;
      nextAnnotations = exists
        ? annotations.map((a) => (a.id === activeInlineText.id ? created! : a))
        : [...annotations, created];
      pushState(nextAnnotations);
    } else if (activeInlineText.id) {
      nextAnnotations = annotations.filter((a) => a.id !== activeInlineText.id);
      pushState(nextAnnotations);
    }

    setSelectedAnnotationId(null);
    setActiveInlineText(null);
    setIsInlineColorOpen(false);
    return { created, nextAnnotations };
  };

  // Keyboard shortcuts
  useEffect(() => {
    if (!shouldRender || isExiting) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const isTyping = document.activeElement?.tagName === 'TEXTAREA' || document.activeElement?.tagName === 'INPUT';

      if (e.key === 'Escape') {
        if (confirmDiscardOpen || confirmClearOpen) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (activeInlineText) {
          if (isInlineColorOpen) {
            setIsInlineColorOpen(false);
          } else {
            commitActiveInlineText();
          }
        } else if (activeTool === 'crop') {
          handleCancelCrop();
        } else if (isColorPickerOpen || isShapeMenuOpen || isFontDropdownOpen || isTextEffectsOpen) {
          setIsColorPickerOpen(false);
          setIsShapeMenuOpen(false);
          setIsFontDropdownOpen(false);
          setIsTextEffectsOpen(false);
        } else if (activeTool !== 'select') {
          setActiveTool('select');
        } else {
          handleRequestClose();
        }
        return;
      }

      if (!isTyping && e.key === 'Enter' && activeTool === 'crop' && cropBox) {
        e.preventDefault();
        handleApplyCrop();
        return;
      }

      if (!isTyping && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if (!isTyping && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
        return;
      }

      // Delete selected annotation in select mode
      if (!isTyping && (e.key === 'Delete' || e.key === 'Backspace') && selectedAnnotationId) {
        e.preventDefault();
        const remaining = annotations.filter((a) => a.id !== selectedAnnotationId);
        pushState(remaining);
        setSelectedAnnotationId(null);
        toast.success('Đã xóa đối tượng được chọn');
        return;
      }

      if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'v' || k === 's') setActiveTool('select');
        else if (k === 'p') handleSelectTool('pen');
        else if (k === 'h') handleSelectTool('highlighter');
        else if (k === 'r') handleRotate();
        else if (k === 'u') handleSelectTool('rect');
        else if (k === 'a') handleSelectTool('arrow');
        else if (k === 't') handleSelectTool('text');
        else if (k === 'e') handleSelectTool('eraser');
        else if (k === 'c') {
          if (activeTool === 'crop') {
            handleCancelCrop();
          } else {
            handleEnterCropMode();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [
    shouldRender,
    isExiting,
    activeInlineText,
    isInlineColorOpen,
    handleUndo,
    handleRedo,
    handleApplyCrop,
    handleCancelCrop,
    handleEnterCropMode,
    handleRotate,
    annotations,
    activeTool,
    cropBox,
    selectedAnnotationId,
    isColorPickerOpen,
    isShapeMenuOpen,
    isFontDropdownOpen,
    isTextEffectsOpen,
    confirmDiscardOpen,
    confirmClearOpen,
    handleRequestClose,
  ]);

  // Export full-res dataURL from canvas asynchronously via canvas.toBlob (keeps main thread responsive)
  // Automatically applies active crop box if user exports while still in crop mode
  const exportEditedImage = async (
    exportAnnotations?: Annotation[],
    overrideCropBox?: CropRect | null
  ): Promise<{ dataUrl: string; size: number } | null> => {
    const canvas = canvasRef.current;
    const img = imageElementRef.current;
    if (!canvas || !img) return null;

    const finalAnnotations = exportAnnotations ?? annotations;

    // Render final clean state without selection boxes or hidden annotations
    renderEditorCanvas({
      canvas,
      img,
      naturalSize,
      rotation,
      annotations: finalAnnotations,
      selectedAnnotationId: null,
      hiddenAnnotationId: null,
      extraAnnotation: null,
    });

    const activeCrop =
      overrideCropBox !== undefined
        ? overrideCropBox
        : activeTool === 'crop'
        ? liveCropBoxRef.current || cropBox
        : null;

    let blob: Blob | null = null;

    const { w: logicalW, h: logicalH } = getCanvasLogicalSize(canvas);
    if (activeCrop && logicalW > 0 && logicalH > 0) {
      const safeBox = clampCropBox(activeCrop, logicalW, logicalH);
      const backingScaleX = canvas.width / logicalW;
      const backingScaleY = canvas.height / logicalH;
      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = Math.max(1, Math.round(safeBox.w * backingScaleX));
      cropCanvas.height = Math.max(1, Math.round(safeBox.h * backingScaleY));
      const cropCtx = cropCanvas.getContext('2d');
      if (cropCtx) {
        cropCtx.imageSmoothingEnabled = true;
        cropCtx.imageSmoothingQuality = 'high';
        cropCtx.drawImage(
          canvas,
          safeBox.x * backingScaleX,
          safeBox.y * backingScaleY,
          safeBox.w * backingScaleX,
          safeBox.h * backingScaleY,
          0,
          0,
          cropCanvas.width,
          cropCanvas.height
        );
        blob = await new Promise<Blob | null>((resolve) => {
          if (typeof cropCanvas.toBlob === 'function') {
            cropCanvas.toBlob((result) => resolve(result), 'image/png', 0.95);
          } else {
            resolve(null);
          }
        });
      }
      cropCanvas.width = 0;
      cropCanvas.height = 0;
    } else {
      blob = await new Promise<Blob | null>((resolve) => {
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((result) => resolve(result), 'image/png', 0.95);
        } else {
          resolve(null);
        }
      });
    }

    // Restore interactive canvas view immediately after canvas snapshot completes
    renderCanvas(null);

    if (!blob) return null;

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Không thể chuyển đổi dữ liệu hình ảnh'));
        }
      };
      reader.onerror = () => reject(reader.error || new Error('Lỗi đọc dữ liệu hình ảnh'));
      reader.readAsDataURL(blob);
    });

    return { dataUrl, size: blob.size };
  };

  // Action: Save to note
  const handleSave = async () => {
    try {
      setIsSaving(true);
      const { nextAnnotations } = commitActiveInlineText();
      const pendingCrop = activeTool === 'crop' ? liveCropBoxRef.current || cropBox : null;

      const res = await exportEditedImage(nextAnnotations, pendingCrop);
      if (!res) {
        toast.error('Không thể xuất dữ liệu hình ảnh');
        setIsSaving(false);
        return;
      }

      const originalName = image.name || 'annotated-image.png';
      const cleanName = originalName.replace(/\.[^/.]+$/, '') + '_edited.png';

      await onSave(res.dataUrl, cleanName, res.size);
      toast.success('Đã lưu chỉnh sửa ảnh vào ghi chú!');
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi lưu ảnh');
    } finally {
      setIsSaving(false);
    }
  };

  // Action: Download
  const handleDownload = async () => {
    const { nextAnnotations } = commitActiveInlineText();
    const pendingCrop = activeTool === 'crop' ? liveCropBoxRef.current || cropBox : null;
    const res = await exportEditedImage(nextAnnotations, pendingCrop);
    if (!res) return;
    if (pendingCrop) {
      handleApplyCrop();
    }
    const filename = (image.name ? image.name.replace(/\.[^/.]+$/, '') : 'note-image') + '_markup.png';
    downloadImage(res.dataUrl, filename);
    toast.success('Đã tải hình ảnh đã chỉnh sửa về máy!');
  };

  // Action: Copy to clipboard
  const handleCopy = async () => {
    const { nextAnnotations } = commitActiveInlineText();
    const pendingCrop = activeTool === 'crop' ? liveCropBoxRef.current || cropBox : null;
    const res = await exportEditedImage(nextAnnotations, pendingCrop);
    if (!res) return;
    if (pendingCrop) {
      handleApplyCrop();
    }
    await copyImageToClipboard(res.dataUrl);
    toast.success('Đã sao chép ảnh vào clipboard!');
  };

  if (!shouldRender) return null;

  // Compute exact 1:1 fitted canvas display dimensions inside the stage interior
  const rotatedCanvasSize = getRotatedCanvasSize(naturalSize, rotation);
  const displaySize = (() => {
    const cw = rotatedCanvasSize.w;
    const ch = rotatedCanvasSize.h;
    if (cw <= 0 || ch <= 0) return null;
    const availW =
      stageSize.w > 0
        ? stageSize.w
        : typeof window !== 'undefined'
        ? Math.max(200, Math.floor(window.innerWidth * 0.9))
        : cw;
    const availH =
      stageSize.h > 0
        ? stageSize.h
        : typeof window !== 'undefined'
        ? Math.max(200, window.innerHeight - 190)
        : ch;
    const scale = Math.min(availW / cw, availH / ch, 1);
    return {
      w: Math.max(1, Math.round(cw * scale)),
      h: Math.max(1, Math.round(ch * scale)),
    };
  })();

  // Compute screen position of active inline text directly on top of image
  const inlineScreenPos = activeInlineText ? getScreenCoords({ x: activeInlineText.canvasX, y: activeInlineText.canvasY }) : null;
  const canvasScale =
    displaySize && rotatedCanvasSize.w > 0
      ? displaySize.w / rotatedCanvasSize.w
      : canvasRef.current && naturalSize.w > 0
      ? canvasRef.current.getBoundingClientRect().width / canvasRef.current.width
      : 1;

  // Dynamic slider track fill percentages for Apple-style compact sliders
  const strokeSliderPct = Math.round(((selectedStrokeWidth - 1) / (40 - 1)) * 100);
  const fontSliderPct = Math.round(((selectedFontSize - 10) / (80 - 10)) * 100);
  const APPLE_SLIDER_CLASS =
    'appearance-none h-1 rounded-full cursor-pointer outline-none touch-manipulation [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.45)] [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:duration-150 [&::-webkit-slider-thumb]:ease-spring hover:[&::-webkit-slider-thumb]:scale-115 active:[&::-webkit-slider-thumb]:scale-95 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.45)]';

  // Contextual bottom dock inspector state
  const selectedAnnotation = selectedAnnotationId
    ? annotations.find((a) => a.id === selectedAnnotationId) ?? null
    : null;
  const isDrawingTool =
    activeTool === 'pen' ||
    activeTool === 'highlighter' ||
    activeTool === 'rect' ||
    activeTool === 'arrow';
  const showTextControls =
    activeTool === 'text' ||
    (activeTool === 'select' && selectedAnnotation?.type === 'text');
  const showStrokeControls =
    isDrawingTool ||
    (activeTool === 'select' && Boolean(selectedAnnotation && selectedAnnotation.type !== 'text'));
  const showColorAndProps = showTextControls || showStrokeControls;
  const showInspectorDivider =
    activeTool === 'crop' || activeTool === 'eraser' || showColorAndProps;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chỉnh sửa hình ảnh Apple Markup"
      className={cn(
        "fixed inset-0 h-[100dvh] max-h-[100dvh] pb-[env(safe-area-inset-bottom,0px)] z-[10040] flex flex-col bg-black/88 backdrop-blur-3xl select-none overflow-hidden antialiased will-change-[transform,opacity] [transform:translateZ(0)]",
        isExiting ? "liquid-backdrop-exit pointer-events-none" : "liquid-backdrop-enter pointer-events-auto"
      )}
      style={{ fontFamily: '"SF Pro Text", "SF Pro", -apple-system, BlinkMacSystemFont, sans-serif' }}
    >
      <ImageEditorHeader
        imageName={image.name}
        imageSize={image.size}
        naturalSize={rotatedCanvasSize}
        annotationCount={annotations.length}
        canUndo={historyIndex > 0}
        canRedo={historyIndex < history.length - 1}
        canReset={annotations.length > 0 || rotation !== 0 || hasCropped}
        isSaving={isSaving}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onResetOriginal={handleResetOriginal}
        onClearAll={handleClearAll}
        onCopy={handleCopy}
        onDownload={handleDownload}
        onSave={handleSave}
        onClose={handleRequestClose}
      />

      {/* ────────────────── CANVAS WORKSPACE STAGE ────────────────── */}
      <main
        ref={containerRef}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (activeInlineText) {
            commitActiveInlineText();
          } else if (selectedAnnotationId) {
            setSelectedAnnotationId(null);
          }
        }}
        className="flex-1 w-full relative z-20 isolate flex items-center justify-center overflow-hidden p-4 sm:p-7 touch-none"
        style={{
          cursor:
            activeTool === 'select'
              ? isResizingText
                ? 'nwse-resize'
                : isDraggingSelected
                ? 'grabbing'
                : 'default'
              : activeTool === 'crop'
              ? 'default'
              : activeTool === 'pen' || activeTool === 'highlighter'
              ? 'crosshair'
              : activeTool === 'eraser'
              ? 'cell'
              : activeTool === 'text'
              ? isResizingText
                ? 'nwse-resize'
                : isDraggingSelected
                ? 'grabbing'
                : 'default'
              : 'crosshair',
        }}
      >
        <div
          style={
            displaySize
              ? { width: `${displaySize.w}px`, height: `${displaySize.h}px` }
              : undefined
          }
          className="relative shrink-0 rounded-[11px] shadow-[0_20px_70px_rgba(0,0,0,0.85)] ring-1 ring-white/15"
        >
          <canvas
            ref={canvasRef}
            onMouseDown={handlePointerDown}
            onMouseMove={handlePointerMove}
            onMouseUp={handlePointerUp}
            onDoubleClick={handleCanvasDoubleClick}
            onTouchStart={handlePointerDown}
            onTouchMove={handlePointerMove}
            onTouchEnd={handlePointerUp}
            className="block w-full h-full rounded-[11px] select-none touch-none"
          />

          {/* Interactive Apple-grade Crop Overlay (1:1 exact full-image alignment) */}
          {activeTool === 'crop' && cropBox && rotatedCanvasSize.w > 0 && rotatedCanvasSize.h > 0 && (
            <CropOverlay
              cropBox={cropBox}
              canvasW={rotatedCanvasSize.w}
              canvasH={rotatedCanvasSize.h}
              aspectRatio={cropAspectRatio}
              canvasRef={canvasRef}
              liveCropBoxRef={liveCropBoxRef}
              onCommit={handleCropBoxCommit}
            />
          )}

          {/* Direct In-Image Inline Textarea Editor — Apple Liquid Glass Floating Toolbar + Minimal #007AFF Selection Frame */}
          {activeInlineText && inlineScreenPos && (() => {
            // Flip toolbar below text box when near the top header so both toolbar + upward color popover have clear room
            const flipToolbarBelow = inlineScreenPos.y < 175;
            const alignToolbarRight =
              typeof window !== 'undefined' && inlineScreenPos.x + 300 > window.innerWidth;
            const alignInlineColorRight =
              typeof window !== 'undefined' && inlineScreenPos.x + 260 > window.innerWidth;
            const computedFontSizePx = Math.max(8, selectedFontSize * canvasScale);
            const maxAvailCanvasW = Math.max(
              MIN_TEXT_BOX_WIDTH,
              rotatedCanvasSize.w - activeInlineText.canvasX - 12
            );
            const effectiveCanvasW =
              activeInlineText.isFixedWidth && activeInlineText.width
                ? Math.max(MIN_TEXT_BOX_WIDTH, activeInlineText.width)
                : measureInlineTextAutoWidth(
                    canvasRef.current,
                    activeInlineText.text,
                    {
                      fontSize: selectedFontSize,
                      fontFamily: selectedFontFamily,
                      isBold,
                      isItalic,
                    },
                    maxAvailCanvasW
                  );
            const boxScreenWidth = Math.max(
              MIN_TEXT_BOX_WIDTH * canvasScale,
              effectiveCanvasW * canvasScale
            );
            const shadowStyle = textEffects.shadowEnabled
              ? (() => {
                  const rad = ((textEffects.shadowAngle || 45) * Math.PI) / 180;
                  const dist = (textEffects.shadowOffset || 2) * canvasScale;
                  const ox = Math.round(dist * Math.cos(rad));
                  const oy = Math.round(dist * Math.sin(rad));
                  const blur = Math.round((textEffects.shadowBlur ?? 4) * canvasScale);
                  return `${ox}px ${oy}px ${blur}px ${textEffects.shadowColor || 'rgba(0,0,0,0.7)'}`;
                })()
              : undefined;

            const inlinePopoverAnimClass = flipToolbarBelow
              ? alignInlineColorRight
                ? inlineColorPresence.isExiting
                  ? 'apple-popover-close-tr'
                  : 'apple-popover-tr'
                : inlineColorPresence.isExiting
                ? 'apple-popover-close-tl'
                : 'apple-popover-tl'
              : alignInlineColorRight
              ? inlineColorPresence.isExiting
                ? 'apple-popover-close-br'
                : 'apple-popover-br'
              : inlineColorPresence.isExiting
              ? 'apple-popover-close-bl'
              : 'apple-popover-bl';

            const toolbarEl = (
              <div
                className={cn(
                  'absolute z-30 flex items-center gap-1 px-1.5 py-1 rounded-full bg-[#16161b]/95 backdrop-blur-2xl border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] text-white w-max antialiased',
                  alignToolbarRight ? 'right-0' : 'left-0',
                  flipToolbarBelow ? 'top-full mt-2.5 apple-popover-tl' : 'bottom-full mb-2.5 apple-popover-bl'
                )}
              >
                {/* Color Swatch Trigger — popover always opens AWAY from the text box */}
                <div
                  ref={inlineColorRef}
                  className="relative z-40 flex items-center pr-1.5 border-r border-white/12"
                >
                  <button
                    type="button"
                    onClick={() => setIsInlineColorOpen((prev) => !prev)}
                    aria-label="Chọn màu chữ"
                    aria-expanded={isInlineColorOpen}
                    title="Chọn màu chữ"
                    className={cn(
                      'w-7 h-7 rounded-full flex items-center justify-center hover:bg-white/12',
                      SPRING_ICON_BTN,
                      isInlineColorOpen && 'bg-white/15 ring-1 ring-[#0A84FF]/60'
                    )}
                  >
                    <span
                      className="w-4 h-4 rounded-full border border-white/35 shadow-[0_0_8px_rgba(0,0,0,0.35)] transition-transform duration-200 ease-spring"
                      style={{ backgroundColor: selectedColor }}
                    />
                  </button>

                  {inlineColorPresence.shouldRender && (
                    <div
                      className={cn(
                        'absolute z-50 p-2 rounded-2xl bg-[#16161b]/96 backdrop-blur-3xl border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.16)] flex items-center gap-1.5 w-max',
                        flipToolbarBelow ? 'top-full mt-2.5' : 'bottom-full mb-2.5',
                        alignInlineColorRight ? 'right-0' : 'left-0',
                        inlinePopoverAnimClass
                      )}
                    >
                      {PRESET_COLORS.map((col) => {
                        const isActive = selectedColor.toLowerCase() === col.hex.toLowerCase();
                        return (
                          <button
                            key={col.hex}
                            type="button"
                            onClick={() => {
                              handleColorChange(col.hex);
                              setIsInlineColorOpen(false);
                            }}
                            aria-label={`Màu ${col.name}`}
                            aria-pressed={isActive}
                            title={col.name}
                            className={cn(
                              'w-5 h-5 rounded-full border',
                              SPRING_SWATCH_BTN,
                              isActive
                                ? 'scale-110 ring-2 ring-[#0A84FF] ring-offset-1 ring-offset-[#16161b] border-white/85 shadow-[0_0_10px_rgba(10,132,255,0.5)]'
                                : 'border-white/25 hover:scale-110 hover:border-white/60'
                            )}
                            style={{ backgroundColor: col.hex }}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Intuitive Font Size Stepper: [ − ] 24px [ + ] */}
                <div className="flex items-center gap-0.5 pr-1.5 border-r border-white/12">
                  <button
                    type="button"
                    onClick={() => handleFontSizeChange(selectedFontSize - 2)}
                    disabled={selectedFontSize <= 10}
                    aria-label="Giảm cỡ chữ"
                    title="Giảm cỡ chữ"
                    className={cn(
                      'w-6 h-6 rounded-full flex items-center justify-center text-[14px] font-medium text-white/80 hover:text-white hover:bg-white/12 disabled:opacity-30 disabled:pointer-events-none',
                      SPRING_ICON_BTN
                    )}
                  >
                    −
                  </button>
                  <span className="min-w-[36px] text-center text-[11.5px] font-semibold tracking-[-0.01em] text-white/95 tabular-nums select-none">
                    {selectedFontSize}px
                  </span>
                  <button
                    type="button"
                    onClick={() => handleFontSizeChange(selectedFontSize + 2)}
                    disabled={selectedFontSize >= 80}
                    aria-label="Tăng cỡ chữ"
                    title="Tăng cỡ chữ"
                    className={cn(
                      'w-6 h-6 rounded-full flex items-center justify-center text-[14px] font-medium text-white/80 hover:text-white hover:bg-white/12 disabled:opacity-30 disabled:pointer-events-none',
                      SPRING_ICON_BTN
                    )}
                  >
                    +
                  </button>
                </div>

                {/* Bold & Italic */}
                <div className="flex items-center gap-1 pr-1.5 border-r border-white/12">
                  <button
                    type="button"
                    onClick={handleToggleBold}
                    aria-label="In đậm"
                    aria-pressed={isBold}
                    title="In đậm (Bold)"
                    className={cn(
                      'w-7 h-7 rounded-full flex items-center justify-center',
                      SPRING_ICON_BTN,
                      isBold
                        ? 'bg-[#0A84FF]/25 text-[#60A5FA]'
                        : 'text-white/65 hover:text-white hover:bg-white/10'
                    )}
                  >
                    <SFBold size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleItalic}
                    aria-label="In nghiêng"
                    aria-pressed={isItalic}
                    title="In nghiêng (Italic)"
                    className={cn(
                      'w-7 h-7 rounded-full flex items-center justify-center',
                      SPRING_ICON_BTN,
                      isItalic
                        ? 'bg-[#0A84FF]/25 text-[#60A5FA]'
                        : 'text-white/65 hover:text-white hover:bg-white/10'
                    )}
                  >
                    <SFItalic size={12} />
                  </button>
                </div>

                {/* Alignment Toggle */}
                <div className="flex items-center pr-1.5 border-r border-white/12">
                  <button
                    type="button"
                    onClick={() =>
                      handleTextAlignChange(
                        selectedTextAlign === 'left'
                          ? 'center'
                          : selectedTextAlign === 'center'
                          ? 'right'
                          : 'left'
                      )
                    }
                    aria-label={
                      selectedTextAlign === 'left'
                        ? 'Căn lề trái'
                        : selectedTextAlign === 'center'
                        ? 'Căn giữa'
                        : 'Căn lề phải'
                    }
                    title={
                      selectedTextAlign === 'left'
                        ? 'Căn lề trái (nhấn để chuyển)'
                        : selectedTextAlign === 'center'
                        ? 'Căn giữa (nhấn để chuyển)'
                        : 'Căn lề phải (nhấn để chuyển)'
                    }
                    className={cn(
                      'w-7 h-7 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12',
                      SPRING_ICON_BTN
                    )}
                  >
                    {selectedTextAlign === 'center' ? (
                      <SFTextAligncenter size={13} />
                    ) : selectedTextAlign === 'right' ? (
                      <SFTextAlignright size={13} />
                    ) : (
                      <SFTextAlignleft size={13} />
                    )}
                  </button>
                </div>

                {/* Delete / Cancel Button */}
                <button
                  type="button"
                  onClick={() => {
                    if (activeInlineText.id) {
                      const remaining = annotations.filter((a) => a.id !== activeInlineText.id);
                      pushState(remaining);
                    }
                    setSelectedAnnotationId(null);
                    setActiveInlineText(null);
                    setIsInlineColorOpen(false);
                  }}
                  aria-label="Xóa hộp văn bản"
                  title="Xóa hộp văn bản này"
                  className={cn(
                    'w-7 h-7 rounded-full flex items-center justify-center text-white/60 hover:text-[#FF453A] hover:bg-[#FF453A]/15',
                    SPRING_ICON_BTN
                  )}
                >
                  <SFTrash size={13} />
                </button>

                {/* Crisp Apple Liquid Glass Circular Checkmark Icon Button */}
                <button
                  type="button"
                  onClick={commitActiveInlineText}
                  aria-label="Xong"
                  title="Xong"
                  className={cn(
                    'ml-0.5 w-7 h-7 rounded-full flex items-center justify-center bg-[#0A84FF] hover:bg-[#0071E3] text-white shadow-[0_3px_12px_rgba(10,132,255,0.45),inset_0_1px_0.5px_rgba(255,255,255,0.35)] hover:shadow-[0_4px_16px_rgba(10,132,255,0.58),inset_0_1px_0.5px_rgba(255,255,255,0.4)]',
                    SPRING_ICON_BTN
                  )}
                >
                  <SFCheckmark size={13} />
                </button>
              </div>
            );

            return (
              <div
                ref={inlineBoxContainerRef}
                className="fixed z-50 select-none will-change-transform"
                style={{
                  left: inlineScreenPos.x - 10,
                  top: inlineScreenPos.y - 6,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                {toolbarEl}

                {/* 100% Pure Transparent Interior + Crisp Apple Blue Border — 1:1 identical to Canvas Selected Mode */}
                <div
                  ref={inlineFrameRef}
                  style={{ width: boxScreenWidth + 20 }}
                  className="relative z-10 rounded-[8px] border-[1.8px] border-[#007AFF] bg-transparent px-2.5 py-1.5"
                >
                  {/* Dedicated LEFT-Side Apple Vertical Move Handle (14×26px with 6-dot grip) */}
                  <div
                    onMouseDown={(e) => startInlineDrag(e, 'move')}
                    onTouchStart={(e) => startInlineDrag(e, 'move')}
                    title="Kéo để di chuyển hộp văn bản"
                    className="absolute -left-[16px] top-1/2 -translate-y-1/2 w-[14px] h-[26px] rounded-[7px] bg-[#16161b]/92 hover:bg-[#007AFF] border border-white/28 flex items-center justify-center cursor-grab active:cursor-grabbing z-10 touch-none transition-[transform,background-color] duration-150 ease-spring hover:scale-105 active:scale-95"
                  >
                    <div className="grid grid-cols-2 gap-[2.5px]">
                      <span className="w-[2.2px] h-[2.2px] rounded-full bg-white/90" />
                      <span className="w-[2.2px] h-[2.2px] rounded-full bg-white/90" />
                      <span className="w-[2.2px] h-[2.2px] rounded-full bg-white/90" />
                      <span className="w-[2.2px] h-[2.2px] rounded-full bg-white/90" />
                      <span className="w-[2.2px] h-[2.2px] rounded-full bg-white/90" />
                      <span className="w-[2.2px] h-[2.2px] rounded-full bg-white/90" />
                    </div>
                  </div>

                  {/* Top-Right Quick-Delete × Button (18px — 1:1 identical to Canvas) */}
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      if (activeInlineText.id) {
                        const remaining = annotations.filter((a) => a.id !== activeInlineText.id);
                        pushState(remaining);
                      }
                      setSelectedAnnotationId(null);
                      setActiveInlineText(null);
                      setIsInlineColorOpen(false);
                      toast.success('Đã xóa hộp chữ');
                    }}
                    aria-label="Xóa hộp chữ"
                    title="Xóa hộp chữ"
                    className="absolute -right-[9px] -top-[9px] w-[18px] h-[18px] rounded-full bg-[#16161b]/92 hover:bg-[#FF453A] border border-white/32 text-white flex items-center justify-center z-10 cursor-pointer transition-[transform,background-color] duration-150 ease-spring hover:scale-110 active:scale-90"
                  >
                    <SFXmark size={8.5} />
                  </button>

                  {/* Uncontrolled Auto-Growing WYSIWYG Textarea — 100% native Vietnamese Telex/VNI & dark-safe cursor */}
                  <textarea
                    key={activeInlineTextIdKey || 'new'}
                    ref={inlineTextareaRef}
                    defaultValue={activeInlineText.text}
                    onCompositionStart={() => {
                      isInlineComposingRef.current = true;
                    }}
                    onCompositionEnd={(e) => {
                      isInlineComposingRef.current = false;
                      const val = e.currentTarget.value;
                      inlineTextValueRef.current = val;
                      setActiveInlineText((prev) => (prev ? { ...prev, text: val } : null));
                      syncInlineTextareaHeight();
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      inlineTextValueRef.current = val;
                      syncInlineTextareaHeight();
                      if (!isInlineComposingRef.current) {
                        setActiveInlineText((prev) => (prev ? { ...prev, text: val } : null));
                      }
                    }}
                    placeholder="Nhập văn bản..."
                    rows={1}
                    spellCheck={false}
                    style={{
                      color: selectedColor,
                      caretColor: '#007AFF',
                      colorScheme: 'light',
                      fontSize: `${computedFontSizePx}px`,
                      fontFamily: selectedFontFamily,
                      textAlign: selectedTextAlign,
                      fontWeight: isBold ? 700 : 500,
                      fontStyle: isItalic ? 'italic' : 'normal',
                      lineHeight: 1.25,
                      whiteSpace: 'pre-wrap',
                      overflowWrap: 'break-word',
                      wordBreak: 'break-word',
                      textShadow: shadowStyle,
                      WebkitTextStroke:
                        textEffects.strokeEnabled && (textEffects.strokeWidth || 0) > 0
                          ? `${(textEffects.strokeWidth || 2) * canvasScale}px ${textEffects.strokeColor || '#000000'}`
                          : undefined,
                      filter:
                        textEffects.blurEnabled && (textEffects.blurRadius || 0) > 0
                          ? `blur(${(textEffects.blurRadius || 0) * canvasScale}px)`
                          : undefined,
                    }}
                    className="block w-full p-0 m-0 border-0 ring-0 focus:ring-0 focus:outline-none shadow-none bg-transparent resize-none placeholder:text-[#007AFF]/70 placeholder:font-medium overflow-hidden cursor-default"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isInlineComposingRef.current) {
                        e.preventDefault();
                        commitActiveInlineText();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        if (isInlineColorOpen) {
                          setIsInlineColorOpen(false);
                        } else {
                          commitActiveInlineText();
                        }
                      }
                    }}
                  />

                  {/* Bottom-Right Corner Resize Handle (12px — 1:1 identical to Canvas) */}
                  <div
                    onMouseDown={(e) => startInlineDrag(e, 'resize-xy')}
                    onTouchStart={(e) => startInlineDrag(e, 'resize-xy')}
                    title="Kéo góc để thay đổi chiều rộng và cỡ chữ"
                    className="absolute -right-[6px] -bottom-[6px] w-3 h-3 rounded-full bg-white border-[2px] border-[#007AFF] cursor-nwse-resize z-10 touch-none transition-transform duration-150 ease-spring hover:scale-125 active:scale-95"
                  />
                </div>
              </div>
            );
          })()}
        </div>
      </main>

      {/* ────────────────── BOTTOM FLOATING MARKUP TOOLBAR (Apple Liquid Glass Capsule) ────────────────── */}
      <footer className="min-h-[72px] sm:min-h-[84px] flex flex-col items-center justify-center px-3 sm:px-4 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] pt-1 shrink-0 relative z-40">
        <div className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-full bg-[#16161a]/75 dark:bg-white/[0.08] backdrop-blur-3xl border border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.65),inset_0_1px_0.5px_rgba(255,255,255,0.28)] text-white flex-nowrap overflow-x-auto scrollbar-none max-w-[calc(100vw-24px)] justify-start sm:flex-wrap sm:overflow-visible sm:justify-center touch-pan-x">
          {/* Primary Markup Tools — Uniform h-8 w-8 Circular Controls */}
          <div className="flex items-center gap-0.5">
            {/* Tool 1: Con trỏ chọn & di chuyển (Select) */}
            <button
              type="button"
              onClick={() => {
                if (activeInlineText) commitActiveInlineText();
                setActiveTool('select');
              }}
              aria-label="Chọn và di chuyển"
              aria-pressed={activeTool === 'select'}
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center",
                SPRING_ICON_BTN,
                activeTool === 'select'
                  ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]"
                  : "text-white/75 hover:text-white hover:bg-white/12"
              )}
              title="Công cụ chọn & di chuyển (Phím V hoặc S)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z" />
                <path d="M13 13l6 6" />
              </svg>
            </button>

            {/* Tool 2: Bút vẽ (Pen) */}
            <button
              type="button"
              onClick={() => handleSelectTool('pen')}
              aria-label="Bút vẽ tự do"
              aria-pressed={activeTool === 'pen'}
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center",
                SPRING_ICON_BTN,
                activeTool === 'pen'
                  ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]"
                  : "text-white/75 hover:text-white hover:bg-white/12"
              )}
              title="Bút vẽ tự do (Phím P)"
            >
              <SFPencil size={15} />
            </button>

            {/* Tool 3: Dạ quang (Highlighter) */}
            <button
              type="button"
              onClick={() => handleSelectTool('highlighter')}
              aria-label="Bút dạ quang"
              aria-pressed={activeTool === 'highlighter'}
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center",
                SPRING_ICON_BTN,
                activeTool === 'highlighter'
                  ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]"
                  : "text-white/75 hover:text-white hover:bg-white/12"
              )}
              title="Bút dạ quang (Phím H)"
            >
              <SFHighlighter size={15} />
            </button>

            {/* Tool 4: Khung hình học đa dạng (Geometric Shapes Popover) */}
            <div className="relative" ref={shapeMenuRef}>
              <button
                type="button"
                onClick={() => {
                  if (activeInlineText) commitActiveInlineText();
                  setSelectedAnnotationId(null);
                  setIsColorPickerOpen(false);
                  setIsFontDropdownOpen(false);
                  setIsTextEffectsOpen(false);
                  setIsInlineColorOpen(false);
                  if (activeTool === 'rect') {
                    setIsShapeMenuOpen(!isShapeMenuOpen);
                  } else {
                    setActiveTool('rect');
                    setIsShapeMenuOpen(true);
                  }
                }}
                aria-label="Kẻ khung hình học"
                aria-pressed={activeTool === 'rect'}
                aria-expanded={isShapeMenuOpen}
                className={cn(
                  "w-8 h-8 rounded-full flex items-center justify-center relative",
                  SPRING_ICON_BTN,
                  activeTool === 'rect'
                    ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]"
                    : "text-white/75 hover:text-white hover:bg-white/12"
                )}
                title="Kẻ khung hình học (Phím U — Vuông, Bo góc, Tròn, Elip, Tam giác, Ngôi sao)"
              >
                {selectedShapeVariant === 'circle' || selectedShapeVariant === 'ellipse' ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <circle cx="12" cy="12" r="9" />
                  </svg>
                ) : selectedShapeVariant === 'roundRect' ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <rect x="3" y="3" width="18" height="18" rx="5" />
                  </svg>
                ) : selectedShapeVariant === 'triangle' ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <polygon points="12 3 22 21 2 21" />
                  </svg>
                ) : selectedShapeVariant === 'star' ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                  </svg>
                ) : (
                  <SFSquare size={15} />
                )}
              </button>

              {/* Pop-up ô nhỏ ngay phía trên nút khung hình - Apple Dark Studio Glass */}
              {shapeMenuPresence.shouldRender && (
                <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-50">
                  <div
                    className={cn(
                      "rounded-2xl bg-[#16161b]/95 backdrop-blur-3xl border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.16)] p-1.5 flex items-center gap-1 select-none text-white",
                      shapeMenuPresence.isExiting ? "apple-picker-close-up" : "apple-picker-open-up"
                    )}
                  >
                    {[
                      {
                        id: 'rect' as ShapeVariant,
                        label: 'Chữ nhật',
                        icon: (
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <rect x="3" y="4" width="18" height="16" />
                          </svg>
                        ),
                      },
                      {
                        id: 'roundRect' as ShapeVariant,
                        label: 'Bo tròn góc',
                        icon: (
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <rect x="3" y="4" width="18" height="16" rx="5" />
                          </svg>
                        ),
                      },
                      {
                        id: 'circle' as ShapeVariant,
                        label: 'Hình tròn / Elip',
                        icon: (
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <circle cx="12" cy="12" r="9" />
                          </svg>
                        ),
                      },
                      {
                        id: 'triangle' as ShapeVariant,
                        label: 'Tam giác',
                        icon: (
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <polygon points="12 3 22 21 2 21" />
                          </svg>
                        ),
                      },
                      {
                        id: 'star' as ShapeVariant,
                        label: 'Ngôi sao',
                        icon: (
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                          </svg>
                        ),
                      },
                    ].map((s) => {
                      const isActive = selectedShapeVariant === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setSelectedShapeVariant(s.id);
                            setActiveTool('rect');
                            setIsShapeMenuOpen(false);
                          }}
                          aria-label={s.label}
                          aria-pressed={isActive}
                          className={cn(
                            "w-8 h-8 rounded-full flex items-center justify-center",
                            SPRING_ICON_BTN,
                            isActive
                              ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.45)]"
                              : "text-white/75 hover:text-white hover:bg-white/12"
                          )}
                          title={s.label}
                        >
                          {s.icon}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Tool 5: Mũi tên (Arrow) */}
            <button
              type="button"
              onClick={() => handleSelectTool('arrow')}
              aria-label="Mũi tên chỉ dẫn"
              aria-pressed={activeTool === 'arrow'}
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center",
                SPRING_ICON_BTN,
                activeTool === 'arrow'
                  ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]"
                  : "text-white/75 hover:text-white hover:bg-white/12"
              )}
              title="Mũi tên chỉ dẫn (Phím A)"
            >
              <SFArrowRight size={15} />
            </button>

            {/* Tool 6: Văn bản thuần (Text) */}
            <button
              type="button"
              onClick={() => handleSelectTool('text')}
              aria-label="Thêm văn bản"
              aria-pressed={activeTool === 'text'}
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center",
                SPRING_ICON_BTN,
                activeTool === 'text'
                  ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]"
                  : "text-white/75 hover:text-white hover:bg-white/12"
              )}
              title="Thêm văn bản chữ vào ảnh (Phím T)"
            >
              <SFTextformat size={15} />
            </button>

            {/* Tool 7: Tẩy (Eraser) */}
            <button
              type="button"
              onClick={() => handleSelectTool('eraser')}
              aria-label="Tẩy xóa nét vẽ"
              aria-pressed={activeTool === 'eraser'}
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center",
                SPRING_ICON_BTN,
                activeTool === 'eraser'
                  ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]"
                  : "text-white/75 hover:text-white hover:bg-white/12"
              )}
              title="Tẩy xóa nét vẽ / chữ (Phím E)"
            >
              <SFEraser size={15} />
            </button>
          </div>

          <span className="w-px h-5 bg-white/15 mx-1 shrink-0" />

          {/* Image Transform Group: Crop & Single Rotate 90° */}
          <div className="flex items-center gap-0.5">
            {/* Tool 8: Cắt xén ảnh (Crop) */}
            <button
              type="button"
              onClick={() => {
                if (activeTool === 'crop') {
                  handleCancelCrop();
                } else {
                  if (activeInlineText) commitActiveInlineText();
                  handleEnterCropMode();
                }
              }}
              aria-label="Cắt xén hình ảnh"
              aria-pressed={activeTool === 'crop'}
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center",
                SPRING_ICON_BTN,
                activeTool === 'crop'
                  ? "bg-[#007AFF] text-white shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]"
                  : "text-white/75 hover:text-white hover:bg-white/12"
              )}
              title="Cắt xén hình ảnh (Phím C)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 2v14a2 2 0 0 0 2 2h14" />
                <path d="M18 22V8a2 2 0 0 0-2-2H2" />
              </svg>
            </button>

            {/* Tool 9: Xoay ảnh 90° (Single Rotate control in the entire editor) */}
            <button
              type="button"
              onClick={handleRotate}
              aria-label="Xoay ảnh 90 độ"
              className={cn(
                "w-8 h-8 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/12",
                SPRING_ICON_BTN
              )}
              title="Xoay ảnh 90° (Phím R)"
            >
              <SFArrowClockwise size={15} />
            </button>
          </div>

          {showInspectorDivider && <span className="w-px h-5 bg-white/15 mx-1 shrink-0" />}

          {/* Contextual Inspector Panel: Crop / Eraser Hint / Color & Tool Properties */}
          {activeTool === 'crop' ? (
            <div className="flex items-center gap-1.5">
              <div className="h-8 p-0.5 rounded-full bg-white/[0.08] flex items-center gap-0.5">
                {CROP_ASPECT_PRESETS.map((r) => {
                  const isActive = isSameAspectRatio(cropAspectRatio, r.value);
                  return (
                    <button
                      key={r.label}
                      type="button"
                      onClick={() => setCropRatio(r.value)}
                      aria-label={`Tỷ lệ cắt ${r.label}`}
                      aria-pressed={isActive}
                      className={cn(
                        "h-7 px-2.5 rounded-full text-[11.5px] font-medium flex items-center justify-center",
                        SPRING_COMPACT_BTN,
                        isActive
                          ? "bg-white/22 text-white font-semibold shadow-2xs"
                          : "text-white/65 hover:text-white hover:bg-white/10"
                      )}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>

              <span className="w-px h-5 bg-white/15 mx-0.5 shrink-0" />

              <button
                type="button"
                onClick={handleCancelCrop}
                aria-label="Hủy cắt ảnh"
                className={cn(
                  "w-8 h-8 rounded-full flex items-center justify-center bg-white/[0.08] hover:bg-white/18 text-white/80 hover:text-white",
                  SPRING_ICON_BTN
                )}
                title="Hủy cắt ảnh (Esc)"
              >
                <SFXmark size={13} />
              </button>
              <button
                type="button"
                onClick={handleApplyCrop}
                aria-label="Áp dụng cắt ảnh"
                className={cn(
                  "w-8 h-8 rounded-full flex items-center justify-center text-white bg-[#007AFF] hover:bg-[#0066D6] shadow-[0_2px_10px_rgba(0,122,255,0.5),inset_0_1px_0.5px_rgba(255,255,255,0.35)]",
                  SPRING_ICON_BTN
                )}
                title="Áp dụng cắt ảnh (Enter)"
              >
                <SFCheckmark size={14} />
              </button>
            </div>
          ) : activeTool === 'eraser' ? (
            <span className="h-8 px-3 rounded-full bg-white/[0.06] text-[12px] text-white/75 inline-flex items-center whitespace-nowrap select-none">
              Nhấp hoặc rê qua nét vẽ để xóa
            </span>
          ) : showColorAndProps ? (
            <>
              {/* Advanced Compact Color Trigger — Uniform h-8 w-8 Circle */}
              <div className="relative" ref={colorPickerRef}>
                <button
                  type="button"
                  onClick={() => {
                    const next = !isColorPickerOpen;
                    setIsShapeMenuOpen(false);
                    setIsFontDropdownOpen(false);
                    setIsTextEffectsOpen(false);
                    setIsInlineColorOpen(false);
                    setIsColorPickerOpen(next);
                  }}
                  aria-label="Mở bảng chọn màu"
                  aria-expanded={isColorPickerOpen}
                  className={cn(
                    "w-8 h-8 rounded-full flex items-center justify-center relative",
                    SPRING_ICON_BTN,
                    isColorPickerOpen
                      ? "ring-2 ring-white/90 bg-white/12 shadow-[0_0_12px_rgba(255,255,255,0.4)]"
                      : "hover:bg-white/12"
                  )}
                  title="Màu sắc hiện tại & Bảng chọn màu nâng cao"
                >
                  <div
                    className="w-6 h-6 rounded-full p-[2px] flex items-center justify-center shadow-xs"
                    style={{
                      background:
                        'conic-gradient(from 180deg at 50% 50%, #FF0000 0deg, #FF9900 60deg, #FFFF00 120deg, #00FF00 180deg, #00FFFF 240deg, #0000FF 300deg, #FF00FF 360deg)',
                    }}
                  >
                    <div
                      className="w-full h-full rounded-full border border-black/30 dark:border-white/30 shadow-inner"
                      style={{ backgroundColor: selectedColor }}
                    />
                  </div>
                </button>

                {/* Apple Minimalist Dark Studio Color Popover (No redundant headers/labels) */}
                {colorPickerPresence.shouldRender && (
                  <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-50">
                    <div
                      className={cn(
                        "w-[264px] rounded-[20px] bg-[#16161b]/95 backdrop-blur-3xl border border-white/15 shadow-[0_24px_64px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.18)] p-3 space-y-2.5 text-white select-none",
                        colorPickerPresence.isExiting ? "apple-picker-close-up" : "apple-picker-open-up"
                      )}
                    >
                      {/* Row 1: 9 Quick Swatches */}
                      <div className="grid grid-cols-9 gap-1.5 py-0.5">
                        {PRESET_COLORS.map((col) => {
                          const isSelected = selectedColor.toLowerCase() === col.hex.toLowerCase();
                          return (
                            <button
                              key={col.hex}
                              type="button"
                              onClick={() => handleColorChange(col.hex)}
                              aria-label={`Chọn màu ${col.name}`}
                              aria-pressed={isSelected}
                              className={cn(
                                "w-5.5 h-5.5 rounded-full relative flex items-center justify-center border",
                                SPRING_SWATCH_BTN,
                                isSelected
                                  ? "scale-110 border-white/90 ring-2 ring-[#0A84FF] ring-offset-2 ring-offset-[#16161b] shadow-[0_0_10px_rgba(10,132,255,0.5)]"
                                  : "border-white/20 hover:scale-110 hover:border-white/55"
                              )}
                              style={{ backgroundColor: col.hex }}
                              title={col.name}
                            />
                          );
                        })}
                      </div>

                      {/* Row 2: Compact Spectrum Swatch + HEX Input + Eyedropper Icon */}
                      <div className="flex items-center gap-1.5 pt-2.5 border-t border-white/10">
                        <label
                          className="w-8 h-8 rounded-[10px] overflow-hidden border border-white/20 shrink-0 cursor-pointer shadow-[inset_0_1px_1px_rgba(255,255,255,0.25)] block touch-manipulation transition-transform duration-200 ease-spring hover:scale-[1.05] active:scale-[0.94]"
                          title="Chọn màu quang phổ"
                        >
                          <input
                            type="color"
                            aria-label="Chọn màu từ dải quang phổ"
                            value={/^#[0-9A-Fa-f]{6}$/.test(selectedColor) ? selectedColor : '#EF4444'}
                            onChange={(e) => handleColorChange(e.target.value.toUpperCase())}
                            className="w-full h-full p-0 border-0 bg-transparent cursor-pointer [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-0"
                          />
                        </label>
                        <div className="flex-1 flex items-center gap-1 h-8 px-2.5 rounded-[10px] bg-white/[0.07] border border-white/12 focus-within:border-[#0A84FF] focus-within:bg-white/[0.1] focus-within:ring-2 focus-within:ring-[#0A84FF]/30 transition-all">
                          <span className="text-[11.5px] font-mono font-semibold text-white/40 select-none">
                            #
                          </span>
                          <input
                            type="text"
                            aria-label="Mã màu HEX"
                            maxLength={6}
                            value={customHexInput.replace('#', '').toUpperCase()}
                            onChange={(e) => {
                              const cleaned = e.target.value.replace(/[^0-9A-Fa-f]/g, '').toUpperCase().slice(0, 6);
                              const val = '#' + cleaned;
                              setCustomHexInput(val);
                              if (cleaned.length === 6) {
                                handleColorChange(val);
                              } else if (cleaned.length === 3) {
                                const expanded =
                                  '#' +
                                  cleaned[0] +
                                  cleaned[0] +
                                  cleaned[1] +
                                  cleaned[1] +
                                  cleaned[2] +
                                  cleaned[2];
                                handleColorChange(expanded);
                              }
                            }}
                            onBlur={() => setCustomHexInput(selectedColor.toUpperCase())}
                            className="w-full p-0 border-0 ring-0 focus:ring-0 focus:border-0 focus:outline-none shadow-none bg-transparent text-[12.5px] font-mono uppercase tracking-wider text-white placeholder:text-white/30"
                            placeholder="EF4444"
                          />
                        </div>
                        {supportsEyeDropper && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const eyeDropper = new (window as any).EyeDropper();
                                const result = await eyeDropper.open();
                                if (result?.sRGBHex) {
                                  handleColorChange(result.sRGBHex.toUpperCase());
                                  toast.success(`Đã hút màu: ${result.sRGBHex.toUpperCase()}`);
                                }
                              } catch {
                                // User cancelled eyedropper
                              }
                            }}
                            aria-label="Hút màu từ màn hình"
                            className={cn(
                              "w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 bg-white/[0.08] hover:bg-white/[0.16] border border-white/12 text-[#38BDF8]",
                              SPRING_ICON_BTN
                            )}
                            title="Hút màu từ màn hình"
                          >
                            <SFEyedropper size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <span className="w-px h-5 bg-white/15 mx-1 shrink-0" />

              {/* Brush Thickness Compact Liquid Glass Pill OR Typography Controls */}
              {showStrokeControls ? (
                <div className="h-8 px-2.5 rounded-full bg-white/[0.08] flex items-center gap-2">
                  <div
                    className="w-4 h-4 flex items-center justify-center shrink-0"
                    title={`Kích thước nét vẽ: ${selectedStrokeWidth}px`}
                  >
                    <span
                      ref={strokeWidthDotRef}
                      className="rounded-full shrink-0 shadow-[0_0_0_1px_rgba(255,255,255,0.28)]"
                      style={{
                        width: Math.min(14, Math.max(3, selectedStrokeWidth * 0.5)),
                        height: Math.min(14, Math.max(3, selectedStrokeWidth * 0.5)),
                        backgroundColor: selectedColor,
                      }}
                    />
                  </div>
                  <input
                    type="range"
                    aria-label="Kích thước nét vẽ"
                    min={1}
                    max={40}
                    value={selectedStrokeWidth}
                    onInput={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      handleStrokeWidthChange(val);
                    }}
                    onChange={(e) => handleStrokeWidthChange(Number(e.target.value))}
                    style={{
                      background: `linear-gradient(to right, #007AFF 0%, #007AFF ${strokeSliderPct}%, rgba(255,255,255,0.22) ${strokeSliderPct}%, rgba(255,255,255,0.22) 100%)`,
                    }}
                    className={cn("w-20 sm:w-24", APPLE_SLIDER_CLASS)}
                    title={`Kích thước nét vẽ: ${selectedStrokeWidth}px`}
                  />
                  <span
                    ref={strokeWidthDisplayRef}
                    className="text-[11px] font-mono font-medium text-white/85 min-w-[26px] text-right tabular-nums select-none"
                  >
                    {selectedStrokeWidth}px
                  </span>
                </div>
              ) : (
                /* Unified Apple Liquid Glass Typography Controls — Uniform h-8 Pill & Circle Geometry */
                <div className="flex items-center gap-1.5">
                  {/* Font Family Pill Trigger */}
                  <div className="relative" ref={fontDropdownRef}>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !isFontDropdownOpen;
                        setIsShapeMenuOpen(false);
                        setIsColorPickerOpen(false);
                        setIsTextEffectsOpen(false);
                        setIsInlineColorOpen(false);
                        setIsFontDropdownOpen(next);
                      }}
                      aria-label="Chọn phông chữ"
                      aria-expanded={isFontDropdownOpen}
                      className={cn(
                        "h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-white/95 text-[12px] font-medium inline-flex items-center gap-1.5",
                        SPRING_COMPACT_BTN
                      )}
                      title="Chọn phông chữ"
                    >
                      <span className="truncate max-w-[108px]">
                        {FONT_FAMILIES.find((f) => f.value === selectedFontFamily)?.label.split('(')[0].trim() || 'Phông chữ'}
                      </span>
                      <SFChevronDown size={10} className={cn("transition-transform duration-200 ease-spring text-white/60 shrink-0", isFontDropdownOpen && "rotate-180")} />
                    </button>

                    {fontDropdownPresence.shouldRender && (
                      <div
                        className={cn(
                          "absolute bottom-full mb-2.5 left-0 w-56 rounded-2xl bg-[#16161b]/95 backdrop-blur-3xl border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.16)] p-1.5 space-y-0.5 overflow-hidden z-50 text-white",
                          fontDropdownPresence.isExiting ? "apple-popover-close-bl" : "apple-popover-bl"
                        )}
                      >
                        {FONT_FAMILIES.map((f) => {
                          const isSelected = selectedFontFamily === f.value;
                          return (
                            <button
                              key={f.value}
                              type="button"
                              onClick={() => {
                                handleFontFamilyChange(f.value);
                                setIsFontDropdownOpen(false);
                              }}
                              className={cn(
                                "w-full text-left px-2.5 py-2 rounded-[10px] text-[12px] flex items-center justify-between gap-2 touch-manipulation transition-[background-color,color,transform] duration-150 ease-spring active:scale-[0.98] cursor-pointer",
                                isSelected
                                  ? "bg-[#007AFF] text-white font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
                                  : "text-white/85 hover:bg-white/10"
                              )}
                              style={{ fontFamily: f.value }}
                            >
                              <span className="truncate">{f.label}</span>
                              {isSelected && <SFCheckmark size={12} className="shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Bold & Italic Segmented Capsule (h-8) */}
                  <div className="h-8 p-0.5 rounded-full bg-white/[0.08] flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={handleToggleBold}
                      aria-label="In đậm"
                      aria-pressed={isBold}
                      className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center",
                        SPRING_ICON_BTN,
                        isBold ? "bg-white/22 text-white shadow-2xs" : "text-white/65 hover:text-white hover:bg-white/10"
                      )}
                      title="In đậm (Bold)"
                    >
                      <SFBold size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleItalic}
                      aria-label="In nghiêng"
                      aria-pressed={isItalic}
                      className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center",
                        SPRING_ICON_BTN,
                        isItalic ? "bg-white/22 text-white shadow-2xs" : "text-white/65 hover:text-white hover:bg-white/10"
                      )}
                      title="In nghiêng (Italic)"
                    >
                      <SFItalic size={12} />
                    </button>
                  </div>

                  {/* Text Alignment Segmented Capsule (h-8) */}
                  <div className="h-8 p-0.5 rounded-full bg-white/[0.08] flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => handleTextAlignChange('left')}
                      aria-label="Căn lề trái"
                      aria-pressed={selectedTextAlign === 'left'}
                      className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center",
                        SPRING_ICON_BTN,
                        selectedTextAlign === 'left' ? "bg-white/22 text-white shadow-2xs" : "text-white/65 hover:text-white hover:bg-white/10"
                      )}
                      title="Căn lề trái"
                    >
                      <SFTextAlignleft size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTextAlignChange('center')}
                      aria-label="Căn giữa"
                      aria-pressed={selectedTextAlign === 'center'}
                      className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center",
                        SPRING_ICON_BTN,
                        selectedTextAlign === 'center' ? "bg-white/22 text-white shadow-2xs" : "text-white/65 hover:text-white hover:bg-white/10"
                      )}
                      title="Căn giữa"
                    >
                      <SFTextAligncenter size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTextAlignChange('right')}
                      aria-label="Căn lề phải"
                      aria-pressed={selectedTextAlign === 'right'}
                      className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center",
                        SPRING_ICON_BTN,
                        selectedTextAlign === 'right' ? "bg-white/22 text-white shadow-2xs" : "text-white/65 hover:text-white hover:bg-white/10"
                      )}
                      title="Căn lề phải"
                    >
                      <SFTextAlignright size={12} />
                    </button>
                  </div>

                  {/* Text Effects Circular Trigger (h-8 w-8) */}
                  <div className="relative" ref={textEffectsRef}>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !isTextEffectsOpen;
                        setIsShapeMenuOpen(false);
                        setIsColorPickerOpen(false);
                        setIsFontDropdownOpen(false);
                        setIsInlineColorOpen(false);
                        setIsTextEffectsOpen(next);
                      }}
                      aria-label="Hiệu ứng chữ"
                      aria-expanded={isTextEffectsOpen}
                      className={cn(
                        "w-8 h-8 rounded-full flex items-center justify-center",
                        SPRING_ICON_BTN,
                        isTextEffectsOpen || textEffects.shadowEnabled || textEffects.strokeEnabled || textEffects.blurEnabled
                          ? "bg-[#007AFF]/25 text-[#60a5fa] ring-1 ring-[#007AFF]/45"
                          : "bg-white/[0.08] text-white/80 hover:text-white hover:bg-white/[0.15]"
                      )}
                      title="Hiệu ứng chữ: Đổ bóng, Viền chữ, Làm mờ"
                    >
                      <SFSparkles size={14} />
                    </button>

                    {/* Text Effects Menu — Minimalist Apple Dark Studio Glass (No redundant box header) */}
                    {textEffectsPresence.shouldRender && (
                      <div
                        className={cn(
                          "absolute bottom-full mb-2.5 right-0 w-[264px] rounded-[20px] bg-[#16161b]/95 backdrop-blur-3xl border border-white/15 shadow-[0_24px_64px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.18)] p-2.5 z-50 text-white",
                          textEffectsPresence.isExiting ? "apple-popover-close-br" : "apple-popover-br"
                        )}
                      >
                        <div className="flex flex-col gap-2 text-[11.5px]">
                          {/* 1. Drop Shadow Controls */}
                          <div className="flex flex-col gap-1.5 p-2.5 rounded-xl bg-white/[0.05] border border-white/10">
                            <div className="flex items-center justify-between font-medium text-white/95">
                              <span>Đổ bóng</span>
                              <AppleSwitch
                                checked={textEffects.shadowEnabled || false}
                                onChange={(checked) =>
                                  updateTextEffects((prev) => ({ ...prev, shadowEnabled: checked }))
                                }
                                size="sm"
                                title="Bật/tắt đổ bóng chữ"
                              />
                            </div>
                            {textEffects.shadowEnabled && (
                              <div className="flex flex-col gap-2 pt-2 border-t border-white/10">
                                <div className="flex items-center justify-between">
                                  <span className="text-white/60">Độ nhòe:</span>
                                  <input
                                    type="range"
                                    aria-label="Độ nhòe bóng chữ"
                                    min={0}
                                    max={20}
                                    value={textEffects.shadowBlur || 4}
                                    onChange={(e) =>
                                      updateTextEffects((prev) => ({ ...prev, shadowBlur: Number(e.target.value) }))
                                    }
                                    className="w-32 accent-[#0A84FF] h-1"
                                  />
                                  <span className="font-mono text-white/80 w-6 text-right tabular-nums">{textEffects.shadowBlur || 4}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-white/60">Khoảng cách:</span>
                                  <input
                                    type="range"
                                    aria-label="Khoảng cách bóng chữ"
                                    min={0}
                                    max={15}
                                    value={textEffects.shadowOffset || 2}
                                    onChange={(e) =>
                                      updateTextEffects((prev) => ({ ...prev, shadowOffset: Number(e.target.value) }))
                                    }
                                    className="w-32 accent-[#0A84FF] h-1"
                                  />
                                  <span className="font-mono text-white/80 w-6 text-right tabular-nums">{textEffects.shadowOffset || 2}</span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-white/60">Góc đổ (°):</span>
                                  <input
                                    type="range"
                                    aria-label="Góc đổ bóng chữ"
                                    min={0}
                                    max={360}
                                    value={textEffects.shadowAngle || 45}
                                    onChange={(e) =>
                                      updateTextEffects((prev) => ({ ...prev, shadowAngle: Number(e.target.value) }))
                                    }
                                    className="w-32 accent-[#0A84FF] h-1"
                                  />
                                  <span className="font-mono text-white/80 w-7 text-right tabular-nums">{textEffects.shadowAngle || 45}°</span>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* 2. Text Outline / Stroke Controls */}
                          <div className="flex flex-col gap-1.5 p-2.5 rounded-xl bg-white/[0.05] border border-white/10">
                            <div className="flex items-center justify-between font-medium text-white/95">
                              <span>Viền chữ</span>
                              <AppleSwitch
                                checked={textEffects.strokeEnabled || false}
                                onChange={(checked) =>
                                  updateTextEffects((prev) => ({ ...prev, strokeEnabled: checked }))
                                }
                                size="sm"
                                title="Bật/tắt viền chữ"
                              />
                            </div>
                            {textEffects.strokeEnabled && (
                              <div className="flex flex-col gap-2 pt-2 border-t border-white/10">
                                <div className="flex items-center justify-between">
                                  <span className="text-white/60">Độ dày:</span>
                                  <input
                                    type="range"
                                    aria-label="Độ dày viền chữ"
                                    min={1}
                                    max={8}
                                    value={textEffects.strokeWidth || 2}
                                    onChange={(e) =>
                                      updateTextEffects((prev) => ({ ...prev, strokeWidth: Number(e.target.value) }))
                                    }
                                    className="w-32 accent-[#0A84FF] h-1"
                                  />
                                  <span className="font-mono text-white/80 w-6 text-right tabular-nums">{textEffects.strokeWidth || 2}px</span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-white/60">Màu viền:</span>
                                  <input
                                    type="color"
                                    aria-label="Màu viền chữ"
                                    value={textEffects.strokeColor || '#000000'}
                                    onChange={(e) =>
                                      updateTextEffects((prev) => ({ ...prev, strokeColor: e.target.value }))
                                    }
                                    className="w-6 h-6 rounded-md border border-white/25 bg-transparent cursor-pointer p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-0"
                                  />
                                </div>
                              </div>
                            )}
                          </div>

                          {/* 3. Text Blur Controls */}
                          <div className="flex flex-col gap-1.5 p-2.5 rounded-xl bg-white/[0.05] border border-white/10">
                            <div className="flex items-center justify-between font-medium text-white/95">
                              <span>Làm mờ</span>
                              <AppleSwitch
                                checked={textEffects.blurEnabled || false}
                                onChange={(checked) =>
                                  updateTextEffects((prev) => ({ ...prev, blurEnabled: checked }))
                                }
                                size="sm"
                                title="Bật/tắt làm mờ chữ"
                              />
                            </div>
                            {textEffects.blurEnabled && (
                              <div className="flex items-center justify-between pt-2 border-t border-white/10">
                                <span className="text-white/60">Mức mờ:</span>
                                <input
                                  type="range"
                                  aria-label="Mức làm mờ chữ"
                                  min={1}
                                  max={10}
                                  value={textEffects.blurRadius || 2}
                                  onChange={(e) =>
                                    updateTextEffects((prev) => ({ ...prev, blurRadius: Number(e.target.value) }))
                                  }
                                  className="w-32 accent-[#0A84FF] h-1"
                                />
                                <span className="font-mono text-white/80 w-6 text-right tabular-nums">{textEffects.blurRadius || 2}px</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Clean Compact Font Size Slider Pill (h-8, 10px–80px) */}
                  <div className="h-8 px-2.5 rounded-full bg-white/[0.08] flex items-center gap-2">
                    <input
                      type="range"
                      aria-label="Kích thước cỡ chữ"
                      min={10}
                      max={80}
                      value={selectedFontSize}
                      onChange={(e) => handleFontSizeChange(Number(e.target.value))}
                      style={{
                        background: `linear-gradient(to right, #007AFF 0%, #007AFF ${fontSliderPct}%, rgba(255,255,255,0.22) ${fontSliderPct}%, rgba(255,255,255,0.22) 100%)`,
                      }}
                      className={cn("w-16 sm:w-20", APPLE_SLIDER_CLASS)}
                      title={`Kích thước cỡ chữ: ${selectedFontSize}px`}
                    />
                    <span className="text-[11px] font-mono font-medium text-white/85 min-w-[28px] text-right tabular-nums select-none">
                      {selectedFontSize}px
                    </span>
                  </div>
                </div>
              )}

              {/* Contextual Delete Button when an annotation is selected in Select mode */}
              {activeTool === 'select' && selectedAnnotation && (
                <>
                  <span className="w-px h-5 bg-white/15 mx-0.5 shrink-0" />
                  <button
                    type="button"
                    onClick={() => {
                      const remaining = annotations.filter((a) => a.id !== selectedAnnotation.id);
                      pushState(remaining);
                      setSelectedAnnotationId(null);
                      toast.success('Đã xóa đối tượng được chọn');
                    }}
                    aria-label="Xóa đối tượng đang chọn"
                    className={cn(
                      "w-8 h-8 rounded-full flex items-center justify-center text-red-400 hover:text-red-300 hover:bg-red-500/20",
                      SPRING_ICON_BTN
                    )}
                    title="Xóa đối tượng đang chọn (Phím Del)"
                  >
                    <SFTrash size={14} />
                  </button>
                </>
              )}
            </>
          ) : null}
        </div>
      </footer>

      {/* Dialog Xác Nhận Xóa Toàn Bộ Chú Thích Trên Ảnh */}
      <ConfirmDeleteDialog
        isOpen={confirmClearOpen}
        title="Xóa tất cả chú thích?"
        message="Hành động này sẽ xóa toàn bộ các nét vẽ, khung hình, mũi tên và văn bản đã vẽ trên ảnh hiện tại."
        itemLabel={`${annotations.length} chú thích trên ảnh`}
        confirmText="Xóa tất cả"
        cancelText="Hủy"
        onConfirm={executeClearAll}
        onCancel={() => setConfirmClearOpen(false)}
      />

      {/* Dialog Xác Nhận Hủy Thay Đổi Chưa Lưu Khi Đóng */}
      <ConfirmDeleteDialog
        isOpen={confirmDiscardOpen}
        title="Hủy thay đổi chưa lưu?"
        message="Ảnh đang có chú thích, vùng cắt hoặc góc xoay chưa được lưu. Nếu đóng ngay bây giờ, các chỉnh sửa này sẽ bị mất."
        confirmText="Đóng không lưu"
        cancelText="Tiếp tục sửa"
        variant="warning"
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </div>,
    document.body
  );
};
