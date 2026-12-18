import React, { useRef } from 'react';
import {
  SFLine3Horizontal,
  SFCheckmark,
  SFSquareOnSquare,
  SFEye,
  SFEyeSlash,
  SFArrowUpRightSquare,
  SFPin,
  SFPinFill,
  SFKey,
  SFPencil,
  SFTrash,
} from 'sf-symbols-lib';
import { AccountItem } from '@/types/workspace';
import { sanitizeUrl } from '@/lib/utils';

export interface AccountTableRowProps {
  item: AccountItem;
  isDragged: boolean;
  isDragOver: boolean;
  dropPosition: 'top' | 'bottom' | null;
  copiedKey: string | null;
  showPassword: boolean;
  isSelected?: boolean;
  onToggleSelect?: (id: string, e: React.MouseEvent) => void;
  onTogglePassword: (id: string) => void;
  onDragStart: (id: string, e: React.DragEvent) => void;
  onDragOver: (id: string, e: React.DragEvent) => void;
  onDragLeave: (id: string, e: React.DragEvent) => void;
  onDrop: (id: string, e: React.DragEvent) => void;
  onDragEnd: () => void;
  onToggleFavorite?: (id: string, e: React.MouseEvent) => void;
  onCopy: (text: string, label: string, key: string) => void;
  onEdit: (item: AccountItem) => void;
  onDelete: (item: AccountItem) => void;
}

