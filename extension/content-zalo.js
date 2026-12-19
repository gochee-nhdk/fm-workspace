// Content script running ONLY on https://chat.zalo.me/*
// STRICT SAFETY POLICY:
// - Read-only active chat title & user-selected text (<= 500 chars)
// - Snippet insertion ONLY populates the composer box — NEVER dispatches Enter or clicks Send
// - NEVER reads cookies, tokens, localStorage, or calls unofficial Zalo APIs

(function () {
  const HEADER_SELECTORS = [
    '.header-title',
    '#header .header-title',
    '.header-info .header-title',
    '.thread-chat__title',
    '[data-id="txt_Main_Title"]',
    '.header-info .truncate',
    '#header .truncate',
    'header .truncate',
    'header h1',
  ];

  const COMPOSER_SELECTORS = [
    '#richInput',
    '#input_line_0',
    '.rich-input[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    '#chat-input-content-id [contenteditable="true"]',
  ];

  let lastReportedTitle = '';
  let observeTimer = null;

  function readActiveChatTitle() {
    for (const sel of HEADER_SELECTORS) {
      const el = document.querySelector(sel);
      if (el && el.textContent) {
        const text = el.textContent.replace(/\s+/g, ' ').trim();
        if (text && text.length >= 2 && text.length <= 120) {
          return text;
        }
      }
    }
    return '';
  }

  function reportChatTitle() {
    const title = readActiveChatTitle();
    if (title && title !== lastReportedTitle) {
      lastReportedTitle = title;
      chrome.runtime.sendMessage({ type: 'ZALO_ACTIVE_CHAT', chatTitle: title }).catch(() => {});
    }
  }

  function scheduleReport() {
    if (observeTimer) return;
    observeTimer = setTimeout(() => {
      observeTimer = null;
      reportChatTitle();
    }, 400);
  }

  function insertTextIntoComposer(text) {
    const clean = String(text || '').trim();
    if (!clean) return false;

    let target = null;
    for (const sel of COMPOSER_SELECTORS) {
      const el = document.querySelector(sel);
      if (el && el.isContentEditable) {
        target = el;
        break;
      }
    }
    if (!target) return false;

    try {
      target.focus();
      const sel = window.getSelection ? window.getSelection() : null;
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      const inserted = document.execCommand('insertText', false, clean);
      if (!inserted) {
        target.textContent = (target.textContent ? `${target.textContent} ` : '') + clean;
        target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: clean }));
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return;

    if (message.type === 'ZALO_GET_STATE') {
      const selection = window.getSelection ? window.getSelection().toString().trim().slice(0, 500) : '';
      sendResponse({
        ok: true,
        chatTitle: readActiveChatTitle(),
        selection,
      });
      return;
    }

    if (message.type === 'ZALO_INSERT_SNIPPET') {
      const ok = insertTextIntoComposer(message.text);
      sendResponse({ ok });
      return;
    }
  });

  const observer = new MutationObserver(scheduleReport);
  observer.observe(document.body, { childList: true, subtree: true });
  setTimeout(reportChatTitle, 1000);
})();
