import { useState, useCallback, useRef, useEffect } from 'react';
import type { WorkspaceTabType } from './useWorkspaceData';

export function useTableDragAndDrop(
  activeTab: WorkspaceTabType,
  onReorder: (
    type: WorkspaceTabType,
    sourceId: string,
    targetId: string,
    position: 'top' | 'bottom'
  ) => void
) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'top' | 'bottom' | null>(null);

  // Refs for active pointer/touch drag sessions so window listeners always read fresh values
  const pointerActiveRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const draggedIdRef = useRef<string | null>(null);
  const dragOverIdRef = useRef<string | null>(null);
  const dropPositionRef = useRef<'top' | 'bottom' | null>(null);

  const resetDragState = useCallback(() => {
    pointerActiveRef.current = false;
    pointerIdRef.current = null;
    draggedIdRef.current = null;
    dragOverIdRef.current = null;
    dropPositionRef.current = null;
    setDraggedId(null);
    setDragOverId(null);
    setDropPosition(null);
  }, []);

  const updateDropTargetFromPoint = useCallback((clientX: number, clientY: number) => {
    const sourceId = draggedIdRef.current;
    if (!sourceId) return;

    const el = document.elementFromPoint(clientX, clientY);
    const row = el?.closest<HTMLElement>('tr[data-row-id]');
    const targetId = row?.getAttribute('data-row-id');
    if (!row || !targetId || targetId === sourceId) {
      if (dragOverIdRef.current !== null) {
        dragOverIdRef.current = null;
        dropPositionRef.current = null;
        setDragOverId(null);
        setDropPosition(null);
      }
      return;
    }

    const rect = row.getBoundingClientRect();
    const pos: 'top' | 'bottom' = clientY > rect.top + rect.height / 2 ? 'bottom' : 'top';
    if (dragOverIdRef.current !== targetId || dropPositionRef.current !== pos) {
      dragOverIdRef.current = targetId;
      dropPositionRef.current = pos;
      setDragOverId(targetId);
      setDropPosition(pos);
    }
  }, []);

  const commitPointerDrop = useCallback(() => {
    const sourceId = draggedIdRef.current;
    const targetId = dragOverIdRef.current;
    const pos = dropPositionRef.current;
    if (sourceId && targetId && sourceId !== targetId && pos) {
      onReorder(activeTab, sourceId, targetId, pos);
    }
    resetDragState();
  }, [activeTab, onReorder, resetDragState]);

  // Pointer & touch global listeners while touch/pen drag is active
  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      if (!pointerActiveRef.current) return;
      if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return;
      if (e.cancelable) e.preventDefault();
      updateDropTargetFromPoint(e.clientX, e.clientY);
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      if (!pointerActiveRef.current) return;
      if (pointerIdRef.current !== null && e.pointerId !== pointerIdRef.current) return;
      commitPointerDrop();
    };

    const onWindowPointerCancel = () => {
      if (!pointerActiveRef.current) return;
      resetDragState();
    };

    const onWindowTouchMove = (e: TouchEvent) => {
      if (!pointerActiveRef.current) return;
      const touch = e.touches[0];
      if (!touch) return;
      if (e.cancelable) e.preventDefault();
      updateDropTargetFromPoint(touch.clientX, touch.clientY);
    };

    const onWindowTouchEnd = () => {
      if (!pointerActiveRef.current) return;
      commitPointerDrop();
    };

    const onWindowTouchCancel = () => {
      if (!pointerActiveRef.current) return;
      resetDragState();
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowTouchEnd);
    window.addEventListener('touchcancel', onWindowTouchCancel);

    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('touchend', onWindowTouchEnd);
      window.removeEventListener('touchcancel', onWindowTouchCancel);
    };
  }, [commitPointerDrop, resetDragState, updateDropTargetFromPoint]);

  const handleDragStart = useCallback((id: string, e: React.DragEvent) => {
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
    draggedIdRef.current = id;
    setDraggedId(id);
  }, []);

  const handleDragOver = useCallback(
    (id: string, e: React.DragEvent) => {
      e.preventDefault();
      const sourceId = draggedIdRef.current || draggedId;
      if (!sourceId || sourceId === id) return;
      e.dataTransfer.dropEffect = 'move';
      const rect = e.currentTarget.getBoundingClientRect();
      const isBottom = e.clientY > rect.top + rect.height / 2;
      const pos = isBottom ? 'bottom' : 'top';
      if (dragOverIdRef.current !== id || dropPositionRef.current !== pos) {
        dragOverIdRef.current = id;
        dropPositionRef.current = pos;
        setDragOverId(id);
        setDropPosition(pos);
      }
    },
    [draggedId]
  );

  const handleDragLeave = useCallback(
    (id: string, e: React.DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
      if (dragOverIdRef.current === id) {
        dragOverIdRef.current = null;
        dropPositionRef.current = null;
        setDragOverId(null);
        setDropPosition(null);
      }
    },
    []
  );

  const handleDrop = useCallback(
    (id: string, e: React.DragEvent) => {
      e.preventDefault();
      const sourceId = draggedIdRef.current || draggedId || e.dataTransfer.getData('text/plain');
      const pos = dropPositionRef.current || dropPosition || 'bottom';
      if (sourceId && sourceId !== id) {
        onReorder(activeTab, sourceId, id, pos);
      }
      resetDragState();
    },
    [activeTab, draggedId, dropPosition, onReorder, resetDragState]
  );

  const handleDragEnd = useCallback(() => {
    resetDragState();
  }, [resetDragState]);

  const handlePointerDown = useCallback((id: string, e: React.PointerEvent) => {
    // Engage unified pointer drag for primary mouse button, touch, and pen
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    pointerActiveRef.current = true;
    pointerIdRef.current = e.pointerId;
    draggedIdRef.current = id;
    setDraggedId(id);
  }, []);

  const handleTouchStart = useCallback((id: string, _e: React.TouchEvent) => {
    if (pointerActiveRef.current) return;
    pointerActiveRef.current = true;
    pointerIdRef.current = null;
    draggedIdRef.current = id;
    setDraggedId(id);
  }, []);

  const handleKeyboardReorder = useCallback(
    (id: string, direction: 'up' | 'down', orderedIds: string[]) => {
      const idx = orderedIds.indexOf(id);
      if (idx === -1) return;
      if (direction === 'up' && idx > 0) {
        onReorder(activeTab, id, orderedIds[idx - 1], 'top');
      } else if (direction === 'down' && idx < orderedIds.length - 1) {
        onReorder(activeTab, id, orderedIds[idx + 1], 'bottom');
      }
    },
    [activeTab, onReorder]
  );

  return {
    draggedId,
    dragOverId,
    dropPosition,
    handleDragStart,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleDragEnd,
    handlePointerDown,
    handleTouchStart,
    handleKeyboardReorder,
  };
}
