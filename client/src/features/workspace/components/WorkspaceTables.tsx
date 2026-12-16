import React, { useRef, useEffect, useCallback } from 'react';
import { SFLink, SFShieldFill, SFStorefront } from 'sf-symbols-lib';
import { EmptyState } from '@/components/ui/empty-state';
import { TableSkeleton } from '@/components/ui/loading';
import { LinkItem, AccountItem, StoreItem } from '@/types/workspace';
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
    const hasActiveSearch = Boolean(search.trim());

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
        if (!onPointerDownRow || e.pointerType === 'mouse') return;
        const target = e.target as HTMLElement | null;
        const handle = target?.closest('[title*="Kéo thả"]');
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
        const handle = target?.closest('[title*="Kéo thả"]');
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
              <div className="overflow-x-auto scrollbar-thin smooth-scroll-120 overscroll-y-auto">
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
                      <th className="w-10 px-2 py-3.5 text-center whitespace-nowrap" aria-label="Đánh dấu yêu thích" title="Đánh dấu yêu thích">⭐</th>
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
                  title={hasActiveSearch ? 'Không tìm thấy tài khoản nào' : 'Chưa có tài khoản nào'}
                  description={
                    hasActiveSearch
                      ? 'Thử tìm với từ khoá khác hoặc xóa bộ lọc'
                      : 'Lưu trữ thông tin đăng nhập và mật khẩu an toàn trên thiết bị'
                  }
                  actionLabel={!hasActiveSearch ? 'Thêm Tài khoản' : 'Xóa bộ lọc'}
                  onAction={!hasActiveSearch ? onOpenAdd : onClearFilters}
                  secondaryActionLabel={!hasActiveSearch ? 'Nhập từ Excel' : undefined}
                  onSecondaryAction={!hasActiveSearch ? openImportModal : undefined}
                />
              </div>
            ) : (
              <div className="overflow-x-auto scrollbar-thin smooth-scroll-120 overscroll-y-auto">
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
                          onCopy={onCopy}
                          onEdit={onEditAccount}
                          onDelete={onDeleteAccount}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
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
                  title={hasActiveSearch ? 'Không tìm thấy cửa hàng nào' : 'Chưa có cửa hàng nào'}
                  description={
                    hasActiveSearch
                      ? 'Thử tìm theo mã CH, địa chỉ hoặc quận/huyện'
                      : 'Danh sách hệ thống cửa hàng và vị trí Google Maps'
                  }
                  actionLabel={!hasActiveSearch ? 'Thêm Cửa hàng' : 'Xóa bộ lọc'}
                  onAction={!hasActiveSearch ? onOpenAdd : onClearFilters}
                  secondaryActionLabel={!hasActiveSearch ? 'Nhập từ Excel' : undefined}
                  onSecondaryAction={!hasActiveSearch ? openImportModal : undefined}
                />
              </div>
            ) : (
              <div className="overflow-x-auto scrollbar-thin smooth-scroll-120 overscroll-y-auto">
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
                      <th className="sticky right-0 z-20 px-4 py-3.5 text-right whitespace-nowrap w-[96px] min-w-[96px] bg-[#f5f5f7] dark:bg-[#181820] border-l border-black/[0.06] dark:border-white/[0.08] text-[#1d1d1f] dark:text-white font-bold">Thao Tác</th>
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
            )}
          </div>
        </div>
      </div>
    );
  }
);
