(function () {
  try {
    var raw = localStorage.getItem('fm-ui-preferences');
    var theme = 'system';
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.state && typeof parsed.state.theme === 'string') {
        theme = parsed.state.theme;
      }
    }
    var isDark = false;
    if (theme === 'dark') isDark = true;
    else if (theme === 'light') isDark = false;
    else if (theme === 'auto_time') {
      var h = new Date().getHours();
      isDark = h < 6 || h >= 18;
    } else {
      isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    document.documentElement.classList.toggle('dark', isDark);
  } catch (e) {}

  if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    });
  }
})();
