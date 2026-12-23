// Runs in the Gemini page itself, and only does something in the tab that Studio opened for a job.
// A background tab never paints, so Gemini would not show the attached sound or the finished file until somebody
// looks at the tab. Here the job tab keeps working while it is in the background. Every other tab is left alone.
(function () {
  'use strict';
  const MARK = '#ljstudio', KEY = 'ljstudio.task';
  let ours = false;
  try {
    if (location.hash === MARK) {
      sessionStorage.setItem(KEY, '1');
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    ours = sessionStorage.getItem(KEY) === '1';
  } catch (e) { ours = location.hash === MARK; }
  if (!ours || window.top !== window) return;

  const doc = Document.prototype;
  const real = Object.getOwnPropertyDescriptor(doc, 'visibilityState');
  const hidden = () => { try { return real.get.call(document) !== 'visible'; } catch (e) { return true; } };
  const later = window.setTimeout.bind(window);

  // ---- painting callbacks that a hidden tab never gets
  const paint = window.requestAnimationFrame.bind(window);
  const waiting = new Map();
  let id = 1e9, booked = false;
  function flush() {
    booked = false;
    if (!waiting.size) return;
    const batch = Array.from(waiting);
    waiting.clear();
    const now = performance.now();
    for (const [, fn] of batch) {
      try { fn(now); } catch (e) { later(() => { throw e; }, 0); }
    }
  }
  function book() {
    if (booked) return;
    booked = true;
    if (hidden()) later(flush, 30); else paint(flush);
  }
  window.requestAnimationFrame = function (fn) {
    if (typeof fn !== 'function') throw new TypeError('A callback is required.');
    waiting.set(++id, fn);
    book();
    return id;
  };
  const unpaint = window.cancelAnimationFrame.bind(window);
  window.cancelAnimationFrame = function (n) { if (!waiting.delete(n)) unpaint(n); };

  // ---- idle work (Gemini loads the file cards this way)
  const idle = window.requestIdleCallback && window.requestIdleCallback.bind(window);
  if (idle) {
    const drop = window.cancelIdleCallback.bind(window);
    window.requestIdleCallback = function (fn, options) {
      if (!hidden()) return idle(fn, options);
      return -later(() => {
        const end = performance.now() + 40;
        fn({ didTimeout: false, timeRemaining: () => Math.max(0, end - performance.now()) });
      }, 1);
    };
    window.cancelIdleCallback = function (n) { if (n < 0) clearTimeout(-n); else drop(n); };
  }

  // ---- the page keeps treating the job tab as the one on screen
  try {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.hasFocus = () => true;
  } catch (e) {}
  for (const type of ['visibilitychange', 'webkitvisibilitychange', 'freeze']) {
    window.addEventListener(type, e => {
      e.stopImmediatePropagation();
      booked = false; book();  // whatever was waiting for a paint moves on right away
    }, true);
  }
  // A page that holds a lock is not put to sleep by the browser's tab saver.
  try { navigator.locks.request('ljstudio-task', () => new Promise(() => {})).catch(() => {}); } catch (e) {}
  // The extension nudges the page while it checks on it, so throttled timers do not hold the page back.
  document.addEventListener('ljstudio-pulse', () => { if (hidden()) flush(); });

  // ---- the address of the finished file. Gemini opens it in a new tab, which a browser blocks in the background.
  let armed = 0, undo = [];
  const usable = u => /^(?:blob:)?https:\/\//i.test(u);
  function report(url) {
    let full = '';
    try { full = new URL(String(url), location.href).href; } catch (e) { return false; }
    if (Date.now() > armed || !usable(full)) return false;
    document.dispatchEvent(new CustomEvent('ljstudio-url', { detail: full }));
    return true;
  }
  function disarm() { armed = 0; undo.splice(0).forEach(fn => fn()); }
  function swap(owner, name, make) {
    const own = Object.prototype.hasOwnProperty.call(owner, name), old = owner[name];
    owner[name] = make(old);
    undo.push(() => { if (own) owner[name] = old; else delete owner[name]; });
  }
  document.addEventListener('ljstudio-arm', e => {
    disarm();
    const ms = Math.min(30000, +e.detail || 0);
    if (!ms) return;
    armed = Date.now() + ms;
    swap(window, 'open', old => function (url) { return url && report(url) ? null : old.apply(window, arguments); });
    const link = HTMLAnchorElement.prototype;
    swap(link, 'click', old => function () { return this.href && !this.isConnected && report(this.href) ? undefined : old.call(this); });
    swap(link, 'dispatchEvent', old => function (ev) {
      return ev && ev.type === 'click' && this.href && !this.isConnected && report(this.href) ? true : old.call(this, ev);
    });
    // The file stays readable until it has been collected.
    swap(URL, 'revokeObjectURL', old => u => { later(() => old.call(URL, u), 90000); });
    const stop = ev => {
      const a = ev.target instanceof Element && ev.target.closest('a[href]');
      if (a && !ev.defaultPrevented && (a.target === '_blank' || a.hasAttribute('download')) && report(a.href)) ev.preventDefault();
    };
    window.addEventListener('click', stop);
    undo.push(() => window.removeEventListener('click', stop));
    later(() => { if (Date.now() >= armed) disarm(); }, ms + 50);
  });
})();
