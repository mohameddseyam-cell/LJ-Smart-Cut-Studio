// The local page the Premiere panel opens: hands the job to the extension, which then takes this tab to Gemini.
(function () {
  const token = new URLSearchParams(location.search).get('t');
  if (!/^[0-9a-f]{32}$/.test(token || '') || +location.port < 47851 || +location.port > 47860 || location.pathname !== '/ljstudio/go') return;
  document.documentElement.setAttribute('data-lj-ext', '1');
  const start = left => chrome.runtime.sendMessage({ t: 'start', base: location.origin + '/ljstudio', token })
    .catch(() => { if (left) setTimeout(() => start(left - 1), 700); });  // the extension can still be waking up
  start(8);
})();
