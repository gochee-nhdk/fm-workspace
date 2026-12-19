// Content script running ONLY on FM Workspace (fm-workspace.vercel.app / localhost:5173)
// Bridges sanitized Supplier/Issue snapshots <-> chrome.storage.local via same-origin postMessage.

(function () {
  let inFlightExternalIds = new Set();
  let isFlushing = false;
  let flushResetTimer = null;

  function requestSnapshot() {
    window.postMessage(
      { source: 'fm-sidekick-extension', type: 'FM_SIDEKICK_REQUEST_SNAPSHOT' },
      window.location.origin
    );
  }

  function flushPendingIssues() {
    if (isFlushing) return;
    chrome.storage.local.get(['fm_pending_issues'], (res) => {
      const pending = Array.isArray(res.fm_pending_issues) ? res.fm_pending_issues : [];
      if (pending.length === 0) return;

      isFlushing = true;
      if (flushResetTimer) clearTimeout(flushResetTimer);
      flushResetTimer = setTimeout(() => {
        isFlushing = false;
      }, 5000);

      inFlightExternalIds = new Set(
        pending.map((item) => item && item.externalId).filter(Boolean)
      );

      window.postMessage(
        {
          source: 'fm-sidekick-extension',
          type: 'FM_SIDEKICK_IMPORT_ISSUES',
          payload: pending,
        },
        window.location.origin
      );
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.source !== 'fm-workspace-app') return;

    if (data.type === 'FM_SIDEKICK_SNAPSHOT' && data.payload) {
      chrome.storage.local.set({
        fm_sidekick_snapshot: data.payload,
        fm_workspace_origin: window.location.origin,
      });
    } else if (data.type === 'FM_SIDEKICK_IMPORT_ACK') {
      isFlushing = false;
      if (flushResetTimer) {
        clearTimeout(flushResetTimer);
        flushResetTimer = null;
      }
      chrome.storage.local.get(['fm_pending_issues'], (res) => {
        const current = Array.isArray(res.fm_pending_issues) ? res.fm_pending_issues : [];
        const remaining = current.filter(
          (item) => item && item.externalId && !inFlightExternalIds.has(item.externalId)
        );
        inFlightExternalIds.clear();
        chrome.storage.local.set({ fm_pending_issues: remaining });
      });
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'FLUSH_PENDING_ISSUES') {
      flushPendingIssues();
    } else if (message.type === 'REQUEST_SNAPSHOT') {
      requestSnapshot();
    }
  });

  // Initial sync after FM Workspace mounts
  setTimeout(() => {
    requestSnapshot();
    flushPendingIssues();
  }, 800);
})();
