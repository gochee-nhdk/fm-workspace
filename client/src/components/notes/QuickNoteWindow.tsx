import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import {
  SFDocument,
  SFPlus,
  SFPin,
  SFMinus,
  SFXmark,
  SFTrash,
  SFSquareOnSquare,
  SFCheckmark,
  SFSidebarLeft,
  SFMagnifyingglass,
  SFCheckmarkSquare,
  SFPencil,
  SFSquareAndPencil,
  SFClock,
  SFBell,
  SFBellBadge,
  SFPhoto,
  SFPhotoBadgePlus,
  SFArrowDownToLine,
  SFChevronLeft,
  SFChevronRight,
  SFChevronDown,
  SFWandAndSparkles,
  SFSparkles,
  SFListBullet,
  SFListNumber,
  SFTextQuote,
  SFCheckmarkCircle,
  SFBriefcase,
  SFDocumentOnDocument,
  SFGlobe,
  SFLock,
  SFLockOpen,
  SFPaperclip,
  SFArrowClockwise,
  SFEnvelope,
  SFPaperplaneFill,
  SFGearshape,
  SFArrowUpLeftAndArrowDownRight,
  SFArrowDownRightAndArrowUpLeft,
  SFScissors,
  AppleNotesBadge,
  SFTextBelowPhoto,
} from '@/components/ui/AppleIcon';
import { useNoteStore } from '@/stores/note-store';
import { QuickNoteColor, QuickNoteItem, NoteImageAttachment } from '@/types/workspace';
import { reminderService, playAppleChime } from '@/services/reminderService';
import {
  compressImageFile,
  captureScreenSnapshot,
  downloadImage,
  copyImageToClipboard,
  formatFileSize,
} from '@/services/noteImageService';
import { SnippingToolOverlay } from '@/components/notes/SnippingToolOverlay';
import { LiveTextOverlay, type LiveTextStatus } from '@/components/notes/LiveTextOverlay';
import {
  SFListBulletClipboard,
  SFMessage,
  SFCalendar,
  SFFlag,
  SFMoon,
  SFPerson2,
  SFSunMax,
  SFSunrise,
  SFTag,
  SFCart,
  SFArrowLeftArrowRight,
  SFLink,
  SFPhone,
  SFBuilding2,
  SFArrowUpRight,
  SFTextAlignleft,
  SFListBulletRectangle,
} from 'sf-symbols-lib';
import { WritingToolDraftPanel } from './quick-note/WritingToolDraftPanel';
import { FilePreviewLightbox } from './quick-note/FilePreviewLightbox';
import {
  formatNoteForZaloMessage,
  getTemplatesForMode,
  loadCustomNoteTemplates,
  saveCustomNoteTemplate,
  deleteCustomNoteTemplate,
  type QuickNoteTemplate,
  type QuickNoteTemplateIcon,
  type ZaloMessageStyle,
} from './quick-note/noteTemplates';

const ImageEditorModal = React.lazy(() =>
  import('@/components/notes/ImageEditorModal').then((m) => ({ default: m.ImageEditorModal }))
);
import {
  getCachedLiveTextSync,
  hydrateLiveTextMemoryCache,
  prefetchImagesLiveText,
} from '@/services/liveTextService';
import { tryCalculateInlineMath } from '@/services/mathNotesService';
import {
  runWritingTool,
  WritingToolAction,
} from '@/services/writingToolsService';
import { attachmentService } from '@/services/attachmentService';
import { CloseButton } from '@/components/ui/close-button';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { AppleDateTimePicker } from '@/components/ui/AppleDateTimePicker';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { sanitizeNoteHTML } from '@/services/backupService';
import toast from 'react-hot-toast';

import {
  COLOR_MAP,
  type ChecklistRow,
  toDatetimeLocal,
  formatReminderBadge,
  playPopSound,
  cleanChecklistText,
  normalizeChecklistDraft,
  formatWritingToolResultHtml,
  formatWritingToolPlainText,
  convertTextToNoteBlocks,
  getStrictSelectionLineRects,
  generateInlineImageHtml,
  generateFileCardHtml,
  ensureHtml,
  extractPlainText,
  formatNotePreview,
  removeAttachmentFromHtml,
} from './quick-note/noteHelpers';
import {
  type ExcelSheetPreview,
  type DocxBlock,
  type PptxSlide,
  dataUrlToBlob,
  parseDocxFromDataUrl,
  parsePptxFromDataUrl,
} from './quick-note/documentParsers';

