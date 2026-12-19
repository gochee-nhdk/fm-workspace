// FM Workspace — Zalo Web Sidekick (Side Panel UI logic)
// Strict MV3 CSP compliant (no inline handlers, no innerHTML with untrusted data).

const DEFAULT_SNIPPETS = [
  'Chào anh/chị, hiện mã này tại cửa hàng đang đứng số khá chậm, nhờ bên mình hỗ trợ phương án thu hồi hoặc đổi hàng giúp em nhé.',
  'Chào anh/chị, cửa hàng báo có lô hàng cận date cần xử lý đổi trả về DC02/đổi trực tiếp, em gửi danh sách để bên mình kiểm tra hỗ trợ giúp em ạ.',
  'Chào anh/chị, em vừa gửi PO đặt hàng mới, nhờ anh/chị xác nhận lịch giao hàng giúp em để em báo cửa hàng chuẩn bị nhận nhé.',
];

const CATEGORY_LABELS = {
  expiry_return: 'Cận date',
  slow_moving: 'Đứng số',
  short_delivery: 'Giao thiếu',
  price_change: 'Giá/KM',
  po_followup: 'Nhắc PO',
  recurring_sla: 'Định kỳ',
  other: 'Khác',
};

let snapshot = { updatedAt: null, suppliers: [], openIssues: [] };
let pendingCount = 0;
let activeChatTitle = '';
let selectedSupplierId = '';
let manualOverride = false;
let toastTimer = null;

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchSupplier(suppliers, chatTitle) {
  const normChat = normalizeText(chatTitle);
  if (!normChat) return null;
  for (const s of suppliers) {
    const candidates = [s.name, s.vendorCode, ...(s.aliases || [])]
      .map(normalizeText)
      .filter((c) => c.length >= 2);
    if (candidates.some((c) => normChat === c || normChat.includes(c) || c.includes(normChat))) {
      return s;
    }
  }
  return null;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.style.display = 'block';
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.display = 'none';
  }, 2200);
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function renderSyncStatus() {
  const statusEl = document.getElementById('sync-status');
  const parts = [];
  if (snapshot.updatedAt) {
    const dt = new Date(snapshot.updatedAt);
    const timeStr = Number.isNaN(dt.getTime())
      ? ''
      : dt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    parts.push(`Đồng bộ ${timeStr} (${snapshot.suppliers.length} NCC)`);
  } else {
    parts.push('Chưa có dữ liệu — hãy mở tab FM Workspace');
  }
  if (pendingCount > 0) {
    parts.push(`${pendingCount} sự vụ chờ đồng bộ`);
  }
  statusEl.textContent = parts.join(' • ');
}

function renderSupplierSelect() {
  const select = document.getElementById('supplier-select');
  clearNode(select);

  const emptyOpt = document.createElement('option');
  emptyOpt.value = '';
  emptyOpt.textContent =
    snapshot.suppliers.length > 0
      ? '-- Chọn NCC thủ công --'
      : '-- Chưa có NCC nào trong FM Workspace --';
  select.appendChild(emptyOpt);

  for (const s of snapshot.suppliers) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.vendorCode ? `[${s.vendorCode}] ${s.name}` : s.name;
    select.appendChild(opt);
  }
  select.value = selectedSupplierId || '';
}

function renderSupplierCard() {
  const container = document.getElementById('supplier-card');
  clearNode(container);

  const chatBadge = document.getElementById('chat-badge');
  chatBadge.textContent = activeChatTitle ? `Zalo: ${activeChatTitle}` : 'Chưa mở Zalo';

  const sup = snapshot.suppliers.find((s) => s.id === selectedSupplierId);
  if (!sup) {
    const msg = el(
      'div',
      'sub',
      activeChatTitle
        ? 'Chưa khớp NCC nào với hội thoại này. Hãy thêm tên nhóm Zalo vào mục "Tên nhóm/nick Zalo" của NCC trên FM Workspace hoặc chọn thủ công bên trên.'
        : 'Mở một hội thoại NCC trên Zalo Web (chat.zalo.me) để tự động nhận diện Luật cứng NCC.'
    );
    container.appendChild(msg);
    return;
  }

  const head = el('div', 'row');
  if (sup.vendorCode) {
    const codeBtn = el('button', 'btn', `SAP: ${sup.vendorCode} (Copy)`);
    codeBtn.type = 'button';
    codeBtn.addEventListener('click', () => {
      navigator.clipboard
        .writeText(sup.vendorCode)
        .then(() => showToast(`Đã copy mã SAP ${sup.vendorCode}`))
        .catch(() => showToast('Không thể sao chép vào clipboard'));
    });
    head.appendChild(codeBtn);
  }
  head.appendChild(el('strong', '', sup.name));
  container.appendChild(head);

  if (sup.contactName || sup.phone) {
    container.appendChild(
      el('div', 'sub', [sup.contactName, sup.phone].filter(Boolean).join(' • '))
    );
  }

  if (sup.cutOffTime || sup.leadTimeDays != null) {
    const box = el('div', 'rule-box');
    box.appendChild(el('span', 'rule-label', 'Chốt PO / Lead-time'));
    box.appendChild(
      el(
        'span',
        '',
        `${sup.cutOffTime || '—'}${sup.leadTimeDays != null ? ` (${sup.leadTimeDays} ngày)` : ''}`
      )
    );
    container.appendChild(box);
  }

  if (sup.moqRule) {
    const box = el('div', 'rule-box');
    box.appendChild(el('span', 'rule-label', 'MOQ / Quy cách'));
    box.appendChild(el('span', '', sup.moqRule));
    container.appendChild(box);
  }

  if (sup.expiryReturnRule) {
    const box = el('div', 'rule-box amber');
    box.appendChild(el('span', 'rule-label', 'Quy định đổi trả / Cận date'));
    box.appendChild(el('span', '', sup.expiryReturnRule));
    container.appendChild(box);
  }
}

