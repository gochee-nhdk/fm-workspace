import { useCallback, useEffect, useRef } from 'react';

interface UseNoteAutosaveOptions {
  delayMs?: number;
  onSave: () => void | Promise<void>;
}

/**
 * Reusable debounced autosave hook for Note editors (floating & full-page).
 * Guarantees pending edits are flushed on unmount or tab hide.
 */
export function useNoteAutosave({ delayMs = 600, onSave }: UseNoteAutosaveOptions) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (dirtyRef.current) {
      dirtyRef.current = false;
      void saveRef.current();
    }
  }, []);

  const schedule = useCallback(() => {
    dirtyRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      dirtyRef.current = false;
      void saveRef.current();
    }, delayMs);
  }, [delayMs]);

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, [flush]);

  return { schedule, flush };
}
