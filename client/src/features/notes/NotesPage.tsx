import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  SFSquareAndPencil,
  SFMagnifyingglass,
  SFPinFill,
  SFTrash,
  SFPlus,
  SFChecklist,
  SFArrowUpRight,
} from '@/components/ui/AppleIcon';
import { useNoteStore } from '@/stores/note-store';
import { noteService } from '@/services/noteService';
import { sanitizeNoteHTML } from '@/services/backupService';
import { useNoteAutosave } from '@/components/notes/quick-note/useNoteAutosave';
import { QuickNoteItem } from '@/types/workspace';
import { cn } from '@/lib/utils';
import toast from 'react-hot-toast';

type NoteFilter = 'all' | 'note' | 'checklist' | 'pinned';

export const NotesPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { notes, loadNotes, createNote, updateNote, deleteNote, openNote } = useNoteStore();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<NoteFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('id'));
  const [draftTitle, setDraftTitle] = useState('');
  const [draftPlain, setDraftPlain] = useState('');

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notes.filter((n) => {
      if (filter === 'note' && n.noteType === 'checklist') return false;
      if (filter === 'checklist' && n.noteType !== 'checklist') return false;
      if (filter === 'pinned' && !n.pinned) return false;
      if (!q) return true;
      return (
        (n.title || '').toLowerCase().includes(q) ||
        (n.content || '').toLowerCase().includes(q)
      );
    });
  }, [notes, query, filter]);

  const activeNote: QuickNoteItem | undefined = useMemo(() => {
    if (selectedId) {
      const found = notes.find((n) => n.id === selectedId);
      if (found) return found;
    }
    return filteredNotes[0];
  }, [notes, filteredNotes, selectedId]);

  useEffect(() => {
    if (activeNote) {
      setDraftTitle(activeNote.title || '');
      const div = typeof document !== 'undefined' ? document.createElement('div') : null;
      if (div) {
        div.innerHTML = sanitizeNoteHTML(activeNote.content || '');
        setDraftPlain(div.innerText || '');
      } else {
        setDraftPlain(activeNote.content || '');
      }
    } else {
      setDraftTitle('');
      setDraftPlain('');
    }
  }, [activeNote?.id]);

  const persistDraft = useCallback(async () => {
    if (!activeNote) return;
    const html = draftPlain
      .split('\n')
      .map((line) => `<p>${line.replace(/</g, '&lt;').replace(/>/g, '&gt;') || '<br>'}</p>`)
      .join('');
    await updateNote(activeNote.id, {
      title: draftTitle.trim() || 'Ghi chú không tiêu đề',
      content: sanitizeNoteHTML(html),
    });
  }, [activeNote, draftTitle, draftPlain, updateNote]);

  const { schedule, flush } = useNoteAutosave({ delayMs: 650, onSave: persistDraft });

  const handleSelect = (id: string) => {
    flush();
    setSelectedId(id);
    setSearchParams({ id }, { replace: true });
  };

  const handleCreate = async (noteType: 'note' | 'checklist') => {
    flush();
    const created = await createNote(noteType);
    if (created?.id) {
      handleSelect(created.id);
    }
  };

  const handleSoftDelete = async (note: QuickNoteItem) => {
    await deleteNote(note.id);
    if (selectedId === note.id) setSelectedId(null);
    toast(
      (t) => (
        <div className="flex items-center gap-3 text-[13px]">
          <span>Đã xóa “{note.title || 'Ghi chú'}”</span>
          <button
            type="button"
            onClick={async () => {
              toast.dismiss(t.id);
              await noteService.saveNote(note);
              await loadNotes();
              handleSelect(note.id);
            }}
            className="px-2.5 py-1 rounded-full bg-[#0071e3] text-white text-[12px] font-medium cursor-pointer"
          >
            Hoàn tác
          </button>
        </div>
      ),
      { duration: 5000 }
    );
  };

  return (
    <div className="h-[calc(100vh-120px)] min-h-[520px] flex flex-col lg:flex-row gap-4 animate-ios-enter">
      {/* Left Sidebar: Notes List */}
      <aside className="w-full lg:w-80 shrink-0 rounded-3xl bg-surface backdrop-blur-xl border border-hairline shadow-glass flex flex-col overflow-hidden">
        <div className="p-3.5 border-b border-hairline space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[16px] font-semibold text-ink">Ghi chú & Việc cần làm</h1>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleCreate('note')}
                title="Tạo ghi chú mới"
                className="w-9 h-9 rounded-full bg-[#0071e3] hover:bg-[#0062c4] text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <SFPlus size={15} />
              </button>
              <button
                type="button"
                onClick={() => handleCreate('checklist')}
                title="Tạo việc cần làm mới"
                className="w-9 h-9 rounded-full bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/10 dark:hover:bg-white/15 text-ink flex items-center justify-center transition-colors cursor-pointer"
              >
                <SFChecklist size={15} />
              </button>
            </div>
          </div>

          <div className="relative">
            <SFMagnifyingglass size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-tertiary" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm ghi chú..."
              className="w-full pl-8 pr-3 py-1.5 text-[13px] rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-transparent focus:border-[#0071e3] text-ink placeholder:text-ink-tertiary outline-none"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                ['all', 'Tất cả'],
                ['note', 'Ghi chú'],
                ['checklist', 'Việc làm'],
                ['pinned', 'Đã ghim'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={cn(
                  'px-2.5 py-1 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer shrink-0',
                  filter === k
                    ? 'bg-[#0071e3] text-white'
                    : 'bg-black/[0.04] dark:bg-white/[0.06] text-ink-secondary hover:text-ink'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {filteredNotes.length === 0 ? (
            <div className="text-center py-10 text-[13px] text-ink-secondary">
              Không có ghi chú phù hợp.
            </div>
          ) : (
            filteredNotes.map((n) => {
              const selected = activeNote?.id === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleSelect(n.id)}
                  className={cn(
                    'w-full text-left p-3 rounded-2xl transition-all cursor-pointer',
                    selected
                      ? 'bg-[#0071e3]/12 border border-[#0071e3]/30'
                      : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06] border border-transparent'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13.5px] font-medium text-ink truncate">
                      {n.title || 'Ghi chú không tiêu đề'}
                    </span>
                    {n.pinned && <SFPinFill size={11} className="text-amber-500 shrink-0" />}
                  </div>
                  <div className="text-[11.5px] text-ink-secondary mt-0.5 flex items-center justify-between">
                    <span>{n.noteType === 'checklist' ? 'Checklist' : 'Ghi chú'}</span>
                    <span>
                      {n.updatedAt
                        ? new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit' }).format(
                            new Date(n.updatedAt)
                          )
                        : ''}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Pane: Full-Page Editor */}
      <section className="flex-1 rounded-3xl bg-surface backdrop-blur-xl border border-hairline shadow-glass flex flex-col overflow-hidden">
        {!activeNote ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <SFSquareAndPencil size={32} className="text-ink-tertiary" />
            <p className="text-[14px] text-ink-secondary">Chọn một ghi chú bên trái hoặc tạo mới.</p>
          </div>
        ) : (
          <>
            <div className="px-5 py-3.5 border-b border-hairline flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => {
                  setDraftTitle(e.target.value);
                  schedule();
                }}
                placeholder="Tiêu đề ghi chú..."
                className="flex-1 min-w-[180px] text-[17px] font-semibold bg-transparent text-ink outline-none placeholder:text-ink-tertiary"
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openNote()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-full text-[12px] font-medium bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] hover:bg-[#0071e3]/20 transition-colors cursor-pointer"
                >
                  <span>Mở AI & Trình sửa ảnh</span>
                  <SFArrowUpRight size={12} />
                </button>
                <button
                  type="button"
                  onClick={() => updateNote(activeNote.id, { pinned: !activeNote.pinned })}
                  title={activeNote.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                  className={cn(
                    'w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer',
                    activeNote.pinned
                      ? 'bg-amber-500/15 text-amber-500'
                      : 'bg-black/[0.04] dark:bg-white/[0.07] text-ink-secondary hover:text-ink'
                  )}
                >
                  <SFPinFill size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => handleSoftDelete(activeNote)}
                  title="Xóa ghi chú"
                  className="w-9 h-9 rounded-full bg-rose-500/10 text-rose-500 hover:bg-rose-500/20 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <SFTrash size={14} />
                </button>
              </div>
            </div>

            <textarea
              value={draftPlain}
              onChange={(e) => {
                setDraftPlain(e.target.value);
                schedule();
              }}
              placeholder="Viết nội dung ghi chú tại đây... (Tự động lưu liên tục)"
              className="flex-1 w-full p-5 bg-transparent text-[14.5px] leading-relaxed text-ink placeholder:text-ink-tertiary outline-none resize-none"
            />
          </>
        )}
      </section>
    </div>
  );
};