function renderIssues() {
  const container = document.getElementById('issues-list');
  const heading = document.getElementById('issues-heading');
  clearNode(container);

  const list = selectedSupplierId
    ? snapshot.openIssues.filter((i) => i.supplierId === selectedSupplierId)
    : snapshot.openIssues;

  heading.textContent = selectedSupplierId
    ? `Sự vụ mở của NCC (${list.length})`
    : `Tất cả sự vụ mở (${list.length})`;

  if (list.length === 0) {
    container.appendChild(el('div', 'sub', 'Không có sự vụ nào đang mở.'));
    return;
  }

  for (const iss of list.slice(0, 12)) {
    const item = el('div', 'issue-item');
    const meta = el('div', 'row');
    if (iss.priority === 'high') {
      meta.appendChild(el('span', 'pill pill-rose', 'Gấp'));
    }
    meta.appendChild(el('span', 'pill', CATEGORY_LABELS[iss.category] || 'Khác'));
    for (const code of iss.storeCodes || []) {
      meta.appendChild(el('span', 'pill pill-amber', code));
    }
    item.appendChild(meta);
    item.appendChild(el('div', 'issue-title', iss.title));

    if (iss.dueAt) {
      const dt = new Date(iss.dueAt);
      if (!Number.isNaN(dt.getTime())) {
        const overdue = dt.getTime() < Date.now();
        const dueLabel = dt.toLocaleString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
        item.appendChild(
          el('div', 'sub', `${overdue ? 'Quá hạn: ' : 'Hạn: '}${dueLabel}`)
        );
      }
    }
    container.appendChild(item);
  }
}

function renderSnippets() {
  const container = document.getElementById('snippets-list');
  clearNode(container);

  const sup = snapshot.suppliers.find((s) => s.id === selectedSupplierId);
  const combined = [...(sup?.quickSnippets || []), ...DEFAULT_SNIPPETS];

  for (const text of combined) {
    const card = el('div', 'snippet-item');
    card.appendChild(el('p', 'snippet-text', text));
    const actions = el('div', 'row');

    const insertBtn = el('button', 'btn btn-primary', 'Chèn vào ô chat');
    insertBtn.type = 'button';
    const copyWithToast = (msg) => {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast(msg))
        .catch(() => showToast('Trình duyệt từ chối quyền sao chép'));
    };

    insertBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'SIDEKICK_INSERT_SNIPPET', text }, (res) => {
        if (chrome.runtime.lastError) {
          copyWithToast('Đã Copy mẫu câu vào clipboard!');
          return;
        }
        if (res && res.ok) {
          showToast('Đã chèn vào ô chat Zalo (bạn tự kiểm tra trước khi gửi)');
        } else if (res && res.error === 'CONTENT_UNREACHABLE') {
          copyWithToast('Hãy tải lại (F5) tab Zalo Web lần đầu — đã Copy tạm vào clipboard!');
        } else {
          copyWithToast('Không tìm thấy ô chat Zalo — đã Copy vào clipboard!');
        }
      });
    });

    const copyBtn = el('button', 'btn', 'Copy');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', () => copyWithToast('Đã sao chép mẫu câu!'));

    actions.appendChild(insertBtn);
    actions.appendChild(copyBtn);
    card.appendChild(actions);
    container.appendChild(card);
  }
}

function renderAll() {
  if (!manualOverride && activeChatTitle) {
    const matched = matchSupplier(snapshot.suppliers, activeChatTitle);
    selectedSupplierId = matched ? matched.id : '';
  }
  renderSyncStatus();
  renderSupplierSelect();
  renderSupplierCard();
  renderIssues();
  renderSnippets();
}

