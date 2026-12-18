export type QuickNoteTemplateIcon =
  | 'calendar'
  | 'transfer'
  | 'cart'
  | 'tag'
  | 'sparkles'
  | 'meeting'
  | 'sunrise'
  | 'checklist'
  | 'flag'
  | 'custom';

export interface QuickNoteTemplate {
  id: string;
  name: string;
  subtitle: string;
  icon: QuickNoteTemplateIcon;
  color: 'amber' | 'blue' | 'emerald' | 'purple' | 'rose';
  noteType: 'note' | 'checklist';
  /** Legacy compatibility flag mirroring noteType === 'checklist' */
  isChecklist?: boolean;
  isCustom?: boolean;
  title: string;
  contentHtml: string;
  checklistContent?: string;
}

export interface ZaloTaskReminderMeta {
  taskId?: string;
  taskText: string;
  reminderAt?: string;
  reminderCompleted?: boolean;
}

export type ZaloMessageStyle = 'work' | 'compact';

const CUSTOM_TEMPLATES_STORAGE_KEY = 'fm_custom_note_templates_v1';

export const BUILTIN_NOTE_TEMPLATES: QuickNoteTemplate[] = [
  // ─── Nhóm Ghi chú (6 mẫu công việc) ───
  {
    id: 'supplier-date-exchange',
    name: 'Trao đổi NCC / Báo date',
    subtitle: 'Báo hàng cận date, đổi hàng hoặc hỗ trợ KM',
    icon: 'calendar',
    color: 'amber',
    noteType: 'note',
    title: 'Trao đổi NCC — Báo date',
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
    subtitle: 'Chuyển hàng giữa các cửa hàng FM / FF',
    icon: 'transfer',
    color: 'blue',
    noteType: 'note',
    title: 'Điều chuyển nội bộ cửa hàng',
    contentHtml:
      '<p><strong>Cửa hàng chuyển → Cửa hàng nhận:</strong> FM → FM</p>' +
      '<p><strong>Mã SP &amp; Tên SP:</strong> </p>' +
      '<p><strong>Số lượng:</strong> </p>' +
      '<p><strong>Thời gian giao nhận:</strong> </p>' +
      '<p><strong>Lý do / Lưu ý:</strong> </p>',
  },
  {
    id: 'po-delivery-followup',
    name: 'Đặt hàng PO & Giao hàng',
    subtitle: 'Theo dõi đơn PO, lịch giao & báo thiếu hàng',
    icon: 'cart',
    color: 'emerald',
    noteType: 'note',
    title: 'Theo dõi đơn PO & Giao hàng',
    contentHtml:
      '<p><strong>Nhà cung cấp / Mã PO:</strong> </p>' +
      '<p><strong>Cửa hàng nhận:</strong> </p>' +
      '<p><strong>Sản phẩm &amp; SL đặt / SL thực giao:</strong> </p>' +
      '<p><strong>Lịch giao dự kiến / Vấn đề:</strong> </p>' +
      '<p><strong>Hướng xử lý:</strong> </p>',
  },
  {
    id: 'market-price-check',
    name: 'Kiểm tra giá thị trường',
    subtitle: 'So sánh giá đối thủ & đề xuất điều chỉnh giá',
    icon: 'tag',
    color: 'rose',
    noteType: 'note',
    title: 'Báo cáo kiểm tra giá thị trường',
    contentHtml:
      '<p><strong>Sản phẩm / Quy cách:</strong> </p>' +
      '<p><strong>Giá bán hiện tại FM:</strong> </p>' +
      '<p><strong>Giá đối thủ (Annam / Kingfood / BHX...):</strong> </p>' +
      '<p><strong>Chênh lệch &amp; Nhận định:</strong> </p>' +
      '<p><strong>Đề xuất giá mới:</strong> </p>',
  },
  {
    id: 'promo-campaign-brief',
    name: 'Đề xuất CTKM / Trưng bày',
    subtitle: 'Khung thông tin CTKM, mức giảm & cửa hàng áp dụng',
    icon: 'sparkles',
    color: 'purple',
    noteType: 'note',
    title: 'Thông tin CTKM / Trưng bày',
    contentHtml:
      '<p><strong>Tên chương trình &amp; Thời gian áp dụng:</strong> </p>' +
      '<p><strong>Danh mục / Mã SP áp dụng:</strong> </p>' +
      '<p><strong>Cơ chế khuyến mãi (Giảm % / Tặng kèm):</strong> </p>' +
      '<p><strong>Hỗ trợ từ NCC:</strong> </p>' +
      '<p><strong>Phạm vi cửa hàng:</strong> Toàn hệ thống / Nhóm CH</p>',
  },
  {
    id: 'quick-meeting',
    name: 'Ghi chú họp nhanh',
    subtitle: 'Chủ đề, quyết định & đầu việc tiếp theo',
    icon: 'meeting',
    color: 'purple',
    noteType: 'note',
    title: 'Ghi chú cuộc họp',
    contentHtml:
      '<p><strong>Chủ đề / Thời gian:</strong> </p>' +
      '<p><strong>Thành phần tham dự:</strong> </p>' +
      '<p><strong>Các điểm thống nhất chính:</strong></p>' +
      '<ul><li></li></ul>' +
      '<p><strong>Đầu việc tiếp theo (Action items):</strong></p>' +
      '<ul><li></li></ul>',
  },

  // ─── Nhóm To-do (3 mẫu checklist) ───
  {
    id: 'morning-checklist',
    name: 'Checklist đầu ngày',
    subtitle: 'Rà tồn kho, đơn giao sáng & phản hồi cửa hàng',
    icon: 'sunrise',
    color: 'amber',
    noteType: 'checklist',
    isChecklist: true,
    title: 'Checklist đầu ngày',
    contentHtml: '',
    checklistContent: [
      '- [ ] Kiểm tra tồn kho & cảnh báo hết hàng (OOS) các cửa hàng',
      '- [ ] Rà lịch giao hàng sáng nay & xác nhận với NCC',
      '- [ ] Kiểm tra tin nhắn Zalo cửa hàng & xử lý yêu cầu gấp',
      '- [ ] Cập nhật danh sách hàng cận date cần đẩy bán',
    ].join('\n'),
  },
  {
    id: 'daily-checklist',
    name: 'Checklist cuối ngày',
    subtitle: 'Chốt PO, đối chiếu số bán & bàn giao trong ngày',
    icon: 'checklist',
    color: 'emerald',
    isChecklist: true,
    noteType: 'checklist',
    title: 'Checklist cuối ngày',
    contentHtml: '',
    checklistContent: [
      '- [ ] Kiểm tra tồn kho & số bán 7 ngày các cửa hàng',
      '- [ ] Đối chiếu đơn đặt hàng (PO) & lịch giao ngày mai',
      '- [ ] Xử lý xong báo date / điều chuyển nội bộ trong ngày',
      '- [ ] Phản hồi hết tin nhắn Zalo cửa hàng & nhà cung cấp',
    ].join('\n'),
  },
  {
    id: 'promo-prep-checklist',
    name: 'Chuẩn bị CTKM / Cuối tuần',
    subtitle: 'Đảm bảo tồn kho hàng đẩy, bảng giá & thông báo CH',
    icon: 'flag',
    color: 'blue',
    noteType: 'checklist',
    isChecklist: true,
    title: 'Checklist chuẩn bị CTKM',
    contentHtml: '',
    checklistContent: [
      '- [ ] Chốt danh sách SKU tham gia CTKM & giá khuyến mãi',
      '- [ ] Kiểm tra tồn kho đủ phủ hàng cuối tuần tại tất cả CH',
      '- [ ] Gửi thông báo cơ chế CTKM & trưng bày xuống nhóm CH',
      '- [ ] Xác nhận lại chiết khấu / hỗ trợ hàng tặng với NCC',
    ].join('\n'),
  },
];

