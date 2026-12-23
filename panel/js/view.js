/* The face of the panel: one lens, one capsule, one corner button. Every screen is these three pieces of glass in
   another shape. Rule: no words ever lie over the sound. glass.js draws the glass; without a graphics card the same
   picture is drawn flat here. This file decides nothing about the cut: main.js does, and says what to show.
   Only features of Chromium 88 to 99 (Premiere 22 to 26). */
(function () {
'use strict';
const HOT = [.46, .84, 1], CYAN = [.10, .72, 1], BLUE = [.13, .36, 1], RAW = [.30, .41, .74], MID = [.22, .44, 1];
const DEEP = [[.04, .56, .96], [.05, .22, 1], [.34, .09, .95]];   // the pieces that stay
const PITCH = 4;                                  // px from one bar to the next while the sound flows
const mix = (a, b, t) => a + (b - a) * t, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const neon = t => t < .5 ? mix3(DEEP[0], DEEP[1], t * 2) : mix3(DEEP[1], DEEP[2], t * 2 - 1);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const inOut = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const back = t => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2);
const clock = s => {
  s = Math.max(0, Math.round(s) || 0);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60), two = n => ('0' + n).slice(-2);
  return (h ? h + ':' + two(m % 60) : m) + ':' + two(s % 60);
};
const count = (n, one, two, few, many) => n === 1 ? one : n === 2 ? two : n + ' ' + (n % 100 > 2 && n % 100 < 11 ? few : many);
const pieces = n => count(n, 'قطعة واحدة', 'قطعتين', 'قطع', 'قطعة');

class Spring {
  constructor(v, k, c) { this.v = this.to = v; this.s = 0; this.k = k; this.c = c; }
  step(dt) { this.s += ((this.to - this.v) * this.k - this.s * this.c) * dt; this.v += this.s * dt; }
  snap() { this.v = this.to; this.s = 0; }
  get rest() { return Math.abs(this.to - this.v) < .002 * Math.max(1, Math.abs(this.to)) + .002 && Math.abs(this.s) < .05; }
}
// A piece of glass. The edge in front leaves first and drags the other one along, so it stretches as it moves.
class Piece {
  constructor(k, c) {
    this.k = k; this.e = [0, 0, 0, 0].map(v => new Spring(v, k, c)); this.r = new Spring(0, k, c);
    this.clear = new Spring(0, 90, 19); this.dark = new Spring(0, 90, 19); this.bevel = new Spring(14, 120, 22);
  }
  to(x, y, w, h, r) {
    const n = [x - w / 2, y - h / 2, x + w / 2, y + h / 2], o = this.e.map(s => s.v);
    const dx = n[0] + n[2] - o[0] - o[2], dy = n[1] + n[3] - o[1] - o[3], slow = this.k * .58;
    [[0, dx < 0], [2, dx > 0], [1, dy < 0], [3, dy > 0]].forEach(([i, front]) => {
      this.e[i].k = front || Math.abs(i % 2 ? dy : dx) < 12 ? this.k : slow; this.e[i].to = n[i];
    });
    this.r.to = r;
  }
  get all() { return this.e.concat(this.r, this.clear, this.dark, this.bevel); }
  get box() {
    const [l, t, r, b] = this.e.map(s => s.v);
    return {x: (l + r) / 2, y: (t + b) / 2, w: Math.max(0, r - l), h: Math.max(0, b - t), r: Math.max(0, this.r.v), bevel: this.bevel.v, clear: clamp(this.clear.v, 0, 1), dark: clamp(this.dark.v, 0, 1)};
  }
}

const ICON = {
  play: '<path d="M15 9.6c0-2.7 2.9-4.3 5.2-2.9l18 11c2.2 1.4 2.2 4.6 0 6l-18 11c-2.3 1.4-5.2-.2-5.2-2.9Z" fill="currentColor"/>',
  person: '<g fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><circle cx="22" cy="15" r="6.6"/><path d="M9.6 34.5a12.4 12.4 0 0 1 24.8 0"/></g>',
  settings: '<g fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M7 14.500h15M33 14.500h4M7 29.500h4M22 29.500h15"/><circle cx="27.500" cy="14.500" r="4.600"/><circle cx="16.500" cy="29.500" r="4.600"/></g>'
};
const ACT = {busy: 'إلغاء', done: 'قص جديد', error: 'جرّب تاني', sign: 'تسجيل الدخول بجوجل', wait: 'إظهار النافذة'};
const WORDS = {
  sign: ['سجّل دخول بجوجل', 'مرة واحدة بس، بأي حساب عندك. بعدها Gemini بيشتغل في الخلفية من غير ما تفتح متصفح.'],
  wait: ['كمّل في نافذة جوجل', 'لما Gemini يفتح، النافذة بتتقفل لوحدها']
};

