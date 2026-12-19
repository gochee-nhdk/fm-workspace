import React, { useState, useEffect, useRef } from 'react';
import {
  SFMagnifyingglass,
  SFLine3HorizontalDecreaseCircle,
  SFChevronDown,
} from 'sf-symbols-lib';
import { CloseButton } from '@/components/ui/close-button';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import type { LinkItem } from '@/types/workspace';
import type { WorkspaceTabType } from '../hooks/useWorkspaceData';

interface WorkspaceSearchBarProps {
  activeTab: WorkspaceTabType;
  search: string;
  onSearchChange: (value: string) => void;
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  categories: string[];
  links: LinkItem[];
  selectedStoreType?: string;
  onSelectStoreType?: (storeType: string) => void;
  storeTypes?: string[];
  storeTypeCounts?: Record<string, number>;
  totalStoresCount?: number;
  resultCount: number;
}

export const WorkspaceSearchBar: React.FC<WorkspaceSearchBarProps> = React.memo(
  ({
    activeTab,
    search,
    onSearchChange,
    selectedCategory,
    onSelectCategory,
    categories,
    links,
    selectedStoreType = 'ALL',
    onSelectStoreType,
    storeTypes = [],
    storeTypeCounts = {},
    totalStoresCount = 0,
    resultCount,
  }) => {
    const [categoryDropdownOpen, setCategoryDropdownOpen] = useState(false);
    const [storeTypeDropdownOpen, setStoreTypeDropdownOpen] = useState(false);
    const categoryPresence = useAnimatedPresence(categoryDropdownOpen, 180);
    const storeTypePresence = useAnimatedPresence(storeTypeDropdownOpen, 180);
    const categoryDropdownRef = useRef<HTMLDivElement>(null);
    const storeTypeDropdownRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
      const handleClickOutside = (event: MouseEvent) => {
        if (
          categoryDropdownRef.current &&
          !categoryDropdownRef.current.contains(event.target as Node)
        ) {
          setCategoryDropdownOpen(false);
        }
        if (
          storeTypeDropdownRef.current &&
          !storeTypeDropdownRef.current.contains(event.target as Node)
        ) {
          setStoreTypeDropdownOpen(false);
        }
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          setCategoryDropdownOpen(false);
          setStoreTypeDropdownOpen(false);
        } else if (
          event.key === '/' &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          const target = event.target as HTMLElement | null;
          const isEditable =
            target &&
            (target.tagName === 'INPUT' ||
              target.tagName === 'TEXTAREA' ||
              target.tagName === 'SELECT' ||
              target.isContentEditable);
          if (!isEditable) {
            event.preventDefault();
            searchInputRef.current?.focus();
          }
        }
      };
      document.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
        window.removeEventListener('keydown', handleKeyDown);
      };
    }, []);


    return (
      <div className="relative z-40 glass-material rounded-[20px] p-3 sm:p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 shadow-xs">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
          <div className="relative w-full sm:w-80 md:w-96 shrink-0 group">
            <SFMagnifyingglass
              size={16}
              className="text-[#76767b] dark:text-[#a1a1a6] group-focus-within:text-[#0066cc] dark:group-focus-within:text-[#2997ff] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none transition-colors"
            />
            <input
              ref={searchInputRef}
              type="text"
              placeholder={
                activeTab === 'links'
                  ? 'Tìm nhanh link, hạng mục, ghi chú...'
                  : activeTab === 'accounts'
                  ? 'Tìm theo phần mềm, tên đăng nhập, link...'
                  : 'Tìm theo mã CH (FM01), địa chỉ, khu vực...'
              }
              className="glass-input w-full text-[13px] rounded-full pl-9 pr-9 py-2 placeholder:text-[#86868b]"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  if (search) {
                    e.preventDefault();
                    onSearchChange('');
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
            />
            {search ? (
              <CloseButton
                onClick={() => onSearchChange('')}
                size="xs"
                className="absolute right-2.5 top-1/2 -translate-y-1/2"
                label="Xóa"
                title="Xóa"
              />
            ) : (
              <kbd
                aria-hidden="true"
                className="hidden md:inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-mono rounded-md bg-black/[0.04] dark:bg-white/[0.08] border border-black/[0.08] dark:border-white/[0.1] text-[#86868b] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              >
                /
              </kbd>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {activeTab === 'links' && (
            <>

            {categories.length > 0 && (
              <div className="relative" ref={categoryDropdownRef}>
                <button
                  type="button"
                  aria-expanded={categoryDropdownOpen}
                  aria-haspopup="listbox"
                  onClick={() => setCategoryDropdownOpen((prev) => !prev)}
                  className={`h-9 flex items-center gap-2 px-3.5 rounded-full text-[12.5px] font-medium transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer select-none border active:scale-95 touch-manipulation ${
                    selectedCategory !== 'ALL'
                      ? 'bg-[#0066cc]/10 dark:bg-[#2997ff]/15 text-[#0066cc] dark:text-[#2997ff] border-[#0066cc]/35 shadow-[0_2px_10px_rgba(0,102,204,0.2)] font-semibold'
                      : 'bg-white/80 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] border-black/[0.08] dark:border-white/[0.12] shadow-2xs'
                  }`}
                >
                  <SFLine3HorizontalDecreaseCircle
                    size={14}
                    className={
                      selectedCategory !== 'ALL'
                        ? 'text-[#0066cc] dark:text-[#2997ff]'
                        : 'text-[#8e8e93]'
                    }
                  />
                  <span className="max-w-[160px] truncate">
                    {selectedCategory === 'ALL'
                      ? `Tất cả nhóm (${links.length})`
                      : `${selectedCategory} (${links.filter((l) => l.category === selectedCategory).length})`}
                  </span>
                  <SFChevronDown
                    size={14}
                    className={`text-[#8e8e93] transition-transform duration-200 shrink-0 ${
                      categoryDropdownOpen ? 'rotate-180 text-[#0066cc] dark:text-[#2997ff]' : ''
                    }`}
                  />
                </button>

                {categoryPresence.shouldRender && (
                  <div className={`absolute left-0 top-full mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl bg-white/98 dark:bg-[#1c1c24]/98 backdrop-blur-xl border border-black/10 dark:border-white/15 p-1.5 shadow-[0_20px_48px_-6px_rgba(0,0,0,0.22),0_6px_16px_rgba(0,0,0,0.08)] z-[60] isolate ${categoryPresence.isExiting ? 'apple-popover-close-tl pointer-events-none' : 'apple-popover-tl'}`}>
                    <div className="max-h-60 overflow-y-auto space-y-0.5 scrollbar-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectCategory('ALL');
                          setCategoryDropdownOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[12.5px] transition-colors cursor-pointer text-left ${
                          selectedCategory === 'ALL'
                            ? 'bg-[#0066cc]/10 dark:bg-[#2997ff]/20 text-[#0066cc] dark:text-[#2997ff] font-semibold'
                            : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-[#0066cc] dark:bg-[#2997ff]" />
                          <span>Tất cả nhóm</span>
                        </span>
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[#76767b]">
                          {links.length}
                        </span>
                      </button>

                      {categories.map((c) => {
                        const count = links.filter((l) => l.category === c).length;
                        const isSelected = selectedCategory === c;
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => {
                              onSelectCategory(c);
                              setCategoryDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[12.5px] transition-colors cursor-pointer text-left ${
                              isSelected
                                ? 'bg-[#0066cc]/10 dark:bg-[#2997ff]/20 text-[#0066cc] dark:text-[#2997ff] font-semibold'
                                : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                            }`}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#8e8e93]" />
                              <span className="truncate">{c}</span>
                            </span>
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[#76767b] shrink-0">
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            </>
          )}

          {activeTab === 'stores' && storeTypes.length > 0 && onSelectStoreType && (
            <div className="relative" ref={storeTypeDropdownRef}>
              <button
                type="button"
                aria-expanded={storeTypeDropdownOpen}
                aria-haspopup="listbox"
                onClick={() => setStoreTypeDropdownOpen((prev) => !prev)}
                className={`h-9 flex items-center gap-2 px-3.5 rounded-full text-[12.5px] font-medium transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-180 ease-spring cursor-pointer select-none border active:scale-95 touch-manipulation ${
                  selectedStoreType !== 'ALL'
                    ? 'bg-[#0066cc]/10 dark:bg-[#2997ff]/15 text-[#0066cc] dark:text-[#2997ff] border-[#0066cc]/35 shadow-[0_2px_10px_rgba(0,102,204,0.2)] font-semibold'
                    : 'bg-white/80 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-[#f5f5f7] border-black/[0.08] dark:border-white/[0.12] shadow-2xs'
                }`}
              >
                <SFLine3HorizontalDecreaseCircle
                  size={14}
                  className={
                    selectedStoreType !== 'ALL'
                      ? 'text-[#0066cc] dark:text-[#2997ff]'
                      : 'text-[#8e8e93]'
                  }
                />
                <span className="max-w-[160px] truncate">
                  {selectedStoreType === 'ALL'
                    ? `Tất cả loại (${totalStoresCount})`
                    : `${selectedStoreType} (${storeTypeCounts[selectedStoreType] || 0})`}
                </span>
                <SFChevronDown
                  size={14}
                  className={`text-[#8e8e93] transition-transform duration-200 shrink-0 ${
                    storeTypeDropdownOpen ? 'rotate-180 text-[#0066cc] dark:text-[#2997ff]' : ''
                  }`}
                />
              </button>

              {storeTypePresence.shouldRender && (
                <div className={`absolute left-0 top-full mt-2 w-60 max-w-[calc(100vw-2rem)] rounded-2xl bg-white/98 dark:bg-[#1c1c24]/98 backdrop-blur-xl border border-black/10 dark:border-white/15 p-1.5 shadow-[0_20px_48px_-6px_rgba(0,0,0,0.22),0_6px_16px_rgba(0,0,0,0.08)] z-[60] isolate ${storeTypePresence.isExiting ? 'apple-popover-close-tl pointer-events-none' : 'apple-popover-tl'}`}>
                  <div className="max-h-60 overflow-y-auto space-y-0.5 scrollbar-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectStoreType('ALL');
                        setStoreTypeDropdownOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[12.5px] transition-colors cursor-pointer text-left ${
                        selectedStoreType === 'ALL'
                          ? 'bg-[#0066cc]/10 dark:bg-[#2997ff]/20 text-[#0066cc] dark:text-[#2997ff] font-semibold'
                          : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#0066cc] dark:bg-[#2997ff]" />
                        <span>Tất cả loại</span>
                      </span>
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[#76767b]">
                        {totalStoresCount}
                      </span>
                    </button>

                    {storeTypes.map((st) => {
                      const count = storeTypeCounts[st] || 0;
                      const isSelected = selectedStoreType === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            onSelectStoreType(st);
                            setStoreTypeDropdownOpen(false);
                          }}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[12.5px] transition-colors cursor-pointer text-left ${
                            isSelected
                              ? 'bg-[#0066cc]/10 dark:bg-[#2997ff]/20 text-[#0066cc] dark:text-[#2997ff] font-semibold'
                              : 'text-[#1d1d1f] dark:text-[#f5f5f7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#8e8e93]" />
                            <span className="truncate">{st}</span>
                          </span>
                          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[#76767b] shrink-0">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            )}
          </div>
        </div>

        <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#76767b] dark:text-[#a1a1a6] shrink-0">
          <span>Hiển thị:</span>
          <span className="font-mono font-bold text-[#1d1d1f] dark:text-white">{resultCount}</span>
          <span>kết quả</span>
        </div>
      </div>
    );
  }
);