export const AccountTableRow = React.memo<AccountTableRowProps>(({
  item,
  isDragged,
  isDragOver,
  dropPosition,
  copiedKey,
  showPassword,
  isSelected,
  onToggleSelect,
  onTogglePassword,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onToggleFavorite,
  onCopy,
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

      {/* Software */}
      <td className="px-4 py-3 font-semibold text-[#1d1d1f] dark:text-white min-w-[120px] max-w-[160px]">
        <div className="flex items-center gap-2 truncate">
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
              title={item.favorite ? 'Bỏ ghim tài khoản' : 'Ghim tài khoản lên đầu'}
              aria-label={item.favorite ? 'Bỏ ghim tài khoản' : 'Ghim tài khoản'}
              aria-pressed={!!item.favorite}
            >
              {item.favorite ? <SFPinFill size={12.5} /> : <SFPin size={12.5} />}
            </button>
          )}
          <span className="truncate" title={item.software}>{item.software}</span>
        </div>
      </td>

      {/* Username (Apple 1-Click Copy Text) */}
      <td className="px-3.5 py-3 min-w-[130px] max-w-[210px]">
        <button
          type="button"
          onClick={() => onCopy(item.username, 'tài khoản', `user-${item.id}`)}
          className="inline-flex items-center gap-1.5 px-2 py-1 -ml-2 rounded-lg bg-transparent hover:bg-[#0066cc]/[0.08] dark:hover:bg-[#2997ff]/15 font-mono text-[13px] font-[450] text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] active:bg-[#0066cc]/[0.15] dark:active:bg-[#2997ff]/25 cursor-pointer group/user max-w-full touch-manipulation"
          title={`Bấm để sao chép Tên Đăng Nhập: ${item.username}`}
        >
          <span className="truncate max-w-[150px]">
            {item.username}
          </span>
          {copiedKey === `user-${item.id}` ? (
            <SFCheckmark size={13} className="text-[#34c759] shrink-0" />
          ) : (
            <SFSquareOnSquare size={13} className="text-[#86868b] opacity-0 group-hover/user:opacity-100 group-hover/user:text-[#0066cc] dark:group-hover/user:text-[#2997ff] transition-opacity duration-150 shrink-0" />
          )}
        </button>
      </td>

      {/* Password (Apple 1-Click Copy) */}
      <td className="px-3.5 py-3 min-w-[150px] max-w-[220px]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onCopy(item.password || '', 'mật khẩu', `pass-${item.id}`)}
            className="inline-flex items-center gap-1.5 px-2 py-1 -ml-2 rounded-lg bg-transparent hover:bg-[#0066cc]/[0.08] dark:hover:bg-[#2997ff]/15 font-mono text-[13px] font-[450] text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0066cc] dark:hover:text-[#2997ff] transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] active:bg-[#0066cc]/[0.15] dark:active:bg-[#2997ff]/25 cursor-pointer group/pass select-none touch-manipulation"
            title="Bấm để sao chép Mật Khẩu"
          >
            <span className="truncate max-w-[130px] tracking-wide">
              {showPassword ? item.password : '••••••••'}
            </span>
            {copiedKey === `pass-${item.id}` ? (
              <SFCheckmark size={13} className="text-[#34c759] shrink-0" />
            ) : (
              <SFSquareOnSquare size={13} className="text-[#86868b] opacity-0 group-hover/pass:opacity-100 group-hover/pass:text-[#0066cc] dark:group-hover/pass:text-[#2997ff] transition-opacity duration-150 shrink-0" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onTogglePassword(item.id)}
            className="w-6 h-6 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-85 cursor-pointer shrink-0 touch-manipulation"
            title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          >
            {showPassword ? (
              <SFEyeSlash size={14} className="text-[#0066cc] dark:text-[#2997ff]" />
            ) : (
              <SFEye size={14} className="opacity-60 hover:opacity-100 transition-opacity duration-150" />
            )}
          </button>
        </div>
      </td>

      {/* Link */}
      <td className="px-3.5 py-3 min-w-[130px]">
        {sanitizeUrl(item.link) ? (
          <div className="flex items-center gap-1.5">
            <a
              href={sanitizeUrl(item.link)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                if (item.username) {
                  onCopy(item.username, 'tên đăng nhập (sẵn sàng Ctrl+V)', `login-user-${item.id}`);
                }
              }}
              className="group/acc inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.95] hover:scale-[1.02] cursor-pointer bg-white/70 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.16] text-[#1d1d1f] dark:text-[#f5f5f7] hover:text-[#0071e3] dark:hover:text-[#2997ff] border border-black/[0.08] dark:border-white/12 shadow-[0_1px_3px_rgba(0,0,0,0.04),inset_0_1px_0.5px_rgba(255,255,255,0.9)] hover:shadow-[0_4px_14px_rgba(0,113,227,0.18)] touch-manipulation"
              title="Mở trang đăng nhập & tự sao chép Tên đăng nhập"
            >
              <span>Đăng nhập</span>
              <span className="w-3.5 h-3.5 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/20 flex items-center justify-center text-[#0066cc] dark:text-[#2997ff] group-hover/acc:bg-[#0071e3] group-hover/acc:text-white transition-colors duration-150 shrink-0">
                <SFArrowUpRightSquare size={10} />
              </span>
            </a>
            <button
              type="button"
              onClick={() =>
                onCopy(
                  `${item.software}\nTK: ${item.username}${item.password ? `\nMK: ${item.password}` : ''}${item.link ? `\nLink: ${item.link}` : ''}`,
                  'cặp TK & MK',
                  `acc-cred-${item.id}`
                )
              }
              className="w-6 h-6 rounded-full flex items-center justify-center text-[#76767b] hover:text-[#0071e3] dark:hover:text-[#2997ff] hover:bg-black/5 dark:hover:bg-white/10 active:bg-black/10 dark:active:bg-white/20 transition-[transform,opacity,background-color,border-color,color,box-shadow] duration-150 active:scale-85 cursor-pointer shrink-0 touch-manipulation"
              title="Sao chép nhanh cả Tài khoản & Mật khẩu"
              aria-label="Sao chép cả tài khoản và mật khẩu"
            >
              {copiedKey === `acc-cred-${item.id}` ? (
                <SFCheckmark size={13.5} className="text-[#34c759]" />
              ) : (
                <SFKey size={12.5} className="opacity-70 hover:opacity-100 transition-opacity duration-150" />
              )}
            </button>
          </div>
        ) : (
          <span className="text-xs text-[#a1a1a6] opacity-50">—</span>
        )}
      </td>

      {/* Note */}
      <td className="px-3.5 py-3 text-slate-500 dark:text-slate-400 min-w-[120px] max-w-[240px] select-text">
        <span className="truncate block select-text" title={item.note || ''}>
          {item.note || <span className="opacity-40 text-xs select-none">—</span>}
        </span>
      </td>

      {/* Actions */}
      <td
        className={`sticky right-0 z-10 px-3 sm:px-4 py-2.5 text-right whitespace-nowrap w-[96px] min-w-[96px] border-l border-black/[0.04] dark:border-white/[0.06] transition-colors duration-200 ease-spring ${
          isSelected
            ? 'bg-[#ebf3fb] dark:bg-[#16212f] group-hover:bg-[#e5effa] dark:group-hover:bg-[#192638]'
            : 'bg-white dark:bg-[#141418] group-hover:bg-[#f8f9fc] dark:group-hover:bg-[#1a1a20]'
        }`}
      >
        <div className="inline-flex items-center justify-end gap-1 opacity-90 group-hover:opacity-100 transition-opacity duration-150">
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
            title="Xóa tài khoản"
            aria-label="Xóa tài khoản"
          >
            <SFTrash size={15} />
          </button>
        </div>
      </td>
    </tr>
  );
});

AccountTableRow.displayName = 'AccountTableRow';