class Face {
  constructor(root) {
    const q = s => root.querySelector(s), all = s => Array.from(root.querySelectorAll(s));
    this.root = root;
    this.el = {canvas: q('canvas'), lens: q('.lens'), glyph: q('.glyph'), count: q('.count b'), was: q('.count small'), say: q('.say'), t: q('.say .t'), s: q('.say .s'), steps: all('.steps i'), ghost: q('.ghost'), ghosts: all('.ghost span'),
      cap: q('.cap'), ask: q('.cap textarea'), act: q('.act'), modes: all('.modes button'), fine: q('.fine'), fines: all('.fine button'), tip: q('.tip'), heard: q('.heard')};
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.A = new Piece(185, 17.5); this.B = new Piece(230, 22); this.C = new Piece(230, 24);
    this.C.bevel.v = this.C.bevel.to = 10;
    const s = (v, k, c) => new Spring(v, k, c);
    this.v = {press: s(0, 420, 22), leanX: s(0, 90, 15), leanY: s(0, 90, 15), lx: s(-.55, 60, 14), ly: s(-.835, 60, 14), glow: s(1, 60, 15), core: s(1, 60, 15), mag: s(0, 90, 17), gap: s(7, 80, 18), join: s(26, 90, 19),
      warm: s(0, 50, 14), y: s(0, 120, 20), amp: s(20, 120, 20), open: s(0, 60, 15), speed: s(0, 14, 7)};
    this.scroll = 0; this.spin = 3.9; this.drift = 11; this.voice = 0; this.alive = 1; this.ring = 1; this.shine = 1;
    this.fin = null; this.join = this.pick = this.z = 0; this.hover = -1; this.high = 0; this.sharp = 1; this.slow = 0; this.lost = 0;
    this.name = ''; this.under = ''; this.label = ''; this.note = ''; this.now = null; this.elapsed = '0:00'; this.base = ['ابدأ القص', '']; this.hinting = false; this.kept = {name: 'ready', o: {}}; this.fine = [];
    this.frame = 0; this.last = 0; this.until = 0; this.touched = 0; this.eager = 0; this.jobs = []; this.moved = false;
    if (!this.glaze()) this.plain();
    this.data = {pieces: [], total: 0}; this.sound(null);
    this.born = performance.now(); this.events(); this.measure(true); this.go('ready', {now: true});
  }
  // ---- what draws. A graphics card that is reset leaves an empty canvas: go on flat at once, then ask for the glass again.
  glaze() {
    const c = this.el.canvas.cloneNode(); let g = null;
    try { g = window.LJGlass ? window.LJGlass(c, false) : null; } catch (e) { this.fault = String(e.message || e).slice(0, 160); }
    if (!g) return false;
    this.el.canvas.replaceWith(c); this.el.canvas = c; this.glass = g; this.ctx = null;
    c.addEventListener('webglcontextlost', () => {
      if (this.glass !== g) return;
      this.plain(); this.wake(300);
      if (this.lost++ < 3) setTimeout(() => { if (this.glaze()) this.wake(300); }, 5000 * this.lost);
    });
    return true;
  }
  plain() { const c = this.el.canvas.cloneNode(); this.el.canvas.replaceWith(c); this.el.canvas = c; this.glass = null; this.ctx = c.getContext('2d'); }
  graphics() { return this.glass ? String(this.glass.name()).slice(0, 140) : 'flat' + (this.fault ? ' · ' + this.fault : ''); }
  // ---- where everything goes, for any panel size
  // Premiere loads a panel that is behind another tab with no size at all, and can take its size away again later.
  // Nothing is placed for real until there is one, and what was measured without one is measured again.
  measure(first) {
    const w = this.root.clientWidth, h = this.root.clientHeight; this.unseen = !(w && h);
    if (!first && (this.unseen || !this.guess && w === this.W && h === this.H)) return;
    this.guess = this.unseen; const W = this.W = this.guess ? 390 : w, H = this.H = this.guess ? 490 : h;
    this.root.classList.toggle('low', H < 390); this.root.classList.toggle('tiny', H < 320);
    if (!first) { if (this.said) this.high = this.room(this.said[0], this.said[1]); this.place(); this.all.forEach(s => s.snap()); this.wake(600); }
  }
  room(t, s) { const g = this.el.ghosts; if (!this.root.clientWidth) { this.guess = true; return this.high || 50; } g[0].textContent = t; g[1].textContent = s; return this.el.ghost.offsetHeight; }   // the height of these words, measured on a copy nobody sees
  plan(name) {
    const W = this.W, H = this.H, low = H < 390, tiny = H < 320, x = W / 2, top = tiny ? 34 : 44, foot = tiny ? 12 : low ? 16 : 28, ch = tiny ? 40 : 46;
    const words = Math.max(tiny ? 26 : 50, this.high), gapT = tiny ? 12 : 26, capY = H - foot - ch / 2, room = capY - ch / 2 - (tiny ? 12 : 22) - top;
    const rest = clamp(Math.min((room - words - gapT) / 2 - (tiny ? 2 : 10), W * .262), 26, 112), pad = Math.max(0, room - words - gapT - 2 * rest), cy = top + pad * .42 + rest, sayY = cy + rest + gapT;
    const cap = w => ({x, y: capY, w: Math.min(w, W - 24), h: ch, r: 60}), p = {lens: {x, y: cy, r: rest}, say: sayY, cap: cap(tiny ? 226 : 252), y: cy, amp: rest * .52};
    if (name === 'busy') { p.lens.r = Math.min(rest * 1.13, rest + 13); p.cap = cap(tiny ? 104 : 118); p.cap.h = tiny ? 36 : 42; p.amp = rest * .56; }
    if (name === 'done') {
      const r = rest * .76, band = sayY - top - 2 * r, h = clamp(band * .42, 18, 40);
      p.lens = {x, y: top + r + Math.max(0, pad * .28), r}; p.y = (p.lens.y + r + sayY) / 2 - (tiny ? 0 : 2); p.amp = h / 2; p.cap = cap(tiny ? 118 : 136); p.cap.h = tiny ? 36 : 42;
    }
    if (name === 'custom') {
      const h = clamp(H * .36, 104, 190), y = H - (tiny ? 10 : 14) - h / 2, left = y - h / 2 - top, w2 = tiny ? 0 : words + 14, r = clamp((left - w2 - 34) / 2, 22, 76);
      p.cap = {x, y, w: Math.min(W - (tiny ? 20 : 28), 460), h, r: 24}; p.lens = {x, y: top + (left - w2 - 2 * r) * .42 + r, r}; p.say = p.lens.y + r + 16; p.y = p.lens.y; p.amp = r * .6;
    }
    if (name === 'sign' || name === 'wait' || name === 'error') {   // lens, words, button and the small choices, spread over what is left
      const [g1, g2, h, g3] = tiny ? [14, 18, 42, 6] : low ? [20, 22, 50, 10] : [24, 26, 50, 12], w1 = Math.max(24, this.high), free = H - top - (tiny ? 10 : 20) - g1 - w1 - g2 - h - g3 - 32;
      const r = clamp(free * .42, 22, 84), more = Math.max(0, free - 2 * r), y = top + more * .42 + r;
      p.lens = {x, y, r}; p.y = y; p.amp = r * .6; p.say = y + r + g1;
      p.cap = {x, y: p.say + w1 + g2 + more * .3 + h / 2, w: Math.min(W - 40, name === 'sign' ? 300 : 236), h, r: 60}; p.fine = p.cap.y + h / 2 + g3;
    }
    if (name === 'settings') { p.lens = {x, y: H / 2, w: W - 16, h: H - 16, r: 26}; p.cap = {x, y: capY - 30, w: 0, h: 0, r: 0}; }
    return p;
  }
  place() {
    const n = this.name, p = this.now = this.plan(n), g = this.v, L = p.lens, sheet = n === 'settings', busy = n === 'busy', e = this.el;
    this.A.to(L.x, L.y, L.w || 2 * L.r, L.h || 2 * L.r, L.r);
    this.A.clear.to = sheet ? 0 : 1; this.A.dark.to = sheet ? .80 : 0; this.A.bevel.to = sheet ? 16 : L.r * .31;
    const none = !this.label && n !== 'ready' && n !== 'custom'; this.root.classList.toggle('mute', none);   // nothing to press now
    this.B.to(p.cap.x, p.cap.y, none ? 0 : p.cap.w, none ? 0 : p.cap.h, p.cap.r);
    const tiny = this.H < 320, d = sheet || busy || this.fin || n === 'wait' ? 0 : tiny ? 30 : 34; this.C.to(tiny ? 23 : 27, tiny ? 21 : 27, d, d, d / 2);
    g.y.to = p.y - L.y; g.amp.to = p.amp; g.open.to = busy ? 1 : 0; g.mag.to = busy ? .27 : 0; g.gap.to = 7;
    g.join.to = sheet || none ? 26 : clamp((p.cap.y - p.cap.h / 2 - L.y - L.r) * .8, 6, 26);
    g.glow.to = busy ? .62 : n === 'done' ? .8 : sheet ? .5 : 1; g.core.to = busy ? this.warm ? .3 : .05 : sheet ? .1 : n === 'done' ? .42 : n === 'error' ? .52 : 1;
    g.warm.to = this.warm ? 1 : 0; g.speed.to = busy && !this.halt ? 50 : 0;
    if (!sheet) { const c = p.cap, s = e.cap.style; s.left = c.x - c.w / 2 + 'px'; s.top = c.y - c.h / 2 + 'px'; s.width = c.w + 'px'; s.height = c.h + 'px'; }
    e.say.style.top = p.say + 'px'; if (p.fine) e.fine.style.top = p.fine + 'px';
  }
  // The lens leans a little towards the pointer, and the sound goes with it as long as it runs through the lens.
  get lean() { const k = 1 - clamp(this.A.dark.v / .8, 0, 1); return [this.v.leanX.v * k, this.v.leanY.v * k]; }
  get line() { return this.A.box.y + this.v.y.v + this.lean[1] * (1 - Math.min(1, Math.abs(this.v.y.v) / 20)); }
  get all() { return this.A.all.concat(this.B.all, this.C.all, Object.keys(this.v).map(k => this.v[k])); }
  // ---- the screens: ready, custom, busy, done, error, sign, wait, settings
  // o: t, s (the words), act and run (the button and what it does), fine ([[text, what it does], …] below it), icon,
  //    hint and ms (words that stand for a while under a resting lens), warm (amber light), now (no movement), cutting
  go(name, o) {
    o = o || {};
    const old = this.name, e = this.el, now = !!o.now;
    if (name === 'settings') { if (old !== name) this.under = old; } else { this.under = ''; this.kept = {name, o}; }
    this.jobs.forEach(clearTimeout); this.jobs = []; this.hinting = false;
    if (name === 'settings' && old === 'done') { if (this.fin) this.settle(); }
    else if (name !== 'done') { this.fin = null; this.z = this.pick = this.join = 0; }
    if (name !== 'done') this.root.classList.remove('cutting');
    this.name = name; this.root.dataset.state = name; this.tipAt(-1);
    this.warm = !!o.warm || name === 'error'; this.halt = false; if (name !== 'busy') this.note = '';
    if (name === 'done') { if (o.cutting) this.start(); else this.settle(); }
    this.label = name === 'ready' || name === 'custom' || name === 'settings' ? '' : o.act !== undefined ? o.act : this.fin ? '' : ACT[name];
    if (this.label) e.act.textContent = this.label;
    this.run = o.run || (name === 'busy' ? this.oncancel : null); this.fine = o.fine || [];
    if (this.fine.length) e.fines.forEach((b, i) => { b.classList.toggle('hidden', !this.fine[i]); if (this.fine[i]) b.textContent = this.fine[i][0]; });
    const idle = name === 'ready' || name === 'custom', w = o.t !== undefined ? [o.t, o.s || ''] : idle ? o.hint || this.base : WORDS[name] || null;
    if (w) this.high = this.room(w[0], w[1]);
    this.place();
    // the button lets a drop of glass go: it becomes the cancel button
    if (name === 'busy' && old !== 'busy' && !now) { const b = this.now.cap, L = this.now.lens; this.B.to(b.x, L.y + L.r - 14, 34, 34, 60); this.later(300, () => this.B.to(b.x, b.y, b.w, b.h, b.r)); }
    e.lens.disabled = name === 'busy' || name === 'done' || name === 'settings';
    e.lens.setAttribute('aria-label', name === 'ready' || name === 'custom' ? this.base[0] : this.label || 'ابدأ القص');
    if (name !== 'busy' && name !== 'done' && name !== 'settings') e.glyph.innerHTML = ICON[o.icon || (name === 'sign' || name === 'wait' ? 'person' : 'play')];
    e.ask.disabled = name !== 'custom';
    if (idle) for (const b of e.modes) b.setAttribute('aria-pressed', String((b.dataset.m === 'custom') === (name === 'custom')));
    if (w) this.say(w[0], w[1], now, true);
    if (idle && o.hint) this.hold(o.ms);
    if (name === 'busy') { this.scroll = this.entry(); if (!now) { this.ring = 0; this.v.speed.v = 520; } this.eager = performance.now() + 12000; }
    if (now) {
      this.all.forEach(s => s.snap());
      if (!this.calm.matches && performance.now() - this.born < 3000) this.v.glow.v = this.v.core.v = 0;   // the light goes on when the panel opens
    }
    this.wake(now ? 2500 : 5000);
  }
  back() { this.go(this.kept.name, Object.assign({}, this.kept.o, {hint: undefined, cutting: false, now: false})); }
  later(ms, f) { this.jobs.push(setTimeout(() => { f(); this.wake(3000); }, ms)); }
  // ---- the words
  say(t, s, now, placed) {
    this.said = [t, s];
    for (const [box, text] of [[this.el.t, t], [this.el.s, s]]) {
      const old = box.lastElementChild; if (old && old.textContent === text && !old.classList.contains('bye')) continue;
      if (old) { old.classList.add('bye'); if (now) old.remove(); else setTimeout(() => old.remove(), 260); }
      const n = document.createElement('span'); n.textContent = text; n.dir = 'rtl'; if (now) n.style.animation = 'none'; box.appendChild(n);
    }
    const loud = t + (s && s !== this.elapsed ? '. ' + s : ''); if (this.el.heard.textContent !== loud) this.el.heard.textContent = loud;   // for screen readers: not every second
    if (!placed) { const h = this.room(t, s); if (Math.abs(h - this.high) > 1) { this.high = h; this.place(); this.wake(1500); } }
  }
  // The words that stand under the lens while nothing runs. What was said about the last press stays until these change.
  idle(t, s) {
    if (this.base[0] === t && this.base[1] === s) return;
    this.base = [t, s]; if (this.name === 'ready' || this.name === 'custom') this.quiet();
  }
  quiet() { this.hinting = false; this.el.lens.setAttribute('aria-label', this.base[0]); this.say(this.base[0], this.base[1]); this.wake(600); }
  // Something to know, for a while (ms) or until the selection changes.
  hint(t, s, ms) { this.say(t, s || ''); this.hold(ms); this.wake(900); }
  hold(ms) {
    this.hinting = true; clearTimeout(this.hintJob);
    if (this.name === 'custom' && this.H < 320) this.bubble(this.said[0]);   // the smallest panel has no room for words here
    if (ms) this.hintJob = setTimeout(() => { if (this.hinting && this.idling) this.quiet(); }, ms);
  }
  bubble(t) { const b = this.el.tip, L = this.now.lens; b.textContent = t; b.style.left = this.W / 2 + 'px'; b.style.top = L.y + L.r - 14 + 'px'; b.classList.add('on'); this.later(4000, () => b.classList.remove('on')); }
  // Something is running: what it does now, which of the four steps that is (-1: the same), and whether it moves or waits.
  work(t, o) {
    o = o || {}; this.note = o.note || ''; const warm = !!o.warm, halt = !!o.halt, s = this.fin ? this.note : this.below;
    if (this.fin) this.button(o.act || '');
    else { if (this.name !== 'busy') this.go('busy', {t, s, warm}); this.button(o.act === undefined ? ACT.busy : o.act); }
    if (o.step >= 0) this.stage(o.step);
    if (warm !== this.warm || halt !== this.halt) { this.warm = warm; this.halt = halt; this.place(); }
    this.say(t, s); this.wake(1500);
  }
  get below() { return this.note ? this.note + ' · ' + this.elapsed : this.elapsed; }
  time(text) { this.elapsed = text; if (this.name !== 'busy') return; const n = this.el.s.lastElementChild; if (n) n.textContent = this.said[1] = this.below; }
  stage(i) { this.step_ = i; this.el.steps.forEach((s, k) => { s.className = k < i ? 'done' : k === i ? 'now' : ''; }); }
  button(text) { this.run = this.oncancel; if (text === this.label) return; this.label = text; if (text) this.el.act.textContent = text; this.place(); this.wake(1500); }
  // ---- the recording, once it is known: its loudness at every zoom level, each half as long as the one before
  sound(curve) {
    this.known = !!(curve && curve.env);
    const raw = this.known ? Uint8Array.from(atob(curve.env), c => c.charCodeAt(0)) : new Uint8Array(64), hz = this.known ? curve.hz : 12.5;
    const env = Float32Array.from(raw, v => v / 255), near = Math.round(hz * 5), top = new Float32Array(env.length); let hold = .3;
    for (let i = 0; i < env.length; i++) { let m = 0; for (let k = Math.max(0, i - near); k < Math.min(env.length, i + near); k += 3) m = Math.max(m, env[k]); hold += (Math.max(.34, m) - hold) * .12; top[i] = hold; }
    this.levels = [env.map((v, i) => Math.pow(Math.min(1, Math.max(0, v - .03) * mix(1, .98 / top[i], .85)), .72))];
    // it starts where somebody starts talking, at the liveliest of those places
    const lv = this.levels[0], span = Math.round(hz * 12), sum = new Float32Array(lv.length + 1); this.first = 0;
    for (let i = 0; i < lv.length; i++) sum[i + 1] = sum[i] + lv[i];
    for (let i = 5, best = 0; i < lv.length * .6; i++) if (lv[i] > .4 && Math.max(lv[i - 1], lv[i - 2], lv[i - 3], lv[i - 4]) < .3) { const m = sum[Math.min(lv.length, i + span)] - sum[i]; if (m > best) { best = m; this.first = i - 4; } }
    for (let a = lv; a.length > 40; this.levels.push(a)) { const b = new Float32Array(Math.ceil(a.length / 2)); for (let i = 0; i < b.length; i++) { const p = a[2 * i], q = a[2 * i + 1] || 0; b[i] = mix(Math.max(p, q), (p + q) / 2, .55); } a = b; }
    this.data.hz = hz;
    if (this.name === 'busy') { const at = this.entry(); this.scroll = at + ((this.scroll - at) % PITCH + PITCH) % PITCH; this.v.speed.v = Math.max(this.v.speed.v, 420); this.eager = performance.now() + 12000; this.wake(3000); }
  }
  entry() { return this.first * PITCH - (this.W - this.now.lens.x + 30); }   // the sound stands just outside the edge it comes in from
  // ---- from the whole recording to the pieces that stay. It stops at the pieces until the cut is in the project.
  cut(p, t, s) {                                   // p: seconds, total, pieces [[from, length], …], curve
    if (!this.known && p.curve) this.sound(p.curve);
    this.data = {hz: this.data.hz, seconds: p.seconds, total: p.total, pieces: p.pieces || []}; this.blocks = null;
    if (this.data.pieces.length) { this.go('done', {cutting: true, t, s: s || ''}); this.stage(3); } else this.work(t, {act: '', step: 3});
  }
  done(t, s, o) {
    o = Object.assign({}, o, {t, s});
    if (!this.fin) return this.go('done', o);
    this.kept = {name: 'done', o}; this.fin.wait = false; this.fin.words = o; this.wake(8000);
    if (this.away || this.unseen) this.end();
  }
  start() {
    const n = this.levels[0].length * PITCH; this.fin = {t: 0, wait: true}; this.scroll = (this.scroll % n + n) % n;
    this.number(this.data.seconds); this.el.was.textContent = ' '; this.root.classList.add('cutting');
  }
  end() { const o = this.fin && this.fin.words; this.settle(); if (o) this.land(o); }   // the last picture, wherever the film was
  land(o) {                                        // the words and the button of the finished cut
    this.warm = !!o.warm; this.run = o.run; this.label = o.act || ACT.done; this.el.act.textContent = this.label; this.root.classList.remove('cutting');
    this.high = this.room(o.t, o.s); this.place(); this.say(o.t, o.s, false, true);
  }
  settle() {
    this.fin = null; this.z = this.pick = this.join = 1; this.number(this.data.total); this.stage(4);
    this.el.was.textContent = this.data.seconds ? 'بدل ' + clock(this.data.seconds) : ' '; this.root.classList.remove('cutting');
  }
  number(s) { const t = clock(s); if (this.el.count.textContent !== t) this.el.count.textContent = t; }
  slice(dt) {
    const f = this.fin, D = this.data; f.t += dt; if (f.wait && f.t > 2.4) { f.t = 2.4; if (this.shine >= 1) this.shine = -.4; }
    this.z = inOut(clamp(f.t / 1.05, 0, 1)); this.pick = clamp((f.t - 1) / 1.25, 0, 1); this.join = clamp((f.t - 2.45) / 1.35, 0, 1);
    this.number(Math.exp(mix(Math.log(Math.max(.5, D.seconds)), Math.log(Math.max(.5, D.total)), inOut(this.join))));
    if (f.t > 3.5 && !f.told) { f.told = 1; this.stage(4); this.el.was.textContent = 'بدل ' + clock(D.seconds); this.land(f.words); }
    if (f.t > 3.55 && !f.lit) { f.lit = 1; this.shine = 0; }
    if (f.t > 3.9) { this.settle(); this.place(); }
  }
  // One block for every piece, or for a few neighbours together when there are more pieces than room.
  strip() {
    const w = Math.min(this.W - 44, 420), D = this.data, x0 = (this.W - w) / 2, all = D.pieces;
    if (!this.blocks || this.blocks.w !== w) {
      const each = Math.max(1, Math.ceil(all.length / Math.floor(w / 4))), list = [];
      for (let i = 0; i < all.length; i += each) { const g = all.slice(i, i + each), z = g[g.length - 1]; list.push({n: g.length, from: g[0][0], to: z[0] + z[1], len: g.reduce((s, p) => s + p[1], 0)}); }
      this.blocks = {w, list};
    }
    const list = this.blocks.list, n = list.length, gap = n > 1 ? Math.min(this.W < 330 ? 1.6 : 2.2, w * .28 / (n - 1)) : 0;
    return {w, x0, gap, list, k: (w - gap * (n - 1)) / Math.max(.01, D.total)};
  }
  // ---- the sound, as bars: [x, y, half width, half height, r, g, b, a]
  bars() {
    const out = [], W = this.W, a = this.A.box, g = this.v, cx = a.x + this.lean[0], y = this.line, amp = g.amp.v, open = clamp(g.open.v, 0, 1), z = this.z, N = this.levels[0].length, D = this.data;
    const S = this.strip(), fit = S.w / N, hush = this.name === 'settings' ? .35 : 1, R = Math.max(20, a.h / 2);
    if (this.join < 1) {
      const pitch = PITCH * Math.pow(fit / PITCH, z), kh = this.scroll / PITCH, ks = Math.abs(PITCH - fit) < .01 ? 0 : (S.x0 - cx + kh * PITCH) / (PITCH - fit), X = S.x0 + ks * fit;
      const L = z ? Math.max(0, Math.log2(PITCH / pitch)) : 0, lo = Math.floor(L), f = L - lo, sink = smooth(.15, .9, this.pick), gone = 1 - smooth(0, .4, this.join);
      for (const [lv, al] of [[lo, 1 - f], [lo + 1, f]]) {
        if (al < .02 || !this.levels[lv]) continue;
        const st = 1 << lv, arr = this.levels[lv], at = k => X + ((k + .5) * st - .5 - ks) * pitch;
        const from = Math.floor(((-8 - X) / pitch + ks) / st), to = Math.ceil(((W + 8 - X) / pitch + ks) / st);
        for (let k = z ? Math.max(0, from) : from; k <= (z ? Math.min(arr.length - 1, to) : to); k++) {
          const x = at(k), loud = k * st < (z ? 0 : this.first) ? 0 : arr[k % arr.length], heard = cx - x;
          const show = this.fin || this.name === 'busy' ? 1 : smooth(R * .62, R * .98, Math.abs(x - cx)), lit = smooth(-3, 5, heard);
          let c = mix3(RAW, mix3(mix3(HOT, CYAN, smooth(0, R * .9, heard)), BLUE, smooth(R * .9, W * .5, heard)), lit), alpha = mix(.50, 1, lit) * mix(.55, 1, open);
          if (z) { c = mix3(c, MID, z); alpha = mix(alpha, .62, z); }
          alpha *= al * show * gone * mix(1, .30, sink) * hush;
          if (z < .3) alpha *= mix(smooth(-4, Math.min(80, W * .2), x) * smooth(-4, Math.min(80, W * .2), W - x), 1, z / .3);
          const hh = mix(1.05, Math.max(1.05, loud * amp * mix(1, 1.04, z)), Math.max(open, z) * (1 - sink));
          if (alpha > .01) out.push([x, y, 1.12, hh, c[0], c[1], c[2], alpha]);
        }
      }
      // the line that cuts, seen through the lens
      const line = this.name === 'busy' ? open : 0; if (line > .02) { const tall = amp * (.26 + .86 * Math.min(1, this.voice * 1.15)); for (const [h, al] of [[1, .22], [.90, .26], [.76, .40]]) out.push([cx, y, .62, tall * h, .72, .92, 1, line * al]); }
    }
    if (this.pick > 0) {
      const n = S.list.length; let x = S.x0;
      for (let j = 0; j < n; j++) {
        const b = S.list[j], fw = b.len * S.k, fx = x + fw / 2; x += fw + S.gap;
        const born = clamp((this.pick * 1.3 - j / n) / .3, 0, 1); if (!born) continue;
        const q = inOut(clamp(this.join * 1.4 - .4 * j / n, 0, 1)), sw = Math.max(1.8, (b.to - b.from) * D.hz * fit), sx = S.x0 + (b.from + b.to) / 2 * D.hz * fit;
        const up = j === this.hover ? 3 : 0, px = mix(sx, fx, q), c = mix3(HOT, neon(clamp((px - S.x0) / S.w, 0, 1)), Math.max(smooth(.3, 1, born) * .55, q));
        const light = this.shine < 1 ? .85 * Math.exp(-Math.pow((px - S.x0 + 40 - (S.w + 80) * this.shine) / 24, 2)) : 0;
        out.push([px, y, Math.max(.9, mix(sw, fw, q) / 2), mix(amp * 1.05 * back(born), amp + up, q), ...mix3(c, [.80, .95, 1], Math.max(up ? .7 : 0, light)), hush * .86]);
      }
    }
    return out;
  }
  // ---- one picture
  paint() {
    const g = this.v, a = this.A.box, b = this.B.box, c = this.C.box, busy = this.name === 'busy', sheet = clamp(a.dark / .8, 0, 1);
    a.x += this.lean[0]; a.y += this.lean[1];
    const p = 1 - .05 * g.press.v * (1 - sheet); a.w *= p; a.h *= p; a.r = sheet > .5 ? a.r : Math.min(a.w, a.h) / 2 * (1 - sheet) + a.r * sheet;
    const l = Math.hypot(g.lx.v, g.ly.v) || 1, w = clamp(g.warm.v, 0, 1), lensR = this.now.lens.w ? Math.min(this.W, this.H) * .34 : Math.min(a.w, a.h) / 2;
    const scene = {w: this.W, h: this.H, px: Math.min(2, window.devicePixelRatio || 1) * this.sharp, bars: this.bars(), shapes: [a, b, c], lens: [a.x, a.y, lensR], light: [g.lx.v / l, g.ly.v / l], spin: this.spin,
      time: this.drift, wave: [this.ring < 1 ? .55 * Math.pow(1 - this.ring, 1.6) : 0, .9 + 1.9 * (1 - Math.pow(1 - this.ring, 2.2))],
      edge: (busy ? .62 + .75 * this.voice : 1) + .4 * g.press.v, glow: g.glow.v * (1 + .35 * g.press.v) * (busy ? .72 + .75 * this.voice : 1), core: g.core.v * (1 + .5 * g.press.v), water: busy ? .10 + .34 * this.voice : .72 * g.core.v, mag: g.mag.v, gap: g.gap.v, join: Math.max(1, g.join.v),
      cool: mix3([.08, .62, 1], [1, .66, .20], w), mid: mix3([.05, .20, .95], [.86, .26, .04], w), warm: mix3([.40, .16, 1], [1, .22, .26], w)};
    const s = this.el.lens.style, k = Math.min(a.w, a.h), long = this.el.count.textContent.length > 5;
    s.transform = `translate(${(a.x - k / 2).toFixed(2)}px,${(a.y - k / 2).toFixed(2)}px)`; s.width = s.height = k.toFixed(2) + 'px'; s.fontSize = (k * (long ? .2 : .27)).toFixed(2) + 'px';
    if (this.glass) this.glass.draw(scene); else if (this.ctx) this.flat(scene);
  }
  flat(s) {                                        // no graphics card: the same picture without the bending
    const c = this.el.canvas, x = this.ctx, w = Math.round(s.w * s.px), h = Math.round(s.h * s.px); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const css = (v, a) => `rgba(${v.map(n => Math.round(255 * Math.min(1, n))).join()},${a})`, [lx, ly, r] = s.lens;
    x.setTransform(s.px, 0, 0, s.px, 0, 0); x.globalCompositeOperation = 'source-over'; x.fillStyle = '#070a17'; x.fillRect(0, 0, s.w, s.h); x.globalCompositeOperation = 'lighter';
    const spot = (px, py, rad, col, a) => { const q = x.createRadialGradient(px, py, 0, px, py, rad); q.addColorStop(0, css(col, a)); q.addColorStop(.5, css(col, a * .35)); q.addColorStop(1, css(col, 0)); x.fillStyle = q; x.fillRect(0, 0, s.w, s.h); };
    spot(lx, ly, Math.max(1, r * 2.2), s.mid, .40 * s.glow);
    for (const [px, py, hw, hh, cr, cg, cb, a] of s.bars) { x.fillStyle = css([cr, cg, cb], a); x.fillRect(px - hw, py - hh, hw * 2, hh * 2); }
    x.globalCompositeOperation = 'source-over';
    const lin = (b, stops) => { const k = Math.min(b.w, b.h) / 2, q = x.createLinearGradient(b.x - k * .7, b.y - k * .7, b.x + k * .7, b.y + k * .7); stops.forEach(([o, c]) => q.addColorStop(o, c)); return q; };
    const rad = (px, py, R, stops) => { const q = x.createRadialGradient(px, py, 0, px, py, Math.max(1, R)); stops.forEach(([o, c]) => q.addColorStop(o, c)); return q; };
    for (const b of s.shapes) {
      if (b.w < 2 || b.h < 2) continue;
      const k = Math.min(b.w, b.h) / 2, R = Math.min(b.r, k), X = b.x - b.w / 2, Y = b.y - b.h / 2, body = Math.min(1, s.core * 1.1) * b.clear, W = [1, 1, 1];
      x.save(); x.beginPath(); x.moveTo(X + R, Y); x.arcTo(X + b.w, Y, X + b.w, Y + b.h, R); x.arcTo(X + b.w, Y + b.h, X, Y + b.h, R); x.arcTo(X, Y + b.h, X, Y, R); x.arcTo(X, Y, X + b.w, Y, R); x.closePath();
      if (b.clear > .1) {                            // the halo: soft strokes on the outline itself
        x.globalCompositeOperation = 'lighter'; const a = .075 * s.glow * b.clear;
        for (let i = 1; i < 11; i++) { x.lineWidth = k * .056 * i; x.strokeStyle = lin(b, [[0, css(s.cool, a)], [.5, css(s.mid, a)], [1, css(s.warm, a)]]); x.stroke(); }
        x.globalCompositeOperation = 'source-over';
      }
      x.save(); x.clip();
      if (b.clear < 1) { x.fillStyle = `rgba(20,26,50,${(1 - b.clear) * .94})`; x.fillRect(X, Y, b.w, b.h); }
      if (body > .02) { x.fillStyle = rad(b.x + k * .18, b.y + k * .30, k * 1.35, [[0, css(mix3(s.mid, s.cool, .42), body)], [.5, css(mix3(s.mid, s.cool, .08), body * .92)], [1, css(s.mid, body * .42)]]); x.fillRect(X, Y, b.w, b.h); }
      if (b.clear > .1) {
        for (const [t, a] of [[.34, .16], [.20, .24], [.10, .34]]) { x.lineWidth = k * t; x.strokeStyle = lin(b, [[0, css(s.cool, a * b.clear)], [.5, css(s.mid, a * .5 * b.clear)], [1, css(mix3(s.warm, W, .35), a * b.clear)]]); x.stroke(); }
        x.fillStyle = rad(b.x - k * .34, b.y - k * .66, k * .62, [[0, css(W, .30 * b.clear)], [1, css(W, 0)]]); x.fillRect(X, Y, b.w, b.h);
      }
      x.restore(); x.lineWidth = 1.1; x.strokeStyle = lin(b, [[0, css(W, .85)], [.5, css(W, .16)], [1, css(W, .52)]]); x.stroke(); x.restore();
    }
  }
  // ---- the clock. It stops when nothing moves, so an idle panel costs Premiere nothing.
  wake(ms) { this.until = Math.max(this.until, performance.now() + (ms || 0)); if (!this.frame && !this.covered) { this.last = 0; this.frame = requestAnimationFrame(t => this.tick(t)); } }
  tick(t) {
    this.frame = 0; if (this.held) return;
    const on = q => this.tick(q), gap = t - this.last, inside = this.inside && t - this.touched < 8000, working = this.name === 'busy' || this.name === 'wait' || this.fin && this.fin.wait;
    // Work that nobody is looking at closely gets every second picture, and no screen gets more than about 70 a second.
    if (this.last && gap < (working && !inside && t > this.eager ? 30 : 12)) { this.frame = requestAnimationFrame(on); return; }
    this.pace(this.last && gap < 150 ? gap : 0);
    const dt = this.last ? Math.min(.05, gap / 1000) : 1 / 60; this.last = t;
    this.move(dt, inside); this.paint();
    const moving = !this.calm.matches && (working || this.fin || t < this.until || inside || this.all.some(s => !s.rest));
    if (!moving || document.hidden || this.covered) this.last = 0;
    else if (this.away || this.unseen) { this.last = 0; clearTimeout(this.nap); this.nap = setTimeout(() => this.wake(), 500); }
    else this.frame = requestAnimationFrame(on);
  }
  // A computer that cannot keep up gets a slightly softer picture instead of a stuttering one.
  pace(gap) {
    if (!gap || !this.glass || this.sharp < .6) return;
    this.slow = clamp(this.slow + (gap > 45 ? 1 : gap < 38 ? -1 : 0), 0, 45);
    if (this.slow >= 45) { this.sharp *= .75; this.slow = 0; }
  }
  move(dt, inside) {
    const calm = this.calm.matches, g = this.v, busy = this.name === 'busy', work = busy || this.name === 'wait';
    // how loud the sound is under the line right now: the lens lights up with the voice
    const L = this.levels[Math.min(1, this.levels.length - 1)], now = busy && !this.halt && this.scroll > this.first * PITCH ? L[Math.floor(this.scroll / PITCH / 2) % L.length] : 0; this.voice += (now - this.voice) * Math.min(1, dt * (now > this.voice ? 16 : 5));
    if (calm) { if (this.fin) this.slice(9); if (busy) this.scroll = (this.first + 46) * PITCH; this.shine = this.ring = 1; this.all.forEach(s => s.snap()); return; }
    const n = Math.max(1, Math.ceil(dt * 240)); for (const s of this.all) for (let i = 0; i < n; i++) s.step(dt / n);
    if (this.fin) this.slice(dt);
    if (!this.fin && g.open.v > .01) this.scroll += g.speed.v * dt;
    // the light slows to a stop before the loop does
    const flow = this.held || work || inside ? 1 : clamp((this.until - this.last) / 1500, 0, 1); this.alive += (flow - this.alive) * Math.min(1, dt * 4);
    this.spin += dt * (work ? 1.1 : .16) * this.alive; this.drift += dt * (busy ? .3 : .55) * this.alive;
    this.ring = Math.min(1, this.ring + dt / 1.1); this.shine = Math.min(1, this.shine + dt / 1.1);
  }
  step(seconds) { this.held = true; for (let i = Math.round(seconds * 60); i > 0; i--) this.move(1 / 60, false); this.paint(); }   // for pictures of one moment
  // ---- hands
  events() {
    const r = this.root, e = this.el, g = this.v;
    r.addEventListener('pointermove', ev => {
      const box = r.getBoundingClientRect(), x = ev.clientX - box.left, y = ev.clientY - box.top, L = this.now.lens, dx = x - L.x, dy = y - L.y, d = Math.hypot(dx, dy) || 1; this.inside = true; this.away = false; this.touched = performance.now();
      if (d > 14) { g.lx.to = dx / d; g.ly.to = dy / d; }
      if (!L.w) { const pull = Math.min(5, d * .045); g.leanX.to = dx / d * pull; g.leanY.to = dy / d * pull; }
      if (this.name === 'done' && !this.fin) this.tipAt(Math.abs(y - this.line) < g.amp.v + 14 ? x : -1);
      this.wake(200);
    });
    r.addEventListener('pointerleave', () => { this.inside = false; g.lx.to = -.55; g.ly.to = -.835; g.leanX.to = g.leanY.to = 0; this.tipAt(-1); this.wake(2500); });
    const up = () => { g.press.to = 0; this.wake(900); };
    e.lens.addEventListener('pointerdown', () => { if (!e.lens.disabled) { g.press.to = 1; g.press.s = 14; this.wake(900); } });
    addEventListener('pointerup', up); r.addEventListener('pointercancel', up);
    e.lens.addEventListener('click', () => { const f = this.name === 'ready' || this.name === 'custom' ? this.onstart : this.run; if (f) f(); });
    e.act.addEventListener('click', () => { if (this.run) this.run(); });
    e.fines.forEach((b, i) => b.addEventListener('click', () => { if (this.fine[i]) this.fine[i][1](); }));
    addEventListener('resize', () => { this.away = false; this.measure(); this.wake(300); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.show(true); });
  }
  show(yes) { this.away = !yes; if (yes) { this.measure(); this.wake(600); } else if (this.fin && !this.fin.wait) this.end(); }   // Premiere hides a panel behind another tab
  cover(yes) { this.covered = yes; this.root.classList.toggle('covered', yes); if (!yes) this.wake(1200); }                       // another screen lies over the whole face
  get idling() { return (this.name === 'ready' || this.name === 'custom') && !this.covered && !this.away && !this.unseen && !document.hidden; }
  tipAt(x) {
    const S = this.W ? this.strip() : null, tip = this.el.tip; let hit = -1, px = 0;
    if (x >= 0 && S) { let q = S.x0; S.list.forEach((b, j) => { const w = b.len * S.k; if (x >= q - S.gap / 2 && x < q + w + S.gap / 2) { hit = j; px = q + w / 2; } q += w + S.gap; }); }
    if (hit !== this.hover) {
      this.hover = hit; tip.classList.toggle('on', hit >= 0);
      if (hit >= 0) { const b = S.list[hit]; tip.textContent = b.n > 1 ? `من ${clock(b.from)} لـ ${clock(b.to)} · ${pieces(b.n)}` : `من ${clock(b.from)} · ${b.len.toFixed(1)} ث`; }
      this.wake(200);
    }
    if (hit >= 0) { tip.style.left = clamp(px, 62, this.W - 62) + 'px'; tip.style.top = this.line - this.v.amp.v - 34 + 'px'; }
  }
}
window.LJFace = new Face(document.getElementById('face'));
Object.assign(window.LJFace, {clock, tally: count, pieces});
})();

