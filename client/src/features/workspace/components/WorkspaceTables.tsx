import React, { useRef, useEffect, useCallback } from 'react';
import {
  SFLink,
  SFShieldFill,
  SFStorefront,
  SFStar,
  SFStarFill,
  SFArrowUpRightSquare,
  SFCheckmark,
  SFSquareOnSquare,
  SFEye,
  SFEyeSlash,
  SFMappinAndEllipse,
  SFPin,
  SFPinFill,
  SFDocumentOnClipboard,
  SFPencil,
  SFTrash,
} from 'sf-symbols-lib';
import { EmptyState } from '@/components/ui/empty-state';
import { TableSkeleton } from '@/components/ui/loading';
import { LinkItem, AccountItem, StoreItem } from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';
import { formatStoreSummary } from '../utils/storeFormat';
import { LinkTableRow } from './LinkTableRow';
import { AccountTableRow } from './AccountTableRow';
import { StoreTableRow } from './StoreTableRow';
import type { WorkspaceTabType } from '../hooks/useWorkspaceData';

interface WorkspaceTablesProps {
  activeTab: WorkspaceTabType;
  animationClass: string;
  loading: boolean;
  loadError: string | null;
  onRetryLoad: () => void;
  search: string;
  onlyFavorites: boolean;
  selectedCategory: string;
  selectedStoreType?: string;
  onClearFilters: () => void;
  onOpenAdd: () => void;
  filteredLinks: LinkItem[];
  filteredAccounts: AccountItem[];
  filteredStores: StoreItem[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, e?: React.MouseEvent) => void;
  onSelectAll: () => void;
  draggedId: string | null;
  dragOverId: string | null;
  dropPosition: 'top' | 'bottom' | null;
  onDragStart: (id: string, e: React.DragEvent) => void;
  onDragOver: (id: string, e: React.DragEvent) => void;
  onDragLeave: (id: string, e: React.DragEvent) => void;
  onDrop: (id: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onPointerDownRow?: (id: string, e: React.PointerEvent) => void;
  onTouchStartRow?: (id: string, e: React.TouchEvent) => void;
  onKeyboardReorder?: (id: string, direction: 'up' | 'down', orderedIds: string[]) => void;
  copiedKey: string | null;
  onCopy: (text: string, label: string, key: string) => void;
  showPasswordMap: Record<string, boolean>;
  onTogglePassword: (id: string) => void;
  onToggleFavorite: (id: string, e: React.MouseEvent) => void;
  onToggleFavoriteAccount?: (id: string, e: React.MouseEvent) => void;
  onToggleFavoriteStore?: (id: string, e: React.MouseEvent) => void;
  onEditLink: (item: LinkItem) => void;
  onDeleteLink: (item: LinkItem) => void;
  onEditAccount: (item: AccountItem) => void;
  onDeleteAccount: (item: AccountItem) => void;
  onPreviewMapStore: (item: StoreItem) => void;
  onEditStore: (item: StoreItem) => void;
  onDeleteStore: (item: StoreItem) => void;
}

export const WorkspaceTables: React.FC<WorkspaceTablesProps> = React.memo(
  ({
    activeTab,
    animationClass,
    loading,
    loadError,
    onRetryLoad,
    search,
    onlyFavorites,
    selectedCategory,
    selectedStoreType = 'ALL',
    onClearFilters,
    onOpenAdd,
    filteredLinks,
    filteredAccounts,
    filteredStores,
    selectedIds,
    onToggleSelect,
    onSelectAll,
    draggedId,
    dragOverId,
    dropPosition,
    onDragStart,
    onDragOver,
    onDragLeave,
    onDrop,
    onDragEnd,
    onPointerDownRow,
    onTouchStartRow,
    onKeyboardReorder,
    copiedKey,
    onCopy,
    showPasswordMap,
    onTogglePassword,
    onToggleFavorite,
    onToggleFavoriteAccount,
    onToggleFavoriteStore,
    onEditLink,
    onDeleteLink,
    onEditAccount,
    onDeleteAccount,
    onPreviewMapStore,
    onEditStore,
    onDeleteStore,
  }) => {
    const openImportModal = () =>
      window.dispatchEvent(new CustomEvent('fm:open-import'));
    const hasActiveLinkFilter = Boolean(
      search.trim() || onlyFavorites || selectedCategory !== 'ALL'
    );
    const hasActiveAccountFilter = Boolean(search.trim() || onlyFavorites);
    const hasActiveStoreFilter = Boolean(
      search.trim() || onlyFavorites || selectedStoreType !== 'ALL'
    );

    const linksBodyRef = useRef<HTMLTableSectionElement>(null);
    const accountsBodyRef = useRef<HTMLTableSectionElement>(null);
    const storesBodyRef = useRef<HTMLTableSectionElement>(null);

    // Sync ARIA row attributes (data-row-id, aria-selected, roving tabIndex) onto rendered <tr> elements
    useEffect(() => {
      if (loading) return;
      const syncRows = (tbody: HTMLTableSectionElement | null, items: Array<{ id: string }>) => {
        if (!tbody) return;
        const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>(':scope > tr'));
        rows.forEach((tr, idx) => {
          const item = items[idx];
          if (!item) return;
          tr.setAttribute('data-row-id', item.id);
          tr.setAttribute('aria-selected', selectedIds.has(item.id) ? 'true' : 'false');
          if (!tr.hasAttribute('tabindex')) {
            tr.setAttribute('tabindex', idx === 0 ? '0' : '-1');
          }
        });
      };

      if (activeTab === 'links') syncRows(linksBodyRef.current, filteredLinks);
      else if (activeTab === 'accounts') syncRows(accountsBodyRef.current, filteredAccounts);
      else if (activeTab === 'stores') syncRows(storesBodyRef.current, filteredStores);
    }, [activeTab, loading, filteredLinks, filteredAccounts, filteredStores, selectedIds]);

    const handleTableKeyDown = useCallback(
      (
        e: React.KeyboardEvent<HTMLTableSectionElement>,
        items: Array<{ id: string }>,
        onActivateItem: (index: number) => void
      ) => {
        const target = e.target as HTMLElement | null;
        if (!target) return;
        // Only intercept row-level navigation when focus is on the <tr> itself
        if (target.tagName !== 'TR') return;

        const tbody = e.currentTarget;
        const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>(':scope > tr'));
        const currentIdx = rows.indexOf(target as HTMLTableRowElement);
        if (currentIdx === -1) return;

        const focusRowAt = (nextIdx: number) => {
          const clamped = Math.max(0, Math.min(rows.length - 1, nextIdx));
          rows.forEach((r, i) => r.setAttribute('tabindex', i === clamped ? '0' : '-1'));
          rows[clamped]?.focus();
        };

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (e.altKey && onKeyboardReorder && items[currentIdx]) {
            onKeyboardReorder(items[currentIdx].id, 'down', items.map((i) => i.id));
            focusRowAt(currentIdx + 1);
            return;
          }
          focusRowAt(currentIdx + 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (e.altKey && onKeyboardReorder && items[currentIdx]) {
            onKeyboardReorder(items[currentIdx].id, 'up', items.map((i) => i.id));
            focusRowAt(currentIdx - 1);
            return;
          }
          focusRowAt(currentIdx - 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          focusRowAt(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          focusRowAt(rows.length - 1);
        } else if (e.key === ' ') {
          e.preventDefault();
          const item = items[currentIdx];
          if (item) onToggleSelect(item.id);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          onActivateItem(currentIdx);
        }
      },
      [onKeyboardReorder, onToggleSelect]
    );

    const handleTbodyPointerDown = useCallback(
      (e: React.PointerEvent<HTMLTableSectionElement>) => {
        if (!onPointerDownRow) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        const handle = target?.closest('[data-drag-handle="true"], [title*="Kéo thả"]');
        if (!handle) return;
        const rowId = handle.closest('tr')?.getAttribute('data-row-id');
        if (rowId) onPointerDownRow(rowId, e);
      },
      [onPointerDownRow]
    );

    const handleTbodyTouchStart = useCallback(
      (e: React.TouchEvent<HTMLTableSectionElement>) => {
        if (!onTouchStartRow) return;
        const target = e.target as HTMLElement | null;
        const handle = target?.closest('[data-drag-handle="true"], [title*="Kéo thả"]');
        if (!handle) return;
        const rowId = handle.closest('tr')?.getAttribute('data-row-id');
        if (rowId) onTouchStartRow(rowId, e);
      },
      [onTouchStartRow]
    );

    if (loadError && !loading) {
      return (
        <div className="relative rounded-[22px] border border-white/60 dark:border-white/10 bg-white/80 dark:bg-[#141418]/80 backdrop-blur-lg overflow-hidden shadow-[0_8px_30px_rgba(0,0,0,0.04)] dark:shadow-[0_8px_30px_rgba(0,0,0,0.4)] p-8">
          <EmptyState
            icon={<SFShieldFill size={22} />}
            title="Không thể tải dữ liệu"
            description={loadError}
            actionLabel="Thử lại"
            onAction={onRetryLoad}
          />
        </div>
      );
    }

    return (
      <div className="relative rounded-[22px] border border-white/60 dark:border-white/10 bg-white/80 dark:bg-[#141418]/80 backdrop-blur-lg overflow-hidden shadow-[0_8px_30px_rgba(0,0,0,0.04)] dark:shadow-[0_8px_30px_rgba(0,0,0,0.4)]">
        <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-white/80 dark:via-white/20 to-transparent pointer-events-none z-30" />

        <div className="relative">
          {/* 1. SHEET: QUICK LINKS */}
          <div
            role="tabpanel"
            aria-label="Danh sách Quick Links"
            className={activeTab === 'links' ? `${animationClass} block` : 'hidden'}
          >
            {!loading && filteredLinks.length === 0 ? (
              <div className="py-10 px-4">
                <EmptyState
                  icon={<SFLink size={20} />}
                  title={hasActiveLinkFilter ? 'Không tìm thấy kết quả' : 'Chưa có link nào'}
                  description={
                    hasActiveLinkFilter
                      ? 'Thử tìm với từ khoá khác hoặc xóa bộ lọc'
                      : 'Nhấn «Thêm Link» hoặc nhập từ file Excel để bắt đầu'
                  }
                  actionLabel={!hasActiveLinkFilter ? 'Thêm Link' : 'Xóa bộ lọc'}
                  onAction={!hasActiveLinkFilter ? onOpenAdd : onClearFilters}
                  secondaryActionLabel={!hasActiveLinkFilter ? 'Nhập từ Excel' : undefined}
                  onSecondaryAction={!hasActiveLinkFilter ? openImportModal : undefined}
                />
              </div>
            ) : (
              <>
                {/* Mobile/Tablet Card Layout (< 1024px) — zero horizontal table scroll */}
                <div className="lg:hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {loading ? (
                    <div className="p-4 space-y-3">
                      {[1, 2, 3].map((k) => (
                        <div key={k} className="h-24 rounded-2xl bg-black/[0.04] dark:bg-white/[0.05] animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    filteredLinks.map((item) => {
                      const safeHref = sanitizeUrl(item.link);
                      return (
                        <div
                          key={item.id}
                          className={`p-3.5 space-y-2.5 transition-colors ${
                            selectedIds.has(item.id)
                              ? 'bg-[#0066cc]/[0.07] dark:bg-[#2997ff]/[0.1]'
                              : 'bg-transparent'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={(e) => onToggleFavorite(item.id, e)}
                                className="w-10 h-10 -ml-1.5 -mt-1.5 rounded-full flex items-center justify-center shrink-0 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label={item.favorite ? 'Bỏ yêu thích' : 'Đánh dấu yêu thích'}
                              >
                                {item.favorite ? (
                                  <SFStarFill size={17} className="text-amber-500" />
                                ) : (
                                  <SFStar size={17} className="text-[#b0b0b5]" />
                                )}
                              </button>
                              <div className="min-w-0 flex-1">
                                <p className="text-[14.5px] font-semibold text-[#1d1d1f] dark:text-white leading-snug break-words">
                                  {item.hangMuc}
                                </p>
                                {item.category && (
                                  <span className="inline-block mt-1 text-[11px] px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/10 text-[#6e6e73] dark:text-[#a1a1a6] font-medium">
                                    {item.category}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => onEditLink(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Chỉnh sửa"
                              >
                                <SFPencil size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteLink(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:text-rose-600 hover:bg-rose-500/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Xóa link"
                              >
                                <SFTrash size={15} />
                              </button>
                            </div>
                          </div>

                          {item.note && (
                            <p className="text-[12.5px] text-[#6e6e73] dark:text-[#a1a1a6] line-clamp-2 pl-8">
                              {item.note}
                            </p>
                          )}

                          <div className="flex items-center gap-2 pl-8 pt-0.5 flex-wrap">
                            {safeHref ? (
                              <>
                                <a
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-full text-[12.5px] font-semibold bg-[#0071e3] text-white active:scale-95 touch-manipulation"
                                >
                                  <span>Mở link</span>
                                  <SFArrowUpRightSquare size={12} />
                                </a>
                                <button
                                  type="button"
                                  onClick={() => onCopy(item.link, 'đường dẫn', `link-${item.id}`)}
                                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-full text-[12.5px] font-medium bg-black/[0.05] dark:bg-white/10 text-[#1d1d1f] dark:text-white active:scale-95 touch-manipulation cursor-pointer"
                                >
                                  {copiedKey === `link-${item.id}` ? (
                                    <SFCheckmark size={13} className="text-[#34c759]" />
                                  ) : (
                                    <SFSquareOnSquare size={13} />
                                  )}
                                  <span>{copiedKey === `link-${item.id}` ? 'Đã chép' : 'Sao chép'}</span>
                                </button>
                              </>
                            ) : (
                              <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">Chưa có URL</span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table Layout (>= 1024px) */}
                <div className="hidden lg:block overflow-x-auto scrollbar-thin overscroll-y-auto">
                  <table
                    role="grid"
                    aria-label="Bảng Quick Links"
                  aria-rowcount={filteredLinks.length + 1}
                  aria-multiselectable="true"
                  className="w-full text-left text-[13px] text-[#1d1d1f] dark:text-[#f5f5f7]"
                >
                  <thead className="bg-[#f5f5f7]/98 dark:bg-[#181820]/98 border-b border-black/[0.08] dark:border-white/[0.12] text-[12px] font-bold text-[#1d1d1f] dark:text-white select-none sticky top-0 z-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    <tr>
                      <th className="w-10 px-2 py-3.5 text-center">
                        <input
                          type="checkbox"
                          checked={filteredLinks.length > 0 && selectedIds.size === filteredLinks.length}
                          onChange={onSelectAll}
                          className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 touch-manipulation align-middle"
                          title="Chọn tất cả mục để thao tác hàng loạt"
                          aria-label="Chọn tất cả liên kết"
                        />
                      </th>
                      <th className="w-10 px-2 py-3.5 text-center whitespace-nowrap" aria-label="Đánh dấu yêu thích" title="Đánh dấu yêu thích"><SFStarFill size={14} className="text-amber-500 mx-auto" /></th>
                      <th className="px-4 py-3.5 whitespace-nowrap min-w-[140px] max-w-[220px] text-[#1d1d1f] dark:text-white font-bold">Tên Hạng Mục</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[130px] text-[#1d1d1f] dark:text-white font-bold">Đường Dẫn</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[110px] text-[#1d1d1f] dark:text-white font-bold">Danh Mục</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[130px] max-w-[240px] text-[#1d1d1f] dark:text-white font-bold">Ghi Chú</th>
                      <th className="sticky right-0 z-20 px-4 py-3.5 text-right whitespace-nowrap w-[96px] min-w-[96px] bg-[#f5f5f7] dark:bg-[#181820] border-l border-black/[0.06] dark:border-white/[0.08] text-[#1d1d1f] dark:text-white font-bold">Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody
                    ref={linksBodyRef}
                    onKeyDown={(e) =>
                      handleTableKeyDown(e, filteredLinks, (idx) => {
                        const item = filteredLinks[idx];
                        if (item) onEditLink(item);
                      })
                    }
                    onPointerDown={handleTbodyPointerDown}
                    onTouchStart={handleTbodyTouchStart}
                    className="divide-y divide-black/[0.04] dark:divide-white/5"
                  >
                    {loading ? (
                      <TableSkeleton colSpan={7} rows={6} />
                    ) : (
                      filteredLinks.map((item) => (
                        <LinkTableRow
                          key={item.id}
                          item={item}
                          isDragged={draggedId === item.id}
                          isDragOver={dragOverId === item.id}
                          dropPosition={dropPosition}
                          copiedKey={copiedKey}
                          isSelected={selectedIds.has(item.id)}
                          onToggleSelect={onToggleSelect}
                          onDragStart={onDragStart}
                          onDragOver={onDragOver}
                          onDragLeave={onDragLeave}
                          onDrop={onDrop}
                          onDragEnd={onDragEnd}
                          onToggleFavorite={onToggleFavorite}
                          onCopy={onCopy}
                          onEdit={onEditLink}
                          onDelete={onDeleteLink}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>

          {/* 2. SHEET: ACCOUNT VAULT */}
          <div
            role="tabpanel"
            aria-label="Danh sách Tài khoản & Phần mềm"
            className={activeTab === 'accounts' ? `${animationClass} block` : 'hidden'}
          >
            {!loading && filteredAccounts.length === 0 ? (
              <div className="py-10 px-4">
                <EmptyState
                  icon={<SFShieldFill size={20} />}
                  title={hasActiveAccountFilter ? 'Không tìm thấy tài khoản nào' : 'Chưa có tài khoản nào'}
                  description={
                    hasActiveAccountFilter
                      ? 'Thử tìm với từ khoá khác hoặc xóa bộ lọc'
                      : 'Lưu trữ thông tin đăng nhập và mật khẩu an toàn trên thiết bị'
                  }
                  actionLabel={!hasActiveAccountFilter ? 'Thêm Tài khoản' : 'Xóa bộ lọc'}
                  onAction={!hasActiveAccountFilter ? onOpenAdd : onClearFilters}
                  secondaryActionLabel={!hasActiveAccountFilter ? 'Nhập từ Excel' : undefined}
                  onSecondaryAction={!hasActiveAccountFilter ? openImportModal : undefined}
                />
              </div>
            ) : (
              <>
                {/* Mobile/Tablet Card Layout (< 1024px) */}
                <div className="lg:hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {loading ? (
                    <div className="p-4 space-y-3">
                      {[1, 2, 3].map((k) => (
                        <div key={k} className="h-28 rounded-2xl bg-black/[0.04] dark:bg-white/[0.05] animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    filteredAccounts.map((item) => {
                      const safeHref = sanitizeUrl(item.link);
                      const isShown = !!showPasswordMap[item.id];
                      return (
                        <div key={item.id} className="p-3.5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <p className="text-[14.5px] font-semibold text-[#1d1d1f] dark:text-white truncate">
                                {item.software}
                              </p>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {onToggleFavoriteAccount && (
                                <button
                                  type="button"
                                  onClick={(e) => onToggleFavoriteAccount(item.id, e)}
                                  className={`w-10 h-10 rounded-full flex items-center justify-center active:scale-90 touch-manipulation cursor-pointer ${
                                    item.favorite
                                      ? 'text-amber-500'
                                      : 'text-[#8e8e93] hover:text-amber-500'
                                  }`}
                                  aria-label={item.favorite ? 'Bỏ ghim tài khoản' : 'Ghim tài khoản'}
                                >
                                  {item.favorite ? <SFPinFill size={15} /> : <SFPin size={15} />}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onEditAccount(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Chỉnh sửa"
                              >
                                <SFPencil size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteAccount(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:text-rose-600 hover:bg-rose-500/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Xóa tài khoản"
                              >
                                <SFTrash size={15} />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-1.5">
                            <button
                              type="button"
                              onClick={() => onCopy(item.username, 'tài khoản', `user-${item.id}`)}
                              className="w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-black/[0.035] dark:bg-white/[0.06] text-left active:scale-[0.98] touch-manipulation cursor-pointer"
                            >
                              <div className="min-w-0">
                                <span className="block text-[10.5px] text-[#86868b] font-medium">Tài khoản</span>
                                <span className="block font-mono text-[13px] text-[#1d1d1f] dark:text-white truncate">
                                  {item.username}
                                </span>
                              </div>
                              {copiedKey === `user-${item.id}` ? (
                                <SFCheckmark size={14} className="text-[#34c759] shrink-0" />
                              ) : (
                                <SFSquareOnSquare size={14} className="text-[#86868b] shrink-0" />
                              )}
                            </button>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onCopy(item.password || '', 'mật khẩu', `pass-${item.id}`)}
                                className="flex-1 min-w-0 min-h-[40px] flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-black/[0.035] dark:bg-white/[0.06] text-left active:scale-[0.98] touch-manipulation cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <span className="block text-[10.5px] text-[#86868b] font-medium">Mật khẩu</span>
                                  <span className="block font-mono text-[13px] text-[#1d1d1f] dark:text-white truncate">
                                    {isShown ? item.password : '••••••••'}
                                  </span>
                                </div>
                                {copiedKey === `pass-${item.id}` ? (
                                  <SFCheckmark size={14} className="text-[#34c759] shrink-0" />
                                ) : (
                                  <SFSquareOnSquare size={14} className="text-[#86868b] shrink-0" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => onTogglePassword(item.id)}
                                className="w-10 h-10 rounded-xl bg-black/[0.04] dark:bg-white/[0.08] flex items-center justify-center text-[#555558] dark:text-[#d1d1d6] shrink-0 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label={isShown ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                              >
                                {isShown ? <SFEyeSlash size={16} /> : <SFEye size={16} />}
                              </button>
                            </div>
                          </div>

                          {item.note && (
                            <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] line-clamp-2">{item.note}</p>
                          )}

                          {safeHref && (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-full text-[12.5px] font-semibold bg-[#0071e3] text-white active:scale-95 touch-manipulation"
                            >
                              <span>Trang đăng nhập</span>
                              <SFArrowUpRightSquare size={12} />
                            </a>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table Layout (>= 1024px) */}
                <div className="hidden lg:block overflow-x-auto scrollbar-thin overscroll-y-auto">
                  <table
                    role="grid"
                    aria-label="Bảng Tài khoản & Phần mềm"
                  aria-rowcount={filteredAccounts.length + 1}
                  aria-multiselectable="true"
                  className="w-full text-left text-[13px] text-[#1d1d1f] dark:text-white"
                >
                  <thead className="bg-[#f5f5f7]/98 dark:bg-[#181820]/98 border-b border-black/[0.08] dark:border-white/[0.12] text-[12px] font-bold text-[#1d1d1f] dark:text-white select-none sticky top-0 z-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    <tr>
                      <th className="w-10 px-2 py-3.5 text-center">
                        <input
                          type="checkbox"
                          checked={filteredAccounts.length > 0 && selectedIds.size === filteredAccounts.length}
                          onChange={onSelectAll}
                          className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 touch-manipulation align-middle"
                          title="Chọn tất cả mục để thao tác hàng loạt"
                          aria-label="Chọn tất cả tài khoản"
                        />
                      </th>
                      <th className="px-4 py-3.5 whitespace-nowrap min-w-[120px] max-w-[160px] text-[#1d1d1f] dark:text-white font-bold">Phần Mềm</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[130px] max-w-[210px] text-[#1d1d1f] dark:text-white font-bold">Tên Đăng Nhập</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[150px] max-w-[220px] text-[#1d1d1f] dark:text-white font-bold">Mật Khẩu</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[130px] text-[#1d1d1f] dark:text-white font-bold">Trang Đăng Nhập</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[120px] max-w-[240px] text-[#1d1d1f] dark:text-white font-bold">Ghi Chú</th>
                      <th className="sticky right-0 z-20 px-4 py-3.5 text-right whitespace-nowrap w-[96px] min-w-[96px] bg-[#f5f5f7] dark:bg-[#181820] border-l border-black/[0.06] dark:border-white/[0.08] text-[#1d1d1f] dark:text-white font-bold">Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody
                    ref={accountsBodyRef}
                    onKeyDown={(e) =>
                      handleTableKeyDown(e, filteredAccounts, (idx) => {
                        const item = filteredAccounts[idx];
                        if (item) onEditAccount(item);
                      })
                    }
                    onPointerDown={handleTbodyPointerDown}
                    onTouchStart={handleTbodyTouchStart}
                    className="divide-y divide-black/[0.04] dark:divide-white/5"
                  >
                    {loading ? (
                      <TableSkeleton colSpan={7} rows={6} />
                    ) : (
                      filteredAccounts.map((item) => (
                        <AccountTableRow
                          key={item.id}
                          item={item}
                          isDragged={draggedId === item.id}
                          isDragOver={dragOverId === item.id}
                          dropPosition={dropPosition}
                          copiedKey={copiedKey}
                          showPassword={!!showPasswordMap[item.id]}
                          isSelected={selectedIds.has(item.id)}
                          onToggleSelect={onToggleSelect}
                          onTogglePassword={onTogglePassword}
                          onDragStart={onDragStart}
                          onDragOver={onDragOver}
                          onDragLeave={onDragLeave}
                          onDrop={onDrop}
                          onDragEnd={onDragEnd}
                          onToggleFavorite={onToggleFavoriteAccount}
                          onCopy={onCopy}
                          onEdit={onEditAccount}
                          onDelete={onDeleteAccount}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>

          {/* 3. SHEET: STORE DIRECTORY */}
          <div
            role="tabpanel"
            aria-label="Danh sách Cửa hàng"
            className={activeTab === 'stores' ? `${animationClass} block` : 'hidden'}
          >
            {!loading && filteredStores.length === 0 ? (
              <div className="py-10 px-4">
                <EmptyState
                  icon={<SFStorefront size={20} />}
                  title={hasActiveStoreFilter ? 'Không tìm thấy cửa hàng nào' : 'Chưa có cửa hàng nào'}
                  description={
                    hasActiveStoreFilter
                      ? 'Thử tìm theo mã CH, địa chỉ hoặc xóa bộ lọc'
                      : 'Danh sách hệ thống cửa hàng và vị trí Google Maps'
                  }
                  actionLabel={!hasActiveStoreFilter ? 'Thêm Cửa hàng' : 'Xóa bộ lọc'}
                  onAction={!hasActiveStoreFilter ? onOpenAdd : onClearFilters}
                  secondaryActionLabel={!hasActiveStoreFilter ? 'Nhập từ Excel' : undefined}
                  onSecondaryAction={!hasActiveStoreFilter ? openImportModal : undefined}
                />
              </div>
            ) : (
              <>
                {/* Mobile/Tablet Card Layout (< 1024px) */}
                <div className="lg:hidden divide-y divide-black/[0.06] dark:divide-white/[0.08]">
                  {loading ? (
                    <div className="p-4 space-y-3">
                      {[1, 2, 3].map((k) => (
                        <div key={k} className="h-24 rounded-2xl bg-black/[0.04] dark:bg-white/[0.05] animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    filteredStores.map((item) => {
                      const safeMaps = sanitizeUrl(item.googleMaps);
                      return (
                        <div key={item.id} className="p-3.5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              <button
                                type="button"
                                onClick={() => onCopy(item.storeCode || '', 'mã cửa hàng', `store-code-${item.id}`)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300 font-bold text-[13px] active:scale-95 touch-manipulation cursor-pointer"
                              >
                                <span>{item.storeCode}</span>
                                {copiedKey === `store-code-${item.id}` ? (
                                  <SFCheckmark size={12} className="text-[#34c759]" />
                                ) : (
                                  <SFSquareOnSquare size={11} />
                                )}
                              </button>
                              {item.type && (
                                <span className="text-[11px] px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/10 text-[#6e6e73] dark:text-[#a1a1a6] font-medium">
                                  {item.type}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {onToggleFavoriteStore && (
                                <button
                                  type="button"
                                  onClick={(e) => onToggleFavoriteStore(item.id, e)}
                                  className={`w-10 h-10 rounded-full flex items-center justify-center active:scale-90 touch-manipulation cursor-pointer ${
                                    item.favorite
                                      ? 'text-amber-500'
                                      : 'text-[#8e8e93] hover:text-amber-500'
                                  }`}
                                  aria-label={item.favorite ? 'Bỏ ghim cửa hàng' : 'Ghim cửa hàng'}
                                >
                                  {item.favorite ? <SFPinFill size={15} /> : <SFPin size={15} />}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onEditStore(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Chỉnh sửa"
                              >
                                <SFPencil size={15} />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteStore(item)}
                                className="w-10 h-10 rounded-full flex items-center justify-center text-[#76767b] hover:text-rose-600 hover:bg-rose-500/10 active:scale-90 touch-manipulation cursor-pointer"
                                aria-label="Xóa cửa hàng"
                              >
                                <SFTrash size={15} />
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onCopy(item.address || '', 'địa chỉ', `store-${item.id}`)}
                            className="w-full text-left text-[13.5px] leading-relaxed text-[#1d1d1f] dark:text-[#f5f5f7] active:opacity-75 touch-manipulation cursor-pointer"
                          >
                            {item.address}
                          </button>

                          <div className="flex items-center gap-2 flex-wrap pt-0.5">
                            {(item.googleMaps || item.address) && (
                              <button
                                type="button"
                                onClick={() => onPreviewMapStore(item)}
                                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-full text-[12.5px] font-semibold bg-[#0071e3] text-white active:scale-95 touch-manipulation cursor-pointer"
                              >
                                <SFMappinAndEllipse size={12} />
                                <span>Xem bản đồ</span>
                              </button>
                            )}
                            {safeMaps && (
                              <a
                                href={safeMaps}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-full text-[12.5px] font-medium bg-black/[0.05] dark:bg-white/10 text-[#1d1d1f] dark:text-white active:scale-95 touch-manipulation"
                              >
                                <span>Google Maps</span>
                                <SFArrowUpRightSquare size={12} />
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => onCopy(formatStoreSummary(item), 'thông tin cửa hàng', `store-summary-${item.id}`)}
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-full text-[12.5px] font-medium bg-black/[0.05] dark:bg-white/10 text-[#1d1d1f] dark:text-white active:scale-95 touch-manipulation cursor-pointer"
                            >
                              {copiedKey === `store-summary-${item.id}` ? (
                                <SFCheckmark size={13} className="text-[#34c759]" />
                              ) : (
                                <SFDocumentOnClipboard size={13} />
                              )}
                              <span>{copiedKey === `store-summary-${item.id}` ? 'Đã chép' : 'Chép chuẩn'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop Table Layout (>= 1024px) */}
                <div className="hidden lg:block overflow-x-auto scrollbar-thin overscroll-y-auto">
                  <table
                    role="grid"
                    aria-label="Bảng Danh mục Cửa hàng"
                  aria-rowcount={filteredStores.length + 1}
                  aria-multiselectable="true"
                  className="w-full text-left text-[13px] text-[#1d1d1f] dark:text-white"
                >
                  <thead className="bg-[#f5f5f7]/98 dark:bg-[#181820]/98 border-b border-black/[0.08] dark:border-white/[0.12] text-[12px] font-bold text-[#1d1d1f] dark:text-white select-none sticky top-0 z-10 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                    <tr>
                      <th className="w-10 px-2 py-3.5 text-center">
                        <input
                          type="checkbox"
                          checked={filteredStores.length > 0 && selectedIds.size === filteredStores.length}
                          onChange={onSelectAll}
                          className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 touch-manipulation align-middle"
                          title="Chọn tất cả mục để thao tác hàng loạt"
                          aria-label="Chọn tất cả cửa hàng"
                        />
                      </th>
                      <th className="px-4 py-3.5 whitespace-nowrap min-w-[100px] text-[#1d1d1f] dark:text-white font-bold">Mã Cửa Hàng</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[240px] max-w-[550px] text-[#1d1d1f] dark:text-white font-bold">Địa Chỉ Cửa Hàng</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[110px] text-[#1d1d1f] dark:text-white font-bold">Khu Vực / Loại</th>
                      <th className="px-3.5 py-3.5 whitespace-nowrap min-w-[130px] text-[#1d1d1f] dark:text-white font-bold">Google Maps</th>
                      <th className="sticky right-0 z-20 px-4 py-3.5 text-right whitespace-nowrap w-[128px] min-w-[128px] bg-[#f5f5f7] dark:bg-[#181820] border-l border-black/[0.06] dark:border-white/[0.08] text-[#1d1d1f] dark:text-white font-bold">Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody
                    ref={storesBodyRef}
                    onKeyDown={(e) =>
                      handleTableKeyDown(e, filteredStores, (idx) => {
                        const item = filteredStores[idx];
                        if (item) onEditStore(item);
                      })
                    }
                    onPointerDown={handleTbodyPointerDown}
                    onTouchStart={handleTbodyTouchStart}
                    className="divide-y divide-black/[0.04] dark:divide-white/5"
                  >
                    {loading ? (
                      <TableSkeleton colSpan={6} rows={6} />
                    ) : (
                      filteredStores.map((item) => (
                        <StoreTableRow
                          key={item.id}
                          item={item}
                          isDragged={draggedId === item.id}
                          isDragOver={dragOverId === item.id}
                          dropPosition={dropPosition}
                          copiedKey={copiedKey}
                          isSelected={selectedIds.has(item.id)}
                          onToggleSelect={onToggleSelect}
                          onDragStart={onDragStart}
                          onDragOver={onDragOver}
                          onDragLeave={onDragLeave}
                          onDrop={onDrop}
                          onDragEnd={onDragEnd}
                          onToggleFavorite={onToggleFavoriteStore}
                          onCopy={onCopy}
                          onPreviewMap={onPreviewMapStore}
                          onEdit={onEditStore}
                          onDelete={onDeleteStore}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
);