export const QuickNoteWindow: React.FC = () => {
  const {
    isOpen,
    isMinimized,
    activeNoteId,
    activeTextNoteId,
    activeChecklistId,
    notes,
    loadNotes,
    closeNote,
    setMinimized,
    createNote,
    selectNote,
    updateNote,
    updateActiveNote,
    deleteNote,
    togglePinNote,
    changeColorNote,
  } = useNoteStore();

  const [noteToDelete, setNoteToDelete] = useState<{ id: string; title: string } | null>(null);

  const [showSidebar, setShowSidebar] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'note' | 'checklist'>('all');
  const [copied, setCopied] = useState(false);
  const [copiedZalo, setCopiedZalo] = useState(false);
  const [showZaloMenu, setShowZaloMenu] = useState(false);
  const zaloMenuPresence = useAnimatedPresence(showZaloMenu, 180);
  const [showTemplatesMenu, setShowTemplatesMenu] = useState(false);
  const templatesPresence = useAnimatedPresence(showTemplatesMenu, 180);
  const templatesMenuRef = useRef<HTMLDivElement>(null);
  const [customTemplates, setCustomTemplates] = useState<QuickNoteTemplate[]>(() => loadCustomNoteTemplates());
  const [showCustomTemplateModal, setShowCustomTemplateModal] = useState(false);
  const [templateDraft, setTemplateDraft] = useState<{
    id?: string;
    name: string;
    subtitle: string;
    noteType: 'note' | 'checklist';
    title: string;
    bodyText: string;
  }>({
    name: '',
    subtitle: '',
    noteType: 'note',
    title: '',
    bodyText: '',
  });
  const [editorMode, setEditorMode] = useState<'text' | 'checklist'>('text');

  // Main reminder modal state
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [reminderDate, setReminderDate] = useState('');
  const [reminderDesktop, setReminderDesktop] = useState(true);
  const [reminderEmail, setReminderEmail] = useState('');
  const [reminderNotifyEmail, setReminderNotifyEmail] = useState(true);
  const [isSendingTestEmail, setIsSendingTestEmail] = useState(false);
  const [smtpStatus, setSmtpStatus] = useState<{ configured: boolean; smtpUser?: string | null; senderName?: string } | null>(null);
  const [showSmtpConfig, setShowSmtpConfig] = useState(false);
  const [smtpEmailInput, setSmtpEmailInput] = useState('');
  const [smtpPassInput, setSmtpPassInput] = useState('');
  const [isConfiguringSmtp, setIsConfiguringSmtp] = useState(false);

  // Compact AI dropdown menu & outside click ref
  const [showCompactAiMenu, setShowCompactAiMenu] = useState(false);
  const compactAiPresence = useAnimatedPresence(showCompactAiMenu, 180);
  const compactAiMenuRef = useRef<HTMLDivElement>(null);

  // Dedicated To-do item reminder modal state (Separate from note reminder modal)
  const [todoReminderTarget, setTodoReminderTarget] = useState<{
    lineIndex: number;
    taskId: string;
    taskText: string;
    reminderAt: string;
  } | null>(null);

  // Set of note IDs that have been unlocked in the current session
  const [unlockedNoteIds, setUnlockedNoteIds] = useState<string[]>([]);
  // 6-digit Passcode unlock state
  const [unlockPasscode, setUnlockPasscode] = useState('');
  const [unlockShake, setUnlockShake] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  // 6-digit Passcode config modal state
  const [showLockConfigModal, setShowLockConfigModal] = useState(false);
  const [lockCurrentPassword, setLockCurrentPassword] = useState('');
  const [lockNewPassword, setLockNewPassword] = useState('');
  const [lockConfirmPassword, setLockConfirmPassword] = useState('');

  // 6-digit Passcode removal modal state (Strictly requires current PIN)
  const [showLockRemoveModal, setShowLockRemoveModal] = useState(false);
  const [lockRemoveInput, setLockRemoveInput] = useState('');
  const [lockRemoveMismatch, setLockRemoveMismatch] = useState(false);

  const editorRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const [isWindowClosing, setIsWindowClosing] = useState(false);
  const [isWindowMinimizing, setIsWindowMinimizing] = useState(false);
  const closeWindowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isCompactWindow, setIsCompactWindow] = useState(false);
  const [compactPos, setCompactPos] = useState<{ x: number; y: number } | null>(null);
  const [windowSize, setWindowSize] = useState<{ width: number; height: number }>({
    width: 740,
    height: 560,
  });
  const [compactSize, setCompactSize] = useState<{ width: number; height: number }>({
    width: 380,
    height: 480,
  });
  const [isDraggingCompact, setIsDraggingCompact] = useState(false);
  const resizeRafRef = useRef<number | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const dragStartRef = useRef<{ startX: number; startY: number; posX: number; posY: number } | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const activePointerCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      activePointerCleanupRef.current?.();
      activePointerCleanupRef.current = null;
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      if (closeWindowTimerRef.current) clearTimeout(closeWindowTimerRef.current);
    };
  }, []);

  const [isMobileScreen, setIsMobileScreen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    const handleResize = () => {
      setIsMobileScreen(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Auto-close Writing Tools menu when clicking outside
  useEffect(() => {
    if (!showCompactAiMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (compactAiMenuRef.current && !compactAiMenuRef.current.contains(e.target as Node)) {
        setShowCompactAiMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showCompactAiMenu]);

  // Auto-close Note Templates & Zalo Copy popovers when clicking outside or pressing Escape
  useEffect(() => {
    if (!showTemplatesMenu && !showZaloMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (templatesMenuRef.current && !templatesMenuRef.current.contains(e.target as Node)) {
        setShowTemplatesMenu(false);
        setShowZaloMenu(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowTemplatesMenu(false);
        setShowZaloMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showTemplatesMenu, showZaloMenu]);

  const handleToggleCompactMode = () => {
    if (!isCompactWindow) {
      setIsCompactWindow(true);
      setShowSidebar(false);
      if (!compactPos) {
        setCompactPos({
          x: Math.max(16, window.innerWidth - compactSize.width - 24),
          y: Math.max(16, window.innerHeight - compactSize.height - 24),
        });
      }
    } else {
      setIsCompactWindow(false);
    }
  };

  const handleCompactHeaderMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, input, select, textarea')) return;
    // When in fixed main tab, dragging is locked to keep it firmly docked at the bottom-right corner.
    // Dragging is active when in compact window mode!
    if (!isCompactWindow) return;
    e.preventDefault();
    setIsDraggingCompact(true);
    const currentW = compactSize.width;
    const currentH = compactSize.height;
    const currentX = compactPos ? compactPos.x : Math.max(16, window.innerWidth - currentW - 24);
    const currentY = compactPos ? compactPos.y : Math.max(16, window.innerHeight - currentH - 24);
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      posX: currentX,
      posY: currentY,
    };

    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';

    // Disable CSS transitions immediately on DOM for 0ms drag latency
    if (windowRef.current) {
      windowRef.current.style.transition = 'none';
    }

    let finalX = currentX;
    let finalY = currentY;

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!dragStartRef.current) return;
      const dx = moveEvent.clientX - dragStartRef.current.startX;
      const dy = moveEvent.clientY - dragStartRef.current.startY;
      const newX = Math.max(8, Math.min(window.innerWidth - 180, dragStartRef.current.posX + dx));
      const newY = Math.max(8, Math.min(window.innerHeight - 80, dragStartRef.current.posY + dy));
      finalX = newX;
      finalY = newY;

      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = requestAnimationFrame(() => {
        if (!windowRef.current) return;
        const newRight = Math.max(0, window.innerWidth - newX - currentW);
        const newBottom = Math.max(0, window.innerHeight - newY - currentH);
        windowRef.current.style.right = `${newRight}px`;
        windowRef.current.style.bottom = `${newBottom}px`;
      });
    };

    const handleMouseUp = () => {
      setIsDraggingCompact(false);
      dragStartRef.current = null;
      document.body.style.userSelect = prevUserSelect;
      if (windowRef.current) {
        windowRef.current.style.transition = '';
      }
      setCompactPos({ x: finalX, y: finalY });
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      activePointerCleanupRef.current = null;
    };

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = () => {
      document.body.style.userSelect = prevUserSelect;
      if (windowRef.current) windowRef.current.style.transition = '';
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  type ResizeDirection = 'n' | 's' | 'w' | 'e' | 'nw' | 'ne' | 'sw' | 'se';

  const handleResizeStart = (e: React.MouseEvent, direction: ResizeDirection) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = isCompactWindow ? compactSize.width : windowSize.width;
    const startH = isCompactWindow ? compactSize.height : windowSize.height;
    const currentW = isCompactWindow
      ? compactSize.width
      : (showSidebar ? Math.max(windowSize.width, 740) : windowSize.width);
    const currentPos = compactPos || {
      x: Math.max(16, window.innerWidth - currentW - 24),
      y: Math.max(16, window.innerHeight - (isCompactWindow ? compactSize.height : windowSize.height) - 24),
    };
    const startPosX = currentPos.x;
    const startPosY = currentPos.y;

    const minW = isCompactWindow ? 320 : 540;
    const minH = isCompactWindow ? 360 : 460;
    const fixedRight = startPosX + startW;
    const fixedBottom = startPosY + startH;
    const startRightPx = Math.max(0, window.innerWidth - fixedRight);
    const startBottomPx = Math.max(0, window.innerHeight - fixedBottom);

    // Global cursor lock & user select prevention during rapid resize
    const cursorMap: Record<ResizeDirection, string> = {
      n: 'ns-resize',
      s: 'ns-resize',
      w: 'ew-resize',
      e: 'ew-resize',
      nw: 'nwse-resize',
      se: 'nwse-resize',
      ne: 'nesw-resize',
      sw: 'nesw-resize',
    };
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = cursorMap[direction];
    document.body.style.userSelect = 'none';

    // Disable CSS transitions on DOM node immediately for 0ms lag
    if (windowRef.current) {
      windowRef.current.style.transition = 'none';
    }

    let finalW = startW;
    let finalH = startH;
    let finalX = startPosX;
    let finalY = startPosY;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = requestAnimationFrame(() => {
        if (!windowRef.current) return;

        if (isCompactWindow) {
          let targetX = startPosX;
          let targetY = startPosY;
          let targetW = startW;
          let targetH = startH;
          let targetRightPx = startRightPx;
          let targetBottomPx = startBottomPx;

          // Horizontal expansion/shrinking
          if (direction === 'nw' || direction === 'w' || direction === 'sw') {
            targetX = Math.max(8, Math.min(fixedRight - minW, startPosX + dx));
            targetW = fixedRight - targetX;
            targetRightPx = startRightPx; // Right edge is mathematically fixed!
          } else if (direction === 'ne' || direction === 'e' || direction === 'se') {
            targetW = Math.max(minW, Math.min(window.innerWidth - startPosX - 16, startW + dx));
            targetRightPx = Math.max(0, window.innerWidth - (targetX + targetW));
          }

          // Vertical expansion/shrinking
          if (direction === 'nw' || direction === 'n' || direction === 'ne') {
            targetY = Math.max(8, Math.min(fixedBottom - minH, startPosY + dy));
            targetH = fixedBottom - targetY;
            targetBottomPx = startBottomPx; // Bottom edge is mathematically fixed!
          } else if (direction === 'sw' || direction === 's' || direction === 'se') {
            targetH = Math.max(minH, Math.min(window.innerHeight - startPosY - 16, startH + dy));
            targetBottomPx = Math.max(0, window.innerHeight - (targetY + targetH));
          }

          finalW = targetW;
          finalH = targetH;
          finalX = targetX;
          finalY = targetY;

          // DIRECT DOM MUTATION: 0ms delay, 120 FPS hardware acceleration, zero React re-renders during drag
          windowRef.current.style.width = `${targetW}px`;
          windowRef.current.style.height = `${targetH}px`;
          windowRef.current.style.right = `${targetRightPx}px`;
          windowRef.current.style.bottom = `${targetBottomPx}px`;
        } else {
          // Docked window pinned to bottom-right (right: 0, bottom: 0)
          let targetW = startW;
          let targetH = startH;

          if (direction === 'nw' || direction === 'w' || direction === 'sw') {
            targetW = Math.max(minW, Math.min(window.innerWidth - 16, startW - dx));
          }
          if (direction === 'nw' || direction === 'n' || direction === 'ne') {
            targetH = Math.max(minH, Math.min(window.innerHeight - 16, startH - dy));
          }

          finalW = targetW;
          finalH = targetH;

          windowRef.current.style.width = `${targetW}px`;
          windowRef.current.style.height = `${targetH}px`;
        }
      });
    };

    const onMouseUp = () => {
      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (windowRef.current) {
        windowRef.current.style.transition = '';
      }
      setIsResizing(false);
      if (isCompactWindow) {
        setCompactSize({ width: finalW, height: finalH });
        setCompactPos({ x: finalX, y: finalY });
      } else {
        setWindowSize({ width: finalW, height: finalH });
      }
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      activePointerCleanupRef.current = null;
    };

    activePointerCleanupRef.current?.();
    activePointerCleanupRef.current = () => {
      if (resizeRafRef.current) cancelAnimationFrame(resizeRafRef.current);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      if (windowRef.current) windowRef.current.style.transition = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  // Local drafts for instant typing, smooth Vietnamese Telex / IME & zero cursor jumping
  const [localTitle, setLocalTitle] = useState('');
  const [localContent, setLocalContent] = useState(''); // Content cho chế độ text
  const [localChecklist, setLocalChecklist] = useState(''); // Content riêng cho checklist
  const localTitleRef = useRef('');
  const localContentRef = useRef('');
  const localChecklistRef = useRef(''); // Ref riêng cho checklist
  const activeNoteIdRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Image & Screenshot states
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<NoteImageAttachment | null>(null);
  const lightboxPresence = useAnimatedPresence(Boolean(lightboxImage), 200);
  const lastLightboxImageRef = useRef<NoteImageAttachment | null>(null);
  if (lightboxImage) {
    lastLightboxImageRef.current = lightboxImage;
  }
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [lightboxPan, setLightboxPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isLightboxPanning, setIsLightboxPanning] = useState(false);
  const [isEditingImage, setIsEditingImage] = useState(false);
  const [hasOpenedImageEditor, setHasOpenedImageEditor] = useState(false);

  useEffect(() => {
    if (isEditingImage && !hasOpenedImageEditor) {
      setHasOpenedImageEditor(true);
    }
  }, [isEditingImage, hasOpenedImageEditor]);
  // Live Text (auto on-image selectable OCR) state
  const [liveTextEnabled, setLiveTextEnabled] = useState(true);
  const [liveTextHighlightAll, setLiveTextHighlightAll] = useState(false);
  const [liveTextRetryToken, setLiveTextRetryToken] = useState(0);
  const [liveTextCopied, setLiveTextCopied] = useState(false);
  const liveTextCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lightboxImgRef = useRef<HTMLImageElement | null>(null);
  const [liveTextStatus, setLiveTextStatus] = useState<LiveTextStatus>({
    state: 'idle',
    fullText: '',
    lineCount: 0,
  });
  const [showOcrPanel, setShowOcrPanel] = useState(false);
  const ocrPanelPresence = useAnimatedPresence(showOcrPanel, 200);
  const [ocrDraftText, setOcrDraftText] = useState('');
  const [ocrInspectorTab, setOcrInspectorTab] = useState<'entities' | 'text'>('entities');
  const [ocrTextViewMode, setOcrTextViewMode] = useState<'lines' | 'edit'>('lines');
  const [ocrSearchQuery, setOcrSearchQuery] = useState('');
  const [copiedOcrKey, setCopiedOcrKey] = useState<string | null>(null);
  const copiedOcrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setOcrDraftText(liveTextStatus.fullText || '');
    setOcrSearchQuery('');
    const hasEntities = Boolean(liveTextStatus.smartChips && liveTextStatus.smartChips.length > 0);
    setOcrInspectorTab(hasEntities ? 'entities' : 'text');
  }, [liveTextStatus.fullText, liveTextStatus.smartChips]);

  const handleCopyOcrSnippet = async (value: string, key: string, toastLabel: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedOcrKey(key);
      toast.success(toastLabel, { id: 'ocr-snippet-copy' });
      if (copiedOcrTimerRef.current) clearTimeout(copiedOcrTimerRef.current);
      copiedOcrTimerRef.current = setTimeout(() => setCopiedOcrKey(null), 1500);
    } catch {
      toast.error('Không thể sao chép vào Clipboard.');
    }
  };
  const lightboxPanStartRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const [snippingSnapshot, setSnippingSnapshot] = useState<string | null>(null);
  const [filePreviewModal, setFilePreviewModal] = useState<{
    fileId?: string;
    url: string;
    name: string;
    ext: string;
    size: string;
  } | null>(null);
  const lastFilePreviewModalRef = useRef<typeof filePreviewModal>(null);
  if (filePreviewModal) {
    lastFilePreviewModalRef.current = filePreviewModal;
  }
  const currentFilePreview = filePreviewModal || lastFilePreviewModalRef.current;
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);
  const [previewTextContent, setPreviewTextContent] = useState<string | null>(null);
  const [excelPreview, setExcelPreview] = useState<{ sheets: ExcelSheetPreview[]; activeSheetIndex: number } | null>(null);
  const [docxPreview, setDocxPreview] = useState<DocxBlock[] | null>(null);
  const [pptxPreview, setPptxPreview] = useState<PptxSlide[] | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [lockConfigMismatch, setLockConfigMismatch] = useState(false);

  // AI Writing Tools states (In-place draft directly in active note)
  const [showWritingToolsMenu, setShowWritingToolsMenu] = useState(false);
  const [writingToolLoading, setWritingToolLoading] = useState(false);
  const [currentWritingAction, setCurrentWritingAction] = useState<WritingToolAction | null>(null);
  const [aiDraft, setAiDraft] = useState<{
    action: WritingToolAction;
    title: string;
    result: string;
    usedGemini: boolean;
    isSelectionOnly: boolean;
    originalText: string;
  } | null>(null);
  const [aiDraftCopied, setAiDraftCopied] = useState(false);
  const [isDraftExpanded, setIsDraftExpanded] = useState(false);
  const savedSelectionRangeRef = useRef<Range | null>(null);
  const [selectionState, setSelectionState] = useState<{
    text: string;
    start: number;
    end: number;
  } | null>(null);
  const [toolbarCoords, setToolbarCoords] = useState<{
    top: number;
    left: number;
    openMenuUp: boolean;
    maxMenuHeight?: number;
  } | null>(null);
  const [selectionBounds, setSelectionBounds] = useState<{
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
    lineRects: Array<{ top: number; left: number; width: number; height: number }>;
  } | null>(null);
  const writingToolAbortControllerRef = useRef<AbortController | null>(null);
  const writingToolLoadingRef = useRef(false);
  writingToolLoadingRef.current = writingToolLoading;
  const aiDraftRef = useRef<any>(null);
  aiDraftRef.current = aiDraft;
  const [showFloatingAiMenu, setShowFloatingAiMenu] = useState(false);
  const floatingAiPresence = useAnimatedPresence(showFloatingAiMenu, 180);
  const floatingAiContainerRef = useRef<HTMLDivElement>(null);

  // Auto-close Floating Writing Tools menu when clicking outside or pressing Escape
  useEffect(() => {
    if (!showFloatingAiMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (floatingAiContainerRef.current && !floatingAiContainerRef.current.contains(e.target as Node)) {
        setShowFloatingAiMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowFloatingAiMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showFloatingAiMenu]);
  const [mathAnimatedRowIndex, setMathAnimatedRowIndex] = useState<number | null>(null);

  // Active text formatting states for toolbar highlighting
  const [activeFormats, setActiveFormats] = useState<{
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    headingLevel: 0 | 1 | 2 | 3; // 0 = normal text, 1 = h1, 2 = h2, 3 = h3
    bullet: boolean;
    number: boolean;
  }>({
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    headingLevel: 0,
    bullet: false,
    number: false,
  });

  // Initial load
  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  // One-time self-healing data repair: restore notes corrupted by old regex noteType bug
  useEffect(() => {
    if (notes.length > 0) {
      notes.forEach((n) => {
        if (
          n.noteType === 'checklist' &&
          (!n.checklistContent || !n.checklistContent.trim()) &&
          n.content &&
          n.content !== '<p><br></p>'
        ) {
          updateNote(n.id, { noteType: 'note' });
        }
      });
    }
  }, [notes, updateNote]);

  const activeNote = useMemo(() => {
    if (editorMode === 'checklist') {
      const checklistNotes = notes.filter((n) => n.noteType === 'checklist');
      if (activeChecklistId) {
        const found = checklistNotes.find((n) => n.id === activeChecklistId);
        if (found) return found;
      }
      if (activeNoteId) {
        const found = checklistNotes.find((n) => n.id === activeNoteId);
        if (found) return found;
      }
      return checklistNotes[0] || null;
    } else {
      const textNotes = notes.filter((n) => n.noteType !== 'checklist');
      if (activeTextNoteId) {
        const found = textNotes.find((n) => n.id === activeTextNoteId);
        if (found) return found;
      }
      if (activeNoteId) {
        const found = textNotes.find((n) => n.id === activeNoteId);
        if (found) return found;
      }
      return textNotes[0] || null;
    }
  }, [notes, activeTextNoteId, activeChecklistId, activeNoteId, editorMode]);
  const isNoteLocked = Boolean(activeNote?.isLocked && !unlockedNoteIds.includes(activeNote?.id || ''));

  // ──────── Ultra-fast memoized character count (zero DOM reflow) ────────
  const localCharCount = useMemo(() => {
    if (!localContent) return 0;
    return localContent
      .replace(/data:[^"'\s)]+/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&[a-z0-9#]+;/gi, ' ')
      .trim().length;
  }, [localContent]);

  // ──────── Helper: Chèn HTML trực tiếp vào khung soạn thảo tại con trỏ ────────
  const insertHtmlIntoEditor = useCallback((html: string, options?: { skipSave?: boolean }) => {
    const targetEl = editorRef.current;
    if (!targetEl) return '';
    targetEl.focus();

    // Sanitize injected HTML to prevent XSS execution
    const safeHtml = sanitizeNoteHTML(html);

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && targetEl.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);

      // Check if cursor or selection touches an attachment card or image wrapper
      const anchorNode = sel.anchorNode;
      const anchorEl = anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement;
      const insideCard = anchorEl?.closest('.apple-file-attachment, .apple-img-wrapper');

      if (insideCard) {
        // Move selection right after the card to avoid corrupting or nesting inside it
        range.setStartAfter(insideCard);
        range.collapse(true);
      } else if (!range.collapsed) {
        // If selection spans attachments, collapse safely instead of deleting contents
        const frag = range.cloneContents();
        if (frag.querySelector('.apple-file-attachment, .apple-img-wrapper')) {
          range.collapse(false);
        } else {
          range.deleteContents();
        }
      }

      const el = document.createElement('div');
      el.innerHTML = safeHtml;
      const frag = document.createDocumentFragment();
      let node: ChildNode | null;
      let lastNode: ChildNode | null = null;
      while ((node = el.firstChild)) {
        lastNode = frag.appendChild(node);
      }
      range.insertNode(frag);
      if (lastNode) {
        range.setStartAfter(lastNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } else {
      // Nếu chưa focus trong editor, thêm vào cuối nội dung
      targetEl.innerHTML = (targetEl.innerHTML || '') + safeHtml;
    }

    const updated = targetEl.innerHTML;
    setLocalContent(updated);
    localContentRef.current = updated;
    if (!options?.skipSave && activeNoteIdRef.current) {
      updateNote(activeNoteIdRef.current, { content: updated });
    }
    return updated;
  }, [updateNote]);

  // ──────── Image & Screenshot & File Handlers ────────
  const handlePickImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activeNote) return;

    if (editorMode === 'checklist') {
      toast('Chế độ To-do chỉ quản lý việc cần làm, vui lòng chuyển sang Ghi chú để đính kèm hình ảnh.', { icon: 'ℹ️' });
      return;
    }

    toast.loading('Đang xử lý hình ảnh...', { id: 'note-img-process' });
    try {
      const newAttachments: NoteImageAttachment[] = [];
      let combinedHtml = '';

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file.type.startsWith('image/')) continue;
        const { dataUrl, size } = await compressImageFile(file);
        const att: NoteImageAttachment = {
          id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
          url: dataUrl,
          name: file.name || `Anh_${(activeNote.images?.length || 0) + newAttachments.length + 1}.jpg`,
          size,
          createdAt: new Date().toISOString(),
        };
        newAttachments.push(att);
        combinedHtml += generateInlineImageHtml(dataUrl, att.name || 'Hình ảnh');
      }

      if (newAttachments.length > 0) {
        const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
        const currentImages = activeNote.images || [];
        const nextImages = [...currentImages, ...newAttachments];

        await updateActiveNote({
          content: updatedHtml,
          images: nextImages,
        });

        playAppleChime();
        toast.success(`Đã chèn ${newAttachments.length} hình ảnh trực tiếp vào ghi chú!`, { id: 'note-img-process' });
      } else {
        toast.dismiss('note-img-process');
      }
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi nạp ảnh', { id: 'note-img-process' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Đính kèm tệp tin đa dạng (PDF, Word, Excel, ZIP, Text, v.v.) và đẩy trực tiếp vào văn bản
  const handlePickFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activeNote) return;

    if (editorMode === 'checklist') {
      toast('Chế độ To-do chỉ quản lý việc cần làm, vui lòng chuyển sang Ghi chú để đính kèm tệp tin.', { icon: 'ℹ️' });
      return;
    }

    toast.loading('Đang xử lý tệp tin...', { id: 'note-file-process' });
    try {
      const newAttachments: NoteImageAttachment[] = [];
      let combinedHtml = '';

      for (let i = 0; i < files.length; i++) {
        const file = files[i];

        if (file.type.startsWith('image/')) {
          const { dataUrl, size } = await compressImageFile(file);
          const newAttachment: NoteImageAttachment = {
            id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
            url: dataUrl,
            name: file.name,
            size,
            createdAt: new Date().toISOString(),
          };
          newAttachments.push(newAttachment);
          combinedHtml += generateInlineImageHtml(dataUrl, file.name);
        } else {
          // File tài liệu: lưu nhị phân trực tiếp vào IndexedDB (không nhúng base64 nặng vào HTML)
          const { id, sizeStr } = await attachmentService.saveAttachment(file, file.name);
          const ext = file.name.split('.').pop()?.toLowerCase() || '';
          combinedHtml += generateFileCardHtml(id, file.name, ext, sizeStr);
        }
      }

      if (combinedHtml) {
        const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
        const currentImages = activeNote.images || [];
        const nextImages = [...currentImages, ...newAttachments];

        await updateActiveNote({
          content: updatedHtml,
          images: nextImages,
        });

        playAppleChime();
        toast.success(`Đã đính kèm ${files.length} tệp tin vào văn bản ghi chú!`, { id: 'note-file-process' });
      } else {
        toast.dismiss('note-file-process');
      }
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi đính kèm tệp tin', { id: 'note-file-process' });
    } finally {
      if (attachmentInputRef.current) attachmentInputRef.current.value = '';
    }
  };

  // Launch Snipping Tool with interactive rectangle cropping
  const handleStartSnipping = async () => {
    if (!activeNote) return;
    setIsCapturingScreen(true);
    try {
      toast('Chọn màn hình hoặc cửa sổ để bật công cụ cắt ảnh...', { icon: '✂️', duration: 3500 });
      const snapshot = await captureScreenSnapshot();
      if (!snapshot) {
        setIsCapturingScreen(false);
        return;
      }
      setSnippingSnapshot(snapshot);
    } catch (err: any) {
      toast.error(err.message || 'Không thể mở công cụ chụp màn hình', { id: 'note-capture' });
    } finally {
      setIsCapturingScreen(false);
    }
  };

  const handleSnippingCropComplete = async (croppedDataUrl: string, name?: string, size?: number) => {
    setSnippingSnapshot(null);
    if (!activeNote || !croppedDataUrl) return;

    toast.loading('Đang lưu vùng chụp vào ghi chú...', { id: 'note-crop-save' });
    try {
      const fileName = name || `Snip_${new Date().toLocaleTimeString('vi-VN').replace(/:/g, '-')}.jpg`;
      const newAttachment: NoteImageAttachment = {
        id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
        url: croppedDataUrl,
        name: fileName,
        size: size || Math.round((croppedDataUrl.length * 3) / 4),
        createdAt: new Date().toISOString(),
      };
      const currentImages = activeNote.images || [];
      const nextImages = [...currentImages, newAttachment];

      // Đẩy ảnh chụp màn hình trực tiếp vào khung soạn thảo văn bản
      const imgHtml = generateInlineImageHtml(croppedDataUrl, fileName);
      const updatedHtml = insertHtmlIntoEditor(imgHtml, { skipSave: true });

      // Note và To-do hoàn toàn tách biệt: không can thiệp checklistContent
      await updateActiveNote({
        content: updatedHtml,
        images: nextImages,
      });

      playAppleChime();
      toast.success('✂️ Đã chèn ảnh chụp màn hình vào văn bản ghi chú!', { id: 'note-crop-save' });
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi lưu ảnh chụp', { id: 'note-crop-save' });
    }
  };

  // ──────── Apple Intelligence Writing Tools (In-place Draft) ────────
  const handleCancelWritingTool = () => {
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
    }
    setWritingToolLoading(false);
    setCurrentWritingAction(null);
    toast.dismiss('ai-writing');
    toast('Đã dừng tác vụ AI.', { icon: '⏹️' });
  };

  const handleExecuteWritingTool = async (action: WritingToolAction) => {
    // Cancel any previous in-flight Writing Tools request cleanly
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
    }
    setAiDraft(null);
    setAiDraftCopied(false);
    setShowWritingToolsMenu(false);
    setShowCompactAiMenu(false);
    let isSelection = false;
    let targetText = '';
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorRef.current?.contains(sel.anchorNode)) {
      const selectedStr = sel.toString().trim();
      if (selectedStr) {
        targetText = selectedStr;
        isSelection = true;
        savedSelectionRangeRef.current = sel.getRangeAt(0).cloneRange();
        if (canvasRef.current) {
          const range = sel.getRangeAt(0);
          const selRect = range.getBoundingClientRect();
          const canvasRect = canvasRef.current.getBoundingClientRect();
          const lineRects = getStrictSelectionLineRects(range, canvasRect);
          let minLeft = selRect.left - canvasRect.left;
          let maxRight = selRect.right - canvasRect.left;
          let minTop = selRect.top - canvasRect.top;
          let maxBottom = selRect.bottom - canvasRect.top;

          if (lineRects.length > 0) {
            minLeft = Math.min(...lineRects.map((r) => r.left));
            maxRight = Math.max(...lineRects.map((r) => r.left + r.width));
            minTop = Math.min(...lineRects.map((r) => r.top));
            maxBottom = Math.max(...lineRects.map((r) => r.top + r.height));
          }

          setSelectionBounds({
            top: minTop,
            bottom: maxBottom,
            left: minLeft,
            right: maxRight,
            width: Math.max(20, maxRight - minLeft),
            height: Math.max(16, maxBottom - minTop),
            lineRects,
          });
        }
      }
    }

    if (!targetText) {
      savedSelectionRangeRef.current = null;
      if (editorMode === 'checklist') {
        targetText = localChecklist
          .split('\n')
          .map((l) => l.replace(/^(?:-\s*)?\[([ xX])\]\s*/, '').trim())
          .filter(Boolean)
          .join('\n');
      } else {
        targetText = extractPlainText(localContent);
      }

      // Auto-detect line rects for the whole note when no specific selection is active
      if (canvasRef.current && editorRef.current && targetText.trim()) {
        try {
          const fullRange = document.createRange();
          fullRange.selectNodeContents(editorRef.current);
          const canvasRect = canvasRef.current.getBoundingClientRect();
          const lineRects = getStrictSelectionLineRects(fullRange, canvasRect);
          if (lineRects.length > 0) {
            const minLeft = Math.min(...lineRects.map((r) => r.left));
            const maxRight = Math.max(...lineRects.map((r) => r.left + r.width));
            const minTop = Math.min(...lineRects.map((r) => r.top));
            const maxBottom = Math.max(...lineRects.map((r) => r.top + r.height));
            setSelectionBounds({
              top: minTop,
              bottom: maxBottom,
              left: minLeft,
              right: maxRight,
              width: Math.max(20, maxRight - minLeft),
              height: Math.max(16, maxBottom - minTop),
              lineRects,
            });
          } else {
            setSelectionBounds(null);
          }
        } catch {
          setSelectionBounds(null);
        }
      } else {
        setSelectionBounds(null);
      }
    }
    if (!targetText.trim()) {
      toast.error('Ghi chú chưa có nội dung để AI xử lý!');
      return;
    }

    const controller = new AbortController();
    writingToolAbortControllerRef.current = controller;

    setWritingToolLoading(true);
    setCurrentWritingAction(action);
    toast.loading('AI Writing Tool đang tạo bản nháp...', { id: 'ai-writing' });
    try {
      const result = await runWritingTool(targetText, action, controller.signal);
      toast.dismiss('ai-writing');
      playAppleChime();
      const title =
        action === 'summarize'
          ? 'Tóm tắt nội dung ghi chú'
          : action === 'keypoints'
          ? 'Rút ra các ý chính'
          : action === 'professional'
          ? 'Viết phong cách chuyên nghiệp'
          : action === 'concise'
          ? 'Viết ngắn gọn, súc tích'
          : action === 'proofread'
          ? 'Sửa chính tả & câu từ'
          : action === 'expand'
          ? 'Mở rộng & phát triển ý'
          : action === 'action_items'
          ? 'Liệt kê công việc cần làm'
          : action === 'translate_en'
          ? 'Dịch sang tiếng Anh'
          : 'Dịch sang tiếng Việt';
      setAiDraft({
        action,
        title,
        result: result.result,
        usedGemini: result.usedGemini,
        isSelectionOnly: isSelection,
        originalText: targetText,
      });
      if (result.usedFallbackKey) {
        toast(`Đã tự động chuyển sang khóa dự phòng (${result.usedKeyName || 'Khóa phụ'}) để tiếp tục!`, {
          icon: '🔄',
          id: 'ai-fallback-notify',
          duration: 4000,
        });
      }
      toast.success('✨ Đã tạo bản nháp AI trực tiếp trong ghi chú!');
    } catch (err: any) {
      if (err.name === 'AbortError' || err.message?.includes('aborted') || controller.signal.aborted) {
        return;
      }
      toast.error(err.message || 'Không thể xử lý văn bản', { id: 'ai-writing' });
    } finally {
      if (writingToolAbortControllerRef.current === controller) {
        writingToolAbortControllerRef.current = null;
        setWritingToolLoading(false);
        setCurrentWritingAction(null);
      }
    }
  };

  const handleApplyAiDraft = (mode: 'replace' | 'append') => {
    if (!aiDraft) return;

    if (editorMode === 'checklist') {
      if (mode === 'replace') {
        const newChecklist = normalizeChecklistDraft(aiDraft.result);
        setLocalChecklist(newChecklist);
        localChecklistRef.current = newChecklist;
        if (activeNoteIdRef.current) {
          updateNote(activeNoteIdRef.current, {
            content: '<p><br></p>',
            checklistContent: newChecklist,
            images: [],
          });
        }
      } else {
        const draftChecklist = normalizeChecklistDraft(aiDraft.result);
        const baseChecklist = localChecklist.trim() && localChecklist.trim() !== '- [ ] '
          ? localChecklist.trim()
          : '';
        const newChecklist = [baseChecklist, draftChecklist]
          .filter(Boolean)
          .join('\n');
        setLocalChecklist(newChecklist);
        localChecklistRef.current = newChecklist;
        if (activeNoteIdRef.current) {
          updateNote(activeNoteIdRef.current, {
            content: '<p><br></p>',
            checklistContent: newChecklist,
            images: [],
          });
        }
      }
    } else {
      const editor = editorRef.current;
      if (editor) {
        editor.focus();
        const savedRange = savedSelectionRangeRef.current;

        if (mode === 'replace') {
          if (aiDraft.isSelectionOnly && savedRange && editor.contains(savedRange.commonAncestorContainer)) {
            let startBlock: Node | null = savedRange.startContainer;
            while (startBlock && startBlock.parentNode !== editor) {
              startBlock = startBlock.parentNode;
            }
            let endBlock: Node | null = savedRange.endContainer;
            while (endBlock && endBlock.parentNode !== editor) {
              endBlock = endBlock.parentNode;
            }

            const newBlocks = convertTextToNoteBlocks(aiDraft.result);
            const frag = document.createDocumentFragment();
            for (const b of newBlocks) {
              frag.appendChild(b);
            }

            const selectedText = savedRange.toString().trim();
            const isSingleBlock = Boolean(startBlock && endBlock && startBlock === endBlock);
            const isFullBlockSelected = isSingleBlock && (startBlock?.textContent || '').trim() === selectedText;
            const hasRichMarkdown = /(?:^|\n)\s*(?:[-*•]\s+|\d+[.)]\s+|#{1,3}\s+|(?:[-*•]\s*)?\[[ xX]\])|\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`/.test(aiDraft.result);

            if (isSingleBlock && !isFullBlockSelected && !aiDraft.result.includes('\n') && !hasRichMarkdown) {
              // Partial plain-text selection inside a single paragraph/line -> replace inline cleanly without wiping the whole paragraph
              savedRange.deleteContents();
              const textNode = document.createTextNode(aiDraft.result);
              savedRange.insertNode(textNode);
            } else if (startBlock && endBlock && startBlock.parentNode === editor && endBlock.parentNode === editor) {
              const blocksToRemove: Node[] = [];
              let curr: Node | null = startBlock;
              while (curr) {
                blocksToRemove.push(curr);
                if (curr === endBlock) break;
                curr = curr.nextSibling;
              }
              editor.insertBefore(frag, startBlock);
              for (const b of blocksToRemove) {
                b.parentNode?.removeChild(b);
              }
            } else {
              savedRange.deleteContents();
              savedRange.insertNode(frag);
            }
          } else {
            editor.innerHTML = formatWritingToolResultHtml(aiDraft.result, { forEditor: true }) || '<p><br></p>';
          }
        } else {
          // 'append' mode (Chèn dưới):
          // Preserve multi-line paragraph structure exactly without collapsing lines
          const newBlocks = convertTextToNoteBlocks(aiDraft.result);
          const frag = document.createDocumentFragment();

          // Spacing separator before inserted content if editor already has text
          if (editor.textContent?.trim().length) {
            const sep = document.createElement('p');
            sep.appendChild(document.createElement('br'));
            frag.appendChild(sep);
          }
          for (const b of newBlocks) {
            frag.appendChild(b);
          }

          let targetBlock: HTMLElement | null = null;
          if (savedRange && editor.contains(savedRange.endContainer)) {
            let curr: Node | null = savedRange.endContainer;
            while (curr && curr.parentNode !== editor) {
              curr = curr.parentNode;
            }
            if (curr && curr.parentNode === editor) {
              targetBlock = curr as HTMLElement;
            }
          }

          if (targetBlock && targetBlock.parentNode === editor) {
            targetBlock.after(frag);
          } else {
            editor.appendChild(frag);
          }
        }

        const updated = editor.innerHTML;
        setLocalContent(updated);
        localContentRef.current = updated;
        if (activeNoteIdRef.current) {
          updateNote(activeNoteIdRef.current, { content: updated });
        }
      }
    }

    playAppleChime();
    toast.success('Đã áp dụng bản nháp AI vào ghi chú!');
    setAiDraft(null);
    setAiDraftCopied(false);
    setIsDraftExpanded(false);
    setSelectionState(null);
    setSelectionBounds(null);
    savedSelectionRangeRef.current = null;
  };

  const handleCopyAiDraft = async () => {
    if (!aiDraft) return;
    try {
      const plainText = formatWritingToolPlainText(aiDraft.result);
      const htmlText = formatWritingToolResultHtml(aiDraft.result, { forEditor: true });
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/plain': new Blob([plainText], { type: 'text/plain' }),
              'text/html': new Blob([htmlText], { type: 'text/html' }),
            }),
          ]);
        } catch {
          await navigator.clipboard.writeText(plainText);
        }
      } else {
        await navigator.clipboard.writeText(plainText);
      }
      setAiDraftCopied(true);
      playAppleChime();
      toast.success('Đã sao chép bản nháp AI vào bộ nhớ tạm!');
      setTimeout(() => setAiDraftCopied(false), 2000);
    } catch {
      toast.error('Không thể sao chép');
    }
  };

  const handleDiscardAiDraft = () => {
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
      setWritingToolLoading(false);
      setCurrentWritingAction(null);
      toast.dismiss('ai-writing');
    }
    setAiDraft(null);
    setAiDraftCopied(false);
    setIsDraftExpanded(false);
    savedSelectionRangeRef.current = null;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionBounds(null);
    }
  };

  // Switch between Ghi chú (Notes) and To-do (Reminders) modules - 2 ngăn hoàn toàn độc lập
  const handleSwitchNoteMode = async (targetMode: 'note' | 'checklist') => {
    const isTargetChecklist = targetMode === 'checklist';
    const isCurrentChecklist = editorMode === 'checklist';
    if (isTargetChecklist === isCurrentChecklist) return;

    playPopSound();
    savePendingDraft(activeNoteIdRef.current);

    // Drop the previous editor's live DOM immediately; the next mode is hydrated
    // only from its own store fields by the active-note synchronization effect.
    if (editorRef.current) editorRef.current.replaceChildren();
    setLocalContent('');
    localContentRef.current = '';

    if (isTargetChecklist) {
      setEditorMode('checklist');
      setTypeFilter('checklist');
      setLocalChecklist('- [ ] ');
      localChecklistRef.current = '- [ ] ';

      const checklistNotes = notes.filter((n) => n.noteType === 'checklist');
      if (checklistNotes.length > 0) {
        const targetId = (activeChecklistId && checklistNotes.some((n) => n.id === activeChecklistId))
          ? activeChecklistId
          : checklistNotes[0].id;
        activeNoteIdRef.current = null; // Bắt buộc re-sync toàn bộ state ngăn to-do
        selectNote(targetId);
      } else {
        activeNoteIdRef.current = null;
        await createNote('checklist');
      }
      toast.success('Chế độ To-do việc cần làm', { id: 'note-mode-toggle', duration: 1200 });
    } else {
      setEditorMode('text');
      setTypeFilter('note');
      setLocalChecklist('- [ ] ');
      localChecklistRef.current = '- [ ] ';

      const textNotes = notes.filter((n) => n.noteType !== 'checklist');
      if (textNotes.length > 0) {
        const targetId = (activeTextNoteId && textNotes.some((n) => n.id === activeTextNoteId))
          ? activeTextNoteId
          : textNotes[0].id;
        activeNoteIdRef.current = null; // Bắt buộc re-sync toàn bộ state ngăn ghi chú
        selectNote(targetId);
      } else {
        activeNoteIdRef.current = null;
        await createNote('note');
      }
      toast.success('Chế độ Ghi chú văn bản', { id: 'note-mode-toggle', duration: 1200 });
    }
  };

  // Web Crypto PBKDF2-SHA256 salted note password hashing (format: v2:<saltHex>:<hashHex>)
  const hashNotePasswordV2 = async (plainPin: string, existingSaltHex?: string): Promise<string> => {
    const saltHex =
      existingSaltHex ||
      Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(plainPin),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(`FM_NOTE_LOCK_V2::${saltHex}`),
        iterations: 100_000,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    const hashHex = Array.from(new Uint8Array(derivedBits))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `v2:${saltHex}:${hashHex}`;
  };

  const verifyNotePassword = async (
    candidatePin: string,
    storedPassword?: string
  ): Promise<{ valid: boolean; needsUpgrade: boolean }> => {
    if (!storedPassword) return { valid: false, needsUpgrade: false };
    const timingSafeEqual = (a: string, b: string): boolean => {
      if (a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
      }
      return diff === 0;
    };
    if (storedPassword.startsWith('v2:')) {
      const parts = storedPassword.split(':');
      if (parts.length !== 3 || !parts[1] || !parts[2]) {
        return { valid: false, needsUpgrade: false };
      }
      const computed = await hashNotePasswordV2(candidatePin, parts[1]);
      return { valid: timingSafeEqual(computed, storedPassword), needsUpgrade: false };
    }
    const valid = timingSafeEqual(candidatePin, storedPassword);
    return { valid, needsUpgrade: valid };
  };

  // Unlock active note with 6-digit PIN auto-verification
  const handleUnlockPasscodeChange = async (val: string) => {
    const clean = val.replace(/\D/g, '').slice(0, 6);
    setUnlockPasscode(clean);
    if (unlockError) setUnlockError('');

    if (clean.length === 6 && activeNote) {
      const { valid, needsUpgrade } = await verifyNotePassword(clean, activeNote.password);
      if (valid) {
        if (needsUpgrade) {
          const upgradedHash = await hashNotePasswordV2(clean);
          updateActiveNote({ password: upgradedHash });
        }
        // Pre-hydrate content synchronously before unlocking to prevent any blank renders
        const noteContent = activeNote.content || '';
        const html = ensureHtml(noteContent, activeNote.images);
        setLocalContent(html);
        localContentRef.current = html;

        setUnlockedNoteIds((prev) => [...prev, activeNote.id]);
        setUnlockPasscode('');
        setUnlockError('');
        playAppleChime();
        toast.success('Đã mở khóa ghi chú', { id: 'note-unlock-success' });
      } else {
        setUnlockShake(true);
        setUnlockError('Mã PIN không đúng. Vui lòng thử lại!');
        setTimeout(() => {
          setUnlockShake(false);
          setUnlockPasscode('');
          setUnlockError('');
          const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
          input?.focus();
        }, 500);
      }
    }
  };

  // Lock active note back
  const handleLockActiveNoteImmediately = () => {
    if (!activeNote) return;
    setUnlockedNoteIds((prev) => prev.filter((id) => id !== activeNote.id));
    toast.success('Đã khóa ghi chú', { id: 'note-relocked' });
  };

  const handleOpenLockConfig = () => {
    setLockCurrentPassword('');
    setLockNewPassword('');
    setLockConfirmPassword('');
    setLockConfigMismatch(false);
    setShowReminderModal(false);
    setShowFloatingAiMenu(false);
    setShowLockConfigModal(true);
  };

  // Save new 6-digit lock passcode
  const handleSaveLockPassword = async (customPass?: string, customConfirm?: string) => {
    if (!activeNote) return;
    // Security check: cannot change password if note is currently locked without PIN
    if (activeNote.isLocked && !unlockedNoteIds.includes(activeNote.id)) {
      toast.error('Ghi chú đang bị khóa. Bạn phải mở khóa trước khi đổi mã PIN!');
      return;
    }
    const cleanPass = (customPass !== undefined ? customPass : lockNewPassword).replace(/\D/g, '');
    const cleanConfirm = (customConfirm !== undefined ? customConfirm : lockConfirmPassword).replace(/\D/g, '');
    if (cleanPass.length !== 6) {
      toast.error('Mã PIN phải gồm đúng 6 chữ số (0-9)', { id: 'note-lock-err' });
      return;
    }
    if (cleanPass !== cleanConfirm) {
      setLockConfigMismatch(true);
      toast.error('Mã PIN xác nhận không khớp', { id: 'note-lock-err' });
      setTimeout(() => {
        setLockConfirmPassword('');
        setLockConfigMismatch(false);
        const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
        input?.focus();
      }, 500);
      return;
    }
    const hashedPassword = await hashNotePasswordV2(cleanPass);
    updateActiveNote({ isLocked: true, password: hashedPassword });
    setUnlockedNoteIds((prev) => [...prev, activeNote.id]);
    setShowLockConfigModal(false);
    setLockNewPassword('');
    setLockConfirmPassword('');
    setLockConfigMismatch(false);
    playAppleChime();
    toast.success('Đã cài mật khẩu 6 số bảo vệ ghi chú thành công!', { id: 'note-lock-set' });
  };

  /** Returns heading level (1–3) for the node at the current cursor position, 0 if not a heading */
  const detectHeadingLevel = (sel: Selection | null): 0 | 1 | 2 | 3 => {
    if (!sel) return 0;
    const anchor = sel.anchorNode;
    const el = anchor instanceof Element ? anchor : (anchor as Text | null)?.parentElement;
    if (el?.closest('h1')) return 1;
    if (el?.closest('h2')) return 2;
    if (el?.closest('h3')) return 3;
    return 0;
  };

  const handleEditorSelect = useCallback(() => {
    if (!editorRef.current || !canvasRef.current) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingAiMenu(false);
      if (!writingToolLoadingRef.current && !aiDraftRef.current) {
        setSelectionBounds(null);
      }
      return;
    }
    const anchor = sel.anchorNode;
    const focus = sel.focusNode;
    if (!editorRef.current.contains(anchor) && !editorRef.current.contains(focus)) {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingAiMenu(false);
      if (!writingToolLoadingRef.current && !aiDraftRef.current) {
        setSelectionBounds(null);
      }
      return;
    }
    const text = sel.toString();
    if (!text.trim()) {
      setSelectionState(null);
      setToolbarCoords(null);
      setShowFloatingAiMenu(false);
      if (!writingToolLoadingRef.current && !aiDraftRef.current) {
        setSelectionBounds(null);
      }
      return;
    }

    try {
      const range = sel.getRangeAt(0);
      const selRect = range.getBoundingClientRect();
      const canvasRect = canvasRef.current.getBoundingClientRect();

      if (selRect.width > 0 || selRect.height > 0) {
        const lineRects = getStrictSelectionLineRects(range, canvasRect);

        let minLeft = selRect.left - canvasRect.left;
        let maxRight = selRect.right - canvasRect.left;
        let minTop = selRect.top - canvasRect.top;
        let maxBottom = selRect.bottom - canvasRect.top;

        if (lineRects.length > 0) {
          minLeft = Math.min(...lineRects.map((r) => r.left));
          maxRight = Math.max(...lineRects.map((r) => r.left + r.width));
          minTop = Math.min(...lineRects.map((r) => r.top));
          maxBottom = Math.max(...lineRects.map((r) => r.top + r.height));
        }

        setSelectionBounds({
          top: minTop,
          bottom: maxBottom,
          left: minLeft,
          right: maxRight,
          width: Math.max(20, maxRight - minLeft),
          height: Math.max(16, maxBottom - minTop),
          lineRects,
        });

        const firstRect = lineRects.length > 0 ? lineRects[0] : { top: minTop, left: minLeft, width: maxRight - minLeft, height: 20 };
        const lastRect = lineRects.length > 0 ? lineRects[lineRects.length - 1] : firstRect;

        const toolbarHeight = 38;
        const toolbarWidth = 330;
        const toolbarHalfWidth = toolbarWidth / 2;

        const lastCharX = lastRect.left + lastRect.width;
        const spaceOnRight = canvasRect.width - (lastCharX + 10);

        let top = lastRect.top;
        let centerX = lastCharX + 10 + toolbarHalfWidth;

        // Ưu tiên cao nhất: Đặt thanh công cụ ngay đằng sau ký tự cuối cùng của vùng chọn trên cùng dòng
        if (spaceOnRight >= toolbarWidth + 12) {
          centerX = lastCharX + 10 + toolbarHalfWidth;
          // Căn top từ lastRect.top trở xuống để TUYỆT ĐỐI không che dòng văn bản phía trên
          top = Math.max(4, Math.min(canvasRect.height - toolbarHeight - 8, lastRect.top));
        } else {
          // Nếu cuối dòng sát mép phải: đặt ngay bên dưới dòng cuối cùng của đoạn bôi đen
          const belowLastLine = lastRect.top + lastRect.height + 8;
          if (belowLastLine + toolbarHeight <= canvasRect.height - 8) {
            top = belowLastLine;
            centerX = Math.max(toolbarHalfWidth + 12, Math.min(canvasRect.width - toolbarHalfWidth - 12, lastCharX));
          } else {
            // Trường hợp sát đáy canvas: đặt phía trên vùng chọn
            top = Math.max(4, firstRect.top - toolbarHeight - 8);
            centerX = Math.max(toolbarHalfWidth + 12, Math.min(canvasRect.width - toolbarHalfWidth - 12, lastCharX));
          }
        }

        // Clamp horizontal position so toolbar doesn't overflow container
        const left = Math.max(
          toolbarHalfWidth + 12,
          Math.min(canvasRect.width - toolbarHalfWidth - 12, centerX)
        );

        // Tính khoảng trống thực tế trong canvas phía trên và phía dưới
        const spaceAbove = top;
        const spaceBelow = canvasRect.height - (top + toolbarHeight);

        // Ưu tiên hướng có nhiều không gian hơn và không bị che khuất
        const openMenuUp = top >= 200 || (spaceAbove > spaceBelow && top >= 140);
        const maxMenuHeight = openMenuUp
          ? Math.max(130, Math.min(260, Math.max(130, top - 8)))
          : Math.max(130, Math.min(260, Math.max(130, spaceBelow - 8)));

        setToolbarCoords({ top, left, openMenuUp, maxMenuHeight });
        setSelectionState({ text, start: 0, end: text.length });

        // Query active formatting states on current selection
        try {
          const bold = document.queryCommandState('bold');
          const italic = document.queryCommandState('italic');
          const underline = document.queryCommandState('underline');
          const strike = document.queryCommandState('strikeThrough');
          const bullet = document.queryCommandState('insertUnorderedList');
          const number = document.queryCommandState('insertOrderedList');
          const headingLevel = detectHeadingLevel(sel);
          setActiveFormats({ bold, italic, underline, strike, headingLevel, bullet, number });
        } catch (_) {}

        return;
      }
    } catch (_) {}

    // Check formatting even for collapsed caret
    try {
      const bold = document.queryCommandState('bold');
      const italic = document.queryCommandState('italic');
      const underline = document.queryCommandState('underline');
      const strike = document.queryCommandState('strikeThrough');
      const bullet = document.queryCommandState('insertUnorderedList');
      const number = document.queryCommandState('insertOrderedList');
      const sel = window.getSelection();
      const headingLevel = detectHeadingLevel(sel);
      setActiveFormats({ bold, italic, underline, strike, headingLevel, bullet, number });
    } catch (_) {}

    setSelectionState(null);
    setToolbarCoords(null);
    setShowFloatingAiMenu(false);
    if (!writingToolLoadingRef.current && !aiDraftRef.current) {
      setSelectionBounds(null);
    }
  }, []);

  // Listen to document selectionchange for real-time tracking
  useEffect(() => {
    if (!isOpen || isMinimized || editorMode !== 'text') return;
    document.addEventListener('selectionchange', handleEditorSelect);
    return () => {
      document.removeEventListener('selectionchange', handleEditorSelect);
    };
  }, [isOpen, isMinimized, editorMode, handleEditorSelect]);

  const handleApplyFormat = (
    format: 'bold' | 'italic' | 'underline' | 'strike' | 'bullet' | 'number' | 'h1' | 'h2' | 'h3'
  ) => {
    const targetEl = editorRef.current;
    if (!targetEl) return;
    targetEl.focus();

    switch (format) {
      case 'bold':
        document.execCommand('bold', false);
        break;
      case 'italic':
        document.execCommand('italic', false);
        break;
      case 'underline':
        document.execCommand('underline', false);
        break;
      case 'strike':
        document.execCommand('strikeThrough', false);
        break;
      case 'bullet':
        document.execCommand('insertUnorderedList', false);
        break;
      case 'number':
        document.execCommand('insertOrderedList', false);
        break;
      case 'h1': {
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const el = anchor instanceof Element ? anchor : anchor?.parentElement;
        if (el?.closest('h1')) {
          document.execCommand('formatBlock', false, '<p>'); // toggle off
        } else {
          document.execCommand('formatBlock', false, '<h1>');
          const headingNode = (window.getSelection()?.anchorNode as Element)?.closest?.('h1') || (window.getSelection()?.anchorNode?.parentElement?.closest?.('h1'));
          headingNode?.querySelectorAll('b, strong').forEach((bNode) => {
            bNode.replaceWith(...Array.from(bNode.childNodes));
          });
        }
        break;
      }
      case 'h2': {
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const el = anchor instanceof Element ? anchor : anchor?.parentElement;
        if (el?.closest('h2')) {
          document.execCommand('formatBlock', false, '<p>'); // toggle off
        } else {
          document.execCommand('formatBlock', false, '<h2>');
          const headingNode = (window.getSelection()?.anchorNode as Element)?.closest?.('h2') || (window.getSelection()?.anchorNode?.parentElement?.closest?.('h2'));
          headingNode?.querySelectorAll('b, strong').forEach((bNode) => {
            bNode.replaceWith(...Array.from(bNode.childNodes));
          });
        }
        break;
      }
      case 'h3': {
        const sel = window.getSelection();
        const anchor = sel?.anchorNode;
        const el = anchor instanceof Element ? anchor : anchor?.parentElement;
        if (el?.closest('h3')) {
          document.execCommand('formatBlock', false, '<p>'); // toggle off
        } else {
          document.execCommand('formatBlock', false, '<h3>');
          const headingNode = (window.getSelection()?.anchorNode as Element)?.closest?.('h3') || (window.getSelection()?.anchorNode?.parentElement?.closest?.('h3'));
          headingNode?.querySelectorAll('b, strong').forEach((bNode) => {
            bNode.replaceWith(...Array.from(bNode.childNodes));
          });
        }
        break;
      }
    }

    // Refresh active formatting state immediately
    try {
      const bold = document.queryCommandState('bold');
      const italic = document.queryCommandState('italic');
      const underline = document.queryCommandState('underline');
      const strike = document.queryCommandState('strikeThrough');
      const bullet = document.queryCommandState('insertUnorderedList');
      const number = document.queryCommandState('insertOrderedList');
      const headingLevel = detectHeadingLevel(window.getSelection());
      setActiveFormats({ bold, italic, underline, strike, headingLevel, bullet, number });
    } catch (_) {}

    const updatedHtml = targetEl.innerHTML;
    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      updateActiveNote({ content: updatedHtml });
    }, 300);
    playPopSound();
  };

  const handleExecuteSelectedWritingTool = async (action: WritingToolAction) => {
    // Cancel any previous in-flight Writing Tools request cleanly
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
    }
    setAiDraft(null);
    setAiDraftCopied(false);
    if (!selectionState || !selectionState.text.trim()) return;
    const targetText = selectionState.text.trim();

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && editorRef.current?.contains(sel.anchorNode) && canvasRef.current) {
      const range = sel.getRangeAt(0);
      savedSelectionRangeRef.current = range.cloneRange();
      const selRect = range.getBoundingClientRect();
      const canvasRect = canvasRef.current.getBoundingClientRect();
      const lineRects = getStrictSelectionLineRects(range, canvasRect);
      let minLeft = selRect.left - canvasRect.left;
      let maxRight = selRect.right - canvasRect.left;
      let minTop = selRect.top - canvasRect.top;
      let maxBottom = selRect.bottom - canvasRect.top;

      if (lineRects.length > 0) {
        minLeft = Math.min(...lineRects.map((r) => r.left));
        maxRight = Math.max(...lineRects.map((r) => r.left + r.width));
        minTop = Math.min(...lineRects.map((r) => r.top));
        maxBottom = Math.max(...lineRects.map((r) => r.top + r.height));
      }

      setSelectionBounds({
        top: minTop,
        bottom: maxBottom,
        left: minLeft,
        right: maxRight,
        width: Math.max(20, maxRight - minLeft),
        height: Math.max(16, maxBottom - minTop),
        lineRects,
      });
    }

    const controller = new AbortController();
    writingToolAbortControllerRef.current = controller;

    setWritingToolLoading(true);
    setCurrentWritingAction(action);
    setShowFloatingAiMenu(false);
    toast.loading('AI Writing Tool đang tạo bản nháp...', { id: 'ai-writing' });
    try {
      const result = await runWritingTool(targetText, action, controller.signal);
      playAppleChime();
      const title =
        action === 'summarize'
          ? 'Tóm tắt đoạn văn bản'
          : action === 'keypoints'
          ? 'Rút ra các ý chính'
          : action === 'professional'
          ? 'Viết lại chuyên nghiệp'
          : action === 'concise'
          ? 'Viết ngắn gọn, súc tích'
          : action === 'proofread'
          ? 'Sửa chính tả & câu từ'
          : action === 'expand'
          ? 'Mở rộng & phát triển ý'
          : action === 'action_items'
          ? 'Liệt kê công việc cần làm'
          : action === 'translate_en'
          ? 'Dịch sang tiếng Anh'
          : 'Dịch sang tiếng Việt';
      setAiDraft({
        action,
        title,
        result: result.result,
        usedGemini: result.usedGemini,
        isSelectionOnly: true,
        originalText: targetText,
      });
      toast.dismiss('ai-writing');
      if (result.usedFallbackKey) {
        toast(`Đã tự động chuyển sang khóa dự phòng (${result.usedKeyName || 'Khóa phụ'}) để tiếp tục!`, {
          icon: '🔄',
          id: 'ai-fallback-notify',
          duration: 4000,
        });
      }
      toast.success('✨ Đã tạo bản nháp AI trực tiếp trong ghi chú!');
    } catch (err: any) {
      if (err.name === 'AbortError' || err.message?.includes('aborted') || controller.signal.aborted) {
        return;
      }
      toast.error(err.message || 'Không thể xử lý văn bản', { id: 'ai-writing' });
    } finally {
      if (writingToolAbortControllerRef.current === controller) {
        writingToolAbortControllerRef.current = null;
        setWritingToolLoading(false);
        setCurrentWritingAction(null);
      }
    }
  };

  // Close AI Draft on Escape
  useEffect(() => {
    if (!aiDraft) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAiDraft(null);
        setAiDraftCopied(false);
        savedSelectionRangeRef.current = null;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [aiDraft]);

  const handleDeleteImage = async (imageId?: string, imageUrl?: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!activeNote) return;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    // 1. Xóa phần tử hình ảnh trong editor DOM bằng selector an toàn
    if (editorRef.current) {
      const imgs = Array.from(editorRef.current.querySelectorAll('img'));
      imgs.forEach((img) => {
        const src = img.getAttribute('src') || '';
        const matches =
          (imageUrl &&
            (src === imageUrl ||
              src.includes(imageUrl.substring(0, 80)) ||
              imageUrl.includes(src.substring(0, 80)))) ||
          (imageId && (img.getAttribute('data-image-id') === imageId || img.id === imageId));
        if (matches) {
          const wrapper = img.closest('.apple-img-wrapper') || img;
          const parentP = wrapper.parentElement;
          wrapper.remove();
          if (parentP && parentP.tagName.toLowerCase() === 'p' && parentP.children.length === 0 && !parentP.textContent?.trim()) {
            parentP.remove();
          }
        }
      });
    }

    const baseContent = editorRef.current ? editorRef.current.innerHTML : (localContentRef.current || activeNote.content || '');
    const updatedHtml = imageUrl ? removeAttachmentFromHtml(baseContent, imageUrl) : baseContent;

    // 2. Lọc triệt để trong mảng activeNote.images
    const currentImages = activeNote.images || [];
    const updatedImages = currentImages.filter((img) => {
      if (imageId && (img.id === imageId || (img.id && imageId.includes(img.id)))) return false;
      if (imageUrl && (img.url === imageUrl || (img.url && (img.url.includes(imageUrl.substring(0, 80)) || imageUrl.includes(img.url.substring(0, 80)))))) return false;
      return true;
    });

    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;
    if (editorRef.current && editorRef.current.innerHTML !== updatedHtml) {
      editorRef.current.innerHTML = updatedHtml;
    }

    await updateNote(activeNote.id, { images: updatedImages, content: updatedHtml });

    // Đóng ngay lightbox nếu ảnh này đang được mở
    setLightboxImage(null);
    setLightboxZoom(1);

    playPopSound();
    toast.success('Đã xóa hình ảnh khỏi ghi chú', { id: 'note-img-del' });
  };

  const handleDeleteFileFromPreview = async (fileUrl: string, fileName?: string, fileId?: string) => {
    if (fileId) {
      attachmentService.deleteAttachment(fileId).catch(console.error);
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    // 1. Xóa đúng phần tử tệp/ảnh trong editor DOM
    if (editorRef.current) {
      const elements = Array.from(editorRef.current.querySelectorAll('.apple-file-attachment, .apple-img-wrapper, img'));
      elements.forEach((el) => {
        const isFile = el.classList.contains('apple-file-attachment');
        if (isFile) {
          const fid = el.getAttribute('data-file-id');
          const u = el.getAttribute('data-file-url');
          const n = el.getAttribute('data-file-name');
          const a = el.querySelector('a');
          if (
            (fileId && fid === fileId) ||
            (fileUrl && (u === fileUrl || a?.getAttribute('href') === fileUrl)) ||
            (fileName && (n === fileName || a?.getAttribute('download') === fileName))
          ) {
            const parent = el.parentElement;
            el.remove();
            if (parent && parent.tagName.toLowerCase() === 'p' && parent.children.length === 0 && !parent.textContent?.trim()) {
              parent.remove();
            }
          }
        } else {
          const img = el.tagName.toLowerCase() === 'img' ? (el as HTMLImageElement) : el.querySelector('img');
          const src = img?.getAttribute('src') || '';
          const alt = img?.getAttribute('alt') || '';
          if ((fileUrl && src === fileUrl) || (fileName && alt === fileName)) {
            const targetContainer = el.closest('.apple-img-wrapper') || el;
            const parent = targetContainer.parentElement;
            targetContainer.remove();
            if (parent && parent.tagName.toLowerCase() === 'p' && parent.children.length === 0 && !parent.textContent?.trim()) {
              parent.remove();
            }
          }
        }
      });
    }

    // 2. Dọn dẹp an toàn qua DOMParser (tuyệt đối không dùng regex làm hỏng thẻ lân cận)
    const baseContent = editorRef.current ? editorRef.current.innerHTML : (localContentRef.current || activeNote?.content || '');
    const updatedHtml = removeAttachmentFromHtml(baseContent, fileUrl, fileName);

    // 3. Nếu là hình ảnh, gỡ bỏ khỏi activeNote.images
    const updatedImages = (activeNote?.images || []).filter(
      (img) => (fileUrl ? img.url !== fileUrl : true) && (fileName ? img.name !== fileName : true)
    );

    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;
    if (editorRef.current && editorRef.current.innerHTML !== updatedHtml) {
      editorRef.current.innerHTML = updatedHtml;
    }

    if (activeNoteIdRef.current) {
      await updateNote(activeNoteIdRef.current, {
        content: updatedHtml,
        images: updatedImages,
      });
    }

    setFilePreviewModal(null);
    setIsPreviewFullscreen(false);
    playPopSound();
    toast.success('Đã xóa tệp tin khỏi ghi chú!', { id: 'file-del-modal' });
  };

  const handleCopyImage = async (img: NoteImageAttachment) => {
    const ok = await copyImageToClipboard(img.url);
    if (ok) {
      toast.success('Đã sao chép ảnh vào bộ nhớ tạm!', { id: 'note-img-copy' });
    } else {
      toast.error('Trình duyệt chưa hỗ trợ sao chép ảnh trực tiếp, bạn hãy tải ảnh về máy!', { id: 'note-img-copy' });
    }
  };

  const handleSaveEditedImage = async (editedDataUrl: string, name: string, size: number) => {
    if (!activeNote) return;
    const currentActiveImg = lightboxImage || lastLightboxImageRef.current;
    if (!currentActiveImg) return;

    const oldUrl = currentActiveImg.url;
    const oldId = currentActiveImg.id;

    // 1. Luôn dùng Base64 dataUrl làm URL chính để vĩnh viễn không bị vỡ ảnh khi F5 hoặc mở lại session mới
    const updatedUrl = editedDataUrl;

    // Lưu backup vào IndexedDB attachment store trong nền (không ghi đè URL bằng blob URL tạm thời)
    try {
      const res = await fetch(editedDataUrl);
      const blob = await res.blob();
      await attachmentService.saveAttachment(blob, name);
    } catch (err) {
      console.warn('Backup attachment save error:', err);
    }

    // 2. Update activeNote.images list
    const updatedImages = (activeNote.images || []).map((img) => {
      if (img.id === oldId || img.url === oldUrl) {
        return {
          ...img,
          url: updatedUrl,
          name,
          size,
        };
      }
      return img;
    });

    // 3. Update editor DOM / HTML content
    const currentHtml = editorRef.current ? editorRef.current.innerHTML : (localContentRef.current || activeNote.content || '');
    let updatedHtml = currentHtml;

    if (oldUrl && updatedHtml.includes(oldUrl)) {
      updatedHtml = updatedHtml.split(oldUrl).join(updatedUrl);
    } else {
      // DOM-based replacement if exact string split failed
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(currentHtml, 'text/html');
        const imgs = Array.from(doc.querySelectorAll('img'));
        let matched = false;
        for (const img of imgs) {
          const src = img.getAttribute('src') || '';
          if (src === oldUrl || src.startsWith('blob:') || !src) {
            img.setAttribute('src', updatedUrl);
            matched = true;
            break;
          }
        }
        if (matched) {
          updatedHtml = doc.body.innerHTML;
        }
      } catch (_) {}
    }

    if (editorRef.current && editorRef.current.innerHTML !== updatedHtml) {
      editorRef.current.innerHTML = updatedHtml;
    }
    setLocalContent(updatedHtml);
    localContentRef.current = updatedHtml;

    // 4. Update note in store
    await updateNote(activeNote.id, { images: updatedImages, content: updatedHtml });

    // 5. Update active lightbox image so user sees the newly edited image right away
    setLightboxImage({
      id: oldId,
      url: updatedUrl,
      name,
      size,
      createdAt: new Date().toISOString(),
    });

    playPopSound();
    toast.success('Đã lưu ảnh đã chỉnh sửa vào ghi chú!');
  };

  // ─── Live Text (Auto on-image selectable OCR in Lightbox) ─────────────────
  useEffect(() => {
    setLiveTextEnabled(true);
    setLiveTextHighlightAll(false);
    setLiveTextRetryToken(0);
    setLiveTextCopied(false);
    if (!lightboxImage) {
      setLiveTextStatus({ state: 'idle', fullText: '', lineCount: 0 });
      return;
    }
    const cached = getCachedLiveTextSync(lightboxImage.id, lightboxImage.url);
    if (cached) {
      setLiveTextStatus(
        cached.lines.length > 0
          ? { state: 'ready', fullText: cached.fullText, lineCount: cached.lines.length }
          : { state: 'empty', fullText: '', lineCount: 0 }
      );
    }
  }, [lightboxImage?.id, lightboxImage?.url, Boolean(lightboxImage)]);

  useEffect(() => {
    return () => {
      if (liveTextCopiedTimerRef.current) {
        clearTimeout(liveTextCopiedTimerRef.current);
      }
    };
  }, []);

  const handleCopyLiveText = async () => {
    if (liveTextStatus.state === 'error') {
      setLiveTextRetryToken((n) => n + 1);
      return;
    }
    const text = liveTextStatus.fullText.trim();
    if (!text) return;

    let copiedOk = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copiedOk = true;
      } catch {
        // Fallback below
      }
    }
    if (!copiedOk) {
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
        copiedOk = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copiedOk = false;
      }
    }

    if (copiedOk) {
      playAppleChime();
      setLiveTextCopied(true);
      if (liveTextCopiedTimerRef.current) clearTimeout(liveTextCopiedTimerRef.current);
      liveTextCopiedTimerRef.current = setTimeout(() => setLiveTextCopied(false), 1600);
      toast.success('Đã sao chép toàn bộ chữ trong ảnh!', { id: 'live-text-copy' });
    } else {
      toast.error('Không thể sao chép nội dung');
    }
  };
  // ─────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen || isMinimized) return;

    const handleGlobalPaste = async (e: ClipboardEvent) => {
      if (!isOpen || isMinimized || !activeNote) return;

      const items = e.clipboardData?.items;
      if (!items) return;

      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) imageFiles.push(file);
        }
      }

      if (editorMode === 'checklist') {
        if (imageFiles.length > 0) {
          e.preventDefault();
          toast('Chế độ To-do chỉ quản lý danh sách việc cần làm. Vui lòng chuyển sang Ghi chú để dán hình ảnh.', {
            icon: 'ℹ️',
            id: 'note-paste-checklist-hint',
          });
          return;
        }

        const text = e.clipboardData?.getData('text/plain');
        const activeTag = document.activeElement?.tagName?.toLowerCase();
        if (text && activeTag !== 'input' && activeTag !== 'textarea') {
          e.preventDefault();
          const cleanLines = text
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .map((l) => {
              const cleaned = l.replace(/^(?:-\s*)?\[([ xX])\]\s*/, '').replace(/^[-*•]\s*/, '').trim();
              return cleaned ? `- [ ] ${cleaned}` : '';
            })
            .filter(Boolean);

          if (cleanLines.length > 0) {
            const currentLines = localChecklist.split('\n').filter((l) => l.trim() && l.trim() !== '- [ ]');
            const combined = [...currentLines, ...cleanLines].join('\n');
            setLocalChecklist(combined);
            localChecklistRef.current = combined;
            if (activeNoteIdRef.current) {
              updateNote(activeNoteIdRef.current, { checklistContent: combined });
            }
            toast.success(`Đã thêm ${cleanLines.length} đầu việc vào danh sách to-do!`, { id: 'note-paste-todo' });
          }
        }
        return;
      }

      if (imageFiles.length > 0) {
        e.preventDefault();
        toast.loading('Đang dán ảnh từ clipboard...', { id: 'note-img-paste' });
        try {
          const newAttachments: NoteImageAttachment[] = [];
          let combinedHtml = '';
          for (const f of imageFiles) {
            const { dataUrl, size } = await compressImageFile(f);
            newAttachments.push({
              id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
              url: dataUrl,
              name: f.name || `Anh_dan_${new Date().toLocaleTimeString('vi-VN').replace(/:/g, '-')}.jpg`,
              size,
              createdAt: new Date().toISOString(),
            });
            combinedHtml += generateInlineImageHtml(dataUrl, f.name || 'Hình ảnh dán');
          }
          const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
          const currentImages = activeNote.images || [];
          const nextImages = [...currentImages, ...newAttachments];
          await updateActiveNote({
            content: updatedHtml,
            images: nextImages,
          });
          playAppleChime();
          toast.success(`Đã dán ${newAttachments.length} hình ảnh vào ghi chú!`, { id: 'note-img-paste' });
        } catch (err: any) {
          toast.error(err.message || 'Lỗi khi dán hình ảnh', { id: 'note-img-paste' });
        }
      }
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [isOpen, isMinimized, activeNote, editorMode, updateActiveNote, insertHtmlIntoEditor, localChecklist, updateNote]);

  // Load and parse in-app file preview when filePreviewModal changes
  useEffect(() => {
    if (!filePreviewModal) {
      setPreviewTextContent(null);
      setExcelPreview(null);
      setDocxPreview(null);
      setPptxPreview(null);
      setIsPreviewLoading(false);
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
        setPreviewBlobUrl(null);
      }
      return;
    }

    const ext = filePreviewModal.ext.toLowerCase();
    setIsPreviewLoading(true);

    let isCancelled = false;
    let localBlobUrl: string | null = null;

    const loadPreview = async () => {
      try {
        let blob: Blob | null = null;
        if (filePreviewModal.fileId) {
          const res = await attachmentService.getAttachmentBlob(filePreviewModal.fileId);
          blob = res?.blob || null;
        }

        if (!blob) {
          if (filePreviewModal.url.startsWith('data:') || filePreviewModal.url.startsWith('blob:')) {
            blob = await dataUrlToBlob(filePreviewModal.url);
          } else if (filePreviewModal.url.startsWith('http')) {
            const res = await fetch(filePreviewModal.url);
            blob = await res.blob();
          }
        }

        if (isCancelled || !blob) {
          if (!isCancelled) setIsPreviewLoading(false);
          return;
        }

        // Tạo fresh blob URL cho session preview hiện tại
        localBlobUrl = URL.createObjectURL(blob);
        setPreviewBlobUrl(localBlobUrl);

        if (['txt', 'md', 'json', 'csv', 'js', 'ts', 'jsx', 'tsx', 'html', 'css', 'py', 'log', 'xml', 'yaml', 'yml'].includes(ext)) {
          const text = await blob.text();
          if (!isCancelled) {
            setPreviewTextContent(text);
            setIsPreviewLoading(false);
          }
        } else if (['xlsx', 'xls'].includes(ext)) {
          const buf = await blob.arrayBuffer();
          const XLSX = await import('xlsx-js-style');
          const workbook = XLSX.read(new Uint8Array(buf), { type: 'array' });
          const sheets: ExcelSheetPreview[] = workbook.SheetNames.map((name) => {
            const sheet = workbook.Sheets[name];
            const rawData = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
            let maxCols = 0;
            rawData.forEach((row) => {
              if (Array.isArray(row) && row.length > maxCols) maxCols = row.length;
            });
            return {
              name,
              rows: rawData.slice(0, 300),
              totalRows: rawData.length,
              totalCols: maxCols,
            };
          });
          if (!isCancelled) {
            setExcelPreview({ sheets, activeSheetIndex: 0 });
            setIsPreviewLoading(false);
          }
        } else if (['docx'].includes(ext)) {
          const res = await parseDocxFromDataUrl(localBlobUrl);
          if (!isCancelled) {
            setDocxPreview(res);
            setIsPreviewLoading(false);
          }
        } else if (['pptx'].includes(ext)) {
          const res = await parsePptxFromDataUrl(localBlobUrl);
          if (!isCancelled) {
            setPptxPreview(res);
            setIsPreviewLoading(false);
          }
        } else {
          if (!isCancelled) setIsPreviewLoading(false);
        }
      } catch (err) {
        console.error('Lỗi khi nạp bản xem trước tệp:', err);
        if (!isCancelled) setIsPreviewLoading(false);
      }
    };

    loadPreview();

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setFilePreviewModal(null);
        setIsPreviewFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      isCancelled = true;
      window.removeEventListener('keydown', handleEsc);
      if (localBlobUrl) {
        URL.revokeObjectURL(localBlobUrl);
      }
    };
  }, [filePreviewModal]);

  // Active note images computed strictly from actual note content
  const noteImages: NoteImageAttachment[] = useMemo(() => {
    if (!activeNote) return [];

    const html = localContentRef.current || activeNote.content || '';
    if (!html) return [];

    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const imgEls = Array.from(doc.querySelectorAll('img'));

    if (imgEls.length === 0) return [];

    const storedImages = activeNote.images || [];

    return imgEls
      .map((img, index) => {
        const src = img.getAttribute('src') || '';
        const alt = img.getAttribute('alt') || `Hình ảnh ${index + 1}`;
        const matched = storedImages.find(
          (si) => si.url && (si.url === src || src.includes(si.url.substring(0, 80)) || si.url.includes(src.substring(0, 80)))
        );
        return {
          id: matched?.id || `img_${index}_${src.slice(-12)}`,
          url: src,
          name: matched?.name || alt,
          size: matched?.size,
          createdAt: matched?.createdAt || activeNote.updatedAt,
        };
      })
      .filter((img) => Boolean(img.url));
  }, [activeNote?.content, activeNote?.images, localContent]);

  // Eagerly hydrate IndexedDB Live Text cache (<2ms) & pre-index uncached images in background (Zalo-style 0ms open)
  useEffect(() => {
    if (!isOpen || isMinimized || noteImages.length === 0) return;
    const imgList = noteImages.map((img) => ({ id: img.id, url: img.url }));
    void hydrateLiveTextMemoryCache(imgList).then(() => {
      prefetchImagesLiveText(imgList);
    });
  }, [isOpen, isMinimized, activeNote?.id, noteImages]);

  const currentImageIndex = lightboxImage
    ? noteImages.findIndex(
        (img) => (img.id && img.id === lightboxImage.id) || (img.url && img.url === lightboxImage.url)
      )
    : -1;

  const handleResetLightboxZoom = useCallback(() => {
    setLightboxZoom(1);
    setLightboxPan({ x: 0, y: 0 });
    setIsLightboxPanning(false);
  }, []);

  const handleZoomInLightbox = useCallback(() => {
    setLightboxZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)));
  }, []);

  const handleZoomOutLightbox = useCallback(() => {
    setLightboxZoom((z) => {
      const nextZoom = Math.max(0.5, +(z - 0.25).toFixed(2));
      if (nextZoom <= 1) {
        setLightboxPan({ x: 0, y: 0 });
      }
      return nextZoom;
    });
  }, []);

  const handleToggleDoubleZoom = useCallback(() => {
    if (lightboxZoom > 1.05) {
      handleResetLightboxZoom();
    } else {
      setLightboxZoom(2);
    }
  }, [lightboxZoom, handleResetLightboxZoom]);

  const handlePrevImage = useCallback(() => {
    if (noteImages.length <= 1 || currentImageIndex === -1) return;
    const prevIdx = (currentImageIndex - 1 + noteImages.length) % noteImages.length;
    setLightboxImage(noteImages[prevIdx]);
    handleResetLightboxZoom();
  }, [noteImages, currentImageIndex, handleResetLightboxZoom]);

  const handleNextImage = useCallback(() => {
    if (noteImages.length <= 1 || currentImageIndex === -1) return;
    const nextIdx = (currentImageIndex + 1) % noteImages.length;
    setLightboxImage(noteImages[nextIdx]);
    handleResetLightboxZoom();
  }, [noteImages, currentImageIndex, handleResetLightboxZoom]);

  // Global mousemove and mouseup listeners for Lightbox Pan Dragging
  useEffect(() => {
    if (!isLightboxPanning) return;
    const onMouseMove = (e: MouseEvent) => {
      if (!lightboxPanStartRef.current) return;
      const dx = e.clientX - lightboxPanStartRef.current.startX;
      const dy = e.clientY - lightboxPanStartRef.current.startY;
      setLightboxPan({
        x: lightboxPanStartRef.current.originX + dx,
        y: lightboxPanStartRef.current.originY + dy,
      });
    };
    const onMouseUp = () => {
      setIsLightboxPanning(false);
      lightboxPanStartRef.current = null;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isLightboxPanning]);

  // Keyboard controls for Lightbox (Escape, ArrowLeft, ArrowRight, Zoom)
  // Must stay completely inactive while ImageEditorModal is open or user is typing/composing
  useEffect(() => {
    if (!lightboxImage || isEditingImage) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const target = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      const isEditable = (el: HTMLElement | null) =>
        Boolean(
          el &&
            (el.tagName === 'INPUT' ||
              el.tagName === 'TEXTAREA' ||
              el.tagName === 'SELECT' ||
              el.isContentEditable)
        );
      if (isEditable(target) || isEditable(activeEl)) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLightboxImage(null);
        handleResetLightboxZoom();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrevImage();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNextImage();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomInLightbox();
      } else if (e.key === '-') {
        e.preventDefault();
        handleZoomOutLightbox();
      } else if (e.key === '0') {
        e.preventDefault();
        handleResetLightboxZoom();
      } else if (e.key.toLowerCase() === 'e' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setIsEditingImage(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [
    lightboxImage,
    isEditingImage,
    handlePrevImage,
    handleNextImage,
    handleZoomInLightbox,
    handleZoomOutLightbox,
    handleResetLightboxZoom,
  ]);

  // Auto-dismiss Writing Tools menu on outside click
  useEffect(() => {
    if (!showWritingToolsMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.writing-tools-container')) {
        setShowWritingToolsMenu(false);
      }
    };
    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, [showWritingToolsMenu]);

  // Flush current draft immediately to persistent store using specific note id
  const savePendingDraft = useCallback(
    (targetId?: string | null) => {
      const noteId = targetId || activeNoteIdRef.current;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (noteId) {
        const current = notes.find((n) => n.id === noteId);
        if (!current) return;
        const newTitle = localTitleRef.current;

        if (current.noteType === 'checklist') {
          const newChecklist = localChecklistRef.current;
          if (current.title !== newTitle || (current as any).checklistContent !== newChecklist) {
            updateNote(noteId, {
              title: newTitle,
              checklistContent: newChecklist,
              content: '<p><br></p>',
              images: [],
            });
          }
        } else {
          const newContent = localContentRef.current;
          
          // Safety guard: Don't overwrite an existing note with empty content if editor was not even rendered or typed in
          if (
            current.content &&
            current.content.trim().length > 0 &&
            (!newContent || newContent === '<p><br></p>') &&
            !editorRef.current
          ) {
            return;
          }

          // Only trigger update if content or title actually changed
          if (current.title !== newTitle || current.content !== newContent) {
            updateNote(noteId, {
              title: newTitle,
              content: newContent,
              checklistContent: '',
            });
          }
        }
      }
    },
    [notes, updateNote]
  );

  const handleCreateNewNote = async (type: 'note' | 'checklist' = 'note') => {
    savePendingDraft(activeNoteIdRef.current);
    // Auto-sync filter & editorMode so new note is immediately visible and opened
    if (type === 'note') {
      setTypeFilter('note');
      setEditorMode('text');
    } else if (type === 'checklist') {
      setTypeFilter('checklist');
      setEditorMode('checklist');
    }
    await createNote(type);
  };

  const handleSelectNote = (id: string) => {
    if (id === activeNote?.id) return;
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
      setWritingToolLoading(false);
      setCurrentWritingAction(null);
      toast.dismiss('ai-writing');
    }
    savePendingDraft(activeNoteIdRef.current);
    setUnlockedNoteIds([]); // Relock tất cả khi chuyển sang note khác
    selectNote(id);
    if (isMobileScreen) {
      setShowSidebar(false);
    }
  };

  const handleCloseNote = useCallback(() => {
    if (writingToolAbortControllerRef.current) {
      writingToolAbortControllerRef.current.abort();
      writingToolAbortControllerRef.current = null;
      setWritingToolLoading(false);
      setCurrentWritingAction(null);
      toast.dismiss('ai-writing');
    }
    savePendingDraft(activeNoteIdRef.current);
    setIsWindowClosing(true);
    if (closeWindowTimerRef.current) clearTimeout(closeWindowTimerRef.current);
    closeWindowTimerRef.current = setTimeout(() => {
      setUnlockedNoteIds([]); // Relock tất cả ghi chú khi đóng cửa sổ
      activeNoteIdRef.current = null;
      setIsWindowClosing(false);
      closeNote();
    }, 200);
  }, [closeNote, savePendingDraft]);

  const handleMinimizeNote = useCallback(() => {
    savePendingDraft(activeNoteIdRef.current);
    setIsWindowMinimizing(true);
    if (closeWindowTimerRef.current) clearTimeout(closeWindowTimerRef.current);
    closeWindowTimerRef.current = setTimeout(() => {
      setIsWindowMinimizing(false);
      setMinimized(true);
    }, 200);
  }, [setMinimized, savePendingDraft]);

  // Clean up closing timer & any in-flight Writing Tools request on unmount
  useEffect(() => {
    return () => {
      if (closeWindowTimerRef.current) {
        clearTimeout(closeWindowTimerRef.current);
      }
      if (writingToolAbortControllerRef.current) {
        writingToolAbortControllerRef.current.abort();
        writingToolAbortControllerRef.current = null;
      }
    };
  }, []);

  // Handle Escape key to close note window smoothly if no inner popup is active
  useEffect(() => {
    if (!isOpen || isWindowClosing) return;

    const handleWindowEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;

      // If any modal/popover/preview/editor/snipping is currently open, let their own handlers dismiss them first
      if (isEditingImage || snippingSnapshot) {
        return;
      }

      if (
        lightboxImage ||
        filePreviewModal ||
        showReminderModal ||
        todoReminderTarget ||
        showLockConfigModal ||
        showWritingToolsMenu ||
        showCompactAiMenu ||
        showFloatingAiMenu ||
        showSmtpConfig
      ) {
        if (showFloatingAiMenu) setShowFloatingAiMenu(false);
        if (showCompactAiMenu) setShowCompactAiMenu(false);
        if (showWritingToolsMenu) setShowWritingToolsMenu(false);
        if (showReminderModal) setShowReminderModal(false);
        if (todoReminderTarget) setTodoReminderTarget(null);
        if (showLockConfigModal) setShowLockConfigModal(false);
        if (showSmtpConfig) setShowSmtpConfig(false);
        return;
      }

      e.preventDefault();
      handleCloseNote();
    };

    window.addEventListener('keydown', handleWindowEscape);
    return () => window.removeEventListener('keydown', handleWindowEscape);
  }, [
    isOpen,
    isWindowClosing,
    isEditingImage,
    snippingSnapshot,
    lightboxImage,
    filePreviewModal,
    showReminderModal,
    todoReminderTarget,
    showLockConfigModal,
    showWritingToolsMenu,
    showCompactAiMenu,
    showFloatingAiMenu,
    showSmtpConfig,
    handleCloseNote,
  ]);

  // Sync local draft when active note switches or editorMode switches
  useEffect(() => {
    if (activeNote) {
      const modeMismatch = (activeNote.noteType === 'checklist' && editorMode !== 'checklist') ||
                           (activeNote.noteType !== 'checklist' && editorMode === 'checklist');

      if (activeNoteIdRef.current !== activeNote.id || modeMismatch) {
        if (activeNoteIdRef.current && activeNoteIdRef.current !== activeNote.id) {
          savePendingDraft(activeNoteIdRef.current);
        }
        activeNoteIdRef.current = activeNote.id;
        const initialTitle = activeNote?.title || '';
        const initialContent = activeNote?.content || '';

        setLocalTitle(initialTitle);
        localTitleRef.current = initialTitle;

        const isChecklist = activeNote.noteType === 'checklist';

        if (isChecklist) {
          setEditorMode('checklist');
          // Ghi chú và To-do hoàn toàn tách biệt: checklist CHỈ lấy từ checklistContent
          // Tuyệt đối không nạp HTML/file attachments từ note content vào checklist
          const rawChecklist = (activeNote as any).checklistContent || '';
          const checklistData = cleanChecklistText(rawChecklist);
          setLocalChecklist(checklistData);
          localChecklistRef.current = checklistData;
          setLocalContent('');
          localContentRef.current = '';

          // Dọn dẹp triệt để nếu note checklist này từng bị dính content hoặc file từ các phiên bản trước
          if (
            (activeNote.images && activeNote.images.length > 0) ||
            (activeNote.content && activeNote.content !== '<p><br></p>')
          ) {
            updateNote(activeNote.id, {
              content: '<p><br></p>',
              images: [],
            });
          }
        } else {
          setEditorMode('text');
          const html = ensureHtml(initialContent, activeNote.images);
          setLocalContent(html);
          localContentRef.current = html;
          setLocalChecklist('- [ ] ');
          localChecklistRef.current = '- [ ] ';
          if (editorRef.current) {
            editorRef.current.innerHTML = html;
          }
        }

        // Sync note-level reminder state
        if (activeNote.reminderAt) {
          try {
            const d = new Date(activeNote.reminderAt);
            setReminderDate(toDatetimeLocal(d));
          } catch (_) {
            setReminderDate('');
          }
        } else {
          setReminderDate('');
        }
        setReminderDesktop(activeNote.reminderNotifyDesktop ?? true);
      }
    }
  }, [activeNote, editorMode, savePendingDraft]);

  // Ensure editorRef.current has the content when mounted, switching to text mode, active note changes, OR when unlocked!
  useLayoutEffect(() => {
    if (isOpen && editorMode === 'text' && !isNoteLocked && editorRef.current) {
      const source = localContentRef.current || activeNote?.content || '';
      const html = ensureHtml(source, activeNote?.images);
      if (editorRef.current.innerHTML !== html) {
        editorRef.current.innerHTML = html;
      }
    }
  }, [isOpen, editorMode, activeNote?.id, isNoteLocked, activeNote?.content, activeNote?.images]);

  // Self-Healing Image Error Interceptor: Nếu thẻ img phát sinh lỗi tải (ví dụ blob URL cũ bị revoke),
  // tự động tìm ảnh tương ứng trong activeNote.images (dạng Base64 dataUrl) để khôi phục ngay lập tức
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    const handleImgError = (e: Event) => {
      const target = e.target as HTMLElement;
      if (target && target.tagName === 'IMG') {
        const img = target as HTMLImageElement;
        const currentSrc = img.getAttribute('src') || '';
        if (currentSrc.startsWith('blob:') || !currentSrc || img.naturalWidth === 0) {
          const noteImages = activeNote?.images || [];
          const validImg = noteImages.find((item) => item.url && item.url.startsWith('data:image/'));
          if (validImg) {
            img.src = validImg.url;
            img.setAttribute('src', validImg.url);
            if (activeNote) {
              const healedHtml = editor.innerHTML;
              setLocalContent(healedHtml);
              localContentRef.current = healedHtml;
              updateNote(activeNote.id, { content: healedHtml });
            }
          }
        }
      }
    };

    editor.addEventListener('error', handleImgError, true);
    return () => editor.removeEventListener('error', handleImgError, true);
  }, [activeNote, updateNote]);

  // Clean up and flush draft on unmount
  useEffect(() => {
    return () => {
      savePendingDraft(activeNoteIdRef.current);
    };
  }, [savePendingDraft]);

  // Filter notes by search, type filter & smart tags, with pinned notes always prioritized on top
  const filteredNotes = useMemo(() => {
    return notes
      .filter((n) => {
        const isChecklist = n.noteType === 'checklist';

        // 2 Ngăn độc lập: Ngăn Ghi chú chỉ hiển thị note văn bản, Ngăn To-do chỉ hiển thị việc cần làm
        if (editorMode === 'checklist' && !isChecklist) return false;
        if (editorMode === 'text' && isChecklist) return false;

        if (typeFilter === 'note' && isChecklist) return false;
        if (typeFilter === 'checklist' && !isChecklist) return false;

        if (!searchTerm.trim()) return true;
        const q = searchTerm.toLowerCase();
        return (
          (n.title || '').toLowerCase().includes(q) ||
          (n.content || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aPinned = Boolean(a.pinned);
        const bPinned = Boolean(b.pinned);
        if (aPinned && !bPinned) return -1;
        if (!aPinned && bPinned) return 1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });
  }, [notes, typeFilter, searchTerm]);

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setLocalTitle(val);
    localTitleRef.current = val;

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { title: val });
      }
    }, 250);
  };

  const handleEditorInput = (e: React.FormEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const html = target.innerHTML;

    // Safety guard: If target.innerHTML is suddenly empty, but localContentRef had existing content (>20 chars),
    // and this is not an intentional user deletion, do NOT wipe!
    if ((!html || html === '<p><br></p>' || html === '<br>') && localContentRef.current && localContentRef.current.length > 20) {
      const nativeEvent = e.nativeEvent as InputEvent;
      const isDeleting = nativeEvent?.inputType?.startsWith('delete');
      if (!isDeleting) {
        target.innerHTML = localContentRef.current;
        return;
      }
    }

    setLocalContent(html);
    localContentRef.current = html;

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { content: html });
      }
    }, 300);

    const nativeEvent = e.nativeEvent as InputEvent;
    const isTypingEqual = nativeEvent?.data === '=';
    const isDeleting = nativeEvent?.inputType?.startsWith('delete');

    if (isTypingEqual && !isDeleting) {
      const sel = window.getSelection();
      if (sel && sel.focusNode) {
        const text = sel.focusNode.textContent || '';
        const offset = sel.focusOffset;
        const textBefore = text.substring(0, offset);

        const mathRes = tryCalculateInlineMath(textBefore, textBefore.length);
        if (mathRes) {
          const resultHtml = `&nbsp;<span class="apple-math-result-text">${mathRes.resultStr}</span>&nbsp;`;
          document.execCommand('insertHTML', false, resultHtml);
          playPopSound();
          toast.success(`🧮 ${mathRes.matchedExpr} = ${mathRes.resultStr}`, {
            id: 'math-notes',
            duration: 2500,
          });
          const updated = target.innerHTML;
          setLocalContent(updated);
          updateActiveNote({ content: updated });
        }
      }
    }

    // ── Markdown auto-format shortcuts triggered on Space ──────────────────────
    // Guards: skip during IME composition, skip delete events
    const isInsertingSpace =
      nativeEvent?.data === ' ' &&
      nativeEvent?.inputType === 'insertText' &&
      !nativeEvent?.isComposing;
    if (isInsertingSpace && !isDeleting) {
      const sel = window.getSelection();
      if (sel && sel.focusNode && editorRef.current?.contains(sel.focusNode)) {
        const node = sel.focusNode;
        const offset = sel.focusOffset;
        const fullText = node.textContent || '';
        // Text before the space that was just inserted (space is already in DOM at offset-1)
        const beforeSpace = fullText.substring(0, offset - 1);
        // Only trigger when this text is at the very START of the block (no other content before it)
        const trimmedBefore = beforeSpace.trimStart();

        /**
         * applyBlockShortcut:
         *  - deleteCount: number of trigger chars to remove (not counting the space itself)
         *  - execFn: the formatting command to run
         */
        const applyBlockShortcut = (deleteCount: number, execFn: () => void) => {
          try {
            const range = sel.getRangeAt(0);
            // Select from start of trigger to current position (including the space)
            const startOffset = offset - 1 - deleteCount;
            if (startOffset < 0) return;
            range.setStart(node, startOffset);
            range.setEnd(node, offset);
            range.deleteContents();
            execFn();
            const updated = editorRef.current?.innerHTML || '';
            setLocalContent(updated);
            localContentRef.current = updated;
            if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
            debounceTimerRef.current = setTimeout(() => {
              if (activeNoteIdRef.current) updateNote(activeNoteIdRef.current, { content: updated });
            }, 300);
          } catch (_) {}
        };

        // "- " → unordered list
        if (trimmedBefore === '-') {
          applyBlockShortcut(1, () => document.execCommand('insertUnorderedList', false));
          return;
        }
        // "* " → unordered list
        if (trimmedBefore === '*') {
          applyBlockShortcut(1, () => document.execCommand('insertUnorderedList', false));
          return;
        }
        // "1. " or "1) " → ordered list
        if (trimmedBefore === '1.' || trimmedBefore === '1)') {
          applyBlockShortcut(trimmedBefore.length, () => document.execCommand('insertOrderedList', false));
          return;
        }
        // "### " → H3 (must check before ## and #)
        if (trimmedBefore === '###') {
          applyBlockShortcut(3, () => {
            document.execCommand('formatBlock', false, '<h3>');
            const h = window.getSelection()?.anchorNode;
            const hEl = h instanceof Element ? h : h?.parentElement;
            hEl?.closest('h3')?.querySelectorAll('b, strong').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
          });
          return;
        }
        // "## " → H2
        if (trimmedBefore === '##') {
          applyBlockShortcut(2, () => {
            document.execCommand('formatBlock', false, '<h2>');
            const h = window.getSelection()?.anchorNode;
            const hEl = h instanceof Element ? h : h?.parentElement;
            hEl?.closest('h2')?.querySelectorAll('b, strong').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
          });
          return;
        }
        // "# " → H1
        if (trimmedBefore === '#') {
          applyBlockShortcut(1, () => {
            document.execCommand('formatBlock', false, '<h1>');
            const h = window.getSelection()?.anchorNode;
            const hEl = h instanceof Element ? h : h?.parentElement;
            hEl?.closest('h1')?.querySelectorAll('b, strong').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
          });
          return;
        }
      }
    }
    // ── End Markdown shortcuts ──────────────────────────────────────────────────
  };

  const handleEditorPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const text = e.clipboardData.getData('text/plain');
    if (text && !e.clipboardData.types.includes('Files')) {
      e.preventDefault();
      document.execCommand('insertText', false, text);
    }
  };

  /**
   * Word-like keyboard handling for rich text note editor:
   * - Enter in empty list item: unlists item to normal paragraph (like Word)
   * - Shift+Enter: soft line break (<br>) within list item or paragraph
   * - Tab / Shift+Tab: indent / outdent list item or insert 4-space tab without losing focus
   * - Backspace at start of list item: unlists item back to regular text
   * - Ctrl+B, Ctrl+I, Ctrl+U: standard bold/italic/underline
   * - Zero interference with Vietnamese IME (EVKey/Unikey/typing composition)
   */
  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // 1. Never intercept Vietnamese IME composition (EVKey, Unikey, etc.)
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }

    // 2. Tab & Shift+Tab handling (Word-like indentation)
    if (e.key === 'Tab') {
      e.preventDefault();
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;

      const range = sel.getRangeAt(0);
      const liNode = (range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as HTMLElement)
        : range.commonAncestorContainer.parentElement)?.closest('li');

      if (liNode) {
        // Inside a list: Tab indents, Shift+Tab outdents
        if (e.shiftKey) {
          document.execCommand('outdent', false);
        } else {
          document.execCommand('indent', false);
        }
      } else {
        // Outside a list: insert 4 spaces or tab indentation without blurring the editor
        if (e.shiftKey) {
          document.execCommand('outdent', false);
        } else {
          document.execCommand('insertText', false, '    ');
        }
      }

      if (editorRef.current) {
        handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
      }
      return;
    }

    // 3. Enter key handling — Word-like behavior
    if (e.key === 'Enter') {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const liNode = (range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement)?.closest('li');

        if (liNode) {
          // 3a. Shift+Enter inside a list → soft line break (<br>) within same bullet
          if (e.shiftKey) {
            e.preventDefault();
            document.execCommand('insertLineBreak', false);
            if (editorRef.current) {
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
            }
            return;
          }

          // 3b. Enter on EMPTY list item → exit list (become normal paragraph)
          const textContent = liNode.textContent || '';
          const isEmpty = textContent.trim().length === 0 && !liNode.querySelector('img, .apple-file-attachment');
          if (isEmpty) {
            e.preventDefault();
            document.execCommand('outdent', false);
            if (editorRef.current) {
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
            }
            return;
          }

          // 3c. Enter on NON-EMPTY list item → let browser handle it naturally.
          // The browser contentEditable already creates the next <li> (with bullet or incremented number).
          // We only need to sync state after the browser finishes.
          // Do NOT preventDefault here — allow the default browser behavior.
          // Sync after a microtask so the DOM is updated.
          requestAnimationFrame(() => {
            if (editorRef.current) {
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
            }
          });
          return;
        }
      }
    }

    // 4. Backspace at start of list item (Word-like bullet removal)
    if (e.key === 'Backspace' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const sel = window.getSelection();
      if (sel && sel.isCollapsed && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const liNode = (range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement)?.closest('li');

        if (liNode) {
          const preRange = range.cloneRange();
          preRange.selectNodeContents(liNode);
          preRange.setEnd(range.startContainer, range.startOffset);
          if (preRange.toString().length === 0 && !preRange.cloneContents().querySelector('img, .apple-file-attachment')) {
            e.preventDefault();
            document.execCommand('outdent', false);
            if (editorRef.current) {
              handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
            }
            return;
          }
        }
      }
    }

    // 5. Standard Shortcuts: Ctrl+B, Ctrl+I, Ctrl+U
    const isMod = e.ctrlKey || e.metaKey;
    if (isMod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        document.execCommand('bold', false);
        if (editorRef.current) {
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
        }
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        document.execCommand('italic', false);
        if (editorRef.current) {
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
        }
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        document.execCommand('underline', false);
        if (editorRef.current) {
          handleEditorInput({ currentTarget: editorRef.current, nativeEvent: e.nativeEvent } as any);
        }
        return;
      }
    }
  };

  const handleEditorMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isInteractive = target.closest(
      '.apple-file-delete-btn, .apple-img-delete-btn, .apple-img-zoom-btn, .apple-file-preview-btn, .apple-img-download-btn, .apple-file-download-btn'
    );
    if (isInteractive) {
      // Ngăn browser contenteditable selection can thiệp làm mất sự kiện click
      e.stopPropagation();
    }
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;

    // 1. Nhấp vào nút Xóa tệp đính kèm (✕)
    const fileDeleteBtn = target.closest('.apple-file-delete-btn');
    if (fileDeleteBtn) {
      e.preventDefault();
      e.stopPropagation();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const badge = fileDeleteBtn.closest('.apple-file-attachment') as HTMLElement | null;
      if (badge) {
        const fileId = badge.getAttribute('data-file-id');
        if (fileId) {
          attachmentService.deleteAttachment(fileId).catch(console.error);
        }
        const fileName = badge.getAttribute('data-file-name') || 'tệp đính kèm';
        const parentP = badge.parentElement;
        badge.remove();
        if (parentP && parentP.tagName.toLowerCase() === 'p' && parentP.children.length === 0 && !parentP.textContent?.trim()) {
          parentP.remove();
        }
        const updated = editorRef.current?.innerHTML || '';
        setLocalContent(updated);
        localContentRef.current = updated;
        if (activeNoteIdRef.current) {
          updateNote(activeNoteIdRef.current, { content: updated });
        }
        playPopSound();
        toast.success(`Đã xóa tệp "${fileName}" khỏi ghi chú!`, { id: 'file-del-badge' });
      }
      return;
    }

    // 1b. Nhấp vào nút Tải xuống tệp đính kèm
    const fileDownloadBtn = target.closest('.apple-file-download-btn');
    if (fileDownloadBtn) {
      const badge = fileDownloadBtn.closest('.apple-file-attachment') as HTMLElement | null;
      if (badge) {
        const fileId = badge.getAttribute('data-file-id');
        const fileName = badge.getAttribute('data-file-name') || 'tep_tin';
        if (fileId) {
          e.preventDefault();
          e.stopPropagation();
          attachmentService.downloadAttachment(fileId, fileName);
          return;
        }
      }
    }

    // 2. Nhấp vào nút Xóa nhanh hình ảnh trực tiếp (✕) - 1 CLICK XÓA NGAY KHÔNG CẦN PHÓNG TO
    const imgDeleteBtn = target.closest('.apple-img-delete-btn');
    if (imgDeleteBtn) {
      e.preventDefault();
      e.stopPropagation();
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const wrapper = imgDeleteBtn.closest('.apple-img-wrapper') || imgDeleteBtn.parentElement;
      const imgEl = wrapper?.querySelector('img');
      const imgSrc = imgEl?.getAttribute('src') || '';
      const imgAlt = imgEl?.getAttribute('alt') || 'hình ảnh';

      if (wrapper) {
        const parentP = wrapper.parentElement;
        wrapper.remove();
        if (parentP && parentP.tagName.toLowerCase() === 'p' && parentP.children.length === 0 && !parentP.textContent?.trim()) {
          parentP.remove();
        }
      }
      const updatedHtml = editorRef.current?.innerHTML || '';
      setLocalContent(updatedHtml);
      localContentRef.current = updatedHtml;

      // Đồng thời gỡ khỏi danh sách activeNote.images
      let updatedImages = activeNote?.images || [];
      if (imgSrc) {
        updatedImages = updatedImages.filter((img) => img.url !== imgSrc);
      }
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { content: updatedHtml, images: updatedImages });
      }
      playPopSound();
      toast.success(`Đã xóa ${imgAlt} khỏi ghi chú!`, { id: 'img-del-inline' });
      return;
    }

    // 3. Nhấp vào nút Phóng to ảnh (🔍) trên thanh tác vụ ảnh
    const imgZoomBtn = target.closest('.apple-img-zoom-btn');
    if (imgZoomBtn) {
      e.preventDefault();
      e.stopPropagation();
      const wrapper = imgZoomBtn.closest('.apple-img-wrapper') || imgZoomBtn.parentElement;
      const imgEl = wrapper?.querySelector('img');
      const src = imgEl?.getAttribute('src') || '';
      const alt = imgEl?.getAttribute('alt') || 'Ảnh chi tiết';
      if (src) {
        const matched = activeNote?.images?.find((img) => img.url === src);
        setLightboxImage({
          id: matched?.id || ('img_zoom_' + Date.now()),
          url: src,
          name: matched?.name || alt,
          size: matched?.size,
          createdAt: matched?.createdAt || new Date().toISOString(),
        });
        handleResetLightboxZoom();
        playPopSound();
      }
      return;
    }

    // 4. Nhấp vào nút Xem trước (Preview) hoặc click vào thẻ tệp đính kèm
    const previewBtn = target.closest('.apple-file-preview-btn');
    const badge = target.closest('.apple-file-attachment') as HTMLElement | null;
    if (previewBtn || (badge && !target.closest('.apple-file-delete-btn') && !target.closest('.apple-file-download-btn') && !target.closest('a'))) {
      const targetBadge = badge || (previewBtn?.closest('.apple-file-attachment') as HTMLElement | null);
      if (targetBadge) {
        e.preventDefault();
        e.stopPropagation();
        const fileId = targetBadge.getAttribute('data-file-id');
        const url = targetBadge.getAttribute('data-file-url') || targetBadge.querySelector('a')?.getAttribute('href') || '';
        const name = targetBadge.getAttribute('data-file-name') || targetBadge.querySelector('a')?.getAttribute('download') || 'Tệp đính kèm';
        const ext = targetBadge.getAttribute('data-file-ext') || name.split('.').pop()?.toLowerCase() || '';
        const size = targetBadge.getAttribute('data-file-size') || '';

        if (fileId) {
          attachmentService.getAttachment(fileId).then((att) => {
            if (att) {
              setFilePreviewModal({ fileId, url: att.url, name, ext, size: att.sizeStr || size });
              playPopSound();
            } else {
              toast.error('Không tìm thấy tệp đính kèm trong bộ nhớ');
            }
          });
          return;
        }

        if (url) {
          setFilePreviewModal({ url, name, ext, size });
          playPopSound();
        }
      }
      return;
    }

    // 5. Nhấp vào ảnh để phóng to Lightbox (loại trừ khi bấm trúng các nút tác vụ xóa/phóng to/tải về)
    const imgEl = target.closest('img');
    if (
      imgEl &&
      editorRef.current?.contains(imgEl) &&
      !target.closest('.apple-img-delete-btn') &&
      !target.closest('.apple-img-zoom-btn') &&
      !target.closest('.apple-img-download-btn')
    ) {
      e.preventDefault();
      e.stopPropagation();
      const src = imgEl.getAttribute('src') || '';
      const alt = imgEl.getAttribute('alt') || 'Ảnh chi tiết';
      if (src) {
        const matched = activeNote?.images?.find((img) => img.url === src);
        setLightboxImage({
          id: matched?.id || ('img_zoom_' + Date.now()),
          url: src,
          name: matched?.name || alt,
          size: matched?.size,
          createdAt: matched?.createdAt || new Date().toISOString(),
        });
        handleResetLightboxZoom();
        playPopSound();
      }
      return;
    }
  };

  // ──────── Parse Checklist Rows & match taskReminders ────────
  const checklistRows: ChecklistRow[] = useMemo(() => {
    const raw = localChecklist || '';
    const lines = raw.split('\n');
    const rows: ChecklistRow[] = [];
    const taskReminders = activeNote?.taskReminders || [];

    lines.forEach((line, idx) => {
      const match = line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
      if (match) {
        const taskText = match[2];
        const trimmed = taskText.trim();
        // Match primarily by trimmed task text, or by task id
        const reminder = taskReminders.find(
          (tr) => (tr.taskText.trim() === trimmed || tr.id === `task-${idx}`) && !tr.reminderCompleted
        );
        const taskId = reminder ? reminder.id : `task-${idx}`;

        rows.push({
          lineIndex: idx,
          taskId,
          completed: match[1].toLowerCase() === 'x',
          text: taskText,
          reminderAt: reminder?.reminderAt || null,
        });
      }
    });
    return rows;
  }, [localChecklist, activeNote?.taskReminders]);

  const checklistTasks = checklistRows.filter((row) => row.text.trim());
  const checklistTotal = checklistTasks.length;
  const checklistCompleted = checklistTasks.filter((row) => row.completed).length;
  const checklistPercent = checklistTotal > 0 ? Math.round((checklistCompleted / checklistTotal) * 100) : 0;

  // Toggle single checklist row directly in note
  const handleToggleChecklistRow = (lineIndex: number) => {
    playPopSound();
    const lines = localChecklist.split('\n');
    const targetLine = lines[lineIndex];
    if (!targetLine) return;

    const match = targetLine.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
    if (match && match[2].trim()) {
      const isCurrentlyChecked = match[1].toLowerCase() === 'x';
      const newCheck = isCurrentlyChecked ? ' ' : 'x';
      lines[lineIndex] = `- [${newCheck}] ${match[2]}`;
      const newContent = lines.join('\n');
      setLocalChecklist(newContent);
      localChecklistRef.current = newContent;
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { checklistContent: newContent } as any);
      }
    }
  };

  // Update text of single checklist row with synchronized reminder tracking & Math Notes
  const handleUpdateChecklistRowText = (lineIndex: number, newText: string) => {
    const lines = localChecklist.split('\n');
    const targetLine = lines[lineIndex];
    if (!targetLine) return;

    const match = targetLine.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
    if (match) {
      // Calculate inline math if user just typed '='
      const isTypingEqual = newText.endsWith('=') && newText.length > (match[2] || '').length;
      let finalText = newText;
      if (isTypingEqual) {
        const mathRes = tryCalculateInlineMath(newText, newText.length);
        if (mathRes) {
          finalText = mathRes.newText;
          setMathAnimatedRowIndex(lineIndex);
          setTimeout(() => setMathAnimatedRowIndex(null), 1200);
          playPopSound();
          toast.success(`🧮 ${mathRes.matchedExpr} = ${mathRes.resultStr}`, { id: 'math-notes-row', duration: 2500 });
        }
      }

      const oldTrimmed = match[2].trim();
      const nextTrimmed = finalText.trim();
      lines[lineIndex] = `- [${match[1]}] ${finalText}`;
      const newContent = lines.join('\n');
      setLocalChecklist(newContent);
      localChecklistRef.current = newContent;

      // Seamlessly keep active reminder bound to updated task text
      let updatedReminders = activeNote?.taskReminders || [];
      if (oldTrimmed && nextTrimmed && oldTrimmed !== nextTrimmed) {
        updatedReminders = updatedReminders.map((tr) => {
          if (tr.taskText.trim() === oldTrimmed) {
            return { ...tr, taskText: nextTrimmed };
          }
          return tr;
        });
      }

      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => {
        if (activeNoteIdRef.current) {
          updateNote(activeNoteIdRef.current, { checklistContent: newContent, taskReminders: updatedReminders } as any);
        }
      }, 300);
    }
  };

  // Delete single checklist row & cleanly purge only its associated reminder
  const handleDeleteChecklistRow = (lineIndex: number) => {
    const lines = localChecklist.split('\n');
    const targetLine = lines[lineIndex];
    let deletedText = '';
    if (targetLine) {
      const match = targetLine.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
      if (match) deletedText = match[2].trim();
    }
    lines.splice(lineIndex, 1);
    const newContent = lines.join('\n');
    setLocalChecklist(newContent);
    localChecklistRef.current = newContent;

    // Clean up task reminder for this deleted row by text and row id
    const currentReminders = activeNote?.taskReminders || [];
    const filteredReminders = deletedText
      ? currentReminders.filter((tr) => tr.taskText.trim() !== deletedText)
      : currentReminders;

    if (activeNoteIdRef.current) {
      updateNote(activeNoteIdRef.current, { checklistContent: newContent, taskReminders: filteredReminders } as any);
    }
  };

  // Insert a new checklist row below lineIndex or at end
  const handleInsertChecklistRowAfter = (lineIndex?: number) => {
    const lines = localChecklist.split('\n');
    const isEmptyChecklistLine = (line: string) => {
      const match = line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
      return Boolean(match && !match[2].trim());
    };
    let focusLineIndex: number;
    let contentChanged = false;

    if (lineIndex !== undefined && lineIndex >= 0) {
      if (isEmptyChecklistLine(lines[lineIndex] || '')) {
        focusLineIndex = lineIndex;
      } else {
        const existingEmptyIndex = lines.findIndex(
          (line, index) => index > lineIndex && isEmptyChecklistLine(line)
        );
        if (existingEmptyIndex >= 0) {
          focusLineIndex = existingEmptyIndex;
        } else {
          focusLineIndex = lineIndex + 1;
          lines.splice(focusLineIndex, 0, '- [ ] ');
          contentChanged = true;
        }
      }
    } else {
      const existingEmptyIndex = lines.map(isEmptyChecklistLine).lastIndexOf(true);
      if (existingEmptyIndex >= 0) {
        focusLineIndex = existingEmptyIndex;
      } else {
        if (lines.length === 1 && lines[0].trim() === '') {
          lines[0] = '- [ ] ';
          focusLineIndex = 0;
        } else {
          focusLineIndex = lines.length;
          lines.push('- [ ] ');
        }
        contentChanged = true;
      }
    }

    if (contentChanged) {
      const newContent = lines.join('\n');
      setLocalChecklist(newContent);
      localChecklistRef.current = newContent;
      if (activeNoteIdRef.current) {
        updateNote(activeNoteIdRef.current, { checklistContent: newContent } as any);
      }
    }

    // Reuse an existing empty row so Enter and the add button never create duplicate blanks.
    setTimeout(() => {
      const inputs = document.querySelectorAll<HTMLInputElement>('.checklist-item-input');
      const targetInputIndex = lines
        .slice(0, focusLineIndex)
        .filter((line) => /^(?:-\s*)?\[([ xX])\]/.test(line)).length;
      inputs[targetInputIndex]?.focus();
    }, 50);
  };

  // Complete / Uncomplete all checklist rows
  const handleToggleAllChecklist = (completed: boolean) => {
    const char = completed ? 'x' : ' ';
    const lines = localChecklist.split('\n');
    const updated = lines.map((line) => {
      const match = line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/);
      if (match && match[2].trim()) {
        return line.replace(/^(?:-\s*)?\[([ xX])\]/, `- [${char}]`);
      }
      return line;
    });
    const newContent = updated.join('\n');
    setLocalChecklist(newContent);
    localChecklistRef.current = newContent;
    if (activeNoteIdRef.current) {
      updateNote(activeNoteIdRef.current, { checklistContent: newContent } as any);
    }
    toast.success(completed ? 'Đã hoàn tất tất cả việc!' : 'Đã bỏ chọn tất cả!', { id: 'check-all' });
  };

  // 1-Click copy whole note
  const handleCopyNote = async () => {
    if (!activeNote) return;
    const title = localTitle.trim() || activeNote?.title || 'Ghi chú';
    const plain = extractPlainText(localContent);
    let text = `${title}\n\n${plain}`.trim();
    if (activeNote.images && activeNote.images.length > 0) {
      text += `\n\n[Đính kèm ${activeNote.images.length} hình ảnh]`;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Đã sao chép nội dung ghi chú!', { id: 'note-copied' });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Trình duyệt từ chối quyền sao chép nội dung.', { id: 'note-copied' });
    }
  };

  // Pro Zalo Message Copy (supports 'work' standard & 'compact' styles, with To-do progress & reminder times)
  const handleCopyZaloMessage = async (style: ZaloMessageStyle = 'work') => {
    if (!activeNote) return;
    setShowZaloMenu(false);
    const title = localTitle.trim() || activeNote.title || (editorMode === 'checklist' ? 'Danh sách công việc' : 'Ghi chú');
    const rawContent = editorMode === 'checklist' ? localChecklist : localContent;
    const cleanText = formatNoteForZaloMessage(title, rawContent, editorMode === 'checklist', {
      style,
      taskReminders: activeNote.taskReminders,
    });
    if (!cleanText.trim()) {
      toast.error('Ghi chú chưa có nội dung để sao chép.');
      return;
    }
    try {
      await navigator.clipboard.writeText(cleanText);
      setCopiedZalo(true);
      toast.success(
        style === 'work'
          ? 'Đã chép tin nhắn chuẩn Zalo công việc!'
          : 'Đã chép bản tin nhắn gọn nhanh!',
        { id: 'note-copied-zalo' }
      );
      setTimeout(() => setCopiedZalo(false), 2000);
    } catch {
      toast.error('Trình duyệt từ chối quyền sao chép nội dung.', { id: 'note-copied-zalo' });
    }
  };

  // Render cohesive Apple HIG SF Symbol squircle for template row
  const renderTemplateIcon = (icon: QuickNoteTemplateIcon, _color: QuickNoteTemplate['color']) => {
    const IconEl =
      icon === 'calendar' ? (
        <SFCalendar size={14} />
      ) : icon === 'transfer' ? (
        <SFArrowLeftArrowRight size={14} />
      ) : icon === 'cart' ? (
        <SFCart size={14} />
      ) : icon === 'tag' ? (
        <SFTag size={14} />
      ) : icon === 'sparkles' ? (
        <SFSparkles size={14} />
      ) : icon === 'meeting' ? (
        <SFPerson2 size={14} />
      ) : icon === 'sunrise' ? (
        <SFSunrise size={14} />
      ) : icon === 'checklist' ? (
        <SFCheckmarkSquare size={14} />
      ) : icon === 'flag' ? (
        <SFFlag size={14} />
      ) : (
        <SFDocument size={14} />
      );
    return (
      <span className="w-[30px] h-[30px] rounded-[9px] flex items-center justify-center shrink-0 bg-black/[0.045] dark:bg-white/[0.08] text-[#0071e3] dark:text-[#4da6ff] group-hover/tpl:bg-[#0071e3]/14 dark:group-hover/tpl:bg-[#2997ff]/22 transition-colors">
        {IconEl}
      </span>
    );
  };

  // Data-safe template application:
  // - NEVER mutates activeNote.noteType or deletes taskReminders
  // - In 'smart' mode: fills in place ONLY if current same-type page is empty & has no reminders;
  //   otherwise creates a brand-new Note/To-do so existing content & reminders are 100% preserved.
  // - In 'append' mode: safely appends template blocks to the bottom of the current same-type page.
  const handleApplyTemplate = async (
    template: QuickNoteTemplate,
    strategy: 'smart' | 'append' = 'smart'
  ) => {
    setShowTemplatesMenu(false);
    const tplType: 'note' | 'checklist' = template.noteType === 'checklist' ? 'checklist' : 'note';
    const activeType: 'note' | 'checklist' =
      activeNote?.noteType === 'checklist' || editorMode === 'checklist' ? 'checklist' : 'note';

    const hasReminders = Boolean(activeNote?.taskReminders && activeNote.taskReminders.length > 0);
    const hasExistingChecklist =
      localChecklist
        .split('\n')
        .map((l) => l.replace(/^(?:-\s*)?\[[ xX]?\]\s*/, '').trim())
        .filter(Boolean).length > 0;
    const hasExistingNoteText = extractPlainText(localContent).trim().length > 0;
    const hasExistingContent =
      activeType === 'checklist' ? hasExistingChecklist || hasReminders : hasExistingNoteText;

    // Append mode (only allowed when activeNote matches template type)
    if (strategy === 'append' && activeNote && activeType === tplType) {
      if (tplType === 'checklist') {
        const tplChecklist = (template.checklistContent || '').trim();
        const existing = localChecklist.trim();
        const nextChecklist = existing ? `${existing}\n${tplChecklist}` : tplChecklist;
        setLocalChecklist(nextChecklist);
        localChecklistRef.current = nextChecklist;
        updateNote(activeNote.id, { checklistContent: nextChecklist });
        toast.success(`Đã nối thêm mẫu "${template.name}" vào cuối danh sách`, { id: 'note-template' });
        return;
      }

      const safeTemplateHtml = sanitizeNoteHTML(template.contentHtml);
      const nextHtml = hasExistingNoteText
        ? `${localContent}<p><br></p>${safeTemplateHtml}`
        : safeTemplateHtml;
      setLocalContent(nextHtml);
      localContentRef.current = nextHtml;
      if (editorRef.current) {
        editorRef.current.innerHTML = nextHtml;
      }
      updateNote(activeNote.id, { content: nextHtml });
      toast.success(`Đã nối thêm mẫu "${template.name}" vào cuối ghi chú`, { id: 'note-template' });
      return;
    }

    // Smart mode: if no activeNote, or type mismatch, or activeNote already has content/reminders -> create a NEW page
    if (!activeNote || activeType !== tplType || hasExistingContent) {
      const initialPayload =
        tplType === 'checklist'
          ? template.checklistContent || '- [ ] '
          : sanitizeNoteHTML(template.contentHtml);
      const created = await createNote(tplType, initialPayload);
      setEditorMode(tplType === 'checklist' ? 'checklist' : 'text');
      setLocalTitle(template.title);
      localTitleRef.current = template.title;
      if (tplType === 'checklist') {
        setLocalChecklist(initialPayload);
        localChecklistRef.current = initialPayload;
        updateNote(created.id, {
          title: template.title,
          checklistContent: initialPayload,
        });
      } else {
        setLocalContent(initialPayload);
        localContentRef.current = initialPayload;
        if (editorRef.current) {
          editorRef.current.innerHTML = initialPayload;
        }
        updateNote(created.id, {
          title: template.title,
          content: initialPayload,
        });
      }
      toast.success(
        `Đã tạo ${tplType === 'checklist' ? 'To-do' : 'ghi chú'} mới từ mẫu "${template.name}" (dữ liệu cũ vẫn nguyên vẹn)`,
        { id: 'note-template' }
      );
      return;
    }

    // Active page is same type & completely empty (no content, no reminders): fill cleanly in place
    const currentTitle = localTitle.trim();
    const shouldReplaceTitle =
      !currentTitle ||
      currentTitle === 'Ghi chú mới' ||
      currentTitle === 'Danh sách việc mới';
    const nextTitle = shouldReplaceTitle ? template.title : localTitle;

    if (tplType === 'checklist') {
      const tplChecklist = template.checklistContent || '- [ ] ';
      setLocalTitle(nextTitle);
      localTitleRef.current = nextTitle;
      setLocalChecklist(tplChecklist);
      localChecklistRef.current = tplChecklist;
      updateNote(activeNote.id, {
        title: nextTitle,
        checklistContent: tplChecklist,
      });
      toast.success(`Đã áp dụng mẫu "${template.name}"`, { id: 'note-template' });
      return;
    }

    const safeTemplateHtml = sanitizeNoteHTML(template.contentHtml);
    setLocalTitle(nextTitle);
    localTitleRef.current = nextTitle;
    setLocalContent(safeTemplateHtml);
    localContentRef.current = safeTemplateHtml;
    if (editorRef.current) {
      editorRef.current.innerHTML = safeTemplateHtml;
    }
    updateNote(activeNote.id, {
      title: nextTitle,
      content: safeTemplateHtml,
    });
    toast.success(`Đã áp dụng mẫu "${template.name}"`, { id: 'note-template' });
  };

  // Custom Template CRUD handlers
  const handleOpenSaveCurrentAsTemplate = () => {
    setShowTemplatesMenu(false);
    const currentType: 'note' | 'checklist' = editorMode === 'checklist' ? 'checklist' : 'note';
    const currentTitle = localTitle.trim() || (currentType === 'checklist' ? 'Mẫu To-do của tôi' : 'Mẫu ghi chú của tôi');
    const bodyText =
      currentType === 'checklist'
        ? localChecklist
            .split('\n')
            .map((l) => l.replace(/^(?:-\s*)?\[[ xX]?\]\s*/, '').trim())
            .filter(Boolean)
            .join('\n')
        : extractPlainText(localContent).trim();
    setTemplateDraft({
      name: currentTitle,
      subtitle: currentType === 'checklist' ? 'Mẫu danh sách việc tự tạo' : 'Mẫu ghi chú tự tạo',
      noteType: currentType,
      title: currentTitle,
      bodyText,
    });
    setShowCustomTemplateModal(true);
  };

  const handleOpenNewCustomTemplate = () => {
    setShowTemplatesMenu(false);
    const currentType: 'note' | 'checklist' = editorMode === 'checklist' ? 'checklist' : 'note';
    setTemplateDraft({
      name: '',
      subtitle: '',
      noteType: currentType,
      title: '',
      bodyText: '',
    });
    setShowCustomTemplateModal(true);
  };

  const handleSaveTemplateDraft = () => {
    const cleanName = templateDraft.name.trim();
    const cleanBody = templateDraft.bodyText.trim();
    if (!cleanName) {
      toast.error('Vui lòng nhập tên mẫu.');
      return;
    }
    if (!cleanBody) {
      toast.error('Vui lòng nhập nội dung mẫu.');
      return;
    }
    const cleanTitle = templateDraft.title.trim() || cleanName;
    const cleanSubtitle =
      templateDraft.subtitle.trim() ||
      (templateDraft.noteType === 'checklist' ? 'Mẫu To-do tùy chỉnh' : 'Mẫu ghi chú tùy chỉnh');

    const checklistContent =
      templateDraft.noteType === 'checklist'
        ? cleanBody
            .split('\n')
            .map((l) => l.replace(/^(?:-\s*)?\[[ xX]?\]\s*/, '').trim())
            .filter(Boolean)
            .map((l) => `- [ ] ${l}`)
            .join('\n')
        : undefined;

    const contentHtml =
      templateDraft.noteType === 'note'
        ? sanitizeNoteHTML(cleanBody.split('\n').map((line) => line.trim() ? `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>` : '<p><br></p>').join(''))
        : '';

    const updated = saveCustomNoteTemplate({
      id: templateDraft.id,
      name: cleanName,
      subtitle: cleanSubtitle,
      icon: templateDraft.noteType === 'checklist' ? 'checklist' : 'custom',
      color: templateDraft.noteType === 'checklist' ? 'emerald' : 'blue',
      noteType: templateDraft.noteType,
      title: cleanTitle,
      contentHtml,
      checklistContent,
    });
    setCustomTemplates(updated);
    setShowCustomTemplateModal(false);
    toast.success(`Đã lưu mẫu "${cleanName}"!`, { id: 'custom-template-saved' });
  };

  const handleDeleteCustomTemplate = (tpl: QuickNoteTemplate, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = deleteCustomNoteTemplate(tpl.id);
    setCustomTemplates(updated);
    toast.success(`Đã xóa mẫu "${tpl.name}"`, { id: 'custom-template-deleted' });
  };

  // Insert OCR extracted text into active Note or To-do
  const handleInsertOcrIntoActiveNote = () => {
    if (!activeNote) return;
    const textToInsert = (ocrDraftText || liveTextStatus.fullText || '').trim();
    if (!textToInsert) {
      toast.error('Chưa có nội dung chữ để chèn.');
      return;
    }
    if (editorMode === 'checklist' || activeNote.noteType === 'checklist') {
      const newLines = textToInsert
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `- [ ] ${l}`)
        .join('\n');
      const existing = localChecklist.trim();
      const nextChecklist = existing ? `${existing}\n${newLines}` : newLines;
      setLocalChecklist(nextChecklist);
      localChecklistRef.current = nextChecklist;
      updateNote(activeNote.id, { checklistContent: nextChecklist });
      toast.success('Đã chèn nội dung vào danh sách To-do!', { id: 'ocr-insert-note' });
    } else {
      const blocksHtml = sanitizeNoteHTML(textToInsert.split('\n').map((line) => line.trim() ? `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>` : '<p><br></p>').join(''));
      const hasExisting = extractPlainText(localContent).trim().length > 0;
      const nextHtml = hasExisting ? `${localContent}<p><br></p>${blocksHtml}` : blocksHtml;
      setLocalContent(nextHtml);
      localContentRef.current = nextHtml;
      if (editorRef.current) {
        editorRef.current.innerHTML = nextHtml;
      }
      updateNote(activeNote.id, { content: nextHtml });
      toast.success('Đã chèn nội dung trích xuất vào ghi chú!', { id: 'ocr-insert-note' });
    }
    setShowOcrPanel(false);
    setLightboxImage(null);
    handleResetLightboxZoom();
  };

  // ──────── Individual Task Reminder Handlers ────────
  const handleSaveIndividualTaskReminder = async (
    _lineIndex: number,
    taskId: string,
    taskText: string,
    datetimeStr: string | null,
    optEmail?: string,
    optNotifyEmail?: boolean
  ) => {
    if (!activeNote) return;

    if (reminderDesktop) {
      await reminderService.requestNotificationPermission();
    }

    const currentReminders = [...(activeNote.taskReminders || [])];
    const filtered = currentReminders.filter((tr) => tr.id !== taskId && tr.taskText !== taskText);

    if (datetimeStr) {
      const iso = new Date(datetimeStr).toISOString();
      filtered.push({
        id: taskId,
        taskText: taskText.trim() || 'Việc cần làm',
        reminderAt: iso,
        reminderCompleted: false,
      });

      toast.success(
        `⏰ Đã đặt giờ nhắc: "${(taskText.trim() || 'Mục này').slice(0, 24)}" lúc ${new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
        { id: 'task-reminder' }
      );
    } else {
      toast.success('Đã hủy lịch nhắc việc này', { id: 'task-reminder-cancel' });
    }

    const updates: Partial<QuickNoteItem> = { taskReminders: filtered };
    if (optNotifyEmail !== undefined) updates.reminderNotifyEmail = optNotifyEmail;
    if (optEmail !== undefined) {
      updates.reminderEmail = optEmail.trim() || null;
      if (optEmail.trim()) reminderService.setPreferredEmail(optEmail.trim());
    }

    updateActiveNote(updates);
  };

  // ──────── Main Note Reminder Handlers ────────
  const handleOpenReminderModal = () => {
    setShowFloatingAiMenu(false);
    setShowLockConfigModal(false);
    if (activeNote?.reminderAt) {
      try {
        setReminderDate(toDatetimeLocal(new Date(activeNote.reminderAt)));
      } catch (_) {
        setReminderDate(toDatetimeLocal(new Date(Date.now() + 30 * 60 * 1000)));
      }
    } else {
      setReminderDate(toDatetimeLocal(new Date(Date.now() + 30 * 60 * 1000)));
    }
    setReminderDesktop(activeNote?.reminderNotifyDesktop ?? true);
    setReminderNotifyEmail(activeNote?.reminderNotifyEmail ?? true);
    const existingEmail = activeNote?.reminderEmail || reminderService.getPreferredEmail() || '';
    setReminderEmail(existingEmail);
    reminderService.getSmtpStatus().then((st) => {
      setSmtpStatus(st);
      if (st.fullUser && !existingEmail) {
        setReminderEmail(st.fullUser);
      }
    }).catch(() => {});
    setShowReminderModal(true);
  };

  const handleSendTestEmail = async () => {
    const dest = reminderEmail.trim() || reminderService.getPreferredEmail();
    if (!dest || !dest.includes('@')) {
      toast.error('Vui lòng nhập địa chỉ email nhận hợp lệ!');
      return;
    }
    setIsSendingTestEmail(true);
    toast.loading('Đang gửi thử email nhắc việc...', { id: 'test-email' });
    try {
      const res = await reminderService.sendAutomatedEmail({
        to: dest,
        subject: `[Farmers Market] Thử nghiệm nhắc việc: ${localTitle.trim() || activeNote?.title || 'Ghi chú công việc'}`,
        content: `Xin chào,\n\nĐây là email kiểm tra tính năng nhắc nhở tự động từ Trợ Lý Thu Mua Farmers Market.\n\nThời gian gửi: ${new Date().toLocaleString('vi-VN')}`,
        noteTitle: localTitle.trim() || activeNote?.title || 'Ghi chú công việc',
        taskText: 'Kiểm tra nhận thông báo công việc qua email thành công',
      });
      toast.dismiss('test-email');
      if (res.success) {
        toast.success(`🎉 Đã gửi thành công email thử nghiệm tới ${dest}!`);
        reminderService.setPreferredEmail(dest);
      } else {
        toast.error(res.message || 'Không thể gửi email. Kiểm tra lại cấu hình SMTP.', { duration: 6000 });
        if (res.configured === false) {
          setShowSmtpConfig(true);
        }
      }
    } catch (err: any) {
      toast.dismiss('test-email');
      toast.error(err.message || 'Lỗi khi gửi email', { duration: 5000 });
    } finally {
      setIsSendingTestEmail(false);
    }
  };

  const handleSaveSmtpConfig = async () => {
    if (!smtpEmailInput.trim() || !smtpPassInput.trim()) {
      toast.error('Vui lòng nhập email gửi và mật khẩu ứng dụng Gmail (App Password)');
      return;
    }
    setIsConfiguringSmtp(true);
    toast.loading('Đang kiểm tra kết nối với máy chủ gửi thư...', { id: 'smtp-cfg' });
    try {
      const res = await reminderService.configureSmtp({
        user: smtpEmailInput.trim(),
        pass: smtpPassInput.trim(),
        senderName: 'Trợ Lý Thu Mua Farmers Market',
      });
      toast.dismiss('smtp-cfg');
      if (res.success) {
        toast.success('✅ Đã kết nối máy chủ gửi email thành công!');
        setSmtpStatus({
          configured: true,
          smtpUser: smtpEmailInput.trim(),
          senderName: 'Trợ Lý Thu Mua Farmers Market',
        });
        setShowSmtpConfig(false);
      } else {
        toast.error(res.message || 'Lỗi kết nối máy chủ SMTP', { duration: 6000 });
      }
    } catch (err: any) {
      toast.dismiss('smtp-cfg');
      toast.error(err.message || 'Không thể kết nối máy chủ SMTP', { duration: 5000 });
    } finally {
      setIsConfiguringSmtp(false);
    }
  };

  const handleApplyPreset = (minutesAhead: number) => {
    const target = new Date(Date.now() + minutesAhead * 60 * 1000);
    setReminderDate(toDatetimeLocal(target));
  };

  const handleApplyPresetTime = (hours: number, minutes: number, tomorrow = false) => {
    const target = new Date();
    if (tomorrow) target.setDate(target.getDate() + 1);
    target.setHours(hours, minutes, 0, 0);
    if (!tomorrow && target.getTime() <= Date.now()) {
      target.setDate(target.getDate() + 1);
    }
    setReminderDate(toDatetimeLocal(target));
  };

  const handleApplyNextMonday = () => {
    const target = new Date();
    const day = target.getDay();
    const diff = target.getDate() + ((7 - day + 1) % 7 || 7);
    target.setDate(diff);
    target.setHours(8, 30, 0, 0);
    setReminderDate(toDatetimeLocal(target));
  };

  const handleSaveReminder = async () => {
    if (!activeNote) return;

    if (!reminderDate) {
      toast.error('Vui lòng chọn thời gian nhắc nhở');
      return;
    }
    const cleanEmail = reminderEmail.trim() || reminderService.getPreferredEmail();
    if (reminderNotifyEmail && (!cleanEmail || !cleanEmail.includes('@'))) {
      toast.error('Vui lòng nhập địa chỉ email người nhận hợp lệ!');
      return;
    }
    const reminderIso = new Date(reminderDate).toISOString();

    if (reminderDesktop) {
      const granted = await reminderService.requestNotificationPermission();
      if (!granted) {
        toast('Hãy cấp quyền thông báo trên trình duyệt để nhận chuông nhắc', { icon: '🔔' });
      }
    }

    if (reminderNotifyEmail && cleanEmail) {
      reminderService.setPreferredEmail(cleanEmail);
    }

    updateActiveNote({
      reminderAt: reminderIso,
      reminderNotifyDesktop: reminderDesktop,
      reminderNotifyEmail: reminderNotifyEmail,
      reminderEmail: cleanEmail || null,
      reminderCompleted: false,
    });

    setShowReminderModal(false);
    toast.success(
      `⏰ Đã đặt lịch nhắc: ${new Date(reminderIso).toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
      })}${reminderNotifyEmail && reminderEmail.trim() ? ` (Kèm email gửi tới ${reminderEmail.trim()})` : ''}`,
      { id: 'reminder-saved' }
    );
  };

  const handleRemoveNoteReminder = () => {
    if (!activeNote) return;
    updateActiveNote({
      reminderAt: null,
      reminderCompleted: false,
    });
    setShowReminderModal(false);
    toast.success('Đã hủy lịch nhắc nhở toàn bộ ghi chú', { id: 'reminder-removed' });
  };

  // Only render if opened and not currently minimized (unless minimizing/closing animation is running)
  if (!isOpen || (isMinimized && !isWindowMinimizing && !isWindowClosing)) return null;

  const currentW = isCompactWindow
    ? compactSize.width
    : windowSize.width;
  const currentH = isCompactWindow
    ? compactSize.height
    : Math.max(windowSize.height, 580);

  const rightPx = isCompactWindow && compactPos
    ? Math.max(0, window.innerWidth - compactPos.x - currentW)
    : 0;
  const bottomPx = isCompactWindow && compactPos
    ? Math.max(0, window.innerHeight - compactPos.y - currentH)
    : 0;

  return createPortal(
    <>
      {/* Mobile Dimmed Backdrop Overlay */}
      {isMobileScreen && (
        <div
          className={cn(
            "fixed inset-0 bg-black/40 backdrop-blur-sm z-[9989] will-change-[opacity] [transform:translateZ(0)]",
            (isWindowClosing || isWindowMinimizing) ? "liquid-backdrop-exit" : "liquid-backdrop-enter"
          )}
          onClick={handleCloseNote}
          aria-hidden="true"
        />
      )}
      {/* ─────────────────── Apple Liquid Glass Floating Window (Single Unified Window) ─────────────────── */}
      <div
        ref={windowRef}
        role="region"
        aria-label="Cửa sổ ghi chú nhanh"
        style={
          isMobileScreen
            ? {
                inset: 0,
                width: '100vw',
                height: '100dvh',
                transformOrigin: 'bottom center',
              }
            : {
                right: `${rightPx}px`,
                bottom: `${bottomPx}px`,
                width: `${currentW}px`,
                height: `${currentH}px`,
                transformOrigin: isCompactWindow ? 'center' : 'bottom right',
              }
        }
        className={cn(
          "fixed z-[9990] bg-white/95 dark:bg-[#181822]/95 backdrop-blur-xl flex flex-col overflow-hidden font-sans select-none [transform:translateZ(0)]",
          isMobileScreen
            ? "rounded-none border-0 max-w-none max-h-[100dvh] shadow-none pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]"
            : cn(
                "max-w-[calc(100vw-32px)] max-h-[calc(100vh-32px)]",
                isCompactWindow
                  ? "rounded-[26px] border border-black/[0.08] dark:border-white/[0.15]"
                  : "rounded-tl-[26px] rounded-tr-none rounded-br-none rounded-bl-none border-t border-l border-r-0 border-b-0 border-black/[0.08] dark:border-white/[0.14]",
                (isDraggingCompact || isResizing)
                  ? "shadow-[0_18px_48px_-10px_rgba(0,0,0,0.14),0_4px_14px_-2px_rgba(0,0,0,0.06)] dark:shadow-[0_22px_56px_-10px_rgba(0,0,0,0.62)] transition-none select-none pointer-events-auto"
                  : isCompactWindow
                    ? "shadow-[0_12px_36px_-8px_rgba(0,0,0,0.09),0_2px_10px_-2px_rgba(0,0,0,0.04),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_16px_44px_-8px_rgba(0,0,0,0.52),0_4px_12px_-2px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.12)] transition-[right,bottom,width,height,border-radius,box-shadow] duration-200 ease-spring"
                    : "shadow-[-4px_-4px_24px_rgba(0,0,0,0.05),-1px_-1px_6px_rgba(0,0,0,0.03),inset_1px_1px_0_rgba(255,255,255,0.9)] dark:shadow-[-6px_-6px_32px_rgba(0,0,0,0.36),-1px_-1px_10px_rgba(0,0,0,0.22),inset_1px_1px_0_rgba(255,255,255,0.12)] transition-[right,bottom,width,height,border-radius,box-shadow] duration-200 ease-spring"
              ),
          (isWindowClosing || isWindowMinimizing)
            ? (isMobileScreen ? "apple-bottom-sheet-exit pointer-events-none" : "liquid-droplet-exit pointer-events-none")
            : (isMobileScreen ? "apple-bottom-sheet-enter" : "liquid-droplet-enter")
        )}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!isDraggingFile) setIsDraggingFile(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setIsDraggingFile(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          setIsDraggingFile(false);
          if (!activeNote) return;

          if (editorMode === 'checklist') {
            toast('Chế độ To-do chỉ quản lý danh sách việc cần làm. Vui lòng chuyển sang Ghi chú để đính kèm tệp tin.', {
              icon: 'ℹ️',
              id: 'note-drop-checklist-hint',
            });
            return;
          }

          const files = Array.from(e.dataTransfer.files);
          if (files.length === 0) return;

          toast.loading('Đang xử lý tệp kéo thả...', { id: 'note-drop-process' });
          try {
            const newAttachments: NoteImageAttachment[] = [];
            let combinedHtml = '';

            for (const file of files) {
              if (file.type.startsWith('image/')) {
                const { dataUrl, size } = await compressImageFile(file);
                const newAttachment: NoteImageAttachment = {
                  id: 'img_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7),
                  url: dataUrl,
                  name: file.name || `Anh_${(activeNote.images?.length || 0) + newAttachments.length + 1}.jpg`,
                  size,
                  createdAt: new Date().toISOString(),
                };
                newAttachments.push(newAttachment);
                combinedHtml += generateInlineImageHtml(dataUrl, newAttachment.name || 'Hình ảnh');
              } else {
                const { id, sizeStr } = await attachmentService.saveAttachment(file, file.name);
                const ext = file.name.split('.').pop()?.toLowerCase() || '';
                combinedHtml += generateFileCardHtml(id, file.name, ext, sizeStr);
              }
            }

            if (combinedHtml) {
              const updatedHtml = insertHtmlIntoEditor(combinedHtml, { skipSave: true });
              const currentImages = activeNote.images || [];
              const nextImages = [...currentImages, ...newAttachments];
              await updateActiveNote({
                content: updatedHtml,
                images: nextImages,
              });
              playAppleChime();
              toast.success(`Đã thêm ${files.length} tệp trực tiếp vào ghi chú!`, { id: 'note-drop-process' });
            }
          } catch (err: any) {
            toast.error(err.message || 'Lỗi khi xử lý tệp', { id: 'note-drop-process' });
          }
        }}
      >
        {/* Mobile Sheet Drag Indicator Handle */}
        {isMobileScreen && (
          <div className="w-full flex items-center justify-center pt-2.5 pb-1 shrink-0 bg-transparent">
            <div className="w-10 h-1.5 rounded-full bg-black/20 dark:bg-white/20" />
          </div>
        )}

        {/* Invisible Resize Hitboxes (All 4 Edges: n, s, w, e & All 4 Corners: nw, ne, sw, se) - Desktop only */}
        {!isMobileScreen && (
          <>
            {/* 4 Edges */}
            <div
              onMouseDown={(e) => handleResizeStart(e, 'n')}
              className="absolute top-0 inset-x-6 h-2.5 cursor-ns-resize z-50 select-none bg-transparent touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 's')}
              className="absolute bottom-0 inset-x-6 h-2.5 cursor-ns-resize z-50 select-none bg-transparent touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'w')}
              className="absolute left-0 inset-y-6 w-2.5 cursor-ew-resize z-50 select-none bg-transparent touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'e')}
              className="absolute right-0 inset-y-6 w-2.5 cursor-ew-resize z-50 select-none bg-transparent touch-none"
            />

            {/* 4 Corners */}
            <div
              onMouseDown={(e) => handleResizeStart(e, 'nw')}
              className="absolute top-0 left-0 w-6 h-6 cursor-nwse-resize z-50 select-none bg-transparent rounded-tl-[28px] touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'ne')}
              className="absolute top-0 right-0 w-6 h-6 cursor-nesw-resize z-50 select-none bg-transparent rounded-tr-[28px] touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'sw')}
              className="absolute bottom-0 left-0 w-6 h-6 cursor-nesw-resize z-50 select-none bg-transparent rounded-bl-[28px] touch-none"
            />
            <div
              onMouseDown={(e) => handleResizeStart(e, 'se')}
              className="absolute bottom-0 right-0 w-6 h-6 cursor-nwse-resize z-50 select-none bg-transparent rounded-br-[28px] touch-none"
            />
          </>
        )}

        {/* Drag & Drop Visual Indicator Overlay */}
        {isDraggingFile && (
          <div className="absolute inset-0 z-50 bg-[#0071e3]/10 dark:bg-[#0071e3]/20 backdrop-blur-md border-2 border-dashed border-[#0071e3] rounded-[28px] flex flex-col items-center justify-center p-6 animate-in fade-in zoom-in-95 pointer-events-none">
            <div className="w-14 h-14 rounded-2xl bg-[#0071e3] text-white flex items-center justify-center shadow-lg shadow-[#0071e3]/30 mb-3 animate-bounce">
              <SFPhotoBadgePlus size={28} />
            </div>
            <p className="text-[16px] font-bold text-[#1d1d1f] dark:text-white">
              Thả hình ảnh vào đây
            </p>
            <p className="text-[12px] text-[#0071e3] dark:text-[#2997ff] mt-1 font-medium">
              Tự động nén và đính kèm vào ghi chú
            </p>
          </div>
        )}
        {/* Top Meniscus Specular Reflection (inset from rounded corner to prevent left-corner seam) */}
        <div className="absolute left-6 right-6 top-0 h-[1px] bg-gradient-to-r from-transparent via-white/80 dark:via-white/20 to-transparent pointer-events-none z-20" />

        {/* ───────── Collapsible Notes List Sidebar (Absolute Overlay — không thu nhỏ editor) ───────── */}
        {!isCompactWindow && (
          <>
            {/* Transparent Click-Outside Dismiss Layer — keeps Note editor 100% bright & clean (macOS Apple Notes HIG) */}
            <div
              onClick={() => setShowSidebar(false)}
              className={cn(
                "absolute inset-0 z-20 bg-transparent",
                showSidebar ? "pointer-events-auto" : "pointer-events-none"
              )}
            />
            <div
              aria-hidden={!showSidebar}
              style={{
                transitionDuration: showSidebar ? '260ms' : '200ms',
                transitionTimingFunction: showSidebar
                  ? 'cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'cubic-bezier(0.32, 0.72, 0, 1)',
              }}
              className={cn(
                "absolute top-0 left-0 bottom-0 w-full max-w-[288px] z-30 flex flex-col bg-[#fbfbfd]/96 dark:bg-[#1c1c20]/96 backdrop-blur-2xl shrink-0 border-r border-black/[0.08] dark:border-white/[0.10] shadow-[8px_0_28px_rgba(0,0,0,0.08)] dark:shadow-[10px_0_32px_rgba(0,0,0,0.45)] transition-[transform,opacity] will-change-[transform,opacity]",
                showSidebar ? "translate-x-0 opacity-100 pointer-events-auto" : "-translate-x-full opacity-0 pointer-events-none"
              )}
            >
              {/* Sidebar Header: Authentic macOS Apple Notes translucent header */}
              <div className="px-3.5 pt-3 pb-2.5 border-b border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h4 className="text-[14.5px] font-semibold tracking-[-0.015em] text-[#1d1d1f] dark:text-white truncate">
                      {editorMode === 'checklist' ? 'Việc cần làm' : 'Ghi chú'}
                    </h4>
                    <span className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[#86868b] dark:text-[#98989f] tabular-nums shrink-0">
                      {filteredNotes.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCreateNewNote(editorMode === 'checklist' ? 'checklist' : 'note')}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/10 dark:hover:bg-[#0A84FF]/15 transition-[transform,background-color] duration-150 ease-spring cursor-pointer active:scale-92"
                      title={editorMode === 'checklist' ? 'Tạo danh sách việc mới' : 'Tạo ghi chú mới'}
                      aria-label={editorMode === 'checklist' ? 'Tạo danh sách việc mới' : 'Tạo ghi chú mới'}
                    >
                      <SFSquareAndPencil size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowSidebar(false)}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6e6e73] dark:text-[#98989f] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/10 active:scale-92 transition-[transform,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer"
                      title="Đóng danh sách"
                      aria-label="Đóng danh sách"
                    >
                      <SFSidebarLeft size={15} />
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <SFMagnifyingglass size={13} className="text-[#86868b] dark:text-[#8e8e93] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder={editorMode === 'checklist' ? 'Tìm danh sách việc' : 'Tìm ghi chú'}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full h-8 pl-8 pr-7 rounded-[9px] text-[12.5px] bg-black/[0.045] dark:bg-white/[0.08] border border-transparent focus:bg-white dark:focus:bg-[#26262c] focus:border-[#0071e3]/50 dark:focus:border-[#2997ff]/50 focus:ring-2 focus:ring-[#0071e3]/15 focus:outline-none text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b] transition-[background-color,border-color,box-shadow] duration-150"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      aria-label="Xóa từ khóa tìm kiếm"
                      className="w-4 h-4 rounded-full bg-black/[0.12] dark:bg-white/[0.16] hover:bg-black/[0.18] dark:hover:bg-white/[0.24] text-[#555558] dark:text-[#d1d1d6] flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer transition-colors"
                    >
                      <SFXmark size={9} />
                    </button>
                  )}
                </div>
              </div>

            {/* Notes List — Authentic macOS Apple Notes borderless rows */}
            <div className="flex-1 overflow-y-auto overscroll-y-contain touch-pan-y px-2 py-2 space-y-0.5 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20" style={{ contain: 'layout' }}>
              {filteredNotes.length === 0 ? (
                <div className="py-10 px-4 text-center">
                  <p className="text-[13px] font-medium text-[#555558] dark:text-[#a1a1a6]">
                    {searchTerm.trim()
                      ? 'Không tìm thấy kết quả phù hợp'
                      : editorMode === 'checklist'
                      ? 'Chưa có danh sách việc nào'
                      : 'Chưa có ghi chú nào'}
                  </p>
                  {searchTerm.trim() && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="mt-2 px-3 py-1 rounded-full text-[12px] font-medium text-[#0071e3] dark:text-[#2997ff] bg-[#0071e3]/10 hover:bg-[#0071e3]/18 transition-colors cursor-pointer"
                    >
                      Xóa bộ lọc
                    </button>
                  )}
                </div>
              ) : filteredNotes.map((note) => {
                const isSelected = note.id === activeNote?.id;
                const isChecklistNote = note.noteType === 'checklist';
                const isLockedAndHidden = note.isLocked && !unlockedNoteIds.includes(note.id);
                const hasNoteReminder = Boolean(note.reminderAt && !note.reminderCompleted);
                const hasTaskReminder = Boolean((note.taskReminders || []).some((tr) => !tr.reminderCompleted));

                // Quick parse checklist stats for snippet & progress bar
                let checklistSnippet = '';
                let checklistTotalCount = 0;
                let checklistDoneCount = 0;
                let checklistPercentVal = 0;
                if (isChecklistNote) {
                  const plain = (note.checklistContent || note.content || '').replace(/<[^>]+>/g, '\n');
                  const lines = plain.split('\n');
                  const checklistTasks = lines
                    .map((line) => line.match(/^(?:-\s*)?\[([ xX])\][ \t]?(.*)$/))
                    .filter((match): match is RegExpMatchArray => Boolean(match && match[2].trim()));
                  checklistTotalCount = checklistTasks.length;
                  checklistDoneCount = checklistTasks.filter((match) => match[1].toLowerCase() === 'x').length;
                  checklistPercentVal = checklistTotalCount > 0 ? Math.round((checklistDoneCount / checklistTotalCount) * 100) : 0;
                  checklistSnippet = checklistTotalCount > 0
                    ? `${checklistDoneCount}/${checklistTotalCount} việc hoàn thành`
                    : '';
                }

                  return (
                    <div
                      key={note.id}
                      onClick={() => handleSelectNote(note.id)}
                      className={`group relative px-3 py-2.5 rounded-[10px] cursor-pointer transition-[background-color] duration-150 ${
                        isSelected
                          ? 'bg-[#0071e3]/[0.11] dark:bg-[#0A84FF]/[0.20]'
                          : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {/* Content */}
                      <div className="min-w-0">
                        {/* Title row with inline Pin & Hover Actions — zero floating boxes */}
                        <div className="flex items-center justify-between gap-2 mb-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            {note.isLocked && (
                              <span title={isLockedAndHidden ? 'Ghi chú đã khóa mật khẩu' : 'Ghi chú được bảo vệ'}>
                                <SFLock size={11.5} className="text-[#0071e3] dark:text-[#2997ff] shrink-0" />
                              </span>
                            )}
                            <h5 className={`text-[13px] font-semibold truncate leading-snug tracking-[-0.01em] ${
                              isSelected ? 'text-[#0066cc] dark:text-[#4da6ff]' : 'text-[#1d1d1f] dark:text-white'
                            }`}>
                              {note?.title || (isChecklistNote ? 'Danh sách việc mới' : 'Ghi chú mới')}
                            </h5>
                          </div>

                          {/* Inline right-aligned actions: Pin stays clean & inline, Trash reveals on hover */}
                          <div className="flex items-center gap-0.5 shrink-0">
                            {note.isLocked && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (unlockedNoteIds.includes(note.id)) {
                                    setUnlockedNoteIds((prev) => prev.filter((id) => id !== note.id));
                                    toast('Đã khóa lại ghi chú', { icon: '🔒', id: 'note-relocked' });
                                  } else {
                                    handleSelectNote(note.id);
                                    setTimeout(() => {
                                      const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
                                      input?.focus();
                                    }, 50);
                                  }
                                }}
                                className={`w-5 h-5 rounded-md flex items-center justify-center transition-[opacity,background-color,color] duration-150 cursor-pointer ${
                                  unlockedNoteIds.includes(note.id)
                                    ? 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/12'
                                    : 'text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/12'
                                }`}
                                title={unlockedNoteIds.includes(note.id) ? 'Đang mở khóa — Nhấp để khóa lại' : 'Đang khóa — Nhấp để nhập mã PIN mở khóa'}
                              >
                                {unlockedNoteIds.includes(note.id) ? <SFLockOpen size={11.5} /> : <SFLock size={11.5} />}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); togglePinNote(note.id); }}
                              aria-label={note.pinned ? 'Bỏ ghim ghi chú' : 'Ghim ghi chú lên đầu'}
                              className={`w-5 h-5 rounded-md flex items-center justify-center transition-[opacity,background-color,color,transform] duration-150 cursor-pointer active:scale-90 ${
                                note.pinned
                                  ? 'text-amber-500 dark:text-amber-400 hover:bg-amber-500/12 opacity-100'
                                  : 'text-[#86868b] hover:text-amber-500 hover:bg-black/[0.06] dark:hover:bg-white/10 opacity-0 group-hover:opacity-100'
                              }`}
                              title={note.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                            >
                              <SFPin size={11.5} className={note.pinned ? 'fill-amber-500' : ''} />
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setNoteToDelete({ id: note.id, title: note.title?.trim() || 'Ghi chú không tên' });
                              }}
                              aria-label="Xóa ghi chú"
                              className="w-5 h-5 rounded-md flex items-center justify-center text-[#86868b] hover:text-rose-500 dark:hover:text-rose-400 hover:bg-rose-500/10 opacity-0 group-hover:opacity-100 transition-[opacity,background-color,color,transform] duration-150 cursor-pointer active:scale-90"
                              title="Xóa ghi chú"
                            >
                              <SFTrash size={11.5} />
                            </button>
                          </div>
                        </div>

                        {/* Snippet / Progress */}
                        {isLockedAndHidden ? (
                          <p className="text-[12px] text-[#6e6e73] dark:text-[#8e8e93] italic flex items-center gap-1">
                            <SFLock size={11} /> Nội dung đã được khóa
                          </p>
                        ) : isChecklistNote ? (
                          <div className="space-y-1.5">
                            <p className="text-[12px] text-[#555558] dark:text-[#a1a1a6] flex items-center justify-between">
                              <span className="truncate">{checklistSnippet || 'Chưa có việc nào'}</span>
                              {checklistTotalCount > 0 && (
                                <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 ml-1.5 shrink-0 tabular-nums">{checklistPercentVal}%</span>
                              )}
                            </p>
                            {checklistTotalCount > 0 && (
                              <div className="w-full h-1.5 bg-black/[0.07] dark:bg-white/10 rounded-full overflow-hidden">
                                <div className="h-full bg-gradient-to-r from-[#0088FF] to-emerald-500 rounded-full transition-[width] duration-300" style={{ width: `${checklistPercentVal}%` }} />
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="text-[12px] text-[#555558] dark:text-[#a1a1a6] leading-relaxed line-clamp-2">
                            {formatNotePreview(note.content)}
                          </p>
                        )}

                        {/* Footer info: Date & Reminder Badges */}
                        <div className="flex items-center justify-between mt-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[11px] text-[#6e6e73] dark:text-[#8e8e93] font-medium tabular-nums shrink-0">
                              {new Date(note.updatedAt).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}
                            </span>
                            {note.isLocked && (
                              <span className="text-[10.5px] px-1.5 py-0.5 rounded-md font-medium bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] shrink-0">
                                {isLockedAndHidden ? 'Đã khóa' : 'Bảo vệ'}
                              </span>
                            )}
                            {(hasNoteReminder || hasTaskReminder) && (
                              <span className="inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-md bg-amber-500/12 dark:bg-amber-400/15 text-amber-700 dark:text-amber-300 font-medium shrink-0" title="Có cài lịch nhắc nhở">
                                <SFClock size={10.5} className="shrink-0" />
                                <span>Nhắc</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
              })}

            </div>
          </div>
          </>
        )}

        {/* ───────── Main Editor Column ───────── */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden relative">
          {/* Apple Window Title Bar */}
          <div
            onMouseDown={handleCompactHeaderMouseDown}
            className={cn(
              "h-12 px-3 sm:px-4 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between shrink-0 bg-white/50 dark:bg-white/[0.02] select-none",
              isCompactWindow ? (isDraggingCompact ? "cursor-apple-grabbing" : "cursor-apple-grab") : "cursor-default"
            )}
            title={isCompactWindow ? "Kéo thả thanh này để di chuyển ghi chú tự do" : "Tab ghi chú chính cố định ở góc dưới phải"}
          >
            {/* Left Controls: Sidebar toggle + Brand + Compose Capsule */}
            <div className="flex items-center gap-2 sm:gap-2.5">
              {/* Bỏ nút mở sidebar khi ở chế độ cửa sổ (Hình 5) */}
              {!isCompactWindow && (
                <button
                  type="button"
                  onClick={() => setShowSidebar(!showSidebar)}
                  className={`w-7 h-7 rounded-lg flex items-center justify-center hover:scale-105 active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer ${
                    showSidebar
                      ? 'bg-[#0088FF]/15 text-[#0088FF] dark:text-[#0091FF]'
                      : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                  title={showSidebar ? 'Ẩn danh sách ghi chú' : 'Hiện danh sách ghi chú'}
                >
                  <SFSidebarLeft size={16} />
                </button>
              )}

              <div className="flex items-center gap-2 font-sans">
                <AppleNotesBadge size={22} />
                <span className="text-[13px] font-bold text-[#1d1d1f] dark:text-white hidden sm:inline">
                  Notes
                </span>
              </div>

              {/* Apple macOS Fluid Mode Switcher Capsule (Hình 3) */}
              {(() => {
                const isChecklistActive = editorMode === 'checklist';
                return (
                  <div
                    className={cn(
                      "relative p-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] border border-black/[0.06] dark:border-white/12 shadow-2xs ml-1 shrink-0 select-none",
                      isCompactWindow ? "w-[62px]" : "w-[176px]"
                    )}
                  >
                    {/* Inner 2-column flex grid for 100% symmetric tabs */}
                    <div className="relative grid grid-cols-2 w-full h-7 items-center overflow-hidden rounded-full">
                      {/* Fluid Sliding Pill Indicator: Chiều rộng chính xác 50% của capsule, dịch chuyển 100% đối xứng hoàn hảo */}
                      <div
                        className="absolute inset-y-0 left-0 w-1/2 rounded-full bg-[#0071e3] shadow-[0_2px_8px_rgba(0,113,227,0.35)] transition-transform duration-300 ease-bounce-overshoot pointer-events-none will-change-transform"
                        style={{
                          transform: `translate3d(${isChecklistActive ? '100%' : '0%'}, 0, 0)`,
                        }}
                      />

                      {/* Nút 1: Ghi chú */}
                      <button
                        type="button"
                        onClick={() => handleSwitchNoteMode('note')}
                        className={`relative z-10 w-full h-full flex items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 cursor-pointer active:scale-95 shrink-0 whitespace-nowrap px-1.5 ${
                          !isChecklistActive
                            ? 'text-white font-bold'
                            : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white'
                        }`}
                        title="Chế độ Ghi chú văn bản"
                      >
                        <SFSquareAndPencil
                          size={13}
                          className={`shrink-0 transition-transform duration-200 ${!isChecklistActive ? 'text-white scale-105' : 'text-[#76767b] dark:text-[#a1a1a6]'}`}
                        />
                        {!isCompactWindow && <span className="leading-none text-center">Ghi chú</span>}
                      </button>

                      {/* Nút 2: To-do */}
                      <button
                        type="button"
                        onClick={() => handleSwitchNoteMode('checklist')}
                        className={`relative z-10 w-full h-full flex items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 cursor-pointer active:scale-95 shrink-0 whitespace-nowrap px-1.5 ${
                          isChecklistActive
                            ? 'text-white font-bold'
                            : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white'
                        }`}
                        title="Chế độ To-do việc cần làm"
                      >
                        <SFCheckmarkSquare
                          size={13}
                          className={`shrink-0 transition-transform duration-200 ${isChecklistActive ? 'text-white scale-105' : 'text-[#76767b] dark:text-[#a1a1a6]'}`}
                        />
                        {!isCompactWindow && <span className="leading-none text-center">To-do</span>}
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Dedicated + Button to create a new note */}
              <button
                type="button"
                onClick={() => handleCreateNewNote(editorMode === 'checklist' ? 'checklist' : 'note')}
                className="w-7 h-7 rounded-full bg-black/[0.04] dark:bg-white/[0.06] hover:bg-[#0071e3]/15 hover:text-[#0071e3] dark:hover:text-[#2997ff] text-[#76767b] flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-90 ml-0.5 shadow-2xs"
                title="Tạo ghi chú / to-do mới (+)"
              >
                <SFPlus size={14} />
              </button>
            </div>

            {/* Right Window Controls: Thứ tự chuẩn Apple: Khóa -> Phóng to thu nhỏ -> Đóng ngoài cùng (Hình 5) */}
            <div className="flex items-center gap-1.5 shrink-0 pl-2">
              {/* 1. Lock / Password Protection Button */}
              {activeNote && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (!activeNote.isLocked) {
                        handleOpenLockConfig();
                      } else if (unlockedNoteIds.includes(activeNote.id)) {
                        handleLockActiveNoteImmediately();
                      } else {
                        // Ghi chú đang khóa: Chỉ focus vào ô nhập PIN và rung nhắc người dùng, tuyệt đối không mở modal
                        const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
                        input?.focus();
                        setUnlockShake(true);
                        setTimeout(() => setUnlockShake(false), 500);
                        toast('Vui lòng nhập mã PIN 6 số để mở khóa ghi chú', { icon: '🔒', id: 'lock-pin-hint' });
                      }
                    }}
                    className={`w-7 h-7 rounded-full flex items-center justify-center hover:scale-105 active:scale-90 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeNote.isLocked
                        ? unlockedNoteIds.includes(activeNote.id)
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                          : 'bg-[#0071e3]/15 text-[#0071e3] dark:text-[#2997ff] border border-[#0071e3]/30 shadow-xs'
                        : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                    title={
                      activeNote.isLocked
                        ? unlockedNoteIds.includes(activeNote.id)
                          ? 'Ghi chú đang mở khóa — Nhấp để khóa lại ngay'
                          : 'Ghi chú đang bị khóa mật khẩu (Nhập mã PIN để xem)'
                        : 'Cài mật khẩu bảo vệ ghi chú (Khóa riêng tư)'
                    }
                  >
                    {activeNote.isLocked ? (
                      unlockedNoteIds.includes(activeNote.id) ? (
                        <SFLockOpen size={14} />
                      ) : (
                        <SFLock size={14} />
                      )
                    ) : (
                      <SFLock size={14} />
                    )}
                  </button>

                  {/* Khi ghi chú đã được mở khóa hợp lệ: Hiển thị thêm icon cài đặt để đổi hoặc gỡ mật khẩu */}
                  {activeNote.isLocked && unlockedNoteIds.includes(activeNote.id) && (
                    <button
                      type="button"
                      onClick={handleOpenLockConfig}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 hover:scale-105 active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer"
                      title="Quản lý mật khẩu ghi chú (Đổi hoặc gỡ mã PIN)"
                    >
                      <SFGearshape size={13} />
                    </button>
                  )}
                </div>
              )}

              {/* 1.5. Apple Window Minimize: Ẩn xuống góc */}
              <button
                type="button"
                onClick={handleMinimizeNote}
                className="hidden sm:flex w-7 h-7 rounded-full items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring cursor-pointer active:scale-90"
                title="Ẩn xuống góc (Alt + N để mở lại)"
                aria-label="Ẩn cửa sổ ghi chú"
              >
                <SFMinus size={13} />
              </button>

              {/* 2. Apple Window Mode Toggle: Đổi kích thước cửa sổ nằm kế bên nút đóng (Chỉ trên Desktop) */}
              <button
                type="button"
                onClick={handleToggleCompactMode}
                className="hidden sm:flex w-7 h-7 rounded-full items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring cursor-pointer active:scale-90"
                title={isCompactWindow ? 'Mở rộng kích thước cửa sổ ghi chú' : 'Thu gọn kích thước cửa sổ ghi chú'}
                aria-label={isCompactWindow ? 'Mở rộng kích thước cửa sổ' : 'Thu gọn kích thước cửa sổ'}
              >
                {isCompactWindow ? <SFArrowUpLeftAndArrowDownRight size={13.5} /> : <SFArrowDownRightAndArrowUpLeft size={13.5} />}
              </button>

              {/* 3. Close window — nút đóng ngoài cùng bên phải */}
              <CloseButton
                onClick={handleCloseNote}
                size="sm"
                title="Đóng (Esc)"
              />
            </div>
          </div>

          {/* Note Editor Area */}
          {activeNote ? (
            isNoteLocked ? (
              <div
                onClick={() => {
                  const input = document.getElementById('note-unlock-pin-hidden') as HTMLInputElement | null;
                  input?.focus();
                }}
                className="flex-1 flex flex-col items-center justify-center p-6 text-center font-sans bg-transparent select-none cursor-text liquid-backdrop-enter will-change-[opacity]"
              >
                <div className={cn(
                  "w-full max-w-[340px] p-6 rounded-[26px] bg-white/90 dark:bg-[#1c1c24]/90 border border-black/10 dark:border-white/12 shadow-[0_16px_40px_rgba(0,0,0,0.12)] flex flex-col items-center relative apple-modal-enter will-change-[transform,opacity]",
                  unlockShake && "apple-shake"
                )}>
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-b from-[#0071e3]/20 to-[#0071e3]/5 border border-[#0071e3]/25 flex items-center justify-center text-[#0071e3] dark:text-[#2997ff] shadow-md shadow-[#0071e3]/20 mb-3">
                    <SFLock size={26} />
                  </div>
                  <h3 className="text-[16px] font-bold text-[#1d1d1f] dark:text-white tracking-tight">
                    Ghi chú đã được khóa
                  </h3>
                  <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] mt-1 text-center">
                    Nhập mã PIN 6 số để mở khóa ghi chú này
                  </p>

                  {/* 6 PIN Indicator Circles — Chuẩn Apple, tự nhận phím gõ */}
                  <div className="flex items-center gap-3.5 my-6 relative cursor-pointer">
                    {[0, 1, 2, 3, 4, 5].map((idx) => {
                      const isFilled = idx < unlockPasscode.length;
                      return (
                        <div
                          key={idx}
                          className={cn(
                            "w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180",
                            isFilled
                              ? unlockError
                                ? "bg-rose-500 shadow-xs scale-110"
                                : "bg-[#0071e3] shadow-xs scale-110"
                              : "border-2 border-black/25 dark:border-white/30 bg-transparent"
                          )}
                        />
                      );
                    })}

                    {/* Hidden input overlays circles so clicks always focus & receive input */}
                    <input
                      id="note-unlock-pin-hidden"
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      autoFocus
                      value={unlockPasscode}
                      onChange={(e) => handleUnlockPasscodeChange(e.target.value)}
                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                    />
                  </div>

                  {unlockError && (
                    <p className="text-[12px] text-rose-500 font-medium animate-in fade-in duration-150">
                      {unlockError}
                    </p>
                  )}
                </div>
              </div>
            ) : (
            <div className={cn(
              "flex-1 flex flex-col min-h-0 overflow-hidden apple-note-canvas font-sans bg-transparent dark:bg-[#16161e]",
              isCompactWindow ? "pt-3.5 pb-2.5 px-4" : "p-5 sm:p-6"
            )}>
              {/* Title input - Apple macOS 27 Title 1 Typography */}
              <div className="mb-1 shrink-0">
                <input
                  type="text"
                  value={localTitle}
                  onChange={handleTitleChange}
                  placeholder={editorMode === 'checklist' ? 'Tiêu đề danh sách to-do...' : 'Tiêu đề ghi chú...'}
                  style={{ border: 'none', outline: 'none', boxShadow: 'none' }}
                  className="w-full macos-title-1 font-bold text-[#1d1d1f] dark:text-[#f5f5f7] bg-transparent !border-0 !border-none !outline-none !shadow-none !ring-0 focus:!ring-0 focus:!outline-none focus:!border-none placeholder:text-[#86868b]/40 tracking-tight p-0 selection:bg-amber-500/20 selection:text-amber-800 dark:selection:text-amber-200"
                />
              </div>

              {/* Note Metadata Row: Timestamp, Auto-save status, Per-Note Reminder Button, Color Tags — ẨN trong compact mode */}
              {!isCompactWindow && (
              <div className="flex items-center justify-between gap-3 text-[11px] text-[#86868b] dark:text-[#76767b] pb-2.5 pt-1 border-b border-black/[0.04] dark:border-white/[0.06] mb-3 shrink-0">
                <div className="flex items-center gap-2 whitespace-nowrap min-w-0">
                  {editorMode === 'checklist' ? (
                    <span className="font-medium text-[#86868b] dark:text-[#a1a1a6] truncate">
                      {checklistTotal > 0
                        ? `${checklistCompleted}/${checklistTotal} việc hoàn thành (${checklistPercent}%)`
                        : 'Chưa có việc nào'}
                    </span>
                  ) : (
                    <span className="font-medium text-[#86868b] dark:text-[#a1a1a6] truncate">
                      {new Date(activeNote.updatedAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      • {localCharCount} ký tự
                    </span>
                  )}
                  <span className="text-[#34c759] inline-flex items-center gap-1 font-medium shrink-0">
                    <SFCheckmark size={12} className="text-[#34c759]" /> Đã lưu
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Note-Level Reminder Action: Icon-only Apple liquid glass button */}
                  {activeNote.reminderAt && !activeNote.reminderCompleted ? (
                    <button
                      type="button"
                      onClick={handleOpenReminderModal}
                      className="w-7 h-7 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#0071e3] dark:text-[#2997ff] border-0 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer relative group active:scale-90"
                      title={`Lịch nhắc: ${new Date(activeNote.reminderAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })} ${new Date(activeNote.reminderAt).toLocaleDateString('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                      })}`}
                      aria-label="Lịch nhắc"
                    >
                      <SFClock size={13.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                      <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#0071e3] ring-2 ring-white dark:ring-[#1c1c24]" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleOpenReminderModal}
                      className="w-7 h-7 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white border-0 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-90"
                      title="Cài đặt lịch nhắc cho ghi chú này"
                      aria-label="Hẹn giờ nhắc"
                    >
                      <SFBell size={13.5} />
                    </button>
                  )}

                  {/* Quick Note Color Tag Selector */}
                  <div className="flex items-center gap-1.5 p-1 rounded-full bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.03] dark:border-white/0.05] shrink-0">
                    {(['amber', 'blue', 'emerald', 'purple', 'rose'] as QuickNoteColor[]).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => changeColorNote(activeNote.id, c)}
                        className={`w-3.5 h-3.5 rounded-full ${COLOR_MAP[c].dot} transition-transform ${
                          activeNote.color === c ? 'scale-110 ring-2 ring-black/20 dark:ring-white/40 shadow-xs' : 'opacity-60 hover:opacity-100 hover:scale-105'
                        }`}
                        title={`Màu ${c}`}
                      />
                    ))}
                  </div>
                </div>
              </div>
              )} {/* end !isCompactWindow metadata row */}

              {/* In-place Quick Formatting & Tools Strip — ẨN trong compact mode HOẶC khi đang ở chế độ To-do */}
              {!isCompactWindow && editorMode !== 'checklist' && (
              <div className="flex items-center justify-between gap-1.5 pb-2 mb-2 border-b border-black/[0.06] dark:border-white/10 shrink-0 select-none relative">
                {/* Collapsible Rich-Text Formatting Controls with Liquid Spring Physics */}
                <div
                  className="flex items-center gap-0.5 shrink-0 overflow-x-auto scrollbar-none py-0.5 max-w-[400px] opacity-100 translate-x-0 transition-[transform,opacity] duration-300 ease-spring"
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('bold')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.bold
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="In đậm (Bold) - (Ctrl+B)"
                    aria-label="In đậm"
                  >
                    <span className="font-bold text-[13.5px] leading-none select-none">B</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('italic')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.italic
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="In nghiêng (Italic) - (Ctrl+I)"
                    aria-label="In nghiêng"
                  >
                    <span className="font-serif font-normal italic text-[14.5px] leading-none select-none">I</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('underline')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.underline
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Gạch chân (Underline) - (Ctrl+U)"
                    aria-label="Gạch chân"
                  >
                    <span className="font-normal text-[13px] underline underline-offset-[2.5px] decoration-[1.25px] leading-none select-none">U</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('strike')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.strike
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Gạch ngang (Strikethrough)"
                    aria-label="Gạch ngang"
                  >
                    <span className="font-normal text-[13px] line-through decoration-[1.25px] leading-none select-none">S</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('h1')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 1
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Tiêu đề lớn H1 (phím tắt: # + Space)"
                  >
                    <span className="font-bold text-[12px] tracking-[-0.02em] leading-none select-none">H1</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('h2')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 2
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Tiêu đề mục H2 (phím tắt: ## + Space)"
                  >
                    <span className="font-semibold text-[11.5px] tracking-[-0.02em] leading-none select-none">H2</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('h3')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.headingLevel === 3
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Tiêu đề phụ H3 (phím tắt: ### + Space)"
                  >
                    <span className="font-semibold text-[11px] tracking-[-0.01em] leading-none select-none">H3</span>
                  </button>

                  <div className="w-[1px] h-4 bg-black/10 dark:bg-white/10 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('bullet')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.bullet
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Danh sách gạch đầu dòng"
                  >
                    <SFListBullet size={13.5} />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyFormat('number')}
                    className={`w-7 h-7 rounded-full hover:scale-105 active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer ${
                      activeFormats.number
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/6 dark:hover:bg-white/10'
                    }`}
                    title="Danh sách số"
                  >
                    <SFListNumber size={13.5} />
                  </button>
                </div>

                {/* Tools Dropdown trigger with outside click listener ref (Writing tools) */}
                <div ref={compactAiMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (writingToolLoading) {
                        toast('Đang có tác vụ AI đang xử lý. Vui lòng đợi hoặc bấm Hủy.', { icon: '⏳', id: 'writing-busy' });
                        return;
                      }
                      setShowCompactAiMenu(!showCompactAiMenu);
                    }}
                    className={`h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[11px] font-semibold transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-95 shadow-2xs ${
                      showCompactAiMenu
                        ? 'bg-[#0071e3] text-white shadow-xs'
                        : 'bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] border border-black/[0.06] dark:border-white/10'
                    }`}
                    title="Công cụ AI soạn thảo & xử lý văn bản"
                  >
                    <SFWandAndSparkles size={11.5} className={showCompactAiMenu ? 'text-white' : 'text-[#0071e3] dark:text-[#2997ff]'} />
                    <span className="hidden sm:inline">Writing Tools</span>
                    <span className="sm:hidden">AI</span>
                    <SFChevronDown size={10} className={`transition-transform duration-150 ${showCompactAiMenu ? 'rotate-180' : ''}`} />
                  </button>

                  {compactAiPresence.shouldRender && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute right-0 top-full mt-1.5 w-60 rounded-2xl bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl border border-black/10 dark:border-white/15 shadow-[0_24px_60px_-8px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.06),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_1px_rgba(255,255,255,0.15)] p-1.5 z-50 space-y-0.5 text-left max-h-[min(295px,calc(100vh-300px))] overflow-y-auto overscroll-y-contain touch-pan-y [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-black/12 dark:[&::-webkit-scrollbar-thumb]:bg-white/15 select-none ${
                        compactAiPresence.isExiting
                          ? 'apple-popover-close-tr'
                          : 'apple-popover-tr'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('summarize');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-[#0071e3]/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center shrink-0">
                          <SFDocument size={12} />
                        </div>
                        <span className="truncate">Tóm tắt nội dung</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('keypoints');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-amber-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                          <SFListBullet size={12} />
                        </div>
                        <span className="truncate">Rút ra ý chính</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('professional');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-purple-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                          <SFBriefcase size={12} />
                        </div>
                        <span className="truncate">Viết chuyên nghiệp</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('concise');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-emerald-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <SFTextQuote size={12} />
                        </div>
                        <span className="truncate">Viết ngắn gọn, súc tích</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('proofread');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-rose-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                          <SFCheckmarkCircle size={12} />
                        </div>
                        <span className="truncate">Sửa chính tả & câu từ</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('expand');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-indigo-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                          <SFSquareAndPencil size={12} />
                        </div>
                        <span className="truncate">Mở rộng & phát triển ý</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('action_items');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-sky-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                          <SFCheckmarkSquare size={12} />
                        </div>
                        <span className="truncate">Liệt kê việc cần làm</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('translate_en');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-blue-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                          <SFGlobe size={12} />
                        </div>
                        <span className="truncate">Dịch sang tiếng Anh</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowCompactAiMenu(false);
                          handleExecuteWritingTool('translate_vi');
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[11.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-teal-500/10 dark:hover:bg-white/10 hover:translate-x-1 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-160 cursor-pointer"
                      >
                        <div className="w-5.5 h-5.5 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                          <SFGlobe size={12} />
                        </div>
                        <span className="truncate">Dịch sang tiếng Việt</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
              )} {/* end !isCompactWindow toolbar strip */}

              {/* ──────────────── CONTENT AREA: TEXT VS INTERACTIVE CHECKLIST ──────────────── */}
              {editorMode === 'checklist' ? (
                <div className="flex-1 flex flex-col min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y px-0 py-0.5">
                  {/* Apple Inset Grouped Container */}
                  <div className="rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.015] dark:bg-white/[0.025] shadow-xs overflow-hidden flex flex-col">
                    {/* Integrated Sleek Progress Header */}
                    {checklistTotal > 0 && (
                      <div className="px-3.5 py-2.5 bg-black/[0.02] dark:bg-white/[0.03] border-b border-black/[0.06] dark:border-white/[0.08] flex flex-col gap-1.5">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                            <span>Tiến độ:</span>
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              {checklistCompleted}/{checklistTotal}
                            </span>
                            <span className="text-slate-400 dark:text-slate-500 font-normal">
                              ({checklistPercent}%)
                            </span>
                          </div>
                          <div>
                            {checklistCompleted < checklistTotal ? (
                              <button
                                type="button"
                                onClick={() => handleToggleAllChecklist(true)}
                                className="text-[11.5px] font-medium text-[#0071e3] dark:text-[#2997ff] hover:underline cursor-pointer transition-colors"
                              >
                                Xong tất cả
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleToggleAllChecklist(false)}
                                className="text-[11.5px] font-medium text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 hover:underline cursor-pointer transition-colors"
                              >
                                Bỏ chọn
                              </button>
                            )}
                          </div>
                        </div>
                        {/* Fluid Mini Progress Track */}
                        <div className="w-full h-1 bg-black/[0.06] dark:bg-white/[0.08] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-emerald-500 dark:bg-emerald-400 transition-[width,background-color] duration-300 ease-out rounded-full"
                            style={{ width: `${checklistPercent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Interactive Checklist Rows with Hairline Dividers */}
                    <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                      {checklistRows.map((row) => (
                        <div
                          key={`row-${row.lineIndex}`}
                          className={`group flex items-center gap-3 px-3.5 py-2 transition-colors duration-150 relative ${
                            mathAnimatedRowIndex === row.lineIndex
                              ? 'animate-math-flash bg-[#0071e3]/10'
                              : row.completed
                              ? 'bg-black/[0.01] dark:bg-white/[0.01]'
                              : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.035]'
                          }`}
                        >
                          {/* Apple Reminders Circular Checkbox with Tactile Physics */}
                          <button
                            type="button"
                            onClick={() => handleToggleChecklistRow(row.lineIndex)}
                            disabled={!row.text.trim()}
                            className={`w-5 h-5 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,border-color] duration-200 ease-spring cursor-pointer shrink-0 active:scale-85 my-auto ${
                              row.completed
                                ? 'bg-[#34c759] dark:bg-[#30d158] text-white shadow-xs border-transparent'
                                : 'border-[1.5px] border-black/30 dark:border-white/35 hover:border-[#0071e3] dark:hover:border-[#2997ff] bg-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                            } ${!row.text.trim() ? 'cursor-not-allowed opacity-40 hover:border-black/30 hover:bg-transparent dark:hover:border-white/35 dark:hover:bg-transparent' : ''}`}
                            role="checkbox"
                            aria-checked={row.completed}
                            title={row.text.trim() ? (row.completed ? 'Đánh dấu chưa xong' : 'Đánh dấu đã hoàn thành') : 'Nhập tên công việc trước'}
                            aria-label={row.text.trim() ? (row.completed ? 'Đánh dấu chưa xong' : 'Đánh dấu đã hoàn thành') : 'Nhập tên công việc trước'}
                          >
                            <SFCheckmark
                              size={11}
                              className={`text-white transition-[transform,opacity] duration-200 ease-spring ${
                                row.completed ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
                              }`}
                            />
                          </button>

                          {/* Inline Editable Task Text Input with Smooth Strikethrough Animation */}
                          <input
                            type="text"
                            value={row.text}
                            onChange={(e) => handleUpdateChecklistRowText(row.lineIndex, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleInsertChecklistRowAfter(row.lineIndex);
                              } else if (e.key === 'Backspace' && row.text === '') {
                                e.preventDefault();
                                handleDeleteChecklistRow(row.lineIndex);
                              }
                            }}
                            placeholder="Nhập việc cần làm..."
                            className={`checklist-item-input flex-1 bg-transparent !border-0 !border-none !outline-none !shadow-none !ring-0 text-[13.5px] leading-snug py-1 transition-colors duration-200 ease-spring ${
                              row.completed
                                ? 'line-through text-[#86868b] dark:text-[#76767b] opacity-75'
                                : 'no-underline text-[#1d1d1f] dark:text-[#f5f5f7] opacity-100'
                            }`}
                          />

                          {/* Apple Reminders Action Group: Active reminder badge stays visible; hover actions fade in cleanly */}
                          <div className="flex items-center gap-1 shrink-0 ml-auto select-none">
                            {row.reminderAt ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setTodoReminderTarget({
                                    lineIndex: row.lineIndex,
                                    taskId: row.taskId,
                                    taskText: row.text,
                                    reminderAt: toDatetimeLocal(new Date(row.reminderAt!)),
                                  });
                                }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium tracking-tight text-[#0071e3] dark:text-[#2997ff] bg-[#0071e3]/10 dark:bg-[#2997ff]/15 hover:bg-[#0071e3]/18 dark:hover:bg-[#2997ff]/25 active:scale-95 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer border border-[#0071e3]/20 dark:border-[#2997ff]/25 shadow-2xs"
                                title="Nhấp để đổi giờ hoặc hủy nhắc cho việc này"
                              >
                                <SFClock size={13} className="text-[#0071e3] dark:text-[#2997ff] shrink-0" />
                                <span className="leading-none">{formatReminderBadge(row.reminderAt)}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setTodoReminderTarget({
                                    lineIndex: row.lineIndex,
                                    taskId: row.taskId,
                                    taskText: row.text,
                                    reminderAt: toDatetimeLocal(new Date(Date.now() + 30 * 60 * 1000)),
                                  });
                                }}
                                className="w-7 h-7 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 focus-visible:opacity-100 text-[#86868b] dark:text-[#a1a1a6] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:scale-90 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                                title="Hẹn giờ nhắc cho công việc này"
                                aria-label="Hẹn giờ nhắc"
                              >
                                <SFClock size={16} />
                              </button>
                            )}

                            {/* Delete row button (Apple Reminders Subtle Round Button) */}
                            <button
                              type="button"
                              onClick={() => handleDeleteChecklistRow(row.lineIndex)}
                              className="w-7 h-7 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 focus-visible:opacity-100 text-[#86868b] dark:text-[#a1a1a6] hover:text-[#ff3b30] dark:hover:text-[#ff453a] hover:bg-rose-500/10 active:scale-90 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                              title="Xóa công việc này"
                              aria-label="Xóa công việc"
                            >
                              <SFXmark size={12.5} />
                            </button>
                          </div>
                        </div>
                      ))}

                      {/* Add New Item Row inside grouped list — 1:1 aligned with checkbox column */}
                      <button
                        type="button"
                        onClick={() => handleInsertChecklistRowAfter()}
                        className="w-full flex items-center gap-3 px-3.5 py-2.5 text-[13px] text-[#86868b] dark:text-[#76767b] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/[0.02] dark:hover:bg-white/[0.02] active:scale-[0.99] transition-[transform,background-color,color] duration-150 ease-spring touch-manipulation cursor-pointer text-left"
                      >
                        <span className="w-5 h-5 flex items-center justify-center shrink-0">
                          <SFPlus size={14} className="text-[#0071e3] dark:text-[#2997ff]" />
                        </span>
                        <span>Thêm mục mới...</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                /* Seamless Flowing Writing Canvas */
                <div ref={canvasRef} className="flex-1 flex flex-col min-h-0 relative">
                  {/* Apple AI High-Precision Holographic Text Scanning Engine - Strictly Line-Bound */}
                  {/* Apple Intelligence Refined Scanner (Uniform Merged-Line Highlight & Synchronized GPU Shimmer) */}
                  {writingToolLoading && selectionBounds?.lineRects && selectionBounds.lineRects.length > 0 && (
                    <div className="absolute inset-0 pointer-events-none select-none z-20 overflow-hidden">
                      {selectionBounds.lineRects.map((rect, idx, arr) => {
                        const total = arr.length;
                        const borderRadius =
                          total === 1
                            ? '6px'
                            : idx === 0
                            ? '6px 6px 3px 3px'
                            : idx === total - 1
                            ? '3px 3px 6px 6px'
                            : '3px';
                        return (
                          <div
                            key={`scan-line-${idx}-${rect.top.toFixed(0)}`}
                            className="apple-ai-scan-pill"
                            style={{
                              top: `${rect.top}px`,
                              left: `${rect.left}px`,
                              width: `${rect.width}px`,
                              height: `${rect.height}px`,
                              borderRadius,
                            }}
                          >
                            {/* Synchronized GPU Shimmer Wave across all lines via shared canvas-relative track */}
                            <div
                              className="apple-ai-shimmer-track"
                              style={{
                                left: `${selectionBounds.left - rect.left}px`,
                                width: `${Math.max(selectionBounds.width, 160)}px`,
                              }}
                            >
                              <div className="apple-ai-shimmer-wave" />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Placeholder overlay when empty */}
                  {(!localContent ||
                    localContent === '<p><br></p>' ||
                    localContent === '<br>' ||
                    localContent.trim() === '') && (
                    <div className="absolute top-0 left-0 text-[#86868b]/50 dark:text-[#636366]/60 text-[14.5px] pointer-events-none select-none">
                      Gõ ghi chú, kế hoạch thu mua, thông tin cần nhớ... (Phím tắt Alt + N)
                    </div>
                  )}

                  {/* Main ContentEditable Editor */}
                  <div
                    ref={(el) => {
                      (editorRef as any).current = el;
                      if (el) {
                        const source = localContentRef.current || activeNote?.content || '';
                        const html = ensureHtml(source, activeNote?.images);
                        if (el.innerHTML !== html) {
                          el.innerHTML = html;
                        }
                      }
                    }}
                    contentEditable
                    suppressContentEditableWarning
                    onKeyDown={handleEditorKeyDown}
                    onInput={handleEditorInput}
                    onSelect={handleEditorSelect}
                    onMouseDown={handleEditorMouseDown}
                    onMouseUp={handleEditorSelect}
                    onKeyUp={handleEditorSelect}
                    onScroll={handleEditorSelect}
                    onPaste={handleEditorPaste}
                    onClick={handleEditorClick}
                    className="flex-1 w-full bg-transparent border-0 outline-none shadow-none ring-0 focus:ring-0 focus:outline-none focus:border-none font-sans text-[14.5px] leading-relaxed text-[#1d1d1f] dark:text-[#f5f5f7] p-0 pr-1 selection:bg-purple-500/25 selection:text-[#1d1d1f] dark:selection:text-white overflow-y-auto overscroll-y-contain touch-pan-y min-h-0 [&_h1]:text-2xl [&_h1]:font-bold [&_h1_*]:font-bold [&_h1]:text-[#1d1d1f] dark:[&_h1]:text-white [&_h1]:mt-3 [&_h1]:mb-1.5 [&_h1]:leading-tight [&_h2]:text-xl [&_h2]:font-bold [&_h2_*]:font-bold [&_h2]:text-[#1d1d1f] dark:[&_h2]:text-white [&_h2]:mt-2 [&_h2]:mb-1 [&_h3]:text-[17px] [&_h3]:font-semibold [&_h3_*]:font-semibold [&_h3]:text-[#1d1d1f] dark:[&_h3]:text-white [&_h3]:mt-2 [&_h3]:mb-0.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-1.5 [&_li]:my-0.5 [&_b]:font-bold [&_strong]:font-bold [&_i]:italic [&_em]:italic [&_u]:underline [&_s]:line-through [&_img]:!max-w-[320px] [&_img]:!max-h-[220px] [&_img]:!w-auto [&_img]:!h-auto [&_img]:object-contain [&_img]:rounded-xl [&_img]:cursor-zoom-in [&_.apple-img-wrapper]:my-2 [&_.apple-img-wrapper_img]:!m-0 [&_.apple-img-wrapper_img]:!p-0 [&_.apple-img-wrapper_img]:!border-0 [&_.apple-img-wrapper_img]:!shadow-none [&_.apple-img-wrapper_img]:!block [&_.apple-file-attachment]:transition-colors hover:[&_.apple-file-attachment]:bg-black/[0.07] dark:hover:[&_.apple-file-attachment]:bg-white/[0.08] cursor-text scrollbar-thin [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-black/30"
                    style={{
                      border: 'none',
                      outline: 'none',
                      boxShadow: 'none',
                      paddingBottom: '24px',
                    }}
                  />

                  {/* Floating AI Progress & Cancel Pill - Anchored strictly at end of highlighted text */}
                  {writingToolLoading && (() => {
                    const canvasW = canvasRef.current?.clientWidth || 500;
                    const canvasH = canvasRef.current?.clientHeight || 400;
                    const pillWidth = 215;
                    const pillHeight = 32;

                    let pillTop = 10;
                    let pillLeft = Math.max(12, canvasW - pillWidth - 12);

                    if (selectionBounds?.lineRects && selectionBounds.lineRects.length > 0) {
                      const lastLine = selectionBounds.lineRects[selectionBounds.lineRects.length - 1];
                      const endX = lastLine.left + lastLine.width;
                      const lineTop = lastLine.top;
                      const lineH = lastLine.height;

                      // Check if there is enough room on the same line after the last character
                      const spaceOnSameLine = canvasW - (endX + 10);
                      if (spaceOnSameLine >= pillWidth + 10) {
                        // Sit immediately after the last character on the same line
                        pillLeft = endX + 10;
                        pillTop = Math.max(4, lineTop + (lineH - pillHeight) / 2);
                      } else {
                        // If end of line is too close to edge, place right below the end of text
                        pillLeft = Math.max(8, Math.min(canvasW - pillWidth - 12, endX - pillWidth + 30));
                        pillTop = Math.min(canvasH - pillHeight - 8, lineTop + lineH + 8);
                      }
                    } else if (selectionBounds) {
                      pillLeft = Math.max(8, Math.min(canvasW - pillWidth - 12, selectionBounds.right + 10));
                      pillTop = Math.max(4, selectionBounds.bottom + 8);
                    }

                    const statusLabel = (() => {
                      switch (currentWritingAction) {
                        case 'summarize': return 'Đang tóm tắt nội dung...';
                        case 'keypoints': return 'Đang rút ra các ý chính...';
                        case 'professional': return 'Đang viết chuyên nghiệp...';
                        case 'concise': return 'Đang cô đọng súc tích...';
                        case 'proofread': return 'Đang sửa chính tả & câu từ...';
                        case 'expand': return 'Đang mở rộng ý tưởng...';
                        case 'action_items': return 'Đang lập việc cần làm...';
                        case 'translate_en': return 'Đang dịch tiếng Anh...';
                        case 'translate_vi': return 'Đang dịch tiếng Việt...';
                        default: return 'AI đang quét văn bản...';
                      }
                    })();

                    return (
                      <div
                        className="absolute z-50 flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/95 dark:bg-[#1a1a24]/95 backdrop-blur-2xl border border-purple-500/40 dark:border-purple-400/50 shadow-[0_10px_30px_rgba(0,0,0,0.18),0_2px_12px_rgba(168,85,247,0.25)] select-none animate-in fade-in zoom-in-95 duration-150 pointer-events-auto"
                        style={{
                          top: `${pillTop}px`,
                          left: `${pillLeft}px`,
                        }}
                      >
                        {/* Animated Apple Intelligence Glowing Orb with Sparkle */}
                        <div className="relative w-4 h-4 flex items-center justify-center shrink-0">
                          <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-[#6366f1] via-[#a855f7] to-[#ec4899] animate-spin opacity-85 blur-[1px]" />
                          <div className="relative w-3.5 h-3.5 rounded-full bg-white dark:bg-[#181820] flex items-center justify-center shadow-xs">
                            <SFSparkles size={10} className="text-[#a855f7] dark:text-[#c084fc] animate-pulse shrink-0" />
                          </div>
                        </div>

                        <span className="text-[12px] font-semibold bg-gradient-to-r from-[#6366f1] via-[#a855f7] to-[#ec4899] bg-clip-text text-transparent select-none whitespace-nowrap">
                          {statusLabel}
                        </span>

                        <button
                          type="button"
                          onClick={handleCancelWritingTool}
                          className="ml-0.5 px-2 py-0.5 rounded-full bg-rose-500/10 hover:bg-rose-500 text-rose-600 hover:text-white dark:text-rose-400 dark:hover:text-white text-[11px] font-semibold transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 cursor-pointer active:scale-95 flex items-center gap-1 shadow-2xs"
                          title="Dừng xử lý ngay lập tức"
                        >
                          <SFXmark size={10} />
                          <span>Hủy</span>
                        </button>
                      </div>
                    );
                  })()}

                  {/* Apple Liquid Glass Writing Tools Result & Loading Skeleton Card */}
                  {(aiDraft || (writingToolLoading && (!selectionBounds?.lineRects || selectionBounds.lineRects.length === 0))) && (
                    <WritingToolDraftPanel
                      aiDraft={aiDraft}
                      writingToolLoading={writingToolLoading}
                      isDraftExpanded={isDraftExpanded}
                      aiDraftCopied={aiDraftCopied}
                      onToggleExpand={() => setIsDraftExpanded((prev) => !prev)}
                      onDiscard={handleDiscardAiDraft}
                      onCancelLoading={handleCancelWritingTool}
                      onCopy={handleCopyAiDraft}
                      onApply={handleApplyAiDraft}
                    />
                  )}

                  {/* ──────────────── Apple Liquid Glass Floating Selection Toolbar (Follows Highlighted Text) ──────────────── */}
                  {selectionState && toolbarCoords && !writingToolLoading && !aiDraft && (
                    <div
                      onMouseDown={(e) => e.preventDefault()}
                      style={{
                        top: `${toolbarCoords.top}px`,
                        left: `${toolbarCoords.left}px`,
                        transform: 'translateX(-50%)',
                      }}
                      className="absolute z-30 flex items-center gap-1 p-1 rounded-full bg-white/90 dark:bg-[#1c1c24]/90 backdrop-blur-3xl border border-white/80 dark:border-white/20 shadow-[0_20px_50px_rgba(0,0,0,0.22),inset_0_1px_1.5px_rgba(255,255,255,0.95)] select-none apple-floating-toolbar-enter"
                    >
                      {/* Basic Typography Formatting Buttons */}
                      <div className="flex items-center gap-0.5 pr-1 border-r border-black/[0.08] dark:border-white/10">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('bold')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity] cursor-pointer ${
                            activeFormats.bold
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="In đậm (Bold) - Bôi đậm văn bản (Ctrl+B)"
                          aria-label="In đậm"
                        >
                          <span className="font-bold text-[13.5px] leading-none select-none">B</span>
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('italic')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer ${
                            activeFormats.italic
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="In nghiêng (Italic) - (Ctrl+I)"
                          aria-label="In nghiêng"
                        >
                          <span className="font-serif font-normal italic text-[14.5px] leading-none select-none">I</span>
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('underline')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer ${
                            activeFormats.underline
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Gạch chân (Underline) - (Ctrl+U)"
                          aria-label="Gạch chân"
                        >
                          <span className="font-normal text-[13px] underline underline-offset-[2.5px] decoration-[1.25px] leading-none select-none">U</span>
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('strike')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer ${
                            activeFormats.strike
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Gạch ngang (Strikethrough)"
                          aria-label="Gạch ngang"
                        >
                          <span className="font-normal text-[13px] line-through decoration-[1.25px] leading-none select-none">S</span>
                        </button>
                      </div>

                      {/* Structure Formatting: Bullet, Number, Heading */}
                      <div className="flex items-center gap-0.5 px-1 border-r border-black/[0.08] dark:border-white/10">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('bullet')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity] cursor-pointer ${
                            activeFormats.bullet
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Danh sách dấu đầu dòng"
                          aria-label="Danh sách gạch đầu dòng"
                        >
                          <SFListBullet size={14} />
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('number')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity] cursor-pointer ${
                            activeFormats.number
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Danh sách đánh số"
                          aria-label="Danh sách số"
                        >
                          <SFListNumber size={14} />
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('h1')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer ${
                            activeFormats.headingLevel === 1
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Tiêu đề lớn H1 (# + Space)"
                          aria-label="Tiêu đề H1"
                        >
                          <span className="font-semibold text-[14px] tracking-[-0.03em] leading-none select-none">H1</span>
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('h2')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer ${
                            activeFormats.headingLevel === 2
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Tiêu đề mục H2 (## + Space)"
                          aria-label="Tiêu đề H2"
                        >
                          <span className="font-medium text-[12px] tracking-[-0.02em] leading-none select-none">H2</span>
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleApplyFormat('h3')}
                          className={`w-7 h-7 rounded-full active:scale-90 flex items-center justify-center transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer ${
                            activeFormats.headingLevel === 3
                              ? 'bg-[#0071e3] text-white shadow-xs'
                              : 'text-[#1d1d1f] dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                          title="Tiêu đề phụ H3 (### + Space)"
                          aria-label="Tiêu đề H3"
                        >
                          <span className="font-normal text-[10px] tracking-[-0.01em] leading-none select-none">H3</span>
                        </button>
                      </div>

                      {/* Apple Writing Tools Button & Contextual Popover */}
                      <div ref={floatingAiContainerRef} className="relative pl-0.5">
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (writingToolLoading) {
                              toast('Đang có tác vụ AI đang xử lý. Vui lòng đợi hoặc bấm Hủy.', { icon: '⏳', id: 'writing-busy' });
                              return;
                            }
                            setShowFloatingAiMenu((prev) => !prev);
                          }}
                          className={`w-7 h-7 rounded-full flex items-center justify-center transition-[transform,opacity] duration-200 cursor-pointer active:scale-90 relative overflow-hidden group ${
                            showFloatingAiMenu
                              ? 'bg-[#0071e3] text-white shadow-xs scale-105'
                              : 'bg-black/[0.05] dark:bg-white/[0.1] hover:bg-black/10 dark:hover:bg-white/15 text-[#1d1d1f] dark:text-white border border-black/[0.08] dark:border-white/[0.12] shadow-2xs hover:scale-105'
                          }`}
                          title={showFloatingAiMenu ? 'Đóng Writing Tools' : 'Công cụ soạn thảo AI'}
                          aria-label="Công cụ soạn thảo AI"
                        >
                          <SFWandAndSparkles size={13.5} />
                        </button>

                        {/* Apple Writing Tools Contextual Menu — Tự động tính chiều cao để không bao giờ bị cắt xén ngoài đỉnh/đáy */}
                        {floatingAiPresence.shouldRender && (
                          <div
                            onMouseDown={(e) => {
                              if (!(e.target as HTMLElement).closest('button, input')) {
                                e.preventDefault();
                              }
                            }}
                            style={{
                              maxHeight: toolbarCoords.maxMenuHeight ? `${toolbarCoords.maxMenuHeight}px` : '220px',
                            }}
                            className={`absolute right-0 w-60 rounded-[20px] bg-white/95 dark:bg-[#1e1e24]/95 backdrop-blur-2xl border border-black/10 dark:border-white/15 shadow-[0_24px_60px_-8px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.06),inset_0_1px_1px_rgba(255,255,255,0.9)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_1px_rgba(255,255,255,0.15)] p-1.5 z-50 space-y-0.5 text-left overflow-y-auto overscroll-y-contain touch-pan-y scrollbar-none select-none ${
                              toolbarCoords.openMenuUp
                                ? (floatingAiPresence.isExiting ? 'bottom-full mb-2 apple-popover-close-br' : 'bottom-full mb-2 apple-popover-br')
                                : (floatingAiPresence.isExiting ? 'top-full mt-2 apple-popover-close-tr' : 'top-full mt-2 apple-popover-tr')
                            }`}
                          >
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('summarize')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center shrink-0">
                                <SFDocument size={12.5} />
                              </div>
                              <span className="truncate">Tóm tắt nội dung</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('keypoints')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                                <SFListBullet size={12.5} />
                              </div>
                              <span className="truncate">Rút ra ý chính</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('professional')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                                <SFBriefcase size={12.5} />
                              </div>
                              <span className="truncate">Viết chuyên nghiệp</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('concise')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                                <SFTextQuote size={12.5} />
                              </div>
                              <span className="truncate">Viết ngắn gọn, súc tích</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('proofread')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                                <SFCheckmarkCircle size={12.5} />
                              </div>
                              <span className="truncate">Sửa chính tả & câu từ</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('expand')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                                <SFSquareAndPencil size={12.5} />
                              </div>
                              <span className="truncate">Mở rộng & phát triển ý</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('action_items')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                                <SFCheckmarkSquare size={12.5} />
                              </div>
                              <span className="truncate">Liệt kê việc cần làm</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('translate_en')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                                <SFGlobe size={12.5} />
                              </div>
                              <span className="truncate">Dịch sang tiếng Anh</span>
                            </button>

                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleExecuteSelectedWritingTool('translate_vi')}
                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/5 dark:hover:bg-white/10 active:scale-[0.98] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer"
                            >
                              <div className="w-5.5 h-5.5 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
                                <SFGlobe size={12.5} />
                              </div>
                              <span className="truncate">Dịch sang tiếng Việt</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Bottom Quick Tools Bar - Apple Liquid Glass Dock — ẨN trong compact mode */}
              {!isCompactWindow && (
              <div className="pt-3 border-t border-black/[0.04] dark:border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
                {/* Left: Content Insertion & Quick Tools (Tách biệt hoàn toàn: Chỉ hiển thị trong chế độ Ghi chú văn bản) */}
                {editorMode === 'checklist' ? (
                  <div className="flex items-center gap-2 text-[12px] text-[#86868b] dark:text-[#a1a1a6] font-medium select-none pl-1">
                    <SFCheckmarkSquare size={14} className="text-[#0071e3] dark:text-[#2997ff]" />
                    <span>To-do • Danh sách việc cần làm</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handlePickImages}
                      accept="image/*"
                      multiple
                      className="hidden"
                    />
                    <input
                      type="file"
                      ref={attachmentInputRef}
                      onChange={handlePickFiles}
                      multiple
                      className="hidden"
                    />

                    {/* 1. Nút Thêm hình ảnh riêng biệt (Tăng kích thước icon, sáng button khi hover, không đổi viền) */}
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.12] dark:hover:bg-white/[0.18] hover:brightness-110 hover:scale-105 text-[#0071e3] dark:text-[#2997ff] border border-black/[0.05] dark:border-white/[0.08] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-90 shadow-2xs hover:shadow-xs"
                      title="Chèn hình ảnh trực tiếp vào văn bản (Hỗ trợ kéo thả & dán)"
                      aria-label="Thêm hình ảnh"
                    >
                      <SFPhotoBadgePlus size={18} />
                    </button>

                    {/* 2. Nút Cắt màn hình Snipping Tool riêng biệt (Sáng button khi hover, không đổi viền) */}
                    <button
                      type="button"
                      disabled={isCapturingScreen}
                      onClick={handleStartSnipping}
                      className={`w-8 h-8 rounded-full flex items-center justify-center border border-black/[0.05] dark:border-white/[0.08] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-90 shadow-2xs ${
                        isCapturingScreen
                          ? 'bg-amber-500/25 text-amber-600 animate-pulse'
                          : 'bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.12] dark:hover:bg-white/[0.18] hover:brightness-110 hover:scale-105 text-amber-500 dark:text-amber-400 hover:shadow-xs'
                      }`}
                      title="Cắt màn hình nhanh và chèn thẳng vào văn bản (Snipping Tool)"
                      aria-label="Cắt màn hình"
                    >
                      <SFScissors size={15.5} />
                    </button>

                    {/* 3. Nút Đính kèm tệp tin đa dạng (Sáng button khi hover, không đổi viền) */}
                    <button
                      type="button"
                      onClick={() => attachmentInputRef.current?.click()}
                      className="w-8 h-8 rounded-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.12] dark:hover:bg-white/[0.18] hover:brightness-110 hover:scale-105 text-emerald-600 dark:text-emerald-400 border border-black/[0.05] dark:border-white/[0.08] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-90 shadow-2xs hover:shadow-xs"
                      title="Đính kèm tệp tin đa dạng (PDF, Word, Excel, ZIP, Text... vào văn bản)"
                      aria-label="Đính kèm tệp tin"
                    >
                      <SFPaperclip size={15.5} />
                    </button>
                  </div>
                )}

                {/* Right: Templates, Copy Zalo, Copy Raw & Delete */}
                <div className="inline-flex items-center gap-1 p-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.08] shrink-0 shadow-2xs relative" ref={templatesMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowZaloMenu(false);
                      setShowTemplatesMenu((prev) => !prev);
                    }}
                    className={`h-8 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[11.5px] font-semibold transition-[transform,opacity,background-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-95 ${
                      showTemplatesMenu
                        ? 'bg-[#0071e3]/15 text-[#0066cc] dark:text-[#2997ff]'
                        : 'text-[#555558] dark:text-[#d1d1d6] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-white dark:hover:bg-[#2c2c2e] hover:shadow-xs'
                    }`}
                    title={editorMode === 'checklist' ? 'Chọn mẫu To-do công việc hoặc tự tạo mẫu' : 'Chọn mẫu ghi chú công việc hoặc tự tạo mẫu'}
                    aria-label="Mẫu ghi chú và To-do"
                    aria-expanded={showTemplatesMenu}
                  >
                    <SFListBulletClipboard size={13.5} className="text-[#0066cc] dark:text-[#2997ff]" />
                    <span className="hidden sm:inline">Mẫu</span>
                  </button>

                  {templatesPresence.shouldRender && (() => {
                    const currentModeType: 'note' | 'checklist' = editorMode === 'checklist' ? 'checklist' : 'note';
                    const modeTemplates = getTemplatesForMode(currentModeType, customTemplates);
                    return (
                      <div
                        data-testid="templates-popover"
                        className={`absolute right-0 bottom-full mb-2 w-[328px] max-w-[calc(100vw-2rem)] rounded-[22px] bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl border border-black/[0.08] dark:border-white/14 p-2 shadow-[0_24px_56px_-10px_rgba(0,0,0,0.22),0_4px_16px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.7)] dark:shadow-[0_24px_56px_-10px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)] z-[10020] ${templatesPresence.isExiting ? 'apple-popover-close-br pointer-events-none' : 'apple-popover-br'}`}
                      >
                        <div className="max-h-[364px] overflow-y-auto space-y-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                          {modeTemplates.map((tpl) => (
                            <div
                              key={tpl.id}
                              className="group/tpl flex items-center gap-1 rounded-[13px] hover:bg-[#0071e3]/[0.075] dark:hover:bg-[#2997ff]/14 transition-colors duration-150 pr-1.5"
                            >
                              <button
                                type="button"
                                onClick={() => void handleApplyTemplate(tpl, 'smart')}
                                className="flex-1 min-w-0 flex items-center gap-2.5 text-left px-2 py-2 cursor-pointer"
                                title={`Tạo ${currentModeType === 'checklist' ? 'To-do' : 'ghi chú'} mới từ mẫu "${tpl.name}" (không làm mất dữ liệu hiện tại)`}
                              >
                                {renderTemplateIcon(tpl.icon, tpl.color)}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[13px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] group-hover/tpl:text-[#0066cc] dark:group-hover/tpl:text-[#5ac8fa] truncate transition-colors">
                                      {tpl.name}
                                    </span>
                                    {tpl.isCustom && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#0071e3]/10 text-[#0066cc] dark:text-[#64d2ff] font-medium shrink-0">
                                        Của tôi
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11.5px] leading-snug text-[#86868b] dark:text-[#98989f] truncate mt-0.5">
                                    {tpl.subtitle}
                                  </p>
                                </div>
                              </button>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleApplyTemplate(tpl, 'append');
                                  }}
                                  className="h-6 px-2 rounded-full inline-flex items-center gap-1 text-[10.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#0066cc] dark:hover:text-[#4da6ff] bg-black/[0.04] dark:bg-white/[0.07] hover:bg-white dark:hover:bg-white/14 opacity-0 group-hover/tpl:opacity-100 focus-visible:opacity-100 transition-[opacity,background-color,color,transform] duration-150 active:scale-95 cursor-pointer"
                                  title="Chèn nối tiếp vào cuối trang hiện tại (giữ nguyên dữ liệu cũ)"
                                  aria-label={`Chèn nối tiếp mẫu ${tpl.name}`}
                                >
                                  <SFPlus size={9.5} />
                                  <span>Nối</span>
                                </button>
                                {tpl.isCustom && (
                                  <button
                                    type="button"
                                    onClick={(e) => handleDeleteCustomTemplate(tpl, e)}
                                    className="w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-rose-500 hover:bg-rose-500/10 opacity-70 group-hover/tpl:opacity-100 transition-all cursor-pointer"
                                    title="Xóa mẫu tùy chỉnh này"
                                    aria-label={`Xóa mẫu ${tpl.name}`}
                                  >
                                    <SFTrash size={11} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="mt-2 pt-2 border-t border-black/[0.06] dark:border-white/10 grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={handleOpenSaveCurrentAsTemplate}
                            className="h-8.5 px-3 rounded-[11px] inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] active:scale-[0.98] transition-[transform,background-color] duration-150 cursor-pointer"
                          >
                            <SFDocumentOnDocument size={12.5} className="text-[#0071e3] dark:text-[#4da6ff]" />
                            <span>Lưu làm mẫu</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleOpenNewCustomTemplate}
                            className="h-8.5 px-3 rounded-[11px] inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold tracking-[-0.01em] text-[#0066cc] dark:text-[#4da6ff] bg-[#0071e3]/[0.1] hover:bg-[#0071e3]/[0.16] active:scale-[0.98] transition-[transform,background-color] duration-150 cursor-pointer"
                          >
                            <SFPlus size={12} />
                            <span>Tạo mẫu mới</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => {
                      setShowTemplatesMenu(false);
                      setShowZaloMenu((prev) => !prev);
                    }}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer hover:scale-105 active:scale-90 ${
                      copiedZalo
                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 shadow-xs scale-105'
                        : showZaloMenu
                        ? 'bg-[#0071e3]/15 text-[#0066cc] dark:text-[#2997ff]'
                        : 'text-[#0066cc] dark:text-[#2997ff] hover:bg-white dark:hover:bg-[#2c2c2e] hover:shadow-xs'
                    }`}
                    title={copiedZalo ? 'Đã sao chép tin nhắn chuẩn Zalo!' : 'Sao chép tin nhắn chuẩn Zalo công việc'}
                    aria-label="Sao chép tin nhắn chuẩn Zalo"
                    aria-expanded={showZaloMenu}
                  >
                    {copiedZalo ? (
                      <SFCheckmark size={14.5} className="text-[#34c759]" />
                    ) : (
                      <SFMessage size={14.5} />
                    )}
                  </button>

                  {zaloMenuPresence.shouldRender && (
                    <div
                      data-testid="zalo-copy-popover"
                      className={`absolute right-0 bottom-full mb-2 w-64 max-w-[calc(100vw-2rem)] rounded-[18px] bg-white/96 dark:bg-[#1c1c24]/96 backdrop-blur-2xl border border-black/[0.08] dark:border-white/14 p-1.5 shadow-[0_20px_48px_-8px_rgba(0,0,0,0.24),0_4px_12px_rgba(0,0,0,0.08)] z-[10020] ${zaloMenuPresence.isExiting ? 'apple-popover-close-br pointer-events-none' : 'apple-popover-br'}`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleCopyZaloMessage('work')}
                        className="w-full text-left px-2.5 py-2 rounded-[12px] hover:bg-[#0071e3]/[0.08] dark:hover:bg-[#2997ff]/15 transition-colors cursor-pointer group/zalo"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white group-hover/zalo:text-[#0066cc] dark:group-hover/zalo:text-[#4da6ff]">
                            Tin nhắn Zalo công việc
                          </span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#0071e3]/12 text-[#0066cc] dark:text-[#4da6ff]">
                            Chuẩn
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                          Có tiêu đề ngày, tiến độ, giờ hẹn &amp; lời kết lịch sự
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyZaloMessage('compact')}
                        className="w-full text-left px-2.5 py-2 rounded-[12px] hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                      >
                        <div className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white">
                          Bản gọn nhanh
                        </div>
                        <p className="text-[11px] text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                          Chỉ tiêu đề &amp; nội dung sạch, dán gửi ngay
                        </p>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleCopyNote}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer hover:scale-105 active:scale-90 ${
                      copied
                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 shadow-xs scale-105'
                        : 'text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-white dark:hover:bg-[#2c2c2e] hover:shadow-xs'
                    }`}
                    title={copied ? 'Đã sao chép nội dung!' : 'Sao chép toàn bộ nội dung ghi chú'}
                    aria-label="Sao chép nội dung"
                  >
                    {copied ? (
                      <SFCheckmark size={15} className="text-[#34c759] animate-in zoom-in-75 duration-150" />
                    ) : (
                      <SFSquareOnSquare size={15} />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (activeNote) {
                        setNoteToDelete({ id: activeNote.id, title: activeNote.title?.trim() || 'Ghi chú hiện tại' });
                      }
                    }}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#76767b] hover:text-rose-600 hover:bg-rose-500/15 hover:scale-105 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring touch-manipulation cursor-pointer active:scale-90 hover:shadow-xs"
                    title="Xóa ghi chú này"
                    aria-label="Xóa ghi chú"
                  >
                    <SFTrash size={15} />
                  </button>
                </div>
              </div>
              )} {/* end !isCompactWindow bottom dock */}
            </div>
            )
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-[#76767b]">
              <SFDocument size={40} className="opacity-30 mb-2" />
              <p className="text-sm font-medium">Chưa có ghi chú nào</p>
              <button
                type="button"
                onClick={() => handleCreateNewNote(typeFilter === 'checklist' ? 'checklist' : 'note')}
                className={`mt-3 px-4 py-1.5 rounded-full text-white text-xs font-semibold shadow-xs transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-95 ${
                  typeFilter === 'checklist'
                    ? 'bg-[#0071e3] hover:bg-[#0077ed]'
                    : 'bg-amber-500 hover:bg-amber-600'
                }`}
              >
                {typeFilter === 'checklist' ? 'Tạo To-do ngay' : 'Tạo ghi chú ngay'}
              </button>
            </div>
          )}

                  </div>
      </div>

      {/* ─────────────────── Apple Liquid Glass Master Reminder Modal (Apple Liquid Glass Blur & Translucency) ─────────────────── */}
      <AppleLiquidDialog
        isOpen={Boolean(showReminderModal && activeNote)}
        onClose={() => setShowReminderModal(false)}
        zIndex={10005}
        title="Cài lịch nhắc nhở"
        overlayClassName="p-4"
        contentClassName="w-full max-w-[460px] max-h-[85vh] flex flex-col bg-white/90 dark:bg-[#1c1c24]/90 backdrop-blur-2xl rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] overflow-hidden text-left"
      >
        {activeNote && (
          <>
        {/* Fixed Header */}
        <div className="p-4 sm:px-5 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between shrink-0 bg-black/[0.01] dark:bg-white/[0.02]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-b from-amber-500/20 to-amber-600/10 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-500/20 shadow-2xs shrink-0">
              <SFBellBadge size={16} />
            </div>
            <div className="min-w-0">
              <h4 className="font-semibold text-[14.5px] text-[#1d1d1f] dark:text-white leading-tight truncate">
                Cài Lịch Nhắc Nhở
              </h4>
              <p className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] truncate mt-0.5">
                {activeNote?.title ? `Cho "${activeNote.title}"` : 'Hẹn giờ thông báo tự động'}
              </p>
            </div>
          </div>
          <CloseButton
            onClick={() => setShowReminderModal(false)}
            size="sm"
          />
        </div>

        {/* Scrollable Body with Ultra-Thin Apple Scrollbar */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-black/15 dark:[&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-black/25">
          {/* Section 1: Quick Presets */}
          <div className="space-y-2">
            <label className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 block">
              <SFWandAndSparkles size={13} className="text-amber-500" />
              <span>Gợi ý thời gian nhanh</span>
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => handleApplyPreset(30)}
                className="px-3 py-2 rounded-xl text-[12px] font-medium bg-black/[0.03] dark:bg-white/[0.06] hover:bg-amber-500/15 text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-amber-700 dark:hover:text-amber-300 transition-[transform,opacity,background-color,border-color,color,box-shadow] text-left border border-black/[0.06] dark:border-white/10 hover:border-amber-500/30 cursor-pointer shadow-2xs active:scale-[0.98]"
              >
                ⚡ Sau 30 phút nữa
              </button>
              {(() => {
                const nowDate = new Date();
                const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
                if (nowMinutes < 14 * 60 + 55) {
                  return (
                    <button
                      type="button"
                      onClick={() => handleApplyPresetTime(15, 0)}
                      className="px-3 py-2 rounded-xl text-[12px] font-medium bg-black/[0.03] dark:bg-white/[0.06] hover:bg-amber-500/15 text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-amber-700 dark:hover:text-amber-300 transition-[transform,opacity,background-color,border-color,color,box-shadow] text-left border border-black/[0.06] dark:border-white/10 hover:border-amber-500/30 cursor-pointer shadow-2xs active:scale-[0.98]"
                    >
                      ☀️ Chiều nay 15:00
                    </button>
                  );
                }
                if (nowMinutes < 17 * 60 + 55) {
                  return (
                    <button
                      type="button"
                      onClick={() => handleApplyPresetTime(18, 0)}
                      className="px-3 py-2 rounded-xl text-[12px] font-medium bg-black/[0.03] dark:bg-white/[0.06] hover:bg-amber-500/15 text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-amber-700 dark:hover:text-amber-300 transition-[transform,opacity,background-color,border-color,color,box-shadow] text-left border border-black/[0.06] dark:border-white/10 hover:border-amber-500/30 cursor-pointer shadow-2xs active:scale-[0.98]"
                    >
                      🌆 Cuối ngày 18:00
                    </button>
                  );
                }
                return (
                  <button
                    type="button"
                    onClick={() => handleApplyPreset(60)}
                    className="px-3 py-2 rounded-xl text-[12px] font-medium bg-black/[0.03] dark:bg-white/[0.06] hover:bg-amber-500/15 text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-amber-700 dark:hover:text-amber-300 transition-[transform,opacity,background-color,border-color,color,box-shadow] text-left border border-black/[0.06] dark:border-white/10 hover:border-amber-500/30 cursor-pointer shadow-2xs active:scale-[0.98]"
                  >
                    ⏱️ Sau 1 giờ nữa
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={() => handleApplyPresetTime(9, 0, true)}
                className="px-3 py-2 rounded-xl text-[12px] font-medium bg-black/[0.03] dark:bg-white/[0.06] hover:bg-amber-500/15 text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-amber-700 dark:hover:text-amber-300 transition-[transform,opacity,background-color,border-color,color,box-shadow] text-left border border-black/[0.06] dark:border-white/10 hover:border-amber-500/30 cursor-pointer shadow-2xs active:scale-[0.98]"
              >
                🌅 Sáng mai 09:00
              </button>
              <button
                type="button"
                onClick={handleApplyNextMonday}
                className="px-3 py-2 rounded-xl text-[12px] font-medium bg-black/[0.03] dark:bg-white/[0.06] hover:bg-amber-500/15 text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-amber-700 dark:hover:text-amber-300 transition-[transform,opacity,background-color,border-color,color,box-shadow] text-left border border-black/[0.06] dark:border-white/10 hover:border-amber-500/30 cursor-pointer shadow-2xs active:scale-[0.98]"
              >
                📅 Thứ Hai tới 08:30
              </button>
            </div>
          </div>

          {/* Section 2: Custom Date & Time Picker */}
          <div className="space-y-2">
            <label className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] flex items-center gap-1.5 block">
              <SFClock size={13} className="text-[#0071e3] dark:text-[#2997ff]" />
              <span>Thời gian nhắc hẹn cụ thể</span>
            </label>
            <AppleDateTimePicker
              value={reminderDate}
              onChange={setReminderDate}
            />
          </div>

          {/* Section 4: Notification Channels */}
          <div className="pt-3 border-t border-black/[0.06] dark:border-white/10 space-y-3">
            <label className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] block">
              Kênh nhận thông báo
            </label>

            {/* Option 1: Desktop Browser Notification */}
            <div className="flex items-center justify-between p-3 rounded-2xl bg-black/[0.02] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/10 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-xl bg-[#0071e3]/15 text-[#0071e3] flex items-center justify-center shrink-0">
                  <SFBell size={14} />
                </div>
                <div>
                  <div className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white">
                    Thông báo màn hình (Desktop)
                  </div>
                  <div className="text-[11px] text-[#86868b] dark:text-[#a1a1a6]">
                    Hiện popup và phát chuông khi đến hạn
                  </div>
                </div>
              </div>
              <AppleSwitch
                checked={reminderDesktop}
                onChange={setReminderDesktop}
                size="sm"
                title="Bật/tắt thông báo màn hình"
              />
            </div>

            {/* Option 2: Email Notification */}
            <div className="p-3 rounded-2xl bg-black/[0.02] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                    <SFEnvelope size={14} />
                  </div>
                  <div>
                    <div className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white">
                      Gửi email nhắc nhở tự động
                    </div>
                    <div className="text-[11px] text-[#86868b] dark:text-[#a1a1a6]">
                      Nhận thư nhắc việc đến hòm thư của bạn
                    </div>
                  </div>
                </div>
                <AppleSwitch
                  checked={reminderNotifyEmail}
                  onChange={setReminderNotifyEmail}
                  size="sm"
                  title="Bật/tắt gửi email nhắc nhở"
                />
              </div>

              {reminderNotifyEmail && (
                <div className="pt-2 border-t border-black/[0.04] dark:border-white/10 space-y-2 animate-in fade-in duration-150">
                  <div className="flex items-center gap-2">
                    <input
                      type="email"
                      value={reminderEmail}
                      onChange={(e) => setReminderEmail(e.target.value)}
                      placeholder="Địa chỉ email nhận (VD: your_email@gmail.com)"
                      className="flex-1 px-3 py-2 rounded-xl text-[12px] bg-white dark:bg-black/20 border border-black/15 dark:border-white/20 outline-none focus:border-[#0071e3] text-[#1d1d1f] dark:text-white shadow-2xs"
                    />
                    <button
                      type="button"
                      disabled={isSendingTestEmail}
                      onClick={handleSendTestEmail}
                      className="px-3 py-2 rounded-xl text-[11.5px] font-medium bg-[#0071e3]/10 hover:bg-[#0071e3]/20 text-[#0071e3] dark:text-[#2997ff] border border-[#0071e3]/20 flex items-center gap-1.5 transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer disabled:opacity-50 shrink-0"
                      title="Gửi thử một email mẫu để kiểm tra hòm thư"
                    >
                      {isSendingTestEmail ? <SFArrowClockwise size={12} className="animate-spin" /> : <SFPaperplaneFill size={12} />}
                      <span>Gửi thử</span>
                    </button>
                  </div>

                  {/* SMTP status indicator & inline configuration */}
                  <div className="flex items-center justify-between text-[11px] px-1 text-[#1d1d1f] dark:text-white font-medium">
                    <span className="flex items-center gap-1">
                      <span className={`w-1.5 h-1.5 rounded-full ${smtpStatus?.configured ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                      <span>
                        {smtpStatus?.configured
                          ? `Máy chủ gửi thư: ${smtpStatus.smtpUser || 'Đã kích hoạt'}`
                          : 'Chưa cấu hình máy chủ gửi Gmail'}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSmtpConfig(!showSmtpConfig)}
                      className="text-[#0071e3] hover:underline font-medium cursor-pointer"
                    >
                      {showSmtpConfig ? 'Ẩn cấu hình' : 'Cấu hình SMTP'}
                    </button>
                  </div>

                  {showSmtpConfig && (
                    <div className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 space-y-2 animate-in fade-in duration-150">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[11.5px] text-[#1d1d1f] dark:text-white">
                          Cài đặt Gmail App Password
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowSmtpConfig(false)}
                          className="text-[#86868b] hover:text-[#1d1d1f] text-[11px]"
                        >
                          Đóng
                        </button>
                      </div>
                      <p className="text-[11px] text-[#86868b] leading-tight">
                        Nhập tài khoản Gmail và Mật khẩu ứng dụng (Google App Password 16 chữ cái) để hệ thống gửi thư:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <input
                          type="email"
                          value={smtpEmailInput}
                          onChange={(e) => setSmtpEmailInput(e.target.value)}
                          placeholder="Email gửi (VD: mygmail@gmail.com)"
                          className="px-2.5 py-1.5 rounded-lg text-[11.5px] bg-white dark:bg-black/30 border border-black/15 dark:border-white/20 outline-none"
                        />
                        <input
                          type="password"
                          value={smtpPassInput}
                          onChange={(e) => setSmtpPassInput(e.target.value)}
                          placeholder="Mật khẩu ứng dụng (16 ký tự)"
                          className="px-2.5 py-1.5 rounded-lg text-[11.5px] bg-white dark:bg-black/30 border border-black/15 dark:border-white/20 outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={isConfiguringSmtp}
                        onClick={handleSaveSmtpConfig}
                        className="w-full py-1.5 rounded-lg bg-[#0071e3] text-white font-semibold text-[11.5px] hover:bg-[#0077ed] transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer disabled:opacity-50"
                      >
                        {isConfiguringSmtp ? 'Đang kiểm tra kết nối...' : 'Lưu & Kích hoạt gửi thư'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Fixed Pinned Footer */}
        <div className="p-3.5 sm:px-5 border-t border-black/[0.06] dark:border-white/10 shrink-0 bg-black/[0.01] dark:bg-white/[0.02] flex items-center justify-between gap-2">
          {activeNote.reminderAt ? (
            <button
              type="button"
              onClick={handleRemoveNoteReminder}
              className="px-3 py-1.5 rounded-full text-[12px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              Hủy lịch ghi chú
            </button>
          ) : <div />}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowReminderModal(false)}
              className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={handleSaveReminder}
              className="px-4.5 py-1.5 rounded-full text-[12px] font-semibold bg-[#0071e3] hover:bg-[#0077ed] text-white shadow-xs transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-95 whitespace-nowrap"
            >
              Lưu lịch nhắc
            </button>
          </div>
        </div>
        </>
        )}
      </AppleLiquidDialog>

      {/* ─────────────────── Dedicated Apple HIG To-do Item Reminder Modal ─────────────────── */}
      <AppleLiquidDialog
        isOpen={Boolean(todoReminderTarget)}
        onClose={() => setTodoReminderTarget(null)}
        zIndex={10006}
        title="Hẹn giờ nhắc việc"
        overlayClassName="p-4"
        contentClassName="w-full max-w-[392px] flex flex-col bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] overflow-hidden text-left"
      >
        {todoReminderTarget && (() => {
          const buildEvening = () => {
            const d = new Date();
            d.setHours(18, 0, 0, 0);
            if (d.getTime() <= Date.now()) d.setHours(21, 0, 0, 0);
            return toDatetimeLocal(d);
          };
          const buildTomorrowMorning = () => {
            const d = new Date();
            d.setDate(d.getDate() + 1);
            d.setHours(9, 0, 0, 0);
            return toDatetimeLocal(d);
          };
          const buildTomorrowAfternoon = () => {
            const d = new Date();
            d.setDate(d.getDate() + 1);
            d.setHours(14, 0, 0, 0);
            return toDatetimeLocal(d);
          };
          const buildInOneHour = () => toDatetimeLocal(new Date(Date.now() + 60 * 60 * 1000));

          const eveningVal = buildEvening();
          const tomorrowMorningVal = buildTomorrowMorning();
          const tomorrowAfternoonVal = buildTomorrowAfternoon();
          const eveningLabel = eveningVal.slice(11, 16);

          const quickPresets = [
            {
              key: 'evening',
              label: 'Tối nay',
              time: eveningLabel,
              icon: <SFMoon size={14} />,
              active: todoReminderTarget.reminderAt === eveningVal,
              onSelect: () =>
                setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildEvening() } : null)),
            },
            {
              key: 'morning',
              label: 'Sáng mai',
              time: '09:00',
              icon: <SFSunrise size={14} />,
              active: todoReminderTarget.reminderAt === tomorrowMorningVal,
              onSelect: () =>
                setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildTomorrowMorning() } : null)),
            },
            {
              key: 'afternoon',
              label: 'Chiều mai',
              time: '14:00',
              icon: <SFSunMax size={14} />,
              active: todoReminderTarget.reminderAt === tomorrowAfternoonVal,
              onSelect: () =>
                setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildTomorrowAfternoon() } : null)),
            },
            {
              key: 'one-hour',
              label: 'Sau 1 giờ',
              time: '+60 phút',
              icon: <SFClock size={14} />,
              active: false,
              onSelect: () =>
                setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: buildInOneHour() } : null)),
            },
          ];

          return (
            <>
              {/* Header */}
              <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-3 shrink-0 bg-black/[0.01] dark:bg-white/[0.02]">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-2xl bg-[#0071e3]/12 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/15 shrink-0">
                    <SFBell size={16.5} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-semibold text-[15px] tracking-[-0.01em] text-[#1d1d1f] dark:text-white leading-tight truncate">
                      Hẹn giờ nhắc việc
                    </h4>
                    <p className="flex items-center gap-1.5 text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] truncate mt-0.5 max-w-[248px]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0071e3] dark:bg-[#2997ff] shrink-0" />
                      <span className="truncate">{todoReminderTarget.taskText || 'Việc cần làm'}</span>
                    </p>
                  </div>
                </div>
                <CloseButton
                  onClick={() => setTodoReminderTarget(null)}
                  size="sm"
                />
              </div>

              {/* Body */}
              <div className="px-5 py-4 space-y-4">
                {/* Quick Preset Tiles (Apple Reminders SF Symbols) */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#86868b] dark:text-[#98989f] px-0.5">
                    Gợi ý nhanh
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {quickPresets.map((preset) => (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={preset.onSelect}
                        className={`flex items-center gap-2.5 px-3 py-2.5 rounded-[14px] border text-left transition-[transform,background-color,border-color,color] duration-150 ease-spring active:scale-[0.98] cursor-pointer ${
                          preset.active
                            ? 'bg-[#0071e3]/12 dark:bg-[#2997ff]/20 border-[#0071e3]/35 dark:border-[#2997ff]/45 text-[#0066cc] dark:text-[#64d2ff]'
                            : 'bg-black/[0.025] dark:bg-white/[0.045] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] border-black/[0.06] dark:border-white/10 text-[#1d1d1f] dark:text-white'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                            preset.active
                              ? 'bg-[#0071e3] text-white'
                              : 'bg-white dark:bg-white/10 text-[#0071e3] dark:text-[#2997ff] shadow-2xs'
                          }`}
                        >
                          {preset.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[12.5px] font-semibold leading-tight truncate">
                            {preset.label}
                          </span>
                          <span className="block text-[11px] tabular-nums text-[#6e6e73] dark:text-[#98989f] mt-0.5">
                            {preset.time}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Date & Time Picker */}
                <div className="space-y-2">
                  <label className="block text-[11px] font-semibold uppercase tracking-[0.04em] text-[#86868b] dark:text-[#98989f] px-0.5">
                    Ngày &amp; giờ tùy chỉnh
                  </label>
                  <AppleDateTimePicker
                    value={todoReminderTarget.reminderAt}
                    onChange={(newVal) =>
                      setTodoReminderTarget((prev) => (prev ? { ...prev, reminderAt: newVal } : null))
                    }
                  />
                </div>
              </div>

              {/* Footer Actions */}
              <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-2 shrink-0 bg-black/[0.01] dark:bg-white/[0.02]">
                {todoReminderTarget.reminderAt ? (
                  <button
                    type="button"
                    onClick={() => {
                      handleSaveIndividualTaskReminder(
                        todoReminderTarget.lineIndex,
                        todoReminderTarget.taskId,
                        todoReminderTarget.taskText,
                        null
                      );
                      setTodoReminderTarget(null);
                    }}
                    className="px-3 py-1.5 rounded-full text-[12px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer active:scale-95"
                  >
                    Xóa lịch nhắc
                  </button>
                ) : <div />}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTodoReminderTarget(null)}
                    className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!todoReminderTarget.reminderAt) {
                        toast.error('Vui lòng chọn thời gian nhắc việc!');
                        return;
                      }
                      handleSaveIndividualTaskReminder(
                        todoReminderTarget.lineIndex,
                        todoReminderTarget.taskId,
                        todoReminderTarget.taskText,
                        todoReminderTarget.reminderAt,
                        activeNote?.reminderEmail || reminderEmail,
                        activeNote?.reminderNotifyEmail ?? reminderNotifyEmail
                      );
                      setTodoReminderTarget(null);
                    }}
                    className="px-4 py-1.5 rounded-full text-[12px] font-semibold bg-[#0071e3] hover:bg-[#0077ed] text-white shadow-xs transition-[transform,opacity,background-color,border-color,color,box-shadow] cursor-pointer active:scale-95 whitespace-nowrap"
                  >
                    Lưu lịch nhắc
                  </button>
                </div>
              </div>
            </>
          );
        })()}
      </AppleLiquidDialog>

      {/* ─────────────────── Apple HIG Custom Template Editor Modal ─────────────────── */}
      <AppleLiquidDialog
        isOpen={showCustomTemplateModal}
        onClose={() => setShowCustomTemplateModal(false)}
        zIndex={10008}
        title={templateDraft.id ? 'Chỉnh sửa mẫu' : 'Lưu mẫu tùy chỉnh'}
        overlayClassName="p-4"
        contentClassName="w-full max-w-[448px] flex flex-col bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.18),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.1)] overflow-hidden text-left"
      >
        <div className="px-5 py-4 border-b border-black/[0.06] dark:border-white/10 flex items-center justify-between gap-3 bg-black/[0.01] dark:bg-white/[0.02]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[12px] bg-[#0071e3]/12 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/15 shrink-0">
              <SFListBulletClipboard size={16} />
            </div>
            <div className="min-w-0">
              <h4 className="font-semibold text-[15px] tracking-[-0.015em] text-[#1d1d1f] dark:text-white leading-tight truncate">
                {templateDraft.id ? 'Chỉnh sửa mẫu' : 'Lưu mẫu tùy chỉnh'}
              </h4>
              <p className="text-[12px] tracking-[-0.005em] text-[#6e6e73] dark:text-[#a1a1a6] truncate mt-0.5">
                Dùng lại nhanh cho các công việc lặp lại
              </p>
            </div>
          </div>
          <CloseButton onClick={() => setShowCustomTemplateModal(false)} size="sm" />
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Apple Sliding Pill Segmented Control */}
          <div className="space-y-1.5">
            <label className="block text-[12px] font-medium tracking-[-0.01em] text-[#515154] dark:text-[#a1a1a6] px-0.5">
              Loại mẫu
            </label>
            <div
              role="tablist"
              aria-label="Chọn loại mẫu"
              className="relative grid grid-cols-2 p-1 rounded-full bg-black/[0.055] dark:bg-white/[0.08] border border-black/[0.05] dark:border-white/10 select-none"
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-white dark:bg-[#2c2c34] shadow-[0_1px_4px_rgba(0,0,0,0.12),0_0.5px_1px_rgba(0,0,0,0.06)] transition-transform duration-250 ease-spring ${
                  templateDraft.noteType === 'checklist' ? 'translate-x-full' : 'translate-x-0'
                }`}
              />
              {(['note', 'checklist'] as const).map((typeOpt) => {
                const active = templateDraft.noteType === typeOpt;
                return (
                  <button
                    key={typeOpt}
                    role="tab"
                    aria-selected={active}
                    type="button"
                    onClick={() => setTemplateDraft((prev) => ({ ...prev, noteType: typeOpt }))}
                    className={`relative z-10 h-8 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium tracking-[-0.01em] transition-colors duration-200 cursor-pointer ${
                      active
                        ? 'text-[#0071e3] dark:text-[#4da6ff] font-semibold'
                        : 'text-[#6e6e73] dark:text-[#a1a1a6] hover:text-[#1d1d1f] dark:hover:text-white'
                    }`}
                  >
                    {typeOpt === 'note' ? (
                      <SFSquareAndPencil size={13} />
                    ) : (
                      <SFCheckmarkSquare size={13} />
                    )}
                    <span>{typeOpt === 'note' ? 'Ghi chú' : 'To-do'}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium tracking-[-0.01em] text-[#515154] dark:text-[#a1a1a6] px-0.5">
                Tên mẫu
              </label>
              <input
                type="text"
                value={templateDraft.name}
                onChange={(e) => setTemplateDraft((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="VD: Báo cáo tồn đầu tuần"
                className="w-full h-9.5 px-3 rounded-[11px] bg-white/85 dark:bg-white/[0.06] border border-black/[0.1] dark:border-white/12 text-[13px] tracking-[-0.01em] text-[#1d1d1f] dark:text-white placeholder:text-[#8e8e93] shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none focus:ring-3 focus:ring-[#0071e3]/20 focus:border-[#0071e3] transition-[border-color,box-shadow] duration-150"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium tracking-[-0.01em] text-[#515154] dark:text-[#a1a1a6] px-0.5">
                Mô tả ngắn
              </label>
              <input
                type="text"
                value={templateDraft.subtitle}
                onChange={(e) => setTemplateDraft((prev) => ({ ...prev, subtitle: e.target.value }))}
                placeholder="Hiển thị trong menu Mẫu"
                className="w-full h-9.5 px-3 rounded-[11px] bg-white/85 dark:bg-white/[0.06] border border-black/[0.1] dark:border-white/12 text-[13px] tracking-[-0.01em] text-[#1d1d1f] dark:text-white placeholder:text-[#8e8e93] shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none focus:ring-3 focus:ring-[#0071e3]/20 focus:border-[#0071e3] transition-[border-color,box-shadow] duration-150"
              />
            </div>
          </div>

          <div key={templateDraft.noteType} className="space-y-1.5 animate-in fade-in duration-200">
            <label className="block text-[12px] font-medium tracking-[-0.01em] text-[#515154] dark:text-[#a1a1a6] px-0.5">
              {templateDraft.noteType === 'checklist'
                ? 'Danh sách đầu việc (mỗi dòng 1 việc)'
                : 'Nội dung mẫu'}
            </label>
            <textarea
              rows={5}
              value={templateDraft.bodyText}
              onChange={(e) => setTemplateDraft((prev) => ({ ...prev, bodyText: e.target.value }))}
              placeholder={
                templateDraft.noteType === 'checklist'
                  ? 'Kiểm tra tồn kho 7 ngày\nGửi PO cho NCC trước 11h\nXác nhận lịch giao với cửa hàng'
                  : 'Nhà cung cấp:\nMã SP / Tên SP:\nGhi chú xử lý:'
              }
              className="w-full p-3 rounded-[14px] bg-white/85 dark:bg-white/[0.06] border border-black/[0.1] dark:border-white/12 text-[13px] leading-relaxed tracking-[-0.01em] text-[#1d1d1f] dark:text-white placeholder:text-[#8e8e93] shadow-[inset_0_1px_2px_rgba(0,0,0,0.03)] focus:outline-none focus:ring-3 focus:ring-[#0071e3]/20 focus:border-[#0071e3] transition-[border-color,box-shadow] duration-150 resize-none"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-black/[0.06] dark:border-white/10 flex items-center justify-end gap-2 bg-black/[0.01] dark:bg-white/[0.02]">
          <button
            type="button"
            onClick={() => setShowCustomTemplateModal(false)}
            className="px-4 py-1.5 rounded-full text-[12.5px] font-medium tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={handleSaveTemplateDraft}
            className="px-4.5 py-1.5 rounded-full text-[12.5px] font-semibold tracking-[-0.01em] bg-[#0071e3] hover:bg-[#0077ed] text-white shadow-xs transition-[transform,background-color] duration-150 cursor-pointer active:scale-95"
          >
            Lưu mẫu
          </button>
        </div>
      </AppleLiquidDialog>

      {/* ─────────────────── Apple PIN Lock Config Modal (Apple Liquid Glass Blur & Translucency) ─────────────────── */}
      <AppleLiquidDialog
        isOpen={Boolean(showLockConfigModal && activeNote && (!activeNote.isLocked || unlockedNoteIds.includes(activeNote.id)))}
        onClose={() => {
          setShowLockConfigModal(false);
          setLockCurrentPassword('');
          setLockNewPassword('');
          setLockConfirmPassword('');
          setLockConfigMismatch(false);
        }}
        zIndex={10015}
        title="Cài đặt mã PIN"
        overlayClassName="p-4"
        contentClassName={cn(
          "w-full max-w-[340px] bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-5 relative cursor-default",
          lockConfigMismatch && "apple-shake"
        )}
      >
        <div
          onClick={(e) => {
            e.stopPropagation();
            const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
            input?.focus();
          }}
          className="space-y-4"
        >
          {/* Header */}
          <div className="space-y-1.5 pointer-events-none">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-[#0071e3]/15 to-[#0071e3]/5 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center border border-[#0071e3]/20 shadow-xs mx-auto mb-2">
              <SFLock size={22} />
            </div>
            <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
              {activeNote?.isLocked ? 'Đổi mã PIN bảo vệ' : 'Cài mã PIN bảo vệ'}
            </h3>
            <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
              {activeNote?.isLocked && lockCurrentPassword.length < 6
                ? lockConfigMismatch
                  ? 'Mã PIN hiện tại không đúng! Vui lòng thử lại'
                  : 'Nhập mã PIN 6 số hiện tại để xác thực'
                : lockNewPassword.length < 6
                ? 'Nhập mã PIN 6 số mới'
                : lockConfigMismatch
                ? 'Mã xác nhận không khớp! Vui lòng nhập lại'
                : 'Nhập lại mã PIN mới để xác nhận'}
            </p>
          </div>

          {/* 6 Visual PIN Dots */}
          <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
            {Array.from({ length: 6 }).map((_, i) => {
              const isVerifyingOld = Boolean(activeNote?.isLocked && lockCurrentPassword.length < 6);
              const isConfirming = !isVerifyingOld && lockNewPassword.length === 6;
              const currentPin = isVerifyingOld
                ? lockCurrentPassword
                : isConfirming
                ? lockConfirmPassword
                : lockNewPassword;
              const isFilled = i < currentPin.length;
              return (
                <div
                  key={i}
                  className={cn(
                    "w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150",
                    lockConfigMismatch
                      ? "bg-rose-500 shadow-xs scale-110"
                      : isFilled
                      ? "bg-[#0071e3] dark:bg-[#2997ff] shadow-xs scale-110"
                      : "border-2 border-black/20 dark:border-white/25 bg-transparent"
                  )}
                />
              );
            })}

            {/* Hidden active input covering dots area with autoFocus & strictly digits only */}
            <input
              id="apple-pin-config-input"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoFocus
              value={
                activeNote?.isLocked && lockCurrentPassword.length < 6
                  ? lockCurrentPassword
                  : lockNewPassword.length < 6
                  ? lockNewPassword
                  : lockConfirmPassword
              }
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setShowLockConfigModal(false);
                  setLockCurrentPassword('');
                  setLockNewPassword('');
                  setLockConfirmPassword('');
                  setLockConfigMismatch(false);
                  return;
                }
                if (e.key === 'Backspace') {
                  // Allow backing out to previous PIN step when current step input is empty
                  const isStep1 = Boolean(activeNote?.isLocked && lockCurrentPassword.length < 6);
                  const isStep2 = !isStep1 && lockNewPassword.length < 6;
                  if (!isStep1 && !isStep2 && lockConfirmPassword.length === 0 && lockNewPassword.length > 0) {
                    e.preventDefault();
                    setLockNewPassword((prev) => prev.slice(0, -1));
                    setLockConfigMismatch(false);
                  } else if (isStep2 && lockNewPassword.length === 0 && activeNote?.isLocked && lockCurrentPassword.length > 0) {
                    e.preventDefault();
                    setLockCurrentPassword((prev) => prev.slice(0, -1));
                    setLockConfigMismatch(false);
                  }
                }
              }}
              onChange={async (e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                setLockConfigMismatch(false);

                // Step 1: Verify Current PIN if note is currently locked
                if (activeNote?.isLocked && lockCurrentPassword.length < 6) {
                  setLockCurrentPassword(digits);
                  if (digits.length === 6) {
                    const { valid, needsUpgrade } = await verifyNotePassword(digits, activeNote.password);
                    if (valid) {
                      if (needsUpgrade) {
                        const upgradedHash = await hashNotePasswordV2(digits);
                        updateActiveNote({ password: upgradedHash });
                      }
                      playAppleChime();
                      setLockConfigMismatch(false);
                    } else {
                      setLockConfigMismatch(true);
                      toast.error('Mã PIN hiện tại không chính xác!', { id: 'note-old-pin-err' });
                      setTimeout(() => {
                        setLockCurrentPassword('');
                        setLockConfigMismatch(false);
                        const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
                        input?.focus();
                      }, 600);
                    }
                  }
                  return;
                }

                // Step 2: Enter new PIN
                if (lockNewPassword.length < 6) {
                  setLockNewPassword(digits);
                  return;
                }

                // Step 3: Confirm new PIN
                setLockConfirmPassword(digits);
                if (digits.length === 6) {
                  if (digits === lockNewPassword) {
                    handleSaveLockPassword(lockNewPassword, digits);
                  } else {
                    setLockConfigMismatch(true);
                    toast.error('Mã xác nhận không khớp! Đang làm mới...', { id: 'note-lock-err' });
                    setTimeout(() => {
                      setLockConfirmPassword('');
                      setLockConfigMismatch(false);
                      const input = document.getElementById('apple-pin-config-input') as HTMLInputElement | null;
                      input?.focus();
                    }, 500);
                  }
                }
              }}
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            />
          </div>

          {/* Sub-step indicator pill */}
          <div className="flex items-center justify-center">
            <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06] text-[#86868b] dark:text-[#a1a1a6]">
              {activeNote?.isLocked
                ? lockCurrentPassword.length < 6
                  ? 'Bước 1/3: Xác thực PIN cũ'
                  : lockNewPassword.length < 6
                  ? 'Bước 2/3: Đặt PIN mới'
                  : 'Bước 3/3: Xác nhận lại PIN mới'
                : lockNewPassword.length < 6
                ? 'Bước 1/2: Đặt PIN mới'
                : 'Bước 2/2: Xác nhận lại PIN'}
            </span>
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-between pt-2 border-t border-black/[0.06] dark:border-white/10">
            {activeNote?.isLocked ? (
              <button
                type="button"
                onClick={() => {
                  setShowLockConfigModal(false);
                  setLockCurrentPassword('');
                  setLockNewPassword('');
                  setLockConfirmPassword('');
                  setLockConfigMismatch(false);
                  setLockRemoveInput('');
                  setLockRemoveMismatch(false);
                  setShowLockRemoveModal(true);
                }}
                className="text-[12px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
              >
                Gỡ khóa bảo vệ
              </button>
            ) : (
              <div />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowLockConfigModal(false);
                  setLockCurrentPassword('');
                  setLockNewPassword('');
                  setLockConfirmPassword('');
                  setLockConfigMismatch(false);
                }}
                className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
              >
                Hủy
              </button>
            </div>
          </div>
        </div>
      </AppleLiquidDialog>

      {/* ─────────────────── Apple Liquid Glass Remove Note PIN Modal (Strictly Requires Current 6-digit PIN) ─────────────────── */}
      <AppleLiquidDialog
        isOpen={Boolean(showLockRemoveModal && activeNote && activeNote.isLocked)}
        onClose={() => {
          setShowLockRemoveModal(false);
          setLockRemoveInput('');
          setLockRemoveMismatch(false);
        }}
        zIndex={10025}
        title="Gỡ bỏ mật khẩu ghi chú"
        overlayClassName="p-4"
        contentClassName={cn(
          "w-full max-w-[340px] bg-white/95 dark:bg-[#1c1c24]/95 backdrop-blur-2xl rounded-[26px] border border-white/60 dark:border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.16),0_2px_8px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.8)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.7),0_2px_8px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] p-6 text-center space-y-4 relative cursor-default",
          lockRemoveMismatch && "apple-shake"
        )}
      >
        <div
          onClick={(e) => {
            e.stopPropagation();
            const input = document.getElementById('apple-note-pin-remove-input') as HTMLInputElement | null;
            input?.focus();
          }}
          className="space-y-4"
        >
          {/* Header Icon */}
          <div className="space-y-1.5 pointer-events-none">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-rose-500/15 to-rose-500/5 text-rose-600 dark:text-rose-400 flex items-center justify-center border border-rose-500/20 shadow-xs mx-auto mb-2">
              <SFLockOpen size={22} />
            </div>
            <h3 className="font-semibold text-[16px] text-[#1d1d1f] dark:text-white leading-tight">
              Xác nhận gỡ mã PIN
            </h3>
            <p className="text-[12px] text-[#86868b] dark:text-[#a1a1a6] min-h-[18px]">
              {lockRemoveMismatch
                ? 'Mã PIN hiện tại không đúng! Vui lòng thử lại'
                : 'Nhập mã PIN 6 số hiện tại để gỡ bỏ bảo vệ'}
            </p>
          </div>

          {/* 6 Visual Apple Passcode Dots */}
          <div className="flex items-center justify-center gap-3.5 my-3 cursor-pointer relative py-2">
            {Array.from({ length: 6 }).map((_, i) => {
              const isFilled = i < lockRemoveInput.length;
              return (
                <div
                  key={i}
                  className={cn(
                    "w-4 h-4 rounded-full transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150",
                    lockRemoveMismatch
                      ? "bg-rose-500 shadow-xs scale-110"
                      : isFilled
                      ? "bg-[#0071e3] dark:bg-[#2997ff] shadow-xs scale-110"
                      : "border-2 border-black/20 dark:border-white/25 bg-transparent"
                  )}
                />
              );
            })}

            {/* Hidden Active Input for True Numeric Keypad / Keyboard capture */}
            <input
              id="apple-note-pin-remove-input"
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoFocus
              value={lockRemoveInput}
              onKeyDown={async (e) => {
                if (['Backspace', 'Tab', 'Escape'].includes(e.key)) {
                  if (e.key === 'Escape') {
                    setShowLockRemoveModal(false);
                    setLockRemoveInput('');
                    setLockRemoveMismatch(false);
                  }
                  if (e.key === 'Backspace') {
                    e.preventDefault();
                    setLockRemoveInput((prev) => prev.slice(0, -1));
                    setLockRemoveMismatch(false);
                  }
                  return;
                }
                if (!/^[0-9]$/.test(e.key)) {
                  e.preventDefault();
                  return;
                }
                e.preventDefault();
                const digit = e.key;
                if (lockRemoveInput.length < 6) {
                  const nextVal = lockRemoveInput + digit;
                  setLockRemoveInput(nextVal);
                  if (nextVal.length === 6) {
                    const { valid } = await verifyNotePassword(nextVal, activeNote?.password);
                    if (valid && activeNote) {
                      updateActiveNote({ isLocked: false, password: '' });
                      setUnlockedNoteIds((prev) => prev.filter((id) => id !== activeNote.id));
                      setShowLockRemoveModal(false);
                      setLockRemoveInput('');
                      setLockRemoveMismatch(false);
                      playAppleChime();
                      toast.success('🛡️ Đã gỡ bỏ mật khẩu ghi chú thành công!', { id: 'note-lock-removed' });
                    } else {
                      setLockRemoveMismatch(true);
                      toast.error('Mã PIN không chính xác! Đang làm mới...', { id: 'note-pin-remove-err' });
                      setTimeout(() => {
                        setLockRemoveInput('');
                        setLockRemoveMismatch(false);
                        const input = document.getElementById('apple-note-pin-remove-input') as HTMLInputElement | null;
                        input?.focus();
                      }, 600);
                    }
                  }
                }
              }}
              onChange={() => {}}
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            />
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-end pt-2 border-t border-black/[0.06] dark:border-white/10">
            <button
              type="button"
              onClick={() => {
                setShowLockRemoveModal(false);
                setLockRemoveInput('');
                setLockRemoveMismatch(false);
              }}
              className="px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.04] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.14] border border-black/5 dark:border-white/10 transition-colors cursor-pointer active:scale-95"
            >
              Hủy
            </button>
          </div>
        </div>
      </AppleLiquidDialog>


      {/* ─────────────────── Snipping Tool Interactive Overlay ─────────────────── */}
      {snippingSnapshot && (
        <SnippingToolOverlay
          snapshotDataUrl={snippingSnapshot}
          onCropComplete={handleSnippingCropComplete}
          onCancel={() => setSnippingSnapshot(null)}
        />
      )}



      {/* ─────────────────── Liquid Glass Full-Size Image Lightbox Portal ─────────────────── */}
      {lightboxPresence.shouldRender &&
        (() => {
          const activeImg = lightboxImage || lastLightboxImageRef.current;
          if (!activeImg) return null;
          const liveTextHasText = liveTextStatus.fullText.trim().length > 0;
          const liveTextInteractive = liveTextEnabled && liveTextHasText;
          const liveTextScanning = liveTextStatus.state === 'scanning';
          const liveTextRefining = liveTextStatus.state === 'refining';
          const liveTextError = liveTextStatus.state === 'error';
          return createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Xem ảnh chi tiết"
              onClick={(e) => {
                if (e.target === e.currentTarget && !lightboxPresence.isExiting) {
                  e.stopPropagation();
                  setLightboxImage(null);
                  handleResetLightboxZoom();
                }
              }}
              className={cn(
                "fixed inset-0 z-[10002] bg-black/82 dark:bg-black/90 backdrop-blur-md flex flex-col items-center justify-between p-4 sm:p-6 select-none will-change-[opacity]",
                lightboxPresence.isExiting
                  ? "liquid-backdrop-exit pointer-events-none"
                  : "liquid-backdrop-enter pointer-events-auto"
              )}
            >
              {/* Top Floating Pill Capsule Toolbar — Unified Apple Dark Pro Studio */}
              <header
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "w-full max-w-2xl flex items-center justify-between gap-2 px-3 py-1.5 rounded-full bg-[#16161b]/88 backdrop-blur-3xl border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.16)] text-white shrink-0 z-20 antialiased transition-[transform,opacity] duration-200 ease-spring",
                  lightboxPresence.isExiting
                    ? "-translate-y-4 opacity-0 scale-95 pointer-events-none"
                    : "translate-y-0 opacity-100 scale-100"
                )}
              >
                <div className="flex items-center gap-2 min-w-0 pl-0.5 pr-2">
                  <div className="w-7 h-7 rounded-full bg-white/[0.08] flex items-center justify-center text-white/80 shrink-0">
                    <SFPhoto size={13.5} />
                  </div>
                  <span className="text-[13px] font-semibold tracking-[-0.015em] truncate max-w-[200px] sm:max-w-xs text-white/95">
                    {(() => {
                      const raw = activeImg.name?.trim();
                      if (!raw) return 'Ảnh ghi chú';
                      const stem = raw.replace(/\.[^/.]+$/, '');
                      if (
                        !stem ||
                        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(stem) ||
                        /^[0-9a-f_-]{16,}$/i.test(stem) ||
                        /^(?:img|image|photo|note[-_]?img|attachment|upload|paste)[-_]?\d{8,}[a-z0-9_-]*$/i.test(stem)
                      ) {
                        return 'Ảnh ghi chú';
                      }
                      return raw;
                    })()}
                  </span>
                  {activeImg.size && (
                    <span className="text-[11px] font-medium tabular-nums text-white/55 bg-white/[0.07] px-2 py-0.5 rounded-full shrink-0">
                      {formatFileSize(activeImg.size)}
                    </span>
                  )}
                </div>

                {/* Unified Borderless Ghost Controls — 100% consistent with ImageEditor Studio Dock */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsEditingImage(true)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Chỉnh sửa ảnh (Bút vẽ, Dạ quang, Text, Cắt ảnh) - Phím E"
                  >
                    <SFPencil size={14} />
                  </button>

                  {/* Spotlight Toggle: Highlight ALL recognized text blocks in the image (Zalo-style) */}
                  <button
                    type="button"
                    disabled={liveTextScanning || !liveTextHasText}
                    onClick={() => {
                      if (!liveTextEnabled) setLiveTextEnabled(true);
                      setLiveTextHighlightAll((prev) => !prev);
                    }}
                    aria-pressed={liveTextHighlightAll}
                    aria-label={liveTextHighlightAll ? 'Tắt làm nổi bật chữ trong ảnh' : 'Làm nổi bật toàn bộ chữ trong ảnh'}
                    className={cn(
                      "relative w-8 h-8 rounded-full flex items-center justify-center active:scale-90 transition-[transform,background-color,color,opacity] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0 disabled:opacity-40 disabled:cursor-not-allowed",
                      liveTextHighlightAll && liveTextHasText
                        ? "bg-[#0A84FF] text-white shadow-[0_0_14px_rgba(10,132,255,0.45)]"
                        : liveTextHasText
                        ? "bg-white/[0.08] hover:bg-white/16 text-white/90"
                        : "text-white/55 hover:text-white hover:bg-white/12"
                    )}
                    title={
                      liveTextScanning
                        ? 'Đang nhận diện chữ trong ảnh...'
                        : !liveTextHasText
                        ? 'Chưa phát hiện chữ trong ảnh này'
                        : liveTextHighlightAll
                        ? 'Đang làm nổi bật toàn bộ chữ — bấm để tắt'
                        : liveTextRefining
                        ? 'Làm nổi bật toàn bộ chữ trong ảnh (đang tinh chỉnh dấu...)'
                        : 'Làm nổi bật toàn bộ chữ trong ảnh'
                    }
                  >
                    <SFTextBelowPhoto size={14} />
                    {liveTextScanning && (
                      <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#0A84FF] ring-2 ring-[#16161b] animate-pulse" />
                    )}
                  </button>

                  {/* Unified Apple Photos-style OCR Extractor Trigger */}
                  <button
                    type="button"
                    onClick={() => {
                      if (liveTextError) {
                        setLiveTextRetryToken((t) => t + 1);
                        return;
                      }
                      if (liveTextHasText) {
                        setShowOcrPanel((prev) => !prev);
                      }
                    }}
                    disabled={liveTextScanning || (!liveTextHasText && !liveTextError)}
                    aria-expanded={showOcrPanel}
                    className={cn(
                      "h-8 px-3 rounded-full flex items-center gap-1.5 transition-[transform,background-color,color,opacity] duration-180 ease-spring active:scale-95 touch-manipulation cursor-pointer shrink-0 text-[12px] font-semibold tracking-[-0.01em] disabled:opacity-45 disabled:cursor-not-allowed",
                      liveTextError
                        ? "bg-amber-500/24 hover:bg-amber-500/34 text-amber-200"
                        : showOcrPanel && liveTextHasText
                        ? "bg-[#0A84FF] text-white shadow-[0_2px_10px_rgba(10,132,255,0.4)]"
                        : liveTextHasText
                        ? "bg-[#0A84FF]/24 hover:bg-[#0A84FF]/36 text-[#8AC4FF]"
                        : "bg-white/[0.07] text-white/65"
                    )}
                    title={
                      liveTextScanning
                        ? 'Đang nhận diện chữ trong ảnh...'
                        : liveTextError
                        ? `${liveTextStatus.error || 'Lỗi nhận diện chữ'} — Bấm để quét lại`
                        : liveTextHasText
                        ? `Mở bảng trích xuất ${liveTextStatus.lineCount} dòng chữ, bảng Excel & liên kết`
                        : 'Không tìm thấy chữ trong ảnh này'
                    }
                  >
                    {liveTextScanning ? (
                      <SFArrowClockwise size={12} className="animate-spin shrink-0" />
                    ) : liveTextError ? (
                      <SFArrowClockwise size={12} className="shrink-0" />
                    ) : (
                      <SFDocumentOnDocument size={12.5} className="shrink-0" />
                    )}
                    <span className="hidden sm:inline whitespace-nowrap">
                      {liveTextScanning
                        ? 'Đang đọc...'
                        : liveTextError
                        ? 'Quét lại'
                        : liveTextHasText && liveTextStatus.lineCount > 0
                        ? `Trích xuất (${liveTextStatus.lineCount})`
                        : 'Trích xuất'}
                    </span>
                  </button>

                  <span className="w-px h-4 bg-white/12 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    onClick={() => handleCopyImage(activeImg)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Sao chép ảnh"
                  >
                    <SFSquareOnSquare size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadImage(activeImg.url, activeImg.name)}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/12 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Tải ảnh về máy"
                  >
                    <SFArrowDownToLine size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      handleDeleteImage(activeImg.id, activeImg.url);
                      setLightboxImage(null);
                      handleResetLightboxZoom();
                    }}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white/75 hover:text-[#FF453A] hover:bg-[#FF453A]/15 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Xóa ảnh khỏi ghi chú"
                  >
                    <SFTrash size={14} />
                  </button>

                  <span className="w-px h-4 bg-white/12 mx-0.5 shrink-0" />

                  <button
                    type="button"
                    onClick={() => {
                      setShowOcrPanel(false);
                      setLightboxImage(null);
                      handleResetLightboxZoom();
                    }}
                    aria-label="Đóng xem ảnh"
                    className="w-8 h-8 rounded-full flex items-center justify-center bg-white/[0.08] hover:bg-white/[0.16] text-white/85 hover:text-white active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shrink-0"
                    title="Đóng xem ảnh (Esc)"
                  >
                    <SFXmark size={13} />
                  </button>
                </div>
              </header>

              {/* Flex Split Stage: Image centers cleanly while Apple Side Inspector docks on right */}
              <div className="flex-1 min-h-0 w-full flex flex-col lg:flex-row items-stretch relative overflow-hidden">
              {/* Main Stage with Floating Image & Chevrons & Outside Click Listener */}
              <main
                onClick={(e) => {
                  if (e.target === e.currentTarget && !lightboxPresence.isExiting) {
                    e.stopPropagation();
                    setShowOcrPanel(false);
                    setLightboxImage(null);
                    handleResetLightboxZoom();
                  }
                }}
                className="flex-1 min-w-0 min-h-0 flex items-center justify-center relative my-2 overflow-hidden cursor-zoom-out"
              >
                {/* Previous Image Chevron */}
                {noteImages.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePrevImage();
                    }}
                    className={cn(
                      "absolute left-4 sm:left-8 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 active:scale-90 text-white backdrop-blur-md border border-white/18 flex items-center justify-center transition-[transform,opacity,background-color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shadow-lg z-20",
                      lightboxPresence.isExiting && "opacity-0 scale-90 pointer-events-none"
                    )}
                    title="Ảnh trước (Phím Mũi tên trái)"
                  >
                    <SFChevronLeft size={18} />
                  </button>
                )}

                <div
                  className={cn(
                    "relative flex items-center justify-center max-w-full max-h-full will-change-[transform,opacity]",
                    lightboxPresence.isExiting
                      ? "apple-lightbox-stage-exit pointer-events-none"
                      : "apple-lightbox-stage-enter pointer-events-auto"
                  )}
                  onWheel={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const delta = e.deltaY < 0 ? 0.2 : -0.2;
                    setLightboxZoom((z) => {
                      const next = Math.min(4, Math.max(0.5, +(z + delta).toFixed(2)));
                      if (next <= 1) {
                        setLightboxPan({ x: 0, y: 0 });
                      }
                      return next;
                    });
                  }}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      if (liveTextInteractive) return;
                      e.stopPropagation();
                      handleToggleDoubleZoom();
                    }}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return; // Only left mouse button
                      if (liveTextInteractive) {
                        // Allow native drag-to-select on LiveTextOverlay spans without hijacking pan
                        return;
                      }
                      e.preventDefault();
                      e.stopPropagation();
                      setIsLightboxPanning(true);
                      lightboxPanStartRef.current = {
                        startX: e.clientX,
                        startY: e.clientY,
                        originX: lightboxPan.x,
                        originY: lightboxPan.y,
                      };
                    }}
                    style={{
                      transform: `translate3d(${lightboxPan.x}px, ${lightboxPan.y}px, 0) scale(${lightboxZoom})`,
                      cursor: liveTextInteractive
                        ? 'text'
                        : lightboxZoom > 1
                        ? isLightboxPanning
                          ? 'grabbing'
                          : 'grab'
                        : 'zoom-in',
                      transition: isLightboxPanning
                        ? 'none'
                        : 'transform var(--motion-duration-popover) var(--motion-ease-spring)',
                    }}
                    className="relative inline-flex items-center justify-center rounded-2xl shadow-[0_24px_80px_rgba(0,0,0,0.85),0_4px_16px_rgba(0,0,0,0.5)] border border-white/15 will-change-transform overflow-hidden"
                  >
                    <img
                      ref={lightboxImgRef}
                      src={activeImg.url}
                      alt={activeImg.name || 'Ảnh chi tiết'}
                      draggable={false}
                      onError={(e) => {
                        // Self-Healing: Nếu url bị lỗi (ví dụ blob URL hết hạn sau khi F5),
                        // tự động tìm ảnh thay thế từ noteImages dạng base64 dataUrl
                        const imgEl = e.currentTarget;
                        const fallback = noteImages.find(
                          (item) => (item.id === activeImg.id || item.name === activeImg.name) && item.url?.startsWith('data:image/')
                        );
                        if (fallback?.url) {
                          imgEl.src = fallback.url;
                        }
                      }}
                      className="block w-auto h-auto max-h-[calc(100vh-170px)] max-w-[90vw] object-contain select-none pointer-events-none"
                    />
                    <LiveTextOverlay
                      imageId={activeImg.id}
                      imageUrl={activeImg.url}
                      imageRef={lightboxImgRef}
                      enabled={liveTextEnabled}
                      highlightAll={liveTextHighlightAll}
                      retryToken={liveTextRetryToken}
                      onStatusChange={setLiveTextStatus}
                    />
                  </div>
                </div>

                {/* Next Image Chevron */}
                {noteImages.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNextImage();
                    }}
                    className={cn(
                      "absolute right-4 sm:right-8 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-white/12 hover:bg-white/25 active:scale-90 text-white backdrop-blur-md border border-white/18 flex items-center justify-center transition-[transform,opacity,background-color] duration-180 ease-spring hover:scale-105 touch-manipulation cursor-pointer shadow-lg z-20",
                      lightboxPresence.isExiting && "opacity-0 scale-90 pointer-events-none"
                    )}
                    title="Ảnh kế tiếp (Phím Mũi tên phải)"
                  >
                    <SFChevronRight size={18} />
                  </button>
                )}
              </main>

              {/* Apple macOS Preview / Photos Side Inspector for Live Text & Smart Entities */}
              {ocrPanelPresence.shouldRender && liveTextHasText && (() => {
                const allChips = liveTextStatus.smartChips || [];
                const urlChips = allChips.filter((c) => c.type === 'url');
                const emailChips = allChips.filter((c) => c.type === 'email');
                const phoneChips = allChips.filter((c) => c.type === 'phone');
                const storeChips = allChips.filter((c) => c.type === 'store');
                const totalEntities = allChips.length;
                const rawLines = (ocrDraftText || liveTextStatus.fullText || '')
                  .split('\n')
                  .map((l) => l.trim())
                  .filter(Boolean);
                const q = ocrSearchQuery.trim().toLowerCase();
                const filteredLines = q
                  ? rawLines.filter((l) => l.toLowerCase().includes(q))
                  : rawLines;

                return (
                  <aside
                    data-testid="ocr-extractor-panel"
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      "w-full lg:w-[392px] max-h-[52vh] lg:max-h-full shrink-0 lg:my-2 lg:mr-3 rounded-t-[24px] lg:rounded-[22px] bg-[#16161d]/94 backdrop-blur-2xl border border-white/14 shadow-[0_24px_60px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.12)] text-white flex flex-col overflow-hidden z-30 pointer-events-auto transition-[transform,opacity] duration-200 ease-spring",
                      ocrPanelPresence.isExiting
                        ? "translate-y-4 lg:translate-y-0 lg:translate-x-6 opacity-0 pointer-events-none"
                        : "translate-y-0 lg:translate-x-0 opacity-100"
                    )}
                  >
                    {/* Inspector Header */}
                    <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13.5px] font-semibold tracking-[-0.015em] text-white truncate">
                          Trích xuất văn bản
                        </span>
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0",
                            liveTextStatus.engine === 'gemini'
                              ? "bg-[#0A84FF]/25 text-[#7CC4FF]"
                              : "bg-white/12 text-white/75"
                          )}
                        >
                          {liveTextStatus.engine === 'gemini' ? 'AI Vision' : 'Offline OCR'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setLiveTextRetryToken((t) => t + 1)}
                          className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/12 transition-colors cursor-pointer"
                          title="Quét lại ảnh này"
                          aria-label="Quét lại OCR"
                        >
                          <SFArrowClockwise size={12.5} className={liveTextScanning ? 'animate-spin' : ''} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowOcrPanel(false)}
                          className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/12 transition-colors cursor-pointer"
                          title="Đóng bảng trích xuất"
                          aria-label="Đóng bảng trích xuất"
                        >
                          <SFXmark size={11.5} />
                        </button>
                      </div>
                    </div>

                    {/* Apple Sliding Pill Segmented Control: Thông tin nhanh vs Toàn bộ văn bản */}
                    <div className="px-3.5 pt-3 pb-2 shrink-0">
                      <div
                        role="tablist"
                        aria-label="Chế độ xem trích xuất"
                        className="relative grid grid-cols-2 p-1 rounded-full bg-white/[0.08] border border-white/10 select-none"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-[#0A84FF] shadow-[0_2px_8px_rgba(10,132,255,0.4)] transition-transform duration-250 ease-spring",
                            ocrInspectorTab === 'text' ? 'translate-x-full' : 'translate-x-0'
                          )}
                        />
                        <button
                          role="tab"
                          aria-selected={ocrInspectorTab === 'entities'}
                          type="button"
                          onClick={() => setOcrInspectorTab('entities')}
                          className={cn(
                            "relative z-10 h-7.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] transition-colors cursor-pointer",
                            ocrInspectorTab === 'entities' ? 'text-white font-semibold' : 'text-white/70 hover:text-white'
                          )}
                        >
                          <span>Thông tin nhanh</span>
                          <span className={cn("px-1.5 py-0.2 rounded-full text-[10px] tabular-nums", ocrInspectorTab === 'entities' ? 'bg-white/22 text-white' : 'bg-white/10 text-white/70')}>
                            {totalEntities}
                          </span>
                        </button>
                        <button
                          role="tab"
                          aria-selected={ocrInspectorTab === 'text'}
                          type="button"
                          onClick={() => setOcrInspectorTab('text')}
                          className={cn(
                            "relative z-10 h-7.5 rounded-full inline-flex items-center justify-center gap-1.5 text-[12px] font-medium tracking-[-0.01em] transition-colors cursor-pointer",
                            ocrInspectorTab === 'text' ? 'text-white font-semibold' : 'text-white/70 hover:text-white'
                          )}
                        >
                          <span>Văn bản</span>
                          <span className={cn("px-1.5 py-0.2 rounded-full text-[10px] tabular-nums", ocrInspectorTab === 'text' ? 'bg-white/22 text-white' : 'bg-white/10 text-white/70')}>
                            {rawLines.length}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Tab Body */}
                    <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2 space-y-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      {ocrInspectorTab === 'entities' ? (
                        totalEntities === 0 ? (
                          <div className="py-10 px-4 text-center space-y-2.5">
                            <div className="w-10 h-10 rounded-2xl bg-white/[0.07] text-white/60 flex items-center justify-center mx-auto">
                              <SFLink size={18} />
                            </div>
                            <p className="text-[12.5px] font-medium text-white/85">
                              Không tìm thấy Link, Email hay SĐT trong ảnh
                            </p>
                            <p className="text-[11.5px] text-white/55">
                              Bạn có thể xem và chép từng dòng ở tab Văn bản.
                            </p>
                            <button
                              type="button"
                              onClick={() => setOcrInspectorTab('text')}
                              className="mt-1 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/16 text-[12px] font-medium text-white transition-colors cursor-pointer"
                            >
                              Mở tab Văn bản ({rawLines.length} dòng)
                            </button>
                          </div>
                        ) : (
                          <>
                            {/* Links Group */}
                            {urlChips.length > 0 && (
                              <section className="space-y-1.5">
                                <div className="flex items-center justify-between px-1">
                                  <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-white/55">
                                    Liên kết ({urlChips.length})
                                  </span>
                                  {urlChips.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopyOcrSnippet(
                                          urlChips.map((c) => c.value).join('\n'),
                                          'group-url',
                                          `Đã chép tất cả ${urlChips.length} liên kết!`
                                        )
                                      }
                                      className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                                    >
                                      {copiedOcrKey === 'group-url' ? 'Đã chép' : 'Chép tất cả'}
                                    </button>
                                  )}
                                </div>
                                <div className="rounded-[16px] bg-white/[0.06] border border-white/10 divide-y divide-white/[0.07] overflow-hidden">
                                  {urlChips.map((chip) => {
                                    const copyKey = `url-${chip.value}`;
                                    return (
                                      <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                                        <span className="w-7 h-7 rounded-[9px] bg-[#0A84FF]/20 text-[#64D2FF] flex items-center justify-center shrink-0">
                                          <SFLink size={13} />
                                        </span>
                                        <div className="min-w-0 flex-1">
                                          <div className="text-[12.5px] font-medium text-white truncate">{chip.label}</div>
                                          <div className="text-[10.5px] text-white/45 truncate">{chip.value}</div>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => window.open(chip.value, '_blank', 'noopener,noreferrer')}
                                            className="h-7 px-2.5 rounded-full bg-[#0A84FF]/22 hover:bg-[#0A84FF]/35 text-[#8AC4FF] text-[11px] font-semibold inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                                            title={`Mở ${chip.value}`}
                                          >
                                            <span>Mở</span>
                                            <SFArrowUpRight size={10} />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => void handleCopyOcrSnippet(chip.value, copyKey, `Đã chép link ${chip.label}!`)}
                                            className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-all cursor-pointer"
                                            title="Sao chép liên kết"
                                            aria-label={`Sao chép liên kết ${chip.label}`}
                                          >
                                            {copiedOcrKey === copyKey ? <SFCheckmark size={11.5} className="text-emerald-400" /> : <SFSquareOnSquare size={12} />}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </section>
                            )}

                            {/* Emails Group */}
                            {emailChips.length > 0 && (
                              <section className="space-y-1.5">
                                <div className="flex items-center justify-between px-1">
                                  <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-white/55">
                                    Email ({emailChips.length})
                                  </span>
                                  {emailChips.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopyOcrSnippet(
                                          emailChips.map((c) => c.value).join('\n'),
                                          'group-email',
                                          `Đã chép tất cả ${emailChips.length} email!`
                                        )
                                      }
                                      className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                                    >
                                      {copiedOcrKey === 'group-email' ? 'Đã chép' : 'Chép tất cả'}
                                    </button>
                                  )}
                                </div>
                                <div className="rounded-[16px] bg-white/[0.06] border border-white/10 divide-y divide-white/[0.07] overflow-hidden">
                                  {emailChips.map((chip) => {
                                    const copyKey = `email-${chip.value}`;
                                    return (
                                      <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                                        <span className="w-7 h-7 rounded-[9px] bg-indigo-500/22 text-indigo-300 flex items-center justify-center shrink-0">
                                          <SFEnvelope size={13} />
                                        </span>
                                        <div className="min-w-0 flex-1 text-[12.5px] font-medium text-white truncate">
                                          {chip.label}
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                          <a
                                            href={`mailto:${chip.value}`}
                                            className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/90 text-[11px] font-medium inline-flex items-center active:scale-95 transition-all"
                                            title={`Gửi email tới ${chip.value}`}
                                          >
                                            Mail
                                          </a>
                                          <button
                                            type="button"
                                            onClick={() => void handleCopyOcrSnippet(chip.value, copyKey, `Đã chép email ${chip.value}!`)}
                                            className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-all cursor-pointer"
                                            title="Sao chép email"
                                            aria-label={`Sao chép email ${chip.value}`}
                                          >
                                            {copiedOcrKey === copyKey ? <SFCheckmark size={11.5} className="text-emerald-400" /> : <SFSquareOnSquare size={12} />}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </section>
                            )}

                            {/* Phones Group */}
                            {phoneChips.length > 0 && (
                              <section className="space-y-1.5">
                                <div className="flex items-center justify-between px-1">
                                  <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-white/55">
                                    Số điện thoại ({phoneChips.length})
                                  </span>
                                  {phoneChips.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopyOcrSnippet(
                                          phoneChips.map((c) => c.value).join('\n'),
                                          'group-phone',
                                          `Đã chép tất cả ${phoneChips.length} SĐT!`
                                        )
                                      }
                                      className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                                    >
                                      {copiedOcrKey === 'group-phone' ? 'Đã chép' : 'Chép tất cả'}
                                    </button>
                                  )}
                                </div>
                                <div className="rounded-[16px] bg-white/[0.06] border border-white/10 divide-y divide-white/[0.07] overflow-hidden">
                                  {phoneChips.map((chip) => {
                                    const copyKey = `phone-${chip.value}`;
                                    const isHotline = /^(?:1800|1900)/.test(chip.value);
                                    return (
                                      <div key={copyKey} className="flex items-center gap-2.5 px-3 py-2.5">
                                        <span className="w-7 h-7 rounded-[9px] bg-emerald-500/22 text-emerald-300 flex items-center justify-center shrink-0">
                                          <SFPhone size={13} />
                                        </span>
                                        <div className="min-w-0 flex-1 text-[12.5px] font-semibold tabular-nums text-white truncate">
                                          {chip.label}
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                          {!isHotline && (
                                            <button
                                              type="button"
                                              onClick={() => window.open(`https://zalo.me/${chip.value}`, '_blank', 'noopener,noreferrer')}
                                              className="h-7 px-2.5 rounded-full bg-[#0A84FF]/22 hover:bg-[#0A84FF]/35 text-[#8AC4FF] text-[11px] font-semibold inline-flex items-center active:scale-95 transition-all cursor-pointer"
                                              title={`Mở Zalo ${chip.label}`}
                                            >
                                              Zalo
                                            </button>
                                          )}
                                          <a
                                            href={`tel:${chip.value}`}
                                            className="h-7 px-2 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/90 text-[11px] font-medium inline-flex items-center active:scale-95 transition-all"
                                            title={`Gọi ${chip.label}`}
                                          >
                                            Gọi
                                          </a>
                                          <button
                                            type="button"
                                            onClick={() => void handleCopyOcrSnippet(chip.value, copyKey, `Đã chép SĐT ${chip.label}!`)}
                                            className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/16 text-white/80 hover:text-white flex items-center justify-center active:scale-90 transition-all cursor-pointer"
                                            title="Sao chép SĐT"
                                            aria-label={`Sao chép SĐT ${chip.label}`}
                                          >
                                            {copiedOcrKey === copyKey ? <SFCheckmark size={11.5} className="text-emerald-400" /> : <SFSquareOnSquare size={12} />}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </section>
                            )}

                            {/* Store Codes Group */}
                            {storeChips.length > 0 && (
                              <section className="space-y-1.5">
                                <div className="flex items-center justify-between px-1">
                                  <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-white/55">
                                    Mã cửa hàng ({storeChips.length})
                                  </span>
                                  {storeChips.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopyOcrSnippet(
                                          storeChips.map((c) => c.value).join(', '),
                                          'group-store',
                                          `Đã chép ${storeChips.length} mã cửa hàng!`
                                        )
                                      }
                                      className="text-[11px] font-medium text-[#64D2FF] hover:underline cursor-pointer"
                                    >
                                      {copiedOcrKey === 'group-store' ? 'Đã chép' : 'Chép tất cả'}
                                    </button>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {storeChips.map((chip) => {
                                    const copyKey = `store-${chip.value}`;
                                    return (
                                      <button
                                        key={copyKey}
                                        type="button"
                                        onClick={() => void handleCopyOcrSnippet(chip.value, copyKey, `Đã chép mã cửa hàng ${chip.value}!`)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-[#0A84FF]/28 border border-white/12 text-[12px] font-semibold text-white active:scale-95 transition-all cursor-pointer"
                                      >
                                        <SFBuilding2 size={11.5} className="text-[#64D2FF]" />
                                        <span>{chip.value}</span>
                                        {copiedOcrKey === copyKey && <SFCheckmark size={11} className="text-emerald-400" />}
                                      </button>
                                    );
                                  })}
                                </div>
                              </section>
                            )}
                          </>
                        )
                      ) : (
                        <div className="flex flex-col h-full space-y-2.5">
                          {/* Search + View Mode Bar */}
                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="relative flex-1">
                              <SFMagnifyingglass size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/45 pointer-events-none" />
                              <input
                                type="text"
                                value={ocrSearchQuery}
                                onChange={(e) => setOcrSearchQuery(e.target.value)}
                                placeholder="Lọc nhanh dòng chữ..."
                                className="w-full h-8 pl-8 pr-3 rounded-full bg-white/[0.08] border border-white/10 text-[12px] text-white placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#0A84FF]/45"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => setOcrTextViewMode((m) => (m === 'lines' ? 'edit' : 'lines'))}
                              className="h-8 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/15 border border-white/10 text-[11.5px] font-medium text-white/85 inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                              title={ocrTextViewMode === 'lines' ? 'Chuyển sang khung chỉnh sửa văn bản' : 'Chuyển sang danh sách chép từng dòng'}
                            >
                              {ocrTextViewMode === 'lines' ? (
                                <>
                                  <SFTextAlignleft size={11.5} />
                                  <span>Sửa</span>
                                </>
                              ) : (
                                <>
                                  <SFListBulletRectangle size={11.5} />
                                  <span>Theo dòng</span>
                                </>
                              )}
                            </button>
                          </div>

                          {ocrTextViewMode === 'lines' ? (
                            <div className="rounded-[16px] bg-white/[0.05] border border-white/10 divide-y divide-white/[0.06] overflow-hidden">
                              {filteredLines.length === 0 ? (
                                <div className="py-8 text-center text-[12px] text-white/50">
                                  Không có dòng nào khớp "{ocrSearchQuery}"
                                </div>
                              ) : (
                                filteredLines.map((line, idx) => {
                                  const lineKey = `line-${idx}`;
                                  const isCopied = copiedOcrKey === lineKey;
                                  return (
                                    <button
                                      key={lineKey}
                                      type="button"
                                      onClick={() => void handleCopyOcrSnippet(line, lineKey, 'Đã chép dòng chữ!')}
                                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-white/[0.08] active:bg-[#0A84FF]/20 transition-colors cursor-pointer group/ocrline"
                                      title="Bấm để sao chép riêng dòng này"
                                    >
                                      <span className="text-[12.5px] leading-snug text-white/90 break-words flex-1">
                                        {line}
                                      </span>
                                      <span className="w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-white/45 group-hover/ocrline:text-white group-hover/ocrline:bg-white/12 transition-colors">
                                        {isCopied ? <SFCheckmark size={11.5} className="text-emerald-400" /> : <SFSquareOnSquare size={11.5} />}
                                      </span>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          ) : (
                            <textarea
                              rows={10}
                              value={ocrDraftText}
                              onChange={(e) => setOcrDraftText(e.target.value)}
                              className="w-full flex-1 min-h-[220px] p-3 rounded-[16px] bg-black/35 border border-white/12 text-[12.5px] leading-relaxed text-white/92 placeholder:text-white/40 focus:outline-none focus:ring-2 focus:ring-[#0A84FF]/50 resize-none font-normal"
                              placeholder="Nội dung nhận diện từ ảnh..."
                            />
                          )}
                        </div>
                      )}
                    </div>

                    {/* Sticky Footer Actions */}
                    <div className="px-3.5 py-3 border-t border-white/10 bg-black/20 grid grid-cols-3 gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          const content = (ocrDraftText || liveTextStatus.fullText || '').trim();
                          if (!content) return;
                          try {
                            await navigator.clipboard.writeText(content);
                            setLiveTextCopied(true);
                            toast.success('Đã sao chép toàn bộ chữ!', { id: 'live-text-copy' });
                            if (liveTextCopiedTimerRef.current) clearTimeout(liveTextCopiedTimerRef.current);
                            liveTextCopiedTimerRef.current = setTimeout(() => setLiveTextCopied(false), 1600);
                          } catch {
                            toast.error('Không thể sao chép vào Clipboard.');
                          }
                        }}
                        className="h-8.5 px-2.5 rounded-full bg-[#0A84FF] hover:bg-[#1a8dff] text-white text-[11.5px] font-semibold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                      >
                        {liveTextCopied ? <SFCheckmark size={11.5} /> : <SFDocumentOnDocument size={11.5} />}
                        <span>{liveTextCopied ? 'Đã chép' : 'Chép chữ'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          const tabular = (liveTextStatus.tabularText || ocrDraftText || liveTextStatus.fullText || '').trim();
                          if (!tabular) return;
                          try {
                            await navigator.clipboard.writeText(tabular);
                            toast.success('Đã chép dạng bảng (dán thẳng vào Excel / Sheets)!', {
                              id: 'live-text-table-copy',
                            });
                          } catch {
                            toast.error('Không thể sao chép vào Clipboard.');
                          }
                        }}
                        className="h-8.5 px-2.5 rounded-full bg-white/10 hover:bg-white/18 text-white/90 text-[11.5px] font-medium flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                        title="Sao chép theo cột (Tab) để dán vào Excel / Sheets"
                      >
                        <span>Chép bảng</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleInsertOcrIntoActiveNote}
                        className="h-8.5 px-2.5 rounded-full bg-emerald-500/22 hover:bg-emerald-500/34 text-emerald-200 text-[11.5px] font-semibold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                        title="Chèn trực tiếp văn bản vào ghi chú hiện tại"
                      >
                        <span>Chèn Note</span>
                      </button>
                    </div>
                  </aside>
                );
              })()}
              </div>

              {/* Bottom Floating Pill - Zoom Controls, Counter & Live Text Hint */}
              <footer
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-[#14141a]/82 backdrop-blur-2xl border border-white/14 shadow-[0_14px_40px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.14)] text-white text-[12px] shrink-0 z-20 transition-[transform,opacity] duration-200 ease-spring",
                  lightboxPresence.isExiting
                    ? "translate-y-4 opacity-0 scale-95 pointer-events-none"
                    : "translate-y-0 opacity-100 scale-100"
                )}
              >
                <button
                  type="button"
                  onClick={handleZoomOutLightbox}
                  className="w-7 h-7 rounded-full hover:bg-white/18 active:scale-90 text-white/85 hover:text-white flex items-center justify-center transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer text-sm font-bold"
                  title="Thu nhỏ (-)"
                >
                  -
                </button>

                <button
                  type="button"
                  onClick={handleResetLightboxZoom}
                  className="px-2.5 py-0.5 rounded-full hover:bg-white/18 active:scale-95 text-white/85 hover:text-white transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer font-mono text-[11px]"
                  title="Tỉ lệ ban đầu 100% (Phím 0 hoặc nhấp đúp)"
                >
                  {Math.round(lightboxZoom * 100)}%
                </button>

                <button
                  type="button"
                  onClick={handleZoomInLightbox}
                  aria-label="Phóng to"
                  className="w-7 h-7 rounded-full hover:bg-white/18 active:scale-90 text-white/85 hover:text-white flex items-center justify-center transition-[transform,background-color,color] duration-180 ease-spring touch-manipulation cursor-pointer text-sm font-bold"
                  title="Phóng to (+)"
                >
                  +
                </button>

                {liveTextInteractive && liveTextHasText && (
                  <>
                    <span className="hidden md:inline-block w-[1px] h-3.5 bg-white/16" />
                    <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] text-white/70 pr-1 select-none">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#30D158]" />
                      Kéo chọn chữ · Nhấp đúp để chép dòng
                    </span>
                  </>
                )}

                {noteImages.length > 1 && (
                  <>
                    <span className="w-[1px] h-3.5 bg-white/20" />
                    <span className="font-mono text-white/70 text-[11px]">
                      {currentImageIndex + 1} / {noteImages.length}
                    </span>
                  </>
                )}
              </footer>
            </div>,
            document.body
          );
        })()}

      {/* ─────────────────── Apple QuickLook File Preview Modal ─────────────────── */}
      <FilePreviewLightbox
        isOpen={Boolean(filePreviewModal)}
        currentFilePreview={currentFilePreview}
        isPreviewFullscreen={isPreviewFullscreen}
        isPreviewLoading={isPreviewLoading}
        previewBlobUrl={previewBlobUrl}
        previewTextContent={previewTextContent}
        excelPreview={excelPreview}
        docxPreview={docxPreview}
        pptxPreview={pptxPreview}
        onClose={() => {
          setFilePreviewModal(null);
          setIsPreviewFullscreen(false);
        }}
        onToggleFullscreen={() => setIsPreviewFullscreen((prev) => !prev)}
        onSelectExcelSheet={(idx) =>
          setExcelPreview((prev) => (prev ? { ...prev, activeSheetIndex: idx } : prev))
        }
        onEditImage={(image) => {
          setLightboxImage(image);
          setIsEditingImage(true);
        }}
        onDeleteFile={handleDeleteFileFromPreview}
      />

      {/* ────────────────── Apple Markup Image Editor Modal (Lazy-loaded, kept mounted for exit animation) ────────────────── */}
      {(lightboxImage || lastLightboxImageRef.current) && hasOpenedImageEditor && (
        <React.Suspense fallback={null}>
          <ImageEditorModal
            isOpen={isEditingImage}
            onClose={() => setIsEditingImage(false)}
            image={(lightboxImage || lastLightboxImageRef.current)!}
            onSave={handleSaveEditedImage}
          />
        </React.Suspense>
      )}

      {/* Unified Apple Confirm Delete Dialog for Notes */}
      <ConfirmDeleteDialog
        isOpen={Boolean(noteToDelete)}
        title="Xóa ghi chú này?"
        message="Ghi chú và tất cả hình ảnh, tệp đính kèm liên quan sẽ bị xóa vĩnh viễn khỏi hệ thống. Hành động này không thể hoàn tác."
        itemLabel={noteToDelete?.title}
        confirmText="Xóa ghi chú"
        cancelText="Hủy"
        onConfirm={() => {
          if (noteToDelete) {
            deleteNote(noteToDelete.id);
            toast.success(`Đã xóa "${noteToDelete.title}"`);
            setNoteToDelete(null);
          }
        }}
        onCancel={() => setNoteToDelete(null)}
      />
    </>,
    document.body
  );
};
