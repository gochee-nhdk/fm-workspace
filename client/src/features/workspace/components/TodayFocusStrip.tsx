import React, { useMemo, useState, useCallback } from 'react';
import {
  SFChecklist,
  SFBell,
  SFChevronDown,
  SFSparkles,
  SFPlus,
  SFCheckmark,
  SFArrowRight,
} from 'sf-symbols-lib';
import { useNoteStore } from '@/stores/note-store';
import { noteService } from '@/services/noteService';
import toast from 'react-hot-toast';

const COLLAPSE_STORAGE_KEY = 'fm_today_strip_collapsed';

interface PendingTodoItem {
  noteId: string;
  lineIndex: number;
  text: string;
}

export interface TodayFocusStripProps {
  openIssuesCount?: number;
  overdueIssuesCount?: number;
  onOpenIssues?: () => void;
}

export const TodayFocusStrip: React.FC<TodayFocusStripProps> = React.memo(
  ({ openIssuesCount = 0, overdueIssuesCount = 0, onOpenIssues }) => {
    const notes = useNoteStore((state) => state.notes);
    const openNote = useNoteStore((state) => state.openNote);
    const toggleNote = useNoteStore((state) => state.toggleNote);
    const loadNotes = useNoteStore((state) => state.loadNotes);
    const updateNote = useNoteStore((state) => state.updateNote);

    const [quickTaskText, setQuickTaskText] = useState('');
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
      const topPending: PendingTodoItem[] = [];

      const endOfToday = new Date();
      endOfToday.setHours(23, 59, 59, 999);
      const endOfTodayMs = endOfToday.getTime();

      for (const note of notes) {
        if (note.noteType === 'checklist') {
          if (!firstTodoNoteId) firstTodoNoteId = note.id;
          const rawChecklist = (note.checklistContent || note.content || '').replace(/<[^>]+>/g, '\n');
          const lines = rawChecklist.split('\n');
          lines.forEach((line, lineIndex) => {
            const trimmed = line.trim();
            const pendingMatch = trimmed.match(/^(?:-\s*)?\[\s*\][ \t]*(.+)$/);
            if (pendingMatch) {
              pendingTasks += 1;
              if (topPending.length < 3) {
                topPending.push({
                  noteId: note.id,
                  lineIndex,
                  text: pendingMatch[1].trim(),
                });
              }
            } else if (/^(?:-\s*)?\[x\]/i.test(trimmed)) {
              completedTasks += 1;
            }
          });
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
        topPending,
      };
    }, [notes]);

    const handleQuickAddTodo = useCallback(
      async (e: React.FormEvent) => {
        e.preventDefault();
        const text = quickTaskText.trim();
        if (!text) return;

        try {
          const checklistNote = notes.find((n) => n.noteType === 'checklist');
          if (checklistNote) {
            const existing = (checklistNote.checklistContent || checklistNote.content || '').trim();
            const nextChecklist = existing ? `- [ ] ${text}\n${existing}` : `- [ ] ${text}`;
            await updateNote(checklistNote.id, { checklistContent: nextChecklist });
          } else {
            await noteService.saveNote({
              title: 'Việc hôm nay',
              content: '<p><br></p>',
              checklistContent: `- [ ] ${text}`,
              noteType: 'checklist',
              color: 'blue',
              pinned: false,
              images: [],
            });
            await loadNotes();
          }
          setQuickTaskText('');
          if (collapsed) setCollapsed(false);
          toast.success('Đã thêm việc cần làm!', { id: 'quick-todo-add' });
        } catch {
          toast.error('Không thể thêm việc lúc này.');
        }
      },
      [quickTaskText, notes, updateNote, loadNotes, collapsed]
    );

    const handleCompleteInlineTodo = useCallback(
      async (item: PendingTodoItem) => {
        const target = notes.find((n) => n.id === item.noteId);
        if (!target) return;
        const raw = target.checklistContent || target.content || '';
        const lines = raw.split('\n');
        if (!lines[item.lineIndex]) return;
        lines[item.lineIndex] = lines[item.lineIndex].replace(/\[\s*\]/, '[x]');
        await updateNote(target.id, { checklistContent: lines.join('\n') });
        toast.success('Đã hoàn thành việc!', { id: 'quick-todo-done' });
      },
      [notes, updateNote]
    );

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
        aria-label="Tổng quan và thêm nhanh việc hôm nay"
        className="glass-material rounded-[20px] px-3.5 py-2.5 sm:px-4 shadow-xs transition-[transform,opacity,background-color,border-color,box-shadow] duration-250 ease-spring"
      >
        {/* Single Compact Header + Inline Quick-Add To-do Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="w-6 h-6 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/18 text-[#0066cc] dark:text-[#2997ff] flex items-center justify-center shrink-0">
              <SFSparkles size={12.5} />
            </span>
            <span className="text-[12.5px] font-semibold text-[#1d1d1f] dark:text-white tracking-tight">
              Việc hôm nay
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.07] text-[#6e6e73] dark:text-[#a1a1a6]">
              {todayLabel}
            </span>

            {/* Compact Live Status Pills */}
            <button
              type="button"
              onClick={handleOpenTodos}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-medium bg-[#0071e3]/10 dark:bg-[#2997ff]/15 text-[#0066cc] dark:text-[#2997ff] hover:bg-[#0071e3]/18 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
              title="Mở danh sách To-do trong Ghi chú nhanh"
            >
              <SFChecklist size={11.5} />
              <span className="tabular-nums font-semibold">{summary.pendingTasks}</span>
              <span>việc</span>
            </button>

            {summary.dueReminders > 0 && (
              <button
                type="button"
                onClick={handleOpenReminders}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold bg-amber-500/14 text-amber-700 dark:text-amber-300 hover:bg-amber-500/22 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
                title="Mở nhắc nhở đến hạn hôm nay"
              >
                <SFBell size={11} className="text-amber-500" />
                <span className="tabular-nums">{summary.dueReminders}</span>
                <span>nhắc nhở</span>
              </button>
            )}

            {openIssuesCount > 0 && onOpenIssues && (
              <button
                type="button"
                onClick={onOpenIssues}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-semibold active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer ${
                  overdueIssuesCount > 0
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 hover:bg-rose-500/24'
                    : 'bg-violet-500/14 text-violet-700 dark:text-violet-300 hover:bg-violet-500/22'
                }`}
                title={
                  overdueIssuesCount > 0
                    ? `Có ${overdueIssuesCount} sự vụ quá hạn cần xử lý ngay`
                    : 'Mở danh sách Sự vụ đang mở'
                }
              >
                <span className="tabular-nums">{openIssuesCount}</span>
                <span>sự vụ{overdueIssuesCount > 0 ? ` (${overdueIssuesCount} trễ)` : ''}</span>
              </button>
            )}
          </div>

          {/* Inline Quick Add To-do + Collapse Toggle */}
          <div className="flex items-center gap-1.5 w-full md:w-auto">
            <form
              onSubmit={handleQuickAddTodo}
              className="flex items-center flex-1 md:w-64 lg:w-72 h-9 rounded-full bg-white/85 dark:bg-white/[0.06] border border-black/[0.09] dark:border-white/[0.12] pl-3.5 pr-1 gap-1.5 shadow-[inset_0_1px_1px_rgba(0,0,0,0.02)] focus-within:bg-white dark:focus-within:bg-[#1e1e26] focus-within:border-[#0071e3] dark:focus-within:border-[#2997ff] focus-within:ring-[3px] focus-within:ring-[#0071e3]/15 dark:focus-within:ring-[#2997ff]/20 transition-[background-color,border-color,box-shadow] duration-180 ease-spring"
            >
              <input
                type="text"
                value={quickTaskText}
                onChange={(e) => setQuickTaskText(e.target.value)}
                placeholder="Thêm nhanh việc cần làm... (Enter)"
                aria-label="Thêm nhanh việc cần làm"
                className="flex-1 min-w-0 bg-transparent border-0 outline-none focus:ring-0 p-0 text-[12.5px] leading-none text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b]"
              />
              <button
                type="submit"
                disabled={!quickTaskText.trim()}
                className="w-7 h-7 rounded-full shrink-0 bg-[#0071e3] hover:bg-[#0066cc] disabled:bg-black/[0.07] dark:disabled:bg-white/[0.09] text-white disabled:text-[#86868b] flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer disabled:cursor-default touch-manipulation"
                title="Thêm vào To-do"
                aria-label="Thêm việc"
              >
                <SFPlus size={12.5} />
              </button>
            </form>

            {summary.topPending.length > 0 && (
              <button
                type="button"
                onClick={handleToggleCollapse}
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Hiện danh sách việc chưa xong' : 'Thu gọn danh sách việc'}
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/10 active:scale-90 transition-[transform,background-color,color] duration-180 ease-spring cursor-pointer shrink-0 touch-manipulation"
                title={collapsed ? 'Hiện việc chưa xong' : 'Thu gọn'}
              >
                <SFChevronDown
                  size={12.5}
                  className={`transition-transform duration-200 ease-spring ${collapsed ? '-rotate-90' : 'rotate-0'}`}
                />
              </button>
            )}
          </div>
        </div>

        {/* Smooth Expandable Live Pending Tasks (only rendered when tasks exist) */}
        {summary.topPending.length > 0 && (
          <div
            className={`grid transition-[grid-template-rows,opacity,margin] duration-250 ease-spring ${
              collapsed ? 'grid-rows-[0fr] opacity-0 mt-0' : 'grid-rows-[1fr] opacity-100 mt-2.5'
            }`}
          >
            <div className="overflow-hidden">
              <div className="pt-2 border-t border-black/[0.05] dark:border-white/[0.07] flex items-center gap-2 flex-wrap">
                {summary.topPending.map((task) => (
                  <button
                    key={`${task.noteId}-${task.lineIndex}`}
                    type="button"
                    onClick={() => handleCompleteInlineTodo(task)}
                    className="group/task inline-flex items-center gap-1.5 max-w-full px-2.5 py-1 rounded-full text-[12px] bg-white/80 dark:bg-white/[0.06] hover:bg-emerald-500/10 dark:hover:bg-emerald-500/15 border border-black/[0.07] dark:border-white/[0.1] text-[#1d1d1f] dark:text-[#f5f5f7] active:scale-95 transition-[transform,background-color,border-color] duration-150 ease-spring cursor-pointer touch-manipulation"
                    title="Bấm để đánh dấu hoàn thành ngay"
                  >
                    <span className="w-4 h-4 rounded-full border border-black/20 dark:border-white/25 group-hover/task:border-emerald-500 group-hover/task:bg-emerald-500 text-transparent group-hover/task:text-white flex items-center justify-center transition-colors shrink-0">
                      <SFCheckmark size={9.5} />
                    </span>
                    <span className="truncate max-w-[220px] sm:max-w-[260px]">{task.text}</span>
                  </button>
                ))}
                {summary.pendingTasks > summary.topPending.length && (
                  <button
                    type="button"
                    onClick={handleOpenTodos}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-semibold text-[#0066cc] dark:text-[#2997ff] hover:bg-[#0071e3]/10 transition-colors cursor-pointer"
                  >
                    <span>+{summary.pendingTasks - summary.topPending.length} việc khác</span>
                    <SFArrowRight size={10.5} />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    );
  }
);

TodayFocusStrip.displayName = 'TodayFocusStrip';