function loadFromStorage() {
  chrome.storage.local.get(
    ['fm_sidekick_snapshot', 'fm_pending_issues', 'fm_zalo_active_chat'],
    (res) => {
      if (res.fm_sidekick_snapshot) {
        snapshot = res.fm_sidekick_snapshot;
      }
      pendingCount = Array.isArray(res.fm_pending_issues) ? res.fm_pending_issues.length : 0;
      if (res.fm_zalo_active_chat && res.fm_zalo_active_chat.chatTitle) {
        activeChatTitle = res.fm_zalo_active_chat.chatTitle;
      }
      renderAll();
    }
  );
}

function queryLiveZaloState() {
  chrome.runtime.sendMessage({ type: 'SIDEKICK_GET_ZALO_STATE' }, (res) => {
    if (chrome.runtime.lastError) return;
    if (res && res.ok && res.chatTitle) {
      if (res.chatTitle !== activeChatTitle) {
        activeChatTitle = res.chatTitle;
        manualOverride = false;
        renderAll();
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  loadFromStorage();
  queryLiveZaloState();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.fm_sidekick_snapshot) {
      snapshot = changes.fm_sidekick_snapshot.newValue || { updatedAt: null, suppliers: [], openIssues: [] };
    }
    if (changes.fm_pending_issues) {
      const next = changes.fm_pending_issues.newValue;
      pendingCount = Array.isArray(next) ? next.length : 0;
    }
    if (changes.fm_zalo_active_chat) {
      const nextChat = changes.fm_zalo_active_chat.newValue?.chatTitle || '';
      if (nextChat !== activeChatTitle) {
        activeChatTitle = nextChat;
        manualOverride = false;
      }
    }
    renderAll();
  });

  document.getElementById('supplier-select').addEventListener('change', (e) => {
    selectedSupplierId = e.target.value;
    manualOverride = true;
    renderSupplierCard();
    renderIssues();
    renderSnippets();
  });

  document.getElementById('btn-sync').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SIDEKICK_REQUEST_SYNC' });
    queryLiveZaloState();
    showToast('Đã gửi yêu cầu đồng bộ với tab FM Workspace');
  });

  document.getElementById('btn-open-fm').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SIDEKICK_OPEN_FM' }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) {
        showToast('Hãy mở tab FM Workspace trước để kết nối đồng bộ.');
      }
    });
  });

  const pinForm = document.getElementById('pin-form');
  document.getElementById('btn-toggle-pin').addEventListener('click', () => {
    pinForm.style.display = pinForm.style.display === 'none' ? 'block' : 'none';
  });

  document.getElementById('btn-cancel-pin').addEventListener('click', () => {
    pinForm.style.display = 'none';
  });

  document.getElementById('btn-grab-zalo').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SIDEKICK_GET_ZALO_STATE' }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) {
        showToast(
          res && res.error === 'CONTENT_UNREACHABLE'
            ? 'Hãy tải lại (F5) tab Zalo Web lần đầu sau khi cài tiện ích.'
            : 'Hãy mở tab chat.zalo.me và bôi đen đoạn tin nhắn trước.'
        );
        return;
      }
      if (res.selection) {
        document.getElementById('pin-snippet').value = res.selection;
        const titleInput = document.getElementById('pin-title');
        if (!titleInput.value.trim()) {
          titleInput.value = res.selection.slice(0, 70);
        }
        showToast('Đã lấy đoạn tin nhắn từ Zalo!');
      } else {
        showToast('Bạn chưa bôi đen đoạn chữ nào trên Zalo.');
      }
    });
  });

  pinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = document.getElementById('pin-title').value.trim();
    if (!title) return;

    const rawStores = document.getElementById('pin-stores').value;
    const storeCodes = rawStores
      .split(/[,;\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const dueVal = document.getElementById('pin-due').value;
    const parsedDue = dueVal ? new Date(dueVal) : null;
    const safeDueIso = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue.toISOString() : null;

    const payload = {
      externalId: `zsk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      title,
      category: document.getElementById('pin-category').value,
      supplierId: selectedSupplierId || undefined,
      storeCodes,
      priority: document.getElementById('pin-priority').value,
      dueAt: safeDueIso,
      sourceSnippet: document.getElementById('pin-snippet').value.trim().slice(0, 500),
      zaloChatLabel: activeChatTitle || undefined,
    };

    chrome.runtime.sendMessage({ type: 'SIDEKICK_QUEUE_ISSUE', payload }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) {
        showToast('Không thể lưu sự vụ lúc này, vui lòng thử lại.');
        return;
      }
      pinForm.reset();
      pinForm.style.display = 'none';
      showToast('Đã ghim sự vụ! Tự động đồng bộ khi mở FM Workspace.');
    });
  });
});
