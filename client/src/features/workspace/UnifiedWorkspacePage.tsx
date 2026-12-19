import React, { useState, useEffect, useMemo, useCallback, useRef, startTransition } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  SFLink,
  SFShieldFill,
  SFStorefront,
  SFPlus,
  SFArrowDownDocument,
  SFArrowUpDocument,
  SFDocumentOnClipboard,
  SFArchivebox,
  SFBell,
  SFMagnifyingglass,
} from 'sf-symbols-lib';
import { Button } from '@/components/ui/button';
import { dataService } from '@/services/dataService';
import { LinkItem, AccountItem, StoreItem, SupplierItem, ProcurementIssueItem } from '@/types/workspace';
import { LinkDrawerForm } from '@/components/forms/LinkDrawerForm';
import { AccountDrawerForm } from '@/components/forms/AccountDrawerForm';
import { StoreDrawerForm } from '@/components/forms/StoreDrawerForm';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { MapPreviewModal } from '@/components/ui/MapPreviewModal';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { useDirectionalTab } from '@/lib/motion';
import { sanitizeUrl } from '@/lib/utils';
import toast from 'react-hot-toast';
import { useWorkspaceData, type WorkspaceTabType, type DeleteTarget } from './hooks/useWorkspaceData';
import { useTableDragAndDrop } from './hooks/useTableDragAndDrop';
import { WorkspaceSearchBar } from './components/WorkspaceSearchBar';
import { WorkspaceTables } from './components/WorkspaceTables';
import { BatchActionBar } from './components/BatchActionBar';
import { TodayFocusStrip } from './components/TodayFocusStrip';
import {
  useProcurementData,
  SuppliersView,
  IssuesView,
  SupplierFormModal,
  IssueFormModal,
} from './components/ProcurementViews';
import { sortLinksWithFavorites } from './utils/linkSort';
import { formatStoreSummary } from './utils/storeFormat';

const loadQuickPasteModal = () =>
  import('@/components/excel/QuickPasteModal').then((m) => ({ default: m.QuickPasteModal }));
const QuickPasteModal = React.lazy(loadQuickPasteModal);

type UnifiedTabType = WorkspaceTabType | 'suppliers' | 'issues';
const TAB_ORDER = ['accounts', 'links', 'stores', 'suppliers', 'issues'] as const;

function resolveUnifiedTab(raw: string | null): UnifiedTabType {
  if (raw === 'links' || raw === 'stores' || raw === 'suppliers' || raw === 'issues') {
    return raw;
  }
  return 'accounts';
}

