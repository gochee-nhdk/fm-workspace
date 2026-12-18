import React, { useMemo, useState, useCallback } from 'react';
import {
  SFChecklist,
  SFBell,
  SFPinFill,
  SFChevronDown,
  SFSparkles,
  SFArrowRight,
} from 'sf-symbols-lib';
import { useNoteStore } from '@/stores/note-store';

const COLLAPSE_STORAGE_KEY = 'fm_today_strip_collapsed';

interface TodayFocusStripProps {
  pinnedCount: number;
  onFilterPinned: () => void;
  onlyFavoritesActive: boolean;
}

export const TodayFocusStrip: React.FC<TodayFocusStripProps> = React.memo(
  ({ pinnedCount, onFilterPinned, onlyFavoritesActive }) => {
    const notes = useNoteStore((state) => state.notes);
    const openNote = useNoteStore((state) => state.openNote);
    const toggleNote = useNoteStore((state) => state.toggleNote);

    const [collapsed, setCollapsed] = useState<boolean>(() => {
      try {
        return localStorage.getItem(COLLAPSE_STORAGE_KEY) === 'true';
      } catch {
        return false;
      }
    });

    const handleToggleCollapse = useCallback(() => {
      setCollapsed((prev) => {
        const next = !prev;
        try {
          localStorage.setItem(COLLAPSE_STORAGE_KEY, String(next));
        } catch {
          // Ignore storage errors
        }
        return next;
      });
    }, []);

    const summary = useMemo(() => {
      let pendingTasks = 0;
      let completedTasks = 0;
      let dueReminders = 0;
      let firstTodoNoteId: string | null = null;
      let firstReminderNoteId: string | null = null;

      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);
      const endOfTodayMs = endOfToday.getTime();

      for (const note of notes) {
        if (note.noteType === 'checklist') {
          if (!firstTodoNoteId) firstTodoNoteId = note.id;
          const rawChecklist = (note.checklistContent || note.content || '').replace(/<[^>]+>/g, '\n');
          const lines = rawChecklist.split('\n');
          for (const line of lines) {
            const trimmed = line.trim();
            if (/^-\s*\[\s*\]/.test(trimmed)) pendingTasks += 1;
            else if (/^-\s*\[x\]/i.test(trimmed)) completedTasks += 1;
          }
          if (Array.isArray(note.taskReminders)) {
            for (const tr of note.taskReminders) {
              if (!tr.reminderCompleted && tr.reminderAt && new Date(tr.reminderAt).getTime() <= endOfTodayMs) {
                dueReminders += 1;
                if (!firstReminderNoteId) firstReminderNoteId = note.id;
              }
            }
          }
        }
        if (note.reminderAt && !note.reminderCompleted) {
          if (new Date(note.reminderAt).getTime() <= endOfTodayMs) {
            dueReminders += 1;
            if (!firstReminderNoteId) firstReminderNoteId = note.id;
          }
        }
      }

      return {
        pendingTasks,
        completedTasks,
        dueReminders,
        firstTodoNoteId,
        firstReminderNoteId,
      };
    }, [notes]);

    const handleOpenTodos = useCallback(() => {
      if (summary.firstTodoNoteId) {
        openNote(summary.firstTodoNoteId);
      } else {
        toggleNote();
      }
    }, [summary.firstTodoNoteId, openNote, toggleNote]);

    const handleOpenReminders = useCallback(() => {
      if (summary.firstReminderNoteId) {
        openNote(summary.firstReminderNoteId);
      } else {
        toggleNote();
      }
    }, [summary.firstReminderNoteId, openNote, toggleNote]);

    const todayLabel = useMemo(() => {
      return new Date().toLocaleDateString('vi-VN', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
      });
    }, []);

    return (
      <section
        aria-label="Tổng quan việc hôm nay"
        className="glass-material rounded-[20px] px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-xs transition-[transform,opacity,background-color,border-color,box-shadow] duration-250 ease-spring"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/18 text-[#0066cc] dark:text-[#2997ff] flex items-center justify-center shrink-0">
              <SFSparkles size={12.5} />
            </span>
            <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white tracking-tight truncate">
              Việc hôm nay
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.07] text-[#6e6e73] dark:text-[#a1a1a6] shrink-0">
              {todayLabel}
            </span>
            {collapsed && (
              <span className="hidden sm:inline-flex items-center gap-2 text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] ml-1 truncate animate-fade-in">
                <span>• {summary.pendingTasks} việc cần làm</span>
                {summary.dueReminders > 0 && (
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    • {summary.dueReminders} lịch nhắc
                  </span>
                )}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleToggleCollapse}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Mở rộng thanh Việc hôm nay' : 'Thu gọn thanh Việc hôm nay'}
            className="w-7 h-7 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/10 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring cursor-pointer shrink-0 touch-manipulation"
            title={collapsed ? 'Mở rộng' : 'Thu gọn'}
          >
            <SFChevronDown
              size={13}
              className={`transition-transform duration-200 ease-spring ${collapsed ? '-rotate-90' : 'rotate-0'}`}
            />
          </button>
        </div>

        <div
          className={`grid transition-[grid-template-rows,opacity,margin] duration-250 ease-spring ${
            collapsed ? 'grid-rows-[0fr] opacity-0 mt-0' : 'grid-rows-[1fr] opacity-100 mt-2.5'
          }`}
        >
          <div className="overflow-hidden">
            <div className="flex items-center gap-2 flex-wrap">
              {/* Pending To-do Pill */}
              <button
                type="button"
                onClick={handleOpenTodos}
                className="group inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[12px] font-medium bg-white/80 dark:bg-white/[0.07] hover:bg-white dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] border border-black/[0.07] dark:border-white/[0.11] shadow-2xs hover:shadow-sm active:scale-[0.97] transition-[transform,background-color,box-shadow] duration-180 ease-spring cursor-pointer touch-manipulation"
              >
                <SFChecklist size={13.5} className="text-[#0071e3] dark:text-[#2997ff]" />
                <span>
                  <strong className="font-semibold tabular-nums">{summary.pendingTasks}</strong> việc chưa xong
                </span>
                {summary.completedTasks > 0 && (
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                    ({summary.completedTasks} xong)
                  </span>
                )}
                <SFArrowRight
                  size={11}
                  className="text-[#8e8e93] group-hover:translate-x-0.5 group-hover:text-[#0071e3] dark:group-hover:text-[#2997ff] transition-transform duration-150"
                />
              </button>

              {/* Due Reminders Pill */}
              <button
                type="button"
                onClick={handleOpenReminders}
                className={`group inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[12px] font-medium border shadow-2xs active:scale-[0.97] transition-[transform,background-color,box-shadow] duration-180 ease-spring cursor-pointer touch-manipulation ${
                  summary.dueReminders > 0
                    ? 'bg-amber-500/12 dark:bg-amber-500/18 text-amber-700 dark:text-amber-300 border-amber-500/35 hover:bg-amber-500/18'
                    : 'bg-white/80 dark:bg-white/[0.07] hover:bg-white dark:hover:bg-white/[0.14] text-[#6e6e73] dark:text-[#a1a1a6] border-black/[0.07] dark:border-white/[0.11]'
                }`}
              >
                <SFBell size={13} className={summary.dueReminders > 0 ? 'text-amber-500' : 'text-[#8e8e93]'} />
                <span>
                  {summary.dueReminders > 0 ? (
                    <>
                      <strong className="font-semibold tabular-nums">{summary.dueReminders}</strong> lịch nhắc hôm nay
                    </>
                  ) : (
                    'Không có nhắc nhở đến hạn'
                  )}
                </span>
              </button>

              {/* Pinned Filter Shortcut Pill */}
              <button
                type="button"
                onClick={onFilterPinned}
                aria-pressed={onlyFavoritesActive}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium border shadow-2xs active:scale-[0.97] transition-[transform,background-color,box-shadow,border-color] duration-180 ease-spring cursor-pointer touch-manipulation ${
                  onlyFavoritesActive
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40 font-semibold'
                    : 'bg-white/80 dark:bg-white/[0.07] hover:bg-white dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] border-black/[0.07] dark:border-white/[0.11]'
                }`}
              >
                <SFPinFill
                  size={12}
                  className={onlyFavoritesActive || pinnedCount > 0 ? 'text-amber-500' : 'text-[#8e8e93]'}
                />
                <span>
                  <strong className="font-semibold tabular-nums">{pinnedCount}</strong> mục đã ghim
                </span>
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }
);

TodayFocusStrip.displayName = 'TodayFocusStrip';
