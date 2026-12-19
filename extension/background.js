// FM Workspace — Zalo Web Sidekick (Service Worker)
// Zero network calls, zero cookies/tokens access. Pure local storage + tab message relay.

const FM_URL_PATTERNS = [
  'https://fm-workspace.vercel.app/*',
  'http://localhost:5173/*',
];

if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

async function notifyFmTabs(message) {
  try {
    const tabs = await chrome.tabs.query({ url: FM_URL_PATTERNS });
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, message).catch(() => {});
      }
    }
  } catch (_) {}
}

async function sendToActiveZaloTab(message) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const active = tabs[0];
  if (!active || !active.id || !active.url || !active.url.startsWith('https://chat.zalo.me/')) {
    return { ok: false, error: 'NOT_ZALO_TAB' };
  }
  try {
    return await chrome.tabs.sendMessage(active.id, message);
  } catch (_) {
    return { ok: false, error: 'CONTENT_UNREACHABLE' };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return;

  if (message.type === 'ZALO_ACTIVE_CHAT') {
    const chatTitle = String(message.chatTitle || '').trim().slice(0, 120);
    chrome.storage.local.set({
      fm_zalo_active_chat: {
        chatTitle,
        updatedAt: Date.now(),
      },
    });
    sendResponse({ ok: true });
    return;
  }

  if (message.type === 'SIDEKICK_QUEUE_ISSUE') {
    const issue = message.payload;
    if (!issue || !issue.title) {
      sendResponse({ ok: false });
      return;
    }
    chrome.storage.local.get(['fm_pending_issues'], (res) => {
      const current = Array.isArray(res.fm_pending_issues) ? res.fm_pending_issues : [];
      const next = [...current, issue].slice(-50);
      chrome.storage.local.set({ fm_pending_issues: next }, () => {
        void notifyFmTabs({ type: 'FLUSH_PENDING_ISSUES' });
        sendResponse({ ok: true, pendingCount: next.length });
      });
    });
    return true;
  }

  if (message.type === 'SIDEKICK_REQUEST_SYNC') {
    void notifyFmTabs({ type: 'REQUEST_SNAPSHOT' });
    void notifyFmTabs({ type: 'FLUSH_PENDING_ISSUES' });
    sendResponse({ ok: true });
    return;
  }

  if (message.type === 'SIDEKICK_GET_ZALO_STATE') {
    sendToActiveZaloTab({ type: 'ZALO_GET_STATE' }).then(sendResponse);
    return true;
  }

  if (message.type === 'SIDEKICK_INSERT_SNIPPET') {
    sendToActiveZaloTab({
      type: 'ZALO_INSERT_SNIPPET',
      text: String(message.text || ''),
    }).then(sendResponse);
    return true;
  }

  if (message.type === 'SIDEKICK_OPEN_FM') {
    chrome.tabs.query({ url: FM_URL_PATTERNS }, (tabs) => {
      if (tabs && tabs[0] && tabs[0].id) {
        chrome.tabs.update(tabs[0].id, { active: true });
        if (tabs[0].windowId != null && chrome.windows && chrome.windows.update) {
          chrome.windows.update(tabs[0].windowId, { focused: true }).catch(() => {});
        }
        sendResponse({ ok: true, focused: true });
        return;
      }
      chrome.storage.local.get(['fm_workspace_origin'], (res) => {
        const origin =
          typeof res.fm_workspace_origin === 'string' && res.fm_workspace_origin
            ? res.fm_workspace_origin
            : '';
        if (origin) {
          chrome.tabs.create({ url: `${origin}/?tab=suppliers` });
          sendResponse({ ok: true, opened: true });
        } else {
          sendResponse({ ok: false, error: 'NO_FM_ORIGIN' });
        }
      });
    });
    return true;
  }
});