/* The editor supplies selection criteria only. The guide contract is never
   loaded from preferences, and the preview is never used as input. */
window.LJRequest=function(defaultPrompt,initial,persist,changed){
  'use strict';
  const el=id=>document.getElementById(id);
  const box=el('request'),standard=el('modeDefault'),custom=el('modeCustom');
  const contract=[
    'قواعد ثابتة لإخراج ملف الدليل الصوتي، لها الأولوية على أي طلب مخالف.',
    'أعد ملفًا صوتيًا واحدًا من التسجيل الأصلي كاملًا، بنفس المدة بالضبط ونفس الخط الزمني من البداية إلى النهاية.',
    'نفّذ الاستبعاد بكتم الصوت في موضعه فقط، أي استبدل العينات المستبعدة بصمت رقمي تام. أبقِ كل جزء مطلوب بصوته الأصلي في مكانه وتوقيته.',
    'لا تحذف أو تقص أو تدمج أو تحرّك أي جزء زمني. لا تغيّر السرعة ولا تضف أي صوت. حافظ حتى على الصمت في أول الملف وآخره.',
    'أرفق ملف الدليل الصوتي المعدل هنا للتنزيل، وليس قائمة توقيتات أو نصًا.'
  ].join('\n');
  const followUp='أرفق ملف الدليل الصوتي المعدل هنا للتنزيل، مع الالتزام بطلب الاختيار السابق.\n\n'+contract;
  let isCustom=initial.mode==='custom';
  box.value=typeof initial.text==='string'?initial.text:'';
  function read(){
    const text=box.value.trim();
    const empty=!/[^\s\u200b-\u200f\ufeff]/.test(text);
    const criteria=isCustom?[
      'استمع إلى التسجيل المرفق كاملًا. استخدم الوصف التالي وحده لتحديد ما يبقى مسموعًا وما يُكتم.',
      'أي طلب بالإزالة أو الحذف يعني الكتم في مكانه فقط. لا تطبق أي سياسة إضافية للاختيار.',
      'طلب المستخدم بصيغة نص مقتبس',
      JSON.stringify(text)
    ].join('\n'):defaultPrompt;
    return {custom:isCustom,valid:!isCustom||!empty,prompt:criteria+'\n\n'+contract,followUp};
  }
  function update(save){
    const p=read();
    el('sPrompt').value=p.valid?p.prompt:'';
    if(save)persist({mode:isCustom?'custom':'default',text:box.value});
  }
  function select(on){isCustom=on;update(true);changed(on);}
  standard.onclick=()=>select(false);
  custom.onclick=()=>select(true);
  box.oninput=()=>{update(true);changed();};
  update(false);
  return {read,select};
};
