import React, { useRef } from 'react';
import {
  SFLine3Horizontal,
  SFCheckmark,
  SFSquareOnSquare,
  SFMappinAndEllipse,
  SFArrowUpRightSquare,
  SFPin,
  SFPinFill,
  SFDocumentOnClipboard,
  SFPencil,
  SFTrash,
} from 'sf-symbols-lib';
import { StoreItem } from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';
import { formatStoreSummary } from '../utils/storeFormat';

export interface StoreTableRowProps {
  item: StoreItem;
  isDragged: boolean;
  isDragOver: boolean;
  dropPosition: 'top' | 'bottom' | null;
  copiedKey: string | null;
  isSelected?: boolean;
  onToggleSelect?: (id: string, e: React.MouseEvent) => void;
  onDragStart: (id: string, e: React.DragEvent) => void;
  onDragOver: (id: string, e: React.DragEvent) => void;
  onDragLeave: (id: string, e: React.DragEvent) => void;
  onDrop: (id: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onToggleFavorite?: (id: string, e: React.MouseEvent) => void;
  onCopy: (text: string, label: string, key: string) => void;
  onPreviewMap: (item: StoreItem) => void;
  onEdit: (item: StoreItem) => void;
  onDelete: (item: StoreItem) => void;
}

export const StoreTableRow = React.memo<StoreTableRowProps>(({
  item,
  isDragged,
  isDragOver,
  dropPosition,
  copiedKey,
  isSelected,
  onToggleSelect,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onToggleFavorite,
  onCopy,
  onPreviewMap,
  onEdit,
  onDelete,
}) => {
  const dragHandlePressedRef = useRef(false);

  return (
    <tr
      draggable={false}
      onDragOver={(e) => onDragOver(item.id, e)}
      onDragLeave={(e) => onDragLeave(item.id, e)}
      onDrop={(e) => onDrop(item.id, e)}
      onDragEnd={() => {
        dragHandlePressedRef.current = false;
        onDragEnd();
      }}
      className={`content-auto transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-200 ease-spring group relative ${
        isDragged
          ? 'opacity-30 bg-[#0066cc]/5 dark:bg-[#2997ff]/5'
          : isSelected
          ? 'bg-[#0066cc]/[0.08] dark:bg-[#2997ff]/[0.1] shadow-[inset_3px_0_0_#0066cc] dark:shadow-[inset_3px_0_0_#2997ff]'
          : item.favorite
          ? 'bg-amber-500/[0.03] dark:bg-amber-400/[0.04] hover:bg-amber-500/[0.06] dark:hover:bg-amber-400/[0.08]'
          : 'hover:bg-[#f8f9fc]/85 dark:hover:bg-white/[0.05] hover:shadow-[0_4px_16px_rgba(0,102,204,0.06)] dark:hover:shadow-[0_4px_20px_rgba(0,0,0,0.35)]'
      } ${
        isDragOver && !isDragged
          ? dropPosition === 'top'
            ? 'shadow-[inset_0_2px_0_#0066cc] dark:shadow-[inset_0_2px_0_#2997ff] bg-[#0066cc]/[0.04] dark:bg-[#2997ff]/[0.06]'
            : 'shadow-[inset_0_-2px_0_#0066cc] dark:shadow-[inset_0_-2px_0_#2997ff] bg-[#0066cc]/[0.04] dark:bg-[#2997ff]/[0.06]'
          : ''
      }`}
    >
      {/* Selection Checkbox */}
      <td className="w-10 px-2 py-3 text-center">
        {onToggleSelect && (
          <input
            type="checkbox"
            checked={!!isSelected}
            onChange={(e) => onToggleSelect(item.id, e as unknown as React.MouseEvent)}
            className="w-4 h-4 rounded text-[#0066cc] dark:text-[#2997ff] border-black/20 dark:border-white/20 focus:ring-0 focus:ring-offset-0 cursor-pointer active:scale-90 transition-transform duration-100 touch-manipulation align-middle"
            title="Chọn để thao tác hàng loạt (Xóa hoặc quản lý)"
          />
        )}
      </td>

      {/* Store Code (1-Click Copyable) */}
      <td className="px-4 py-3 font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] min-w-[100px]">
        <div className="flex items-center gap-1.5 truncate">
          <span
            data-drag-handle="true"
            onMouseDown={() => { dragHandlePressedRef.current = true; }}
            onMouseUp={() => { dragHandlePressedRef.current = false; }}
            onPointerDown={() => { dragHandlePressedRef.current = true; }}
            onPointerUp={() => { dragHandlePressedRef.current = false; }}
            className="opacity-40 group-hover:opacity-80 hover:opacity-100 cursor-grab active:cursor-grabbing text-[#8e8e93] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-[transform,opacity,background-color,border-color,color,box-shadow] p-1 rounded touch-none select-none shrink-0"
            title="Kéo thả để sắp xếp thứ tự tùy ý (hoặc Alt + ↑ / ↓)"
          >
            <SFLine3Horizontal size={13} />
          </span>
          {onToggleFavorite && (
            <button
              type="button"
              onClick={(e) => onToggleFavorite(item.id, e)}
              className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-[transform,opacity,background-color,color] duration-150 ease-spring active:scale-85 cursor-pointer touch-manipulation ${
                item.favorite
                  ? 'text-amber-500 bg-amber-500/10 hover:bg-amber-500/20'
                  : 'text-[#8e8e93] opacity-40 group-hover:opacity-100 hover:text-amber-500 hover:bg-black/5 dark:hover:bg-white/10'
              }`}
              title={item.favorite ? 'Bỏ ghim cửa hàng' : 'Ghim cửa hàng lên đầu'}
              aria-label={item.favorite ? 'Bỏ ghim cửa hàng' : 'Ghim cửa hàng'}
              aria-pressed={!!item.favorite}
            >
              {item.favorite ? <SFPinFill size={12.5} /> : <SFPin size={12.5} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => onCopy(item.storeCode || '', 'mã cửa hàng', `store-code-${item.id}`)}
            className="inline-flex items-center gap-1.5 px-2 py-1 -ml-2 rounded-lg bg-transparent hover:bg-[#0066cc]/[0.08] dark:hover:bg-[#2997ff]/15 font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] active:bg-[#0066cc]/[0.15] dark:active:bg-[#2997ff]/25 cursor-pointer group/code max-w-full touch-manipulation"
            title={`Bấm để sao chép Mã cửa hàng: ${item.storeCode}`}
          >
            <span className="truncate">{item.storeCode}</span>
            {copiedKey === `store-code-${item.id}` ? (
              <SFCheckmark size={13} className="text-[#34c759] shrink-0" />
            ) : (
              <SFSquareOnSquare size={12} className="text-[#86868b] opacity-0 group-hover/code:opacity-100 group-hover/code:text-[#0066cc] dark:group-hover/code:text-[#2997ff] transition-opacity duration-150 shrink-0" />
            )}
          </button>
        </div>
      </td>

      {/* Address (Neutral normal text by default, highlights with Apple blue on hover) */}
      <td className="px-3.5 py-3 min-w-[260px] max-w-[550px]">
        <button
          type="button"
          onClick={() => onCopy(item.address || '', 'địa chỉ', `store-${item.id}`)}
          className="inline-flex items-center gap-1.5 px-2 py-1 -ml-2 rounded-lg bg-transparent hover:bg-[#0066cc]/[0.08] dark:hover:bg-[#2997ff]/15 text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0066cc] dark:hover:text-[#2997ff] text-[13px] font-[450] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] active:bg-[#0066cc]/[0.15] dark:active:bg-[#2997ff]/25 text-left cursor-pointer group/store max-w-full touch-manipulation"
          title={`Bấm để sao chép Địa chỉ: ${item.address}`}
        >
          <span className="truncate max-w-[480px]">
            {item.address}
          </span>
          {copiedKey === `store-${item.id}` ? (
            <SFCheckmark size={14} className="text-[#34c759] shrink-0" />
          ) : (
            <SFSquareOnSquare size={13} className="text-[#86868b] opacity-0 group-hover/store:opacity-100 group-hover/store:text-[#0066cc] dark:group-hover/store:text-[#2997ff] transition-opacity duration-150 shrink-0" />
          )}
        </button>
      </td>

      {/* Type */}
      <td className="px-3.5 py-3 min-w-[110px]">
        {item.type ? (
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.08] text-[#76767b] dark:text-[#a1a1a6] font-medium border border-black/5 dark:border-white/10">
            {item.type}
          </span>
        ) : (
          <span className="text-xs text-[#a1a1a6] opacity-50">—</span>
        )}
      </td>

      {/* Google Maps Link / In-app Preview */}
      <td className="px-3.5 py-3 min-w-[130px]">
        {item.googleMaps || item.address ? (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onPreviewMap(item)}
              className="group/map inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.95] active:shadow-inner hover:scale-[1.02] cursor-pointer bg-white/70 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.16] text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0071e3] dark:hover:text-[#2997ff] border border-black/[0.08] dark:border-white/12 shadow-[0_1px_3px_rgba(0,0,0,0.04),inset_0_1px_0.5px_rgba(255,255,255,0.9)] hover:shadow-[0_4px_14px_rgba(0,113,227,0.18)] touch-manipulation"
              title="Xem trước bản đồ Google Maps trong web app"
            >
              <span className="w-3.5 h-3.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/20 flex items-center justify-center text-[#0066cc] dark:text-[#2997ff] group-hover/map:bg-[#0071e3] group-hover/map:text-white transition-colors duration-150 shrink-0">
                <SFMappinAndEllipse size={10} />
              </span>
              <span>Xem bản đồ</span>
            </button>
            {sanitizeUrl(item.googleMaps) && (
              <a
                href={sanitizeUrl(item.googleMaps)}
                target="_blank"
                rel="noopener noreferrer"
                className="w-6 h-6 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 active:bg-black/10 dark:active:bg-white/20 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 shrink-0 touch-manipulation"
                title="Mở trang Google Maps ngoài tab mới"
              >
                <SFArrowUpRightSquare size={12} className="opacity-70 hover:opacity-100" />
              </a>
            )}
          </div>
        ) : (
          <span className="text-xs text-[#a1a1a6] opacity-50">Chưa có vị trí</span>
        )}
      </td>

      {/* Actions */}
      <td
        className={`sticky right-0 z-10 px-3 sm:px-4 py-2.5 text-right whitespace-nowrap w-[128px] min-w-[128px] border-l border-black/[0.04] dark:border-white/[0.06] transition-colors duration-200 ease-spring ${
          isSelected
            ? 'bg-[#ebf3fb] dark:bg-[#16212f] group-hover:bg-[#e5effa] dark:group-hover:bg-[#192638]'
            : 'bg-white dark:bg-[#141418] group-hover:bg-[#f8f9fc] dark:group-hover:bg-[#1a1a20]'
        }`}
      >
        <div className="inline-flex items-center justify-end gap-1 opacity-90 group-hover:opacity-100 transition-opacity duration-150">
          <button
            type="button"
            onClick={() => onCopy(formatStoreSummary(item), 'thông tin cửa hàng', `store-summary-${item.id}`)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[#0066cc]/10 dark:hover:bg-[#2997ff]/15 active:bg-[#0066cc]/20 text-[#76767b] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 ease-spring active:scale-90 touch-manipulation cursor-pointer"
            title="Sao chép chuẩn Zalo/Email ([Mã CH] — Địa chỉ — Link Maps)"
            aria-label="Sao chép thông tin chuẩn cửa hàng"
          >
            {copiedKey === `store-summary-${item.id}` ? (
              <SFCheckmark size={14} className="text-[#34c759]" />
            ) : (
              <SFDocumentOnClipboard size={14.5} />
            )}
          </button>
          <button
            type="button"
            onClick={() => onEdit(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-90 touch-manipulation cursor-pointer"
            title="Chỉnh sửa"
            aria-label="Chỉnh sửa"
          >
            <SFPencil size={15} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(item)}
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-rose-500/10 active:bg-rose-500/20 active:text-rose-700 text-[#76767b] hover:text-rose-600 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-90 touch-manipulation cursor-pointer"
            title="Xóa cửa hàng"
            aria-label="Xóa cửa hàng"
          >
            <SFTrash size={15} />
          </button>
        </div>
      </td>
    </tr>
  );
});

StoreTableRow.displayName = 'StoreTableRow';
