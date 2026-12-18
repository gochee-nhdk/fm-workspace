export interface QuickNoteTemplate {
  id: string;
  name: string;
  subtitle: string;
  color: 'amber' | 'blue' | 'emerald' | 'purple' | 'rose';
  isChecklist?: boolean;
  title: string;
  contentHtml: string;
  checklistContent?: string;
}

export const QUICK_NOTE_TEMPLATES: QuickNoteTemplate[] = [
  {
    id: 'supplier-date-exchange',
    name: 'Trao đổi NCC / Báo date',
    subtitle: 'Khung báo hàng cận date hoặc đổi hàng',
    color: 'amber',
    title: 'Trao đổi NCC - Báo date',
    contentHtml:
      '<p><strong>Nhà cung cấp:</strong> </p>' +
      '<p><strong>Mã SP / Tên SP:</strong> </p>' +
      '<p><strong>Hạn sử dụng (Date):</strong> </p>' +
      '<p><strong>Tồn hiện tại theo cửa hàng:</strong> </p>' +
      '<p><strong>Đề xuất xử lý:</strong> (Đổi hàng / Hỗ trợ KM / Thu hồi)</p>',
  },
  {
    id: 'store-transfer',
    name: 'Điều chuyển nội bộ',
    subtitle: 'Danh sách chuyển hàng giữa các cửa hàng',
    color: 'blue',
    title: 'Điều chuyển nội bộ cửa hàng',
    contentHtml:
      '<p><strong>Cửa hàng chuyển → Cửa hàng nhận:</strong> FM → FM</p>' +
      '<p><strong>Mã SP &amp; Tên SP:</strong> </p>' +
      '<p><strong>Số lượng:</strong> </p>' +
      '<p><strong>Lý do / Lưu ý:</strong> </p>',
  },
  {
    id: 'daily-checklist',
    name: 'Checklist cuối ngày',
    subtitle: 'Danh sách việc cần hoàn tất trong ngày',
    color: 'emerald',
    isChecklist: true,
    title: 'Checklist công việc hôm nay',
    contentHtml: '',
    checklistContent: [
      '- [ ] Kiểm tra tồn kho & số bán 7 ngày các cửa hàng',
      '- [ ] Đối chiếu đơn đặt hàng (PO) & lịch giao NCC',
      '- [ ] Xử lý báo date / điều chuyển nội bộ',
      '- [ ] Phản hồi Zalo cửa hàng & nhà cung cấp',
    ].join('\n'),
  },
  {
    id: 'quick-meeting',
    name: 'Ghi chú họp nhanh',
    subtitle: 'Chủ đề, quyết định & đầu việc tiếp theo',
    color: 'purple',
    title: 'Ghi chú cuộc họp',
    contentHtml:
      '<p><strong>Chủ đề / Thời gian:</strong> </p>' +
      '<p><strong>Các điểm chính:</strong></p>' +
      '<ul><li></li></ul>' +
      '<p><strong>Đầu việc tiếp theo (Action items):</strong></p>' +
      '<ul><li></li></ul>',
  },
];

/**
 * Format a note or checklist into clean plain text ready to paste into Zalo or Email
 * (strips HTML tags, collapses blank lines, converts markdown checkboxes to crisp bullets).
 */
export function formatNoteForZaloMessage(
  title: string,
  rawContent: string,
  isChecklist: boolean
): string {
  const cleanTitle = title.trim();

  if (isChecklist) {
    const lines = rawContent
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        if (/^-\s*\[x\]\s*/i.test(line)) {
          return `✓ ${line.replace(/^-\s*\[x\]\s*/i, '').trim()}`;
        }
        if (/^-\s*\[\s*\]\s*/.test(line)) {
          return `• ${line.replace(/^-\s*\[\s*\]\s*/, '').trim()}`;
        }
        return line;
      });
    return [cleanTitle, ...lines].filter(Boolean).join('\n');
  }

  // Strip HTML while preserving line breaks cleanly
  let text = rawContent
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h1|h2|h3|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  const normalizedLines = text
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1].length > 0));

  const body = normalizedLines.join('\n').trim();
  if (cleanTitle && body) {
    return `${cleanTitle}\n${body}`;
  }
  return cleanTitle || body;
}