/** Backward-compatible export */
export const QUICK_NOTE_TEMPLATES = BUILTIN_NOTE_TEMPLATES;

export function loadCustomNoteTemplates(): QuickNoteTemplate[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
      .map((item) => ({
        ...item,
        noteType: item.noteType === 'checklist' || item.isChecklist ? 'checklist' : 'note',
        isChecklist: item.noteType === 'checklist' || Boolean(item.isChecklist),
        isCustom: true,
        icon: item.icon || 'custom',
        color: item.color || (item.noteType === 'checklist' ? 'emerald' : 'blue'),
      }));
  } catch {
    return [];
  }
}

function persistCustomNoteTemplates(list: QuickNoteTemplate[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveCustomNoteTemplate(
  input: Omit<QuickNoteTemplate, 'id' | 'isCustom' | 'isChecklist'> & { id?: string }
): QuickNoteTemplate[] {
  const existing = loadCustomNoteTemplates();
  const isChecklist = input.noteType === 'checklist';
  const entry: QuickNoteTemplate = {
    ...input,
    id: input.id || `custom-tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    isChecklist,
    isCustom: true,
  };
  const idx = existing.findIndex((t) => t.id === entry.id);
  const next = idx >= 0 ? existing.map((t, i) => (i === idx ? entry : t)) : [entry, ...existing];
  persistCustomNoteTemplates(next);
  return next;
}

export function deleteCustomNoteTemplate(id: string): QuickNoteTemplate[] {
  const existing = loadCustomNoteTemplates();
  const next = existing.filter((t) => t.id !== id);
  persistCustomNoteTemplates(next);
  return next;
}

export function getTemplatesForMode(
  mode: 'note' | 'checklist',
  customTemplates: QuickNoteTemplate[] = loadCustomNoteTemplates()
): QuickNoteTemplate[] {
  const customFiltered = customTemplates.filter((t) => t.noteType === mode);
  const builtinFiltered = BUILTIN_NOTE_TEMPLATES.filter((t) => t.noteType === mode);
  return [...customFiltered, ...builtinFiltered];
}

function formatShortDateVi(date = new Date()): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

function formatReminderTag(isoStr?: string): string {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${min} ${dd}/${mm}`;
}

/**
 * Formats a note or checklist into a clean, professional Vietnamese Zalo work message.
 * - For notes: clear uppercase header + date, structured bullets, optional polite work framing.
 * - For checklists: progress summary + grouped Pending (with reminder times if any) & Completed sections.
 */
export function formatNoteForZaloMessage(
  title: string,
  rawContent: string,
  isChecklist: boolean,
  options?: {
    style?: ZaloMessageStyle;
    taskReminders?: ZaloTaskReminderMeta[];
  }
): string {
  const style: ZaloMessageStyle = options?.style ?? 'work';
  const cleanTitle = title.trim();
  const dateTag = formatShortDateVi();

  if (isChecklist) {
    const reminderLookup = new Map<string, string>();
    for (const tr of options?.taskReminders ?? []) {
      if (!tr.reminderCompleted && tr.reminderAt && tr.taskText) {
        const tag = formatReminderTag(tr.reminderAt);
        if (tag) reminderLookup.set(tr.taskText.trim().toLowerCase(), tag);
      }
    }

    const pending: string[] = [];
    const done: string[] = [];
    const other: string[] = [];

    for (const rawLine of rawContent.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^(?:-\s*)?\[x\]\s*/i.test(line)) {
        const text = line.replace(/^(?:-\s*)?\[x\]\s*/i, '').trim();
        if (text) done.push(text);
      } else if (/^(?:-\s*)?\[\s*\]\s*/.test(line)) {
        const text = line.replace(/^(?:-\s*)?\[\s*\]\s*/, '').trim();
        if (text) {
          const rem = reminderLookup.get(text.toLowerCase());
          pending.push(rem ? `${text} (Hẹn: ${rem})` : text);
        }
      } else {
        other.push(line);
      }
    }

    const total = pending.length + done.length;
    if (total === 0 && other.length === 0) return cleanTitle;

    const out: string[] = [];
    if (cleanTitle) {
      out.push(
        style === 'work'
          ? `[${cleanTitle.toUpperCase()}] — ${dateTag}`
          : `${cleanTitle} (${dateTag})`
      );
    }
    if (total > 0) {
      out.push(`Tiến độ: ${done.length}/${total} đầu việc đã xong`);
    }

    if (pending.length > 0) {
      out.push('');
      out.push(`Đang xử lý (${pending.length}):`);
      pending.forEach((item) => out.push(`• ${item}`));
    }

    if (done.length > 0) {
      out.push('');
      out.push(`Đã hoàn thành (${done.length}):`);
      done.forEach((item) => out.push(`✓ ${item}`));
    }

    if (other.length > 0) {
      out.push('');
      other.forEach((item) => out.push(item));
    }

    if (style === 'work') {
      out.push('');
      out.push('Em cập nhật tiến độ để anh/chị tiện theo dõi ạ.');
    }

    return out.join('\n').trim();
  }

  // Strip HTML while preserving structured key-value lines and list bullets
  const text = rawContent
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
    .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1].length > 0))
    .map((l) => {
      // Prefix structured "Label: value" lines with a clean bullet if not already bulleted
      if (!l || /^[•\-*✓\d]/.test(l)) return l;
      if (/^[^:]{2,42}:\s*\S*/.test(l)) return `• ${l}`;
      return l;
    });

  const body = normalizedLines.join('\n').trim();
  if (!body) return cleanTitle;

  if (style === 'compact') {
    return cleanTitle ? `${cleanTitle} (${dateTag})\n${body}` : body;
  }

  const out: string[] = [];
  if (cleanTitle) {
    out.push(`[${cleanTitle.toUpperCase()}] — ${dateTag}`);
  }
  out.push('Gửi anh/chị thông tin:');
  out.push('');
  out.push(body);
  out.push('');
  out.push('Nhờ anh/chị xem và phản hồi giúp em. Em cảm ơn ạ!');
  return out.join('\n').trim();
}
