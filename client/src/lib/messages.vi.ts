/**
 * Centralized Vietnamese UI message catalog for FM Workspace v2.0.
 */
export const MESSAGES_VI = {
  sync: {
    offline: 'Ngoại tuyến',
    saving: 'Đang đồng bộ...',
    synced: 'Đã đồng bộ',
    conflict: 'Xung đột đồng bộ',
    error: 'Lỗi đồng bộ',
    local: 'Local-First',
  },
  actions: {
    undo: 'Hoàn tác',
    retry: 'Thử lại',
    cancel: 'Hủy',
    confirm: 'Xác nhận',
    deletedWithUndo: (label: string) => `Đã xóa “${label}”`,
    restored: 'Đã khôi phục dữ liệu thành công.',
  },
  shortcuts: {
    title: 'Phím tắt FM Workspace',
    subtitle: 'Thao tác nhanh không cần chuột trên toàn ứng dụng',
  },
} as const;