export const UnifiedWorkspacePage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabFromUrl = searchParams.get('tab');

  const [activeTab, setActiveTab] = useState<UnifiedTabType>(() => resolveUnifiedTab(tabFromUrl));

  // Keep activeTab in sync when URL query param changes (e.g. redirect or Back/Forward)
  useEffect(() => {
    const resolved = resolveUnifiedTab(tabFromUrl);
    setActiveTab((prev) => (prev !== resolved ? resolved : prev));
  }, [tabFromUrl]);

  const { animationClass } = useDirectionalTab(activeTab, TAB_ORDER);
  const isProcurementTab = activeTab === 'suppliers' || activeTab === 'issues';
  const tableTab: WorkspaceTabType = activeTab === 'links' || activeTab === 'stores' ? activeTab : 'accounts';

  const { suppliers, issues, reloadProcurement } = useProcurementData();
  const { openIssuesCount, overdueIssuesCount } = useMemo(() => {
    const now = Date.now();
    let openCount = 0;
    let overdueCount = 0;
    for (const iss of issues) {
      if (iss.status === 'resolved') continue;
      openCount += 1;
      if (iss.dueAt) {
        const t = new Date(iss.dueAt).getTime();
        if (!Number.isNaN(t) && t < now) overdueCount += 1;
      }
    }
    return { openIssuesCount: openCount, overdueIssuesCount: overdueCount };
  }, [issues]);

  const {
    links,
    accounts,
    stores,
    loading,
    loadError,
    loadData,
    upsertLink,
    upsertAccount,
    upsertStore,
    handleReorder,
    handleToggleFavorite,
    handleToggleFavoriteAccount,
    handleToggleFavoriteStore,
    deleteSingleItem,
    deleteBatchItems,
  } = useWorkspaceData();

  const {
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
  } = useTableDragAndDrop(tableTab, handleReorder);

  // Search & Filter
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedStoreType, setSelectedStoreType] = useState('ALL');
  const [quickPasteOpen, setQuickPasteOpen] = useState(false);
  const [hasOpenedQuickPaste, setHasOpenedQuickPaste] = useState(false);

  useEffect(() => {
    if (quickPasteOpen && !hasOpenedQuickPaste) {
      setHasOpenedQuickPaste(true);
    }
  }, [quickPasteOpen, hasOpenedQuickPaste]);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
    }, 120);
    return () => clearTimeout(handler);
  }, [search]);

  // Inline Password reveal & 1-Click Copy state
  const [showPasswordMap, setShowPasswordMap] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Drawers & Modals
  const [linkDrawerOpen, setLinkDrawerOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<LinkItem | null>(null);

  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountItem | null>(null);

  const [storeDrawerOpen, setStoreDrawerOpen] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreItem | null>(null);
  const [previewMapStore, setPreviewMapStore] = useState<StoreItem | null>(null);

  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierItem | null>(null);
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [editingIssue, setEditingIssue] = useState<ProcurementIssueItem | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);

  // Handle deep-link URL params: ?tab=<tab>&action=add and ?tab=<tab>&q=<query>
  useEffect(() => {
    const actionFromUrl = searchParams.get('action');
    const qFromUrl = searchParams.get('q');
    if (actionFromUrl !== 'add' && qFromUrl === null) return;

    const resolvedTab = resolveUnifiedTab(tabFromUrl);

    if (actionFromUrl === 'add') {
      if (resolvedTab === 'links') {
        setEditingLink(null);
        setLinkDrawerOpen(true);
      } else if (resolvedTab === 'accounts') {
        setEditingAccount(null);
        setAccountDrawerOpen(true);
      } else if (resolvedTab === 'stores') {
        setEditingStore(null);
        setStoreDrawerOpen(true);
      } else if (resolvedTab === 'suppliers') {
        setEditingSupplier(null);
        setSupplierModalOpen(true);
      } else if (resolvedTab === 'issues') {
        setEditingIssue(null);
        setIssueModalOpen(true);
      }
    }

    if (qFromUrl !== null) {
      setSearch(qFromUrl);
      setDebouncedSearch(qFromUrl);
    }

    const next = new URLSearchParams(searchParams);
    next.delete('action');
    next.delete('q');
    setSearchParams(next, { replace: true });
  }, [searchParams, tabFromUrl, setSearchParams]);

  // Listen to global workspace refresh event (e.g. after Excel import)
  useEffect(() => {
    const handleWorkspaceRefresh = () => {
      loadData();
    };
    window.addEventListener('fm:workspace-refresh', handleWorkspaceRefresh);
    return () => window.removeEventListener('fm:workspace-refresh', handleWorkspaceRefresh);
  }, [loadData]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const hasOpenOverlay =
        linkDrawerOpen ||
        accountDrawerOpen ||
        storeDrawerOpen ||
        supplierModalOpen ||
        issueModalOpen ||
        !!previewMapStore ||
        !!deleteTarget ||
        batchDeleteOpen;
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        selectedIds.size > 0 &&
        !hasOpenOverlay
      ) {
        setSelectedIds(new Set());
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedIds.size,
    linkDrawerOpen,
    accountDrawerOpen,
    storeDrawerOpen,
    supplierModalOpen,
    issueModalOpen,
    previewMapStore,
    deleteTarget,
    batchDeleteOpen,
  ]);

  const handleTogglePassword = useCallback((id: string) => {
    setShowPasswordMap((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleTabChange = useCallback(
    (tab: UnifiedTabType) => {
      setActiveTab(tab);
      setSearch('');
      setSelectedCategory('ALL');
      setSelectedStoreType('ALL');
      setSelectedIds(new Set());
      startTransition(() => {
        setSearchParams({ tab }, { replace: true });
      });
    },
    [setSearchParams]
  );

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = useCallback((text: string, label: string, key: string) => {
    if (!text) {
      toast.error('Không có nội dung để sao chép');
      return;
    }
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        toast.success(`Đã sao chép ${label}!`, { id: `copy-${key}` });
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 1800);
      })
      .catch(() => {
        toast.error('Trình duyệt từ chối quyền sao chép');
      });
  }, []);

  const handleEditLink = useCallback((item: LinkItem) => {
    setEditingLink(item);
    setLinkDrawerOpen(true);
  }, []);

  const handleDeleteLink = useCallback((item: LinkItem) => {
    setDeleteTarget({ type: 'links', id: item.id, label: item.hangMuc });
  }, []);

  const handleEditAccount = useCallback((item: AccountItem) => {
    setEditingAccount(item);
    setAccountDrawerOpen(true);
  }, []);

  const handleDeleteAccount = useCallback((item: AccountItem) => {
    setDeleteTarget({ type: 'accounts', id: item.id, label: item.software });
  }, []);

  const handleEditStore = useCallback((item: StoreItem) => {
    setEditingStore(item);
    setStoreDrawerOpen(true);
  }, []);

  const handleDeleteStore = useCallback((item: StoreItem) => {
    setDeleteTarget({ type: 'stores', id: item.id, label: item.storeCode });
  }, []);

  const handlePreviewMapStore = useCallback((item: StoreItem) => {
    setPreviewMapStore(item);
  }, []);

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    try {
      await deleteSingleItem(deleteTarget);
      setDeleteTarget(null);
    } catch {
      toast.error('Lỗi khi xóa mục này', { id: 'delete-status' });
    }
  }, [deleteTarget, deleteSingleItem]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    links.forEach((l) => {
      if (l.category?.trim()) set.add(l.category.trim());
    });
    return Array.from(set).sort();
  }, [links]);

  const filteredLinks = useMemo(() => {
    let result = links;
    if (selectedCategory !== 'ALL') result = result.filter((l) => l.category === selectedCategory);
    if (debouncedSearch.trim()) {
      const q = debouncedSearch.trim().toLowerCase();
      result = result.filter(
        (l) =>
          l.hangMuc.toLowerCase().includes(q) ||
          (l.category && l.category.toLowerCase().includes(q)) ||
          (l.note && l.note.toLowerCase().includes(q)) ||
          (l.link && l.link.toLowerCase().includes(q))
      );
    }
    return sortLinksWithFavorites(result);
  }, [links, debouncedSearch, selectedCategory]);

  const { storeTypes, storeTypeCounts } = useMemo(() => {
    const counts: Record<string, number> = {};
    stores.forEach((s) => {
      const t = s.type?.trim();
      if (t) {
        counts[t] = (counts[t] || 0) + 1;
      }
    });
    return {
      storeTypes: Object.keys(counts).sort(),
      storeTypeCounts: counts,
    };
  }, [stores]);

  const filteredAccounts = useMemo(() => {
    let result = accounts;
    if (debouncedSearch.trim()) {
      const q = debouncedSearch.trim().toLowerCase();
      result = result.filter(
        (a) =>
          a.software.toLowerCase().includes(q) ||
          a.username.toLowerCase().includes(q) ||
          (a.link && a.link.toLowerCase().includes(q)) ||
          (a.note && a.note.toLowerCase().includes(q))
      );
    }
    return [...result].sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
  }, [accounts, debouncedSearch]);

  const filteredStores = useMemo(() => {
    let result = stores;
    if (selectedStoreType !== 'ALL') {
      result = result.filter((s) => s.type?.trim() === selectedStoreType);
    }
    if (debouncedSearch.trim()) {
      const q = debouncedSearch.trim().toLowerCase();
      result = result.filter(
        (s) =>
          s.storeCode.toLowerCase().includes(q) ||
          s.address.toLowerCase().includes(q) ||
          (s.type && s.type.toLowerCase().includes(q))
      );
    }
    return [...result].sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)));
  }, [stores, debouncedSearch, selectedStoreType]);

  // Prune selectedIds whenever visible list changes so hidden rows are never targeted
  useEffect(() => {
    if (isProcurementTab) {
      setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    const visibleIds = new Set(
      (activeTab === 'links'
        ? filteredLinks
        : activeTab === 'accounts'
        ? filteredAccounts
        : filteredStores
      ).map((item) => item.id)
    );
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (visibleIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [activeTab, isProcurementTab, filteredLinks, filteredAccounts, filteredStores]);

  const handleClearFilters = useCallback(() => {
    setSearch('');
    setDebouncedSearch('');
    setSelectedCategory('ALL');
    setSelectedStoreType('ALL');
  }, []);

  const handleToggleSelect = useCallback((id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSelectAll = useCallback(() => {
    const currentList =
      activeTab === 'links'
        ? filteredLinks
        : activeTab === 'accounts'
        ? filteredAccounts
        : filteredStores;
    if (selectedIds.size === currentList.length && currentList.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(currentList.map((i) => i.id)));
    }
  }, [activeTab, filteredLinks, filteredAccounts, filteredStores, selectedIds.size]);


  const handleBatchOpenLinks = useCallback(() => {
    if (activeTab !== 'links' || selectedIds.size === 0) return;
    const chosen = filteredLinks.filter((l) => selectedIds.has(l.id) && l.link?.trim());
    if (chosen.length === 0) {
      toast.error('Không có đường dẫn hợp lệ trong các mục đã chọn.');
      return;
    }
    const maxTabs = 10;
    const targets = chosen.slice(0, maxTabs);
    let opened = 0;
    for (const item of targets) {
      const safeUrl = sanitizeUrl(item.link);
      if (!safeUrl) continue;
      const win = window.open(safeUrl, '_blank', 'noopener,noreferrer');
      if (win) opened += 1;
    }
    if (opened === 0) {
      toast.error('Trình duyệt đang chặn mở nhiều tab (Pop-up). Hãy cho phép Pop-up cho trang này.');
    } else if (chosen.length > maxTabs) {
      toast.success(`Đã mở ${opened}/${maxTabs} link đầu tiên (giới hạn 10 tab/lần).`);
    } else {
      toast.success(`Đã mở ${opened} link trong tab mới!`);
    }
  }, [activeTab, selectedIds, filteredLinks]);

  const handleBatchCopy = useCallback(async () => {
    if (selectedIds.size === 0) return;
    let lines: string[] = [];
    if (activeTab === 'stores') {
      lines = filteredStores
        .filter((s) => selectedIds.has(s.id))
        .map((s) => formatStoreSummary(s));
    } else if (activeTab === 'links') {
      lines = filteredLinks
        .filter((l) => selectedIds.has(l.id))
        .map((l) => `• ${l.hangMuc}: ${l.link}${l.note ? ` (${l.note})` : ''}`);
    } else {
      lines = filteredAccounts
        .filter((a) => selectedIds.has(a.id))
        .map((a) => `• ${a.software} — TK: ${a.username}${a.link ? ` (${a.link})` : ''}`);
    }
    if (lines.length === 0) return;
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast.success(`Đã sao chép ${lines.length} mục đã chọn (sẵn sàng dán Zalo/Email)!`, {
        id: 'batch-copy',
      });
    } catch {
      toast.error('Trình duyệt từ chối quyền sao chép.');
    }
  }, [selectedIds, activeTab, filteredStores, filteredLinks, filteredAccounts]);

  const handleConfirmBatchDelete = useCallback(async () => {
    if (selectedIds.size === 0 || isProcurementTab) return;
    try {
      await deleteBatchItems(tableTab, Array.from(selectedIds));
      setSelectedIds(new Set());
      setBatchDeleteOpen(false);
    } catch (err) {
      console.error('Lỗi khi xóa hàng loạt:', err);
      toast.error('Lỗi khi xóa hàng loạt các mục');
    }
  }, [selectedIds, isProcurementTab, tableTab, deleteBatchItems]);

  const handleOpenAdd = useCallback(() => {
    if (activeTab === 'links') {
      setEditingLink(null);
      setLinkDrawerOpen(true);
    } else if (activeTab === 'accounts') {
      setEditingAccount(null);
      setAccountDrawerOpen(true);
    } else if (activeTab === 'stores') {
      setEditingStore(null);
      setStoreDrawerOpen(true);
    } else if (activeTab === 'suppliers') {
      setEditingSupplier(null);
      setSupplierModalOpen(true);
    } else if (activeTab === 'issues') {
      setEditingIssue(null);
      setIssueModalOpen(true);
    }
  }, [activeTab]);

  const handleExport = useCallback(async () => {
    const dataset = activeTab === 'links' ? 'LINK' : activeTab === 'accounts' ? 'ACCOUNT' : 'STORE';
    try {
      const { excelService } = await import('@/services/excelService');
      await excelService.exportDataset(dataset);
    } catch (err) {
      console.error('Lỗi khi xuất Excel:', err);
      toast.error('Không thể xuất file Excel. Vui lòng thử lại.');
    }
  }, [activeTab]);

  const resultCount =
    activeTab === 'links'
      ? filteredLinks.length
      : activeTab === 'accounts'
      ? filteredAccounts.length
      : filteredStores.length;

  return (
    <div className="w-full pb-[calc(env(safe-area-inset-bottom,0px)+5.5rem)]">
      {/* Top Bar: Sheet Tabs & Action Bar */}
      <div className="sticky-liquid-header -mx-4 sm:-mx-5 lg:-mx-6 px-4 sm:px-5 lg:px-6 pt-4 sm:pt-5 lg:pt-6 pb-3.5">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div className="max-w-full overflow-x-auto pb-1 scrollbar-none flex-shrink-0">
            <SegmentedNavigation
              label="Danh mục bảng tính"
              activeId={activeTab}
              onChange={(tab) => handleTabChange(tab as UnifiedTabType)}
              items={[
                { id: 'accounts', label: 'Tài khoản', icon: <SFShieldFill size={16} /> },
                { id: 'links', label: 'Links', icon: <SFLink size={16} /> },
                { id: 'stores', label: 'DS Cửa hàng', icon: <SFStorefront size={16} /> },
                { id: 'suppliers', label: 'NCC', icon: <SFArchivebox size={16} /> },
                {
                  id: 'issues',
                  label: openIssuesCount > 0 ? `Sự vụ (${openIssuesCount})` : 'Sự vụ',
                  icon: <SFBell size={16} />,
                },
              ]}
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0">
            {!isProcurementTab && (
              <>
                <Button
                  variant="liquiGlass"
                  size="sm"
                  className="h-[38px] px-3.5 sm:px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
                  onClick={handleExport}
                  icon={<SFArrowUpDocument size={14} className="text-[#0066cc] dark:text-[#2997ff]" />}
                  title="Xuất bảng tính hiện tại ra file Excel (.xlsx)"
                >
                  Xuất
                </Button>

                <Button
                  variant="liquiGlass"
                  size="sm"
                  className="h-[38px] px-3.5 sm:px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
                  onPointerEnter={() => void loadQuickPasteModal().catch(() => {})}
                  onClick={() => setQuickPasteOpen(true)}
                  icon={<SFDocumentOnClipboard size={14} className="text-amber-600 dark:text-amber-400" />}
                  title="Dán nhanh nhiều dòng từ Excel, Google Sheets hoặc Zalo"
                >
                  Dán nhanh
                </Button>

                <Button
                  variant="liquiGlass"
                  size="sm"
                  className="h-[38px] px-3.5 sm:px-4 rounded-full text-[13px] leading-none font-medium whitespace-nowrap shrink-0"
                  onClick={() => window.dispatchEvent(new CustomEvent('fm:open-import'))}
                  icon={<SFArrowDownDocument size={14} className="text-emerald-600 dark:text-emerald-400" />}
                  title="Nhập file Excel vào hệ thống"
                >
                  Nhập
                </Button>
              </>
            )}

            <Button
              variant="primary"
              className="h-[38px] px-4 rounded-full text-[13px] leading-none font-semibold shadow-sm flex-1 basis-full sm:basis-auto sm:flex-initial justify-center whitespace-nowrap shrink-0"
              onClick={handleOpenAdd}
              icon={<SFPlus size={15} />}
            >
              {activeTab === 'accounts' && 'Thêm Tài khoản'}
              {activeTab === 'links' && 'Thêm Link'}
              {activeTab === 'stores' && 'Thêm Cửa hàng'}
              {activeTab === 'suppliers' && 'Thêm NCC'}
              {activeTab === 'issues' && 'Thêm Sự vụ'}
            </Button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto space-y-4 mt-4">
        <TodayFocusStrip
          openIssuesCount={openIssuesCount}
          overdueIssuesCount={overdueIssuesCount}
          onOpenIssues={() => handleTabChange('issues')}
        />

        {isProcurementTab ? (
          <div className={`space-y-4 ${animationClass}`}>
            <div className="glass-material rounded-[18px] px-3.5 py-2 flex items-center gap-2.5">
              <SFMagnifyingglass size={15} className="text-[#86868b] shrink-0" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  activeTab === 'suppliers'
                    ? 'Tìm mã SAP, tên NCC, tên nhóm Zalo, MOQ, quy định đổi date...'
                    : 'Tìm tiêu đề sự vụ, mã CH, NCC, trích đoạn Zalo...'
                }
                className="flex-1 bg-transparent border-0 outline-none text-[13.5px] text-[#1d1d1f] dark:text-[#f5f5f7] placeholder:text-[#86868b]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="text-[12px] font-medium text-[#0066cc] dark:text-[#4da6ff] cursor-pointer"
                >
                  Xóa lọc
                </button>
              )}
            </div>

            {activeTab === 'suppliers' ? (
              <SuppliersView
                suppliers={suppliers}
                issues={issues}
                search={debouncedSearch}
                onEdit={(s) => {
                  setEditingSupplier(s);
                  setSupplierModalOpen(true);
                }}
                onAdd={() => {
                  setEditingSupplier(null);
                  setSupplierModalOpen(true);
                }}
                onReload={() => void reloadProcurement()}
              />
            ) : (
              <IssuesView
                issues={issues}
                suppliers={suppliers}
                search={debouncedSearch}
                onEdit={(i) => {
                  setEditingIssue(i);
                  setIssueModalOpen(true);
                }}
                onAdd={() => {
                  setEditingIssue(null);
                  setIssueModalOpen(true);
                }}
                onReload={() => void reloadProcurement()}
              />
            )}
          </div>
        ) : (
          <>
            <WorkspaceSearchBar
              activeTab={tableTab}
              search={search}
              onSearchChange={setSearch}
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
              categories={categories}
              links={links}
              selectedStoreType={selectedStoreType}
              onSelectStoreType={setSelectedStoreType}
              storeTypes={storeTypes}
              storeTypeCounts={storeTypeCounts}
              totalStoresCount={stores.length}
              resultCount={resultCount}
            />

            <WorkspaceTables
              activeTab={tableTab}
              animationClass={animationClass}
              loading={loading}
              loadError={loadError}
              onRetryLoad={loadData}
              search={search}
              selectedCategory={selectedCategory}
              selectedStoreType={selectedStoreType}
              onClearFilters={handleClearFilters}
              onOpenAdd={handleOpenAdd}
              filteredLinks={filteredLinks}
              filteredAccounts={filteredAccounts}
              filteredStores={filteredStores}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
              onSelectAll={handleSelectAll}
              draggedId={draggedId}
              dragOverId={dragOverId}
              dropPosition={dropPosition}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onDragEnd={handleDragEnd}
              onPointerDownRow={handlePointerDown}
              onTouchStartRow={handleTouchStart}
              onKeyboardReorder={handleKeyboardReorder}
              copiedKey={copiedKey}
              onCopy={handleCopy}
              showPasswordMap={showPasswordMap}
              onTogglePassword={handleTogglePassword}
              onEditLink={handleEditLink}
              onDeleteLink={handleDeleteLink}
              onEditAccount={handleEditAccount}
              onDeleteAccount={handleDeleteAccount}
              onPreviewMapStore={handlePreviewMapStore}
              onEditStore={handleEditStore}
              onDeleteStore={handleDeleteStore}
            />
          </>
        )}

        <LinkDrawerForm
          isOpen={linkDrawerOpen}
          onClose={() => setLinkDrawerOpen(false)}
          onSave={async (data) => {
            if (editingLink) {
              const saved = await dataService.updateLink(editingLink.id, data);
              upsertLink(saved);
              toast.success('Đã cập nhật link', { id: 'save-drawer-status' });
            } else {
              const saved = await dataService.createLink(data);
              upsertLink(saved);
              toast.success('Đã tạo link mới', { id: 'save-drawer-status' });
            }
          }}
          initialData={editingLink}
        />

        <AccountDrawerForm
          isOpen={accountDrawerOpen}
          onClose={() => setAccountDrawerOpen(false)}
          onSave={async (data) => {
            if (editingAccount) {
              const saved = await dataService.updateAccount(editingAccount.id, data);
              upsertAccount(saved);
              toast.success('Đã cập nhật tài khoản', { id: 'save-drawer-status' });
            } else {
              const saved = await dataService.createAccount(data);
              upsertAccount(saved);
              toast.success('Đã tạo tài khoản mới', { id: 'save-drawer-status' });
            }
          }}
          initialData={editingAccount}
        />

        <StoreDrawerForm
          isOpen={storeDrawerOpen}
          onClose={() => setStoreDrawerOpen(false)}
          onSave={async (data) => {
            if (editingStore) {
              const saved = await dataService.updateStore(editingStore.id, data);
              upsertStore(saved);
              toast.success('Đã cập nhật cửa hàng', { id: 'save-drawer-status' });
            } else {
              const saved = await dataService.createStore(data);
              upsertStore(saved);
              toast.success('Đã thêm cửa hàng mới', { id: 'save-drawer-status' });
            }
          }}
          initialData={editingStore}
        />

        <ConfirmDeleteDialog
          isOpen={!!deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDelete}
          title={`Xóa ${
            deleteTarget?.type === 'links'
              ? 'Liên kết'
              : deleteTarget?.type === 'accounts'
              ? 'Tài khoản'
              : 'Cửa hàng'
          }?`}
          description={`Bạn có chắc chắn muốn xóa "${deleteTarget?.label}"? Thao tác này không thể hoàn tác.`}
        />

        <BatchActionBar
          selectedCount={selectedIds.size}
          onBatchCopy={handleBatchCopy}
          onBatchOpenLinks={activeTab === 'links' ? handleBatchOpenLinks : undefined}
          onBatchDelete={() => setBatchDeleteOpen(true)}
          onClearSelection={() => setSelectedIds(new Set())}
        />

        <MapPreviewModal
          isOpen={!!previewMapStore}
          onClose={() => setPreviewMapStore(null)}
          store={previewMapStore}
        />

        <SupplierFormModal
          open={supplierModalOpen}
          initial={editingSupplier}
          onClose={() => setSupplierModalOpen(false)}
          onSaved={() => void reloadProcurement()}
        />

        <IssueFormModal
          open={issueModalOpen}
          initial={editingIssue}
          suppliers={suppliers}
          onClose={() => setIssueModalOpen(false)}
          onSaved={() => void reloadProcurement()}
        />

        {(quickPasteOpen || hasOpenedQuickPaste) && (
          <React.Suspense fallback={null}>
            <QuickPasteModal
              isOpen={quickPasteOpen}
              activeTab={tableTab}
              onClose={() => setQuickPasteOpen(false)}
              onImported={async () => {
                await loadData({ silent: true });
                window.dispatchEvent(new CustomEvent('fm:workspace-refresh'));
              }}
            />
          </React.Suspense>
        )}

        <ConfirmDeleteDialog
          isOpen={batchDeleteOpen}
          onClose={() => setBatchDeleteOpen(false)}
          onConfirm={handleConfirmBatchDelete}
          title={`Xóa hàng loạt ${selectedIds.size} mục?`}
          description={`Bạn có chắc chắn muốn xóa ${selectedIds.size} mục đã chọn trong bảng ${
            activeTab === 'links' ? 'Links' : activeTab === 'accounts' ? 'Tài khoản' : 'Cửa hàng'
          }? Thao tác này không thể hoàn tác.`}
        />
      </div>
    </div>
  );
};
