import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  SFSquareGrid2x2,
  SFKey,
  SFLink,
  SFStorefront,
  SFSquareAndPencil,
  SFStarFill,
  SFArchivebox,
  SFArrowUpRight,
  SFSparkles,
  SFClock,
} from '@/components/ui/AppleIcon';
import { dataService } from '@/services/dataService';
import { noteService } from '@/services/noteService';
import { subscribeDataChanges } from '@/services/storage/indexedDb';
import { useNoteStore } from '@/stores/note-store';
import { useSyncStore } from '@/stores/sync-store';
import { LinkItem, AccountItem, QuickNoteItem } from '@/types/workspace';
import { cn, sanitizeUrl } from '@/lib/utils';

interface OverviewStats {
  totalLinks: number;
  totalAccounts: number;
  totalStores: number;
  totalNotes: number;
  totalTodos: number;
}

const formatRelativeTime = (iso?: string | null): string => {
  if (!iso) return 'Chưa có';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso));
};

export const OverviewPage: React.FC = () => {
  const navigate = useNavigate();
  const openNoteWindow = useNoteStore((s) => s.openNote);
  const syncStatus = useSyncStore((s) => s.status);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);

  const [stats, setStats] = useState<OverviewStats>({
    totalLinks: 0,
    totalAccounts: 0,
    totalStores: 0,
    totalNotes: 0,
    totalTodos: 0,
  });
  const [favoriteLinks, setFavoriteLinks] = useState<LinkItem[]>([]);
  const [recentAccounts, setRecentAccounts] = useState<AccountItem[]>([]);
  const [recentNotes, setRecentNotes] = useState<QuickNoteItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async () => {
    try {
      const [summary, links, accounts, notes] = await Promise.all([
        dataService.getWorkspaceSummary(),
        dataService.getLinks(),
        dataService.getAccounts(),
        noteService.getAllNotes(),
      ]);
      setStats({
        totalLinks: summary.totalLinks,
        totalAccounts: summary.totalAccounts,
        totalStores: summary.totalStores,
        totalNotes: summary.totalNotes ?? notes.filter((n) => n.noteType !== 'checklist').length,
        totalTodos: summary.totalTodos ?? notes.filter((n) => n.noteType === 'checklist').length,
      });
      setFavoriteLinks(links.filter((l) => l.favorite).slice(0, 6));
      setRecentAccounts(accounts.slice(0, 5));
      setRecentNotes(notes.slice(0, 5));
    } catch (err) {
      console.warn('[OverviewPage] Failed to load overview:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
    const unsub = subscribeDataChanges(() => {
      void loadOverview();
    });
    return unsub;
  }, [loadOverview]);

  const isEmpty =
    !loading &&
    stats.totalLinks === 0 &&
    stats.totalAccounts === 0 &&
    stats.totalStores === 0 &&
    stats.totalNotes === 0 &&
    stats.totalTodos === 0;

  const statCards = [
    {
      label: 'Tài khoản',
      value: stats.totalAccounts,
      icon: <SFKey size={18} />,
      accent: 'text-[#0071e3] dark:text-[#2997ff] bg-[#0071e3]/10',
      to: '/workspace?tab=accounts',
    },
    {
      label: 'Đường dẫn',
      value: stats.totalLinks,
      icon: <SFLink size={18} />,
      accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10',
      to: '/workspace?tab=links',
    },
    {
      label: 'Cửa hàng',
      value: stats.totalStores,
      icon: <SFStorefront size={18} />,
      accent: 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
      to: '/workspace?tab=stores',
    },
    {
      label: 'Ghi chú & Việc cần làm',
      value: stats.totalNotes + stats.totalTodos,
      icon: <SFSquareAndPencil size={18} />,
      accent: 'text-purple-600 dark:text-purple-400 bg-purple-500/10',
      to: '/notes',
    },
  ];

  return (
    <div className="space-y-6 pb-8 animate-ios-enter">
      {/* Hero Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-ink">
            Tổng quan Workspace
          </h1>
          <p className="text-[13.5px] text-ink-secondary mt-0.5">
            Theo dõi nhanh tài nguyên thu mua, ghi chú và trạng thái đồng bộ đám mây.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/workspace')}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-full text-[13px] font-medium bg-[#0071e3] hover:bg-[#0062c4] text-white shadow-xs transition-all active:scale-95 cursor-pointer"
          >
            <SFSquareGrid2x2 size={14} />
            <span>Mở Bàn làm việc</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/notes')}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-full text-[13px] font-medium bg-surface border border-hairline text-ink hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition-all active:scale-95 cursor-pointer"
          >
            <SFSquareAndPencil size={14} />
            <span>Trang Ghi chú</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/settings?tab=backup')}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-full text-[13px] font-medium bg-surface border border-hairline text-ink-secondary hover:text-ink transition-all active:scale-95 cursor-pointer"
          >
            <SFArchivebox size={14} />
            <span>Sao lưu</span>
          </button>
        </div>
      </div>

      {/* Stat Cards Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {statCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => navigate(card.to)}
            className="group text-left p-4 rounded-2xl bg-surface backdrop-blur-xl border border-hairline shadow-glass hover:shadow-glass-hover transition-all duration-200 hover:-translate-y-0.5 cursor-pointer"
          >
            <div className="flex items-center justify-between mb-3">
              <span className={cn('w-9 h-9 rounded-xl flex items-center justify-center', card.accent)}>
                {card.icon}
              </span>
              <SFArrowUpRight
                size={13}
                className="text-ink-tertiary opacity-0 group-hover:opacity-100 transition-opacity"
              />
            </div>
            <div className="text-2xl font-bold tracking-tight text-ink">
              {loading ? '—' : new Intl.NumberFormat('vi-VN').format(card.value)}
            </div>
            <div className="text-[12.5px] text-ink-secondary mt-0.5 font-medium">{card.label}</div>
          </button>
        ))}
      </div>

      {/* First-run Onboarding Banner */}
      {isEmpty && (
        <div className="p-6 rounded-3xl bg-gradient-to-br from-[#0071e3]/10 via-surface to-purple-500/10 border border-[#0071e3]/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#0071e3] dark:text-[#2997ff]">
              <SFSparkles size={13} />
              <span>Bắt đầu nhanh với FM Workspace</span>
            </div>
            <h2 className="text-[16px] font-semibold text-ink">
              Chưa có dữ liệu trong không gian làm việc
            </h2>
            <p className="text-[13px] text-ink-secondary max-w-xl">
              Bạn có thể nhập hàng loạt từ file Excel có sẵn, khôi phục bản sao lưu `.fmbackup`, hoặc tạo trực tiếp tài khoản & liên kết đầu tiên.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/workspace')}
              className="px-4 py-2 rounded-full text-[13px] font-medium bg-[#0071e3] text-white hover:bg-[#0062c4] transition-colors cursor-pointer"
            >
              Thêm dữ liệu ngay
            </button>
            <button
              type="button"
              onClick={() => navigate('/settings?tab=backup')}
              className="px-4 py-2 rounded-full text-[13px] font-medium bg-surface border border-hairline text-ink hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              Khôi phục Backup
            </button>
          </div>
        </div>
      )}

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Favorite Links */}
        <section className="lg:col-span-2 p-5 rounded-3xl bg-surface backdrop-blur-xl border border-hairline shadow-glass space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <SFStarFill size={15} className="text-amber-500" />
              <h2 className="text-[15px] font-semibold text-ink">Đường dẫn yêu thích</h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/workspace?tab=links')}
              className="text-[12.5px] font-medium text-[#0071e3] dark:text-[#2997ff] hover:underline cursor-pointer"
            >
              Xem tất cả
            </button>
          </div>

          {favoriteLinks.length === 0 ? (
            <p className="text-[13px] text-ink-secondary py-6 text-center">
              Chưa có đường dẫn nào được đánh dấu sao. Đánh dấu yêu thích ở Bàn làm việc để truy cập nhanh tại đây.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {favoriteLinks.map((link) => {
                const safeHref = sanitizeUrl(link.link);
                return (
                  <a
                    key={link.id}
                    href={safeHref || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-center justify-between p-3 rounded-2xl bg-black/[0.025] dark:bg-white/[0.04] hover:bg-[#0071e3]/10 border border-transparent hover:border-[#0071e3]/25 transition-all"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="text-[13.5px] font-medium text-ink truncate">{link.hangMuc}</div>
                      <div className="text-[11.5px] text-ink-secondary truncate">{link.category || link.link}</div>
                    </div>
                    <SFArrowUpRight size={13} className="text-ink-tertiary group-hover:text-[#0071e3] shrink-0" />
                  </a>
                );
              })}
            </div>
          )}

          {/* Quick Accounts Preview */}
          {recentAccounts.length > 0 && (
            <div className="pt-3 border-t border-hairline">
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-[13px] font-semibold text-ink">Tài khoản gần đây</span>
                <button
                  type="button"
                  onClick={() => navigate('/workspace?tab=accounts')}
                  className="text-[12px] text-ink-secondary hover:text-ink cursor-pointer"
                >
                  Quản lý →
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentAccounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => navigate('/workspace?tab=accounts')}
                    className="px-3 py-1.5 rounded-full text-[12px] font-medium bg-black/[0.03] dark:bg-white/[0.06] text-ink hover:bg-[#0071e3]/10 border border-hairline transition-colors cursor-pointer"
                  >
                    {acc.software} <span className="text-ink-secondary">· {acc.username}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Recent Notes & Sync Health */}
        <section className="p-5 rounded-3xl bg-surface backdrop-blur-xl border border-hairline shadow-glass flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SFSquareAndPencil size={15} className="text-purple-500" />
                <h2 className="text-[15px] font-semibold text-ink">Ghi chú mới nhất</h2>
              </div>
              <button
                type="button"
                onClick={() => openNoteWindow()}
                className="text-[12px] font-medium text-[#0071e3] dark:text-[#2997ff] hover:underline cursor-pointer"
              >
                Mở cửa sổ nổi
              </button>
            </div>

            {recentNotes.length === 0 ? (
              <p className="text-[13px] text-ink-secondary py-6 text-center">
                Chưa có ghi chú nào. Bấm "Trang Ghi chú" để tạo ghi chú đầu tiên.
              </p>
            ) : (
              <div className="space-y-2">
                {recentNotes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => navigate(`/notes?id=${encodeURIComponent(note.id)}`)}
                    className="w-full text-left p-3 rounded-2xl bg-black/[0.025] dark:bg-white/[0.04] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-ink truncate">
                        {note.title || 'Ghi chú không tiêu đề'}
                      </span>
                      <span className="text-[11px] text-ink-tertiary shrink-0">
                        {formatRelativeTime(note.updatedAt)}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-ink-secondary mt-0.5">
                      {note.noteType === 'checklist' ? 'Danh sách việc cần làm' : 'Ghi chú văn bản'}
                      {note.pinned ? ' · Đã ghim' : ''}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-hairline flex items-center justify-between text-[12px] text-ink-secondary">
            <span className="inline-flex items-center gap-1.5">
              <SFClock size={12} />
              <span>Đồng bộ: {formatRelativeTime(lastSyncedAt)}</span>
            </span>
            <span
              className={cn(
                'px-2 py-0.5 rounded-full text-[11px] font-medium',
                syncStatus === 'synced' && 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
                syncStatus === 'saving' && 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
                syncStatus === 'offline' && 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                (syncStatus === 'error' || syncStatus === 'conflict') && 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
                syncStatus === 'idle' && 'bg-black/5 dark:bg-white/10 text-ink-secondary'
              )}
            >
              {syncStatus === 'synced'
                ? 'Đã đồng bộ'
                : syncStatus === 'saving'
                ? 'Đang lưu...'
                : syncStatus === 'offline'
                ? 'Ngoại tuyến'
                : syncStatus === 'conflict'
                ? 'Xung đột'
                : syncStatus === 'error'
                ? 'Lỗi đồng bộ'
                : 'Cục bộ'}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
