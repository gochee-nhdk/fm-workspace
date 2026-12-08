import { useCallback, useState } from 'react';

/**
 * Bounded immutable undo/redo history hook for ImageEditorModal and canvas tools.
 */
export function useEditorHistory<T>(initialState: T, maxDepth = 40) {
  const [past, setPast] = useState<T[]>([]);
  const [present, setPresent] = useState<T>(initialState);
  const [future, setFuture] = useState<T[]>([]);

  const push = useCallback(
    (next: T) => {
      setPast((prev) => {
        const updated = [...prev, present];
        return updated.length > maxDepth ? updated.slice(updated.length - maxDepth) : updated;
      });
      setPresent(next);
      setFuture([]);
    },
    [present, maxDepth]
  );

  const undo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setFuture((f) => [present, ...f]);
      setPresent(previous);
      return prev.slice(0, -1);
    });
  }, [present]);

  const redo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[0];
      setPast((p) => [...p, present]);
      setPresent(next);
      return prev.slice(1);
    });
  }, [present]);

  const reset = useCallback((state: T) => {
    setPast([]);
    setPresent(state);
    setFuture([]);
  }, []);

  return {
    present,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    push,
    undo,
    redo,
    reset,
  };
}
