import React, { useMemo, useState } from 'react';
import { cn } from '@/lib/utils';

export type SortDirection = 'asc' | 'desc';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  headerClassName?: string;
  cellClassName?: string;
  render: (row: T) => React.ReactNode;
}

interface DataTableProps<T extends { id: string }> {
  data: T[];
  columns: DataTableColumn<T>[];
  caption?: string;
  emptyState?: React.ReactNode;
  renderMobileCard?: (row: T) => React.ReactNode;
  defaultSort?: { key: string; direction: SortDirection };
  rowClassName?: (row: T) => string;
}

/**
 * Generic accessible DataTable with column sorting (`aria-sort`)
 * and automatic Mobile Card layout below 640px.
 */
export function DataTable<T extends { id: string }>({
  data,
  columns,
  caption,
  emptyState,
  renderMobileCard,
  defaultSort,
  rowClassName,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<{ key: string; direction: SortDirection } | null>(
    defaultSort ?? null
  );

  const sortedData = useMemo(() => {
    if (!sort) return data;
    const col = columns.find((c) => c.key === sort.key);
    if (!col || !col.sortable) return data;
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...data].sort((a, b) => {
      const av = col.sortValue ? col.sortValue(a) : String((a as any)[col.key] ?? '');
      const bv = col.sortValue ? col.sortValue(b) : String((b as any)[col.key] ?? '');
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv), 'vi', { numeric: true, sensitivity: 'base' }) * dir;
    });
  }, [data, columns, sort]);

  const toggleSort = (key: string) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, direction: 'asc' };
      if (prev.direction === 'asc') return { key, direction: 'desc' };
      return null;
    });
  };

  if (data.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  return (
    <div className="w-full">
      {/* Mobile Card View (< 640px) */}
      {renderMobileCard && (
        <div className="sm:hidden space-y-2.5">
          {sortedData.map((row) => (
            <div
              key={row.id}
              className="p-3.5 rounded-2xl bg-surface backdrop-blur-xl border border-hairline shadow-2xs"
            >
              {renderMobileCard(row)}
            </div>
          ))}
        </div>
      )}

      {/* Desktop / Tablet Table */}
      <div className={cn('overflow-x-auto', renderMobileCard && 'hidden sm:block')}>
        <table className="w-full border-collapse text-left">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr className="border-b border-hairline text-[12px] font-semibold text-ink-secondary">
              {columns.map((col) => {
                const isSorted = sort?.key === col.key;
                const ariaSort: 'ascending' | 'descending' | 'none' | undefined = col.sortable
                  ? isSorted
                    ? sort!.direction === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none'
                  : undefined;

                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={ariaSort}
                    className={cn('py-2.5 px-3 select-none', col.headerClassName)}
                  >
                    {col.sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-1 hover:text-ink transition-colors cursor-pointer"
                      >
                        <span>{col.header}</span>
                        <span className="text-[10px] opacity-70" aria-hidden="true">
                          {isSorted ? (sort!.direction === 'asc' ? '▲' : '▼') : '⇅'}
                        </span>
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {sortedData.map((row) => (
              <tr
                key={row.id}
                className={cn(
                  'hover:bg-black/[0.025] dark:hover:bg-white/[0.03] transition-colors',
                  rowClassName?.(row)
                )}
              >
                {columns.map((col) => (
                  <td key={col.key} className={cn('py-2.5 px-3 text-[13.5px] text-ink', col.cellClassName)}>
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
