// Runs inside the Gemini tab. Only acts when background.js asks, and only for a job started from Premiere.
// If Google changes the page, the selectors to update are all in SEL.
(function () {
  if (window.__ljSmartCut) return;
  window.__ljSmartCut = true;

  const SEL = {
    editor: '.ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"]',
    modeToggle: 'chat-spark-toggle button, chat-spark-toggle [role="tab"],[role="tablist"] [role="tab"],button[aria-pressed],button[data-test-id*="task"]',
    modelButton: '[data-test-id="bard-mode-menu-button"],button[data-test-id="model-picker-button"]',
    modelItem: '[data-test-id^="bard-mode-option-"],[data-test-id^="model-option-"],[role="menuitemradio"],[role="listbox"] [role="option"],[role="menu"] [role="menuitem"]',
    chip: 'uploader-file-preview, .attachment-preview-wrapper gem-attachment, input-area-v2 gem-attachment',
    chipBusy: '[role="progressbar"], mat-spinner, mat-progress-spinner, mat-progress-bar, [aria-label="Loading attachment"]',
    chipBad: 'file-preview-error, [fonticonname="error"], [data-mat-icon-name="error"]',
    sendBusy: '.send-button.processing-files',
    send: '[data-test-id="send-button-container"] button, .send-button button, button.send-button',
    stop: '.send-button.stop, [data-test-id="send-button-container"] button[aria-label*="Stop" i], [data-test-id="send-button-container"] button[aria-label*="إيقاف"]',
    question: 'user-query',
    answer: 'model-response',
    // Task mode shows these for as long as the agent is at work.
    working: '[data-test-id="remy-processing-state-agent-working"], remy-agent-working-animation, async-processing-chip, [aria-busy="true"], mat-progress-bar',
    steps: '.thinking-header, [data-test-id="remy-processing-state-text"], .step-text',
    asking: 'spark-waiting-for-user-banner, remy-confirmation-card, remy-confirmation-card-v2, remy-webview-authorization-card',
    failed: 'response-failure-notice',
    // Everything Gemini uses to hand over a file.
    card: 'generated-file, remy-output-artifact-card, artifact-card, file-card, files-list, download-action, audio-player, video-player, ' +
      'generated-file-card, file-attachment, generated-media, [data-test-id="generated-file"], [data-test-id="file-card"]',
    outside: 'user-query, user-query-file-preview, uploader-file-preview, uploader-file-preview-container, input-area-v2, pre, code, nav, side-navigation-v2, bard-sidenav, conversations-list, [hidden]',
    signIn: 'a[href*="accounts.google.com/ServiceLogin"], a[href*="accounts.google.com/v3/signin"]'
  };
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pulse = () => document.dispatchEvent(new CustomEvent('ljstudio-pulse'));
  async function until(fn, ms) {
    const t = Date.now();
    for (;;) { const v = fn(); if (v) return v; if (Date.now() - t > ms) return null; await sleep(150); pulse(); }
  }
  const squash = s => String(s).replace(/[\s\u200b-\u200f\ufeff]+/g, '');
  const last = a => a[a.length - 1];
  const visible = el => !!el && !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden]');
  const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

  // ---------------------------------------------------------------- choosing Task mode and the model
  const norm = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0640\u200b-\u200f]/g, '').trim().replace(/\s+/g, ' ');
  const labels = b => [b.innerText.split('\n')[0], b.getAttribute('aria-label'), b.title].map(norm).filter(Boolean);
  const enabled = b => b && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden' && getComputedStyle(b).pointerEvents !== 'none' && !b.closest(':disabled,[aria-disabled="true"],[hidden],[inert],[data-disabled="true"]') && !b.querySelector('[data-mat-icon-name="lock"],[data-icon="lock"],[aria-label="Locked" i]') && !/upgrade|subscribe|\blocked\b|limit reached|unavailable|quota exhausted|ترقية|اشتراك|غير متاح|مقفل|استنفدت|بلغت الحد/i.test(b.innerText + ' ' + b.getAttribute('aria-label'));
  const active = b => !!b && (['aria-pressed', 'aria-selected', 'aria-checked'].some(k => b.getAttribute(k) === 'true') || b.getAttribute('data-state') === 'active' || b.classList.contains('active') || b.classList.contains('selected'));
  function taskButton() {
    return $$(SEL.modeToggle).find(b => enabled(b) && labels(b).some(t => /^(?:tasks?|(?:ال)?مه(?:مة|ام))(?:\s+(?:mode|beta|تجريبي))?$/.test(t)));
  }
  const picker = () => $$(SEL.modelButton).find(enabled);
  function family(text) {
    const s = norm(text);
    if (/\bneon\b|نيون/.test(s)) return 'Neon';
    if (/\bhelium\b|هيليوم/.test(s)) return /\bpro\b|برو/.test(s) ? 'Helium Pro' : 'Helium';
    return '';
  }
  const matches = (b, name, exact) => !!b && labels(b).some(t => t === norm(name) || (!exact && family(t) === name));
  function plan() {
    // Only the visible product badge, never email addresses or billing pages.
    const badges = $$('[data-test-id*="plan-badge"],[data-test-id*="subscription-badge"],[data-test-id="account-tier"],header [class*="tier-badge"],[data-plan-tier]');
    for (const b of badges) {
      if (!b.getClientRects().length || getComputedStyle(b).visibility === 'hidden') continue;
      const value = norm(b.getAttribute('data-plan-tier') || b.innerText);
      if (/^(?:(?:google ai|gemini) )?(?:pro|ultra|برو|ألترا)$/.test(value)) return 'paid';
      if (/^(?:(?:google ai|gemini) )?(?:free|plus|مجاني|مجانا|بلس)$/.test(value)) return 'standard';
    }
    return 'unknown';
  }
  const mainChips = () => {
    const all = $$(SEL.chip).filter(c => !c.closest('user-query'));
    return all.filter(c => !all.some(o => o !== c && o.contains(c)));
  };
  function clean(prompt) {
    const ed = $(SEL.editor);
    // Only our own unsent text is ever cleared. Somebody else's draft stays.
    if (ed && prompt && squash(ed.innerText) === squash(prompt)) {
      ed.focus();
      document.execCommand('selectAll'); document.execCommand('delete');
    }
    if (!ed || squash(ed.innerText) || mainChips().length || $(SEL.question) || $(SEL.answer)) throw new Error('A fresh, empty task is required.');
  }
  async function choose(pref) {
    const btn = picker(), exact = pref.startsWith('exact:'), requested = exact ? pref.slice(6) : pref;
    if (pref === 'current') return;
    const tier = plan();
    // Some layouts have no plan badge. The enabled Task menu is authoritative.
    const order = tier === 'standard' ? ['Helium', 'Helium Pro', 'Neon'] : ['Neon', 'Helium Pro', 'Helium'];
    const names = exact ? [requested] : Array.from(new Set((pref === 'auto' ? [] : [pref]).concat(order)));
    if (!btn) { if (exact) throw new Error('Task model menu unavailable.'); return; }
    if (matches(btn, names[0], exact)) return;
    const before = new Set($$(SEL.modelItem).filter(b => b.getClientRects().length));
    btn.click();
    const list = () => $$(SEL.modelItem).filter(b => !before.has(b) || b.matches('[data-test-id^="bard-mode-option-"],[data-test-id^="model-option-"],[role="menuitemradio"]'));
    await until(() => list().some(b => b.getClientRects().length), 6000);
    const items = list().filter(enabled);
    const dismiss = () => { if (btn.getAttribute('aria-expanded') === 'true') btn.click(); else document.body.click(); };
    for (const name of names) {
      if (matches(picker(), name, exact)) { dismiss(); return; }
      const b = items.find(x => matches(x, name, exact));
      if (!b) continue;
      b.click();
      if (await until(() => matches(picker(), name, exact), 6000)) return;
      if (exact || $('[role="dialog"]')) throw new Error('Task model switch failed.');
      break;
    }
    dismiss();
    if (exact) throw new Error('Selected model is unavailable.');
    // A renamed or future default is valid. Do not guess at unrelated menu commands.
    if (!picker() || $('[role="dialog"]')) throw new Error('No available Task model.');
  }

  // ---------------------------------------------------------------- finding the finished file
  const AUDIO = /\.(?:mp3|wav|m4a|aac|flac|ogg|opus)(?=$|[^a-z0-9]|download)/i;
  const OTHER = /\.(?:txt|json|csv|tsv|md|py|js|ts|html?|xml|srt|vtt|pdf|docx?|xlsx?|pptx?|png|jpe?g|gif|webp|svg|zip|rar)(?=$|[^a-z0-9]|download)/i;
  const KIND = /(?:^|[^a-z])(?:mp3|wav|wave|m4a|aac|flac|ogg|audio)(?=$|[^a-z])|صوت/i;
  const DOWN = /download|تنزيل|تحميل/i, OPEN = /\bopen\b|\bview\b|فتح|عرض/i;
  const attrs = el => ['download', 'aria-label', 'title', 'data-file-name', 'alt'].map(k => el.getAttribute(k) || '').join(' ');
  function words(card) {
    return [attrs(card), card.innerText || ''].concat($$('[title],[aria-label],[download],[alt],[data-file-name]', card).map(attrs)).join(' \n ');
  }
  const web = u => /^(?:blob:)?https:\/\//i.test(u || '');
  // Gemini also uses side-navigation-v2 as the frame around the whole page. A frame that holds the conversation excludes nothing.
  // Three signs of the conversation, so that one new name at Google does not hide every reply again.
  const outside = el => { const o = el.closest(SEL.outside); return !!o && !$([SEL.answer, SEL.question, 'input-area-v2'].join(','), o); };
  // Gemini's own sound player carries no file name, only these.
  const player = el => el.matches('.audio-video-player') || !!$('.audio-video-player', el) || $$('button', el).some(b => /(?:play|download) (?:audio|track)/i.test(attrs(b)));
  let input = '';  // the name of the sound we sent, so it is never taken for the answer

  function describe(node, where) {
    const text = words(node), type = $$('.file-type-lr,.artifact-subtitle', node).map(e => e.innerText).join(' ');
    const icon = $$('img', node).map(i => i.getAttribute('src') || '').join(' ');
    const media = node.matches('audio,video') ? node : $('audio,video', node);
    const links = (node.matches('a[href]') ? [node] : []).concat($$('a[href]', node)).filter(a => web(a.href));
    const href = links.map(a => a.pathname).join(' ');
    let kind = 'maybe';
    if (AUDIO.test(text) || AUDIO.test(href) || player(node) || KIND.test(type) || /type\/audio|audio[_-]/i.test(icon) || media?.matches('audio') || node.matches('audio-player') || $('audio', node)) kind = 'audio';
    else if (OTHER.test(text) || OTHER.test(href)) return null;
    const isDown = b => b.hasAttribute('download') || DOWN.test(attrs(b) + ' ' + (b.innerText || '') + ' ' + (b.getAttribute('data-test-id') || '') + ' ' + b.className) ||
      !!$('[data-mat-icon-name="download"],[fonticon="download"],[fonticonname="download"]', b) || !!b.closest('.download-button,.download-icon-button,download-action,[data-test-id*="download" i]');
    const usable = b => !b.disabled && b.getAttribute('aria-disabled') !== 'true';
    const controls = (node.matches('button,a') ? [node] : []).concat($$('button,[role="button"],a', node)).filter(usable);
    const click = controls.find(isDown) || controls.find(b => OPEN.test(attrs(b) + ' ' + (b.innerText || '')) || !!b.closest('.open-button,.remy-output-artifact-card')) ||
      (node.matches('generated-file,artifact-card,file-card,[data-test-id="generated-file"],[data-test-id="file-card"]') ? $('.chip-lr,.clickable', node) || node : null);
    const src = media ? media.currentSrc || media.src || $('source', media)?.src || '' : '';
    const link = (links.find(isDown) || links[0])?.href || '';
    if (!web(src) && !link && !click) return null;
    const name = squash(text).toLowerCase(), sent = input && name.includes(squash(input).toLowerCase());
    if (sent && where !== 'reply') return null;
    return { kind, src: web(src) ? src : '', link, click, rank: (kind === 'audio' ? 4 : 0) + (where === 'reply' ? 2 : 0) + (sent ? -3 : 0), tag: node.tagName.toLowerCase(), name: player(node) ? 'player' : hash(squash(text).replace(/[\d:]+/g, '')) };  // the words on a player change while it loads
  }
  function files() {
    const found = [], seen = {};
    const replies = $$(SEL.answer);
    const add = (node, where, turn) => {
      if (outside(node)) return;
      const f = describe(node, where);
      if (!f) return;
      const base = [turn, f.tag, f.name].join(':');  // a player's clock is not part of the name
      seen[base] = (seen[base] || 0) + 1;
      found.push(Object.assign(f, { turn, key: base + ':' + seen[base] }));
    };
    replies.forEach((a, turn) => {
      const cards = $$(SEL.card, a).filter(c => !c.parentElement.closest(SEL.card));
      for (const c of cards) {
        const rows = c.matches('files-list') ? $$('a[href]', c) : [];
        if (rows.length) rows.forEach(r => add(r, 'reply', turn)); else add(c, 'reply', turn);
      }
      for (const n of $$('audio,video,a[download],a[href]', a)) {
        if (n.closest(SEL.card)) continue;
        if (n.matches('a:not([download])') && !AUDIO.test(words(n) + ' ' + n.pathname)) continue;
        add(n, 'reply', turn);
      }
    });
    // Some Task layouts put the finished file beside the conversation instead of inside the reply.
    if ($(SEL.question)) for (const c of $$(SEL.card)) {
      if (!c.closest(SEL.answer) && !c.parentElement?.closest(SEL.card)) add(c, 'beside', replies.length);
    }
    // The newest reply first, sound files before unknown ones.
    return found.map((f, i) => Object.assign(f, { at: i })).sort((a, b) => b.rank - a.rank || b.turn - a.turn || b.at - a.at);
  }
  // The second look, for the day Google rearranges the page. It knows no element of Gemini's except the question and the side
  // list: anything that plays, or offers a download, after the last question. A wrong guess does no harm, because the panel
  // compares every file with the recording before it cuts.
  function roots(root) {
    const all = [root];
    for (const e of root.querySelectorAll('*')) {
      let inner = e.shadowRoot;
      if (!inner && e.tagName.includes('-')) try { inner = chrome.dom.openOrClosedShadowRoot(e); } catch (x) {}
      if (inner) all.push(...roots(inner));
    }
    return all;
  }
  function loose() {
    const q = last($$(SEL.question)), found = [];
    for (const root of roots(document)) for (const e of $$('audio,video,button,[role="button"],a[href]', root)) {
      let host = e;
      while (host.getRootNode() instanceof ShadowRoot) host = host.getRootNode().host;
      if (outside(host) || host.closest('header,[role="menu"],[role="dialog"],bard-sidenav,conversations-list,input-area-v2') || (q && !(q.compareDocumentPosition(host) & 4))) continue;
      const media = e.matches('audio,video'), src = media ? e.currentSrc || e.src || $('source', e)?.src || '' : '';
      if (media ? !web(src) : !DOWN.test(attrs(e) + ' ' + (e.innerText || '') + ' ' + e.className) || !visible(e) || e.disabled) continue;
      let near = attrs(e), up = e;  // the words around it: a list or a document is not the sound
      for (let i = 0; i < 4 && (up = up.parentElement) && (up.innerText || '').length < 300; i++) near = words(up);
      if (!media && OTHER.test(near) && !AUDIO.test(near) || /\bcode\b|كود/i.test(attrs(e))) continue;
      found.push({ kind: 'maybe', src: web(src) ? src : '', link: !media && e.matches('a') && web(e.href) ? e.href : '', click: media ? null : e, media });
    }
    return found.map((f, i) => Object.assign(f, { key: ['loose', $$(SEL.question).length, f.media ? 'media' : 'button', i].join(':') })).reverse().sort((a, b) => b.media - a.media);
  }
  const look = bad => { const known = files().filter(f => !bad.has(f.key)); return known.length ? known : loose().filter(f => !bad.has(f.key)); };

  // ---------------------------------------------------------------- reading the file
  async function audioType(file) {
    const u = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const sig = String.fromCharCode(...u);
    if (sig.startsWith('RIFF') && sig.slice(8, 12) === 'WAVE') return 'audio/wav';
    if (sig.startsWith('OggS')) return 'audio/ogg';
    if (sig.startsWith('fLaC')) return 'audio/flac';
    if (sig.slice(4, 8) === 'ftyp') return 'audio/mp4';
    if (sig.startsWith('ID3') || (u[0] === 255 && (u[1] & 224) === 224)) return 'audio/mpeg';
    throw new Error('Unsupported audio preview.');
  }
  const LIMIT = 512 * 1024 * 1024;
  let stash = null;
  async function pull(src) {
    if (!/^(?:blob:https:\/\/gemini\.google\.com\/|https:\/\/(?:[\w-]+\.)*(?:google\.com|googleusercontent\.com)\/)/i.test(src)) throw new Error('Audio preview changed.');
    const r = await fetch(src, { credentials: src.startsWith('blob:') ? 'same-origin' : 'include', signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error('Audio preview unavailable.');
    const file = await r.blob();
    if (file.size > LIMIT || file.size <= 4000) throw new Error('Unsupported audio preview.');
    return { src, file, mime: await audioType(file) };
  }

  const H = {
    probe: () => ({ editor: !!$(SEL.editor), toggle: !!taskButton(), signIn: $$(SEL.signIn).some(enabled), dialog: $$('mat-dialog-container,[role="dialog"][aria-modal="true"]').some(visible), url: location.href }),

    prepare: async m => {
      clean(m.prompt);
      const b = taskButton();
      if (!b) throw new Error('Task unavailable on this account.');
      if (!active(b)) b.click();
      if (!await until(() => active(taskButton()), 10000)) throw new Error('Task mode could not be verified.');
      await sleep(800);
      await choose(m.model || 'auto');
      clean(m.prompt);
      return { model: picker()?.innerText || 'current' };
    },

    chunk: m => {
      if (m.i === 0) window.__ljParts = [];
      const bin = atob(m.b64), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      window.__ljParts[m.i] = u;
      return { got: m.i };
    },

    // One way per page. Whether it worked is read afterwards from the page, so a slow page never gets the file twice.
    attach: m => {
      clean(m.prompt);
      if (!active(taskButton())) throw new Error('Task mode unavailable.');
      const f = new File(window.__ljParts || [], m.name, { type: 'audio/mpeg' });
      window.__ljParts = null;
      if (f.size !== m.size) throw new Error('The sound did not reach the Gemini tab completely.');
      const dt = new DataTransfer();
      dt.items.add(f);
      const ed = $(SEL.editor);
      if (m.way === 'input') {
        const box = $$('input[type="file"]').find(i => !i.webkitdirectory && !i.disabled && !/^image\/\*$/.test(i.accept));
        if (box) {
          box.files = dt.files;
          box.dispatchEvent(new Event('change', { bubbles: true }));
          return { way: 'input' };
        }
      }
      if (m.way === 'drop') {
        const zone = ed.closest('[file-drop-zone],.xap-uploader-dropzone,input-area-v2') || ed;
        for (const type of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, composed: true }));
        return { way: 'drop' };
      }
      ed.focus();
      const open = ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      return { way: 'paste', taken: !open };
    },

    upload: () => {
      const chips = mainChips();
      return {
        chips: chips.length,
        busy: chips.some(c => c.matches(SEL.chipBusy) || !!$(SEL.chipBusy, c)) || !!$(SEL.sendBusy),
        bad: chips.some(c => !!$(SEL.chipBad, c))
      };
    },

    // Everything that can go wrong here goes wrong before the click, so an error always means that nothing was sent.
    send: async m => {
      if (!m.followUp && mainChips().length !== 1) throw new Error('The sound file is no longer attached in Gemini.');
      const ed = $(SEL.editor);
      if (!ed) throw new Error('The Gemini text box was not found.');
      ed.focus();
      const mineAlready = squash(ed.innerText) === squash(m.prompt);
      if ((squash(ed.innerText) && !mineAlready) || (m.followUp && mainChips().length)) throw new Error('Existing draft left untouched.');
      if (!mineAlready) {
        const dt = new DataTransfer();
        dt.setData('text/plain', m.prompt);
        ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        await until(() => squash(ed.innerText), 2500);
        if (!squash(ed.innerText)) { document.execCommand('insertText', false, m.prompt); await sleep(500); }
      }
      await sleep(300);
      if (squash(ed.innerText) !== squash(m.prompt)) throw new Error('The prompt was not written correctly in Gemini.');
      if (!m.followUp) {
        if (!active(taskButton())) throw new Error('Gemini left Task mode.');
        const s = H.upload();
        if (s.chips !== 1 || s.busy) throw new Error('The sound file is not ready in Gemini.');
      }
      const b = await until(() => { const x = $(SEL.send); return x && x.getAttribute('aria-disabled') !== 'true' && !x.disabled && x; }, 15000);
      if (!b) throw new Error('The Gemini send button is not available.');
      b.click();
      return {};
    },

    sent: m => {
      const ed = $(SEL.editor);
      return { sent: $$(SEL.question).length > 0 || $$(SEL.answer).length > 0, draft: !!ed && !!m.prompt && squash(ed.innerText) === squash(m.prompt), chips: mainChips().length, url: location.href };
    },

    result: m => {
      input = m.name || input;
      const all = $$(SEL.answer), a = last(all), bad = new Set(m.bad || []);
      const out = { turns: all.length, asked: $$(SEL.question).length, url: location.href, state: 'running', step: '', files: [] };
      out.files = look(bad).slice(0, 6).map(f => ({ key: f.key, kind: f.kind, src: f.src, link: f.link, click: !!f.click }));
      const scope = a || document;
      const steps = $$(SEL.steps, scope).filter(e => (e.innerText || '').trim());
      out.step = (last(steps)?.innerText || '').trim().slice(0, 120);
      const text = a ? a.innerText || '' : '';
      out.sig = all.length + ':' + hash(text);
      out.calm = all.length + ':' + hash(text.replace(/\d+/g, '#'));
      out.working = $$(SEL.stop).some(visible) || $$(SEL.working, scope).some(e => visible(e) && !outside(e));
      const waits = $$(SEL.asking, scope).filter(e => visible(e) && (e.innerText || '').trim());
      const turnDone = all.length > (m.after || 0);
      if (out.files.some(f => f.kind === 'audio')) out.state = out.working ? 'finishing' : 'done';
      else if (waits.length && turnDone) out.state = 'asking';
      else if (!out.working && a && $$(SEL.failed, a).some(visible)) out.state = 'failed';
      else if (!out.working && (turnDone || (!all.length && out.files.length))) out.state = out.files.length ? 'maybe' : 'nofile';
      return out;
    },

    // Presses the file's own button and catches the address Gemini would have opened.
    collect: async m => {
      const f = (String(m.key).startsWith('loose:') ? loose() : files()).find(x => x.key === m.key);
      if (!f || !f.click) throw new Error('Guide download unavailable.');
      let url = '', kept = null;
      let heard;
      const got = new Promise(done => {
        heard = e => {
          if (url) return;
          url = String(e.detail || '');
          if (url.startsWith('blob:')) kept = pull(url).catch(() => null);  // read it before the page lets go of it
          done();
        };
      });
      document.addEventListener('ljstudio-url', heard);
      document.dispatchEvent(new CustomEvent('ljstudio-arm', { detail: 14000 }));
      const before = new Set($$('[role="menu"] [role="menuitem"], embedded-doc button, embedded-doc a'));
      f.click.click();
      await Promise.race([got, until(() => $$('[role="menu"] [role="menuitem"], embedded-doc button, embedded-doc a').some(b => !before.has(b) && visible(b)), 4000)]);
      if (!url) {  // a menu or a preview opened instead of the file
        const next = $$('[role="menu"] [role="menuitem"], embedded-doc button, embedded-doc a').filter(b => !before.has(b) && visible(b));
        const label = b => attrs(b) + ' ' + (b.innerText || '');
        const pick = next.find(b => DOWN.test(label(b)) && KIND.test(label(b))) || next.find(b => DOWN.test(label(b))) || next.find(b => /audio|original|new (?:tab|window)|pop ?out|صوت|نافذة|تبويب/i.test(label(b)));
        if (pick) pick.click();
        await Promise.race([got, sleep(6000)]);
      }
      document.removeEventListener('ljstudio-url', heard);
      if (url) document.dispatchEvent(new CustomEvent('ljstudio-arm', { detail: 0 }));
      if (kept) stash = await kept;
      return { url };
    },

    readAudio: async m => {
      if (!stash || stash.src !== m.src) stash = await pull(m.src);
      const { file, mime } = stash;
      const u = new Uint8Array(await file.slice(m.offset, m.offset + 1024 * 1024).arrayBuffer());
      let raw = '';
      for (let i = 0; i < u.length; i += 32768) raw += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
      return { size: file.size, mime, data: btoa(raw) };
    },

    // The shape of the page for the local log when no file is recognised. No text, names or addresses.
    shape: () => {
      const count = {};
      for (const e of $$('*')) { const t = e.tagName.toLowerCase(); if (t.includes('-')) count[t] = (count[t] || 0) + 1; }
      const a = last($$(SEL.answer));
      const look = e => ({ tag: e.tagName.toLowerCase(), cls: String(e.className?.baseVal ?? e.className ?? '').slice(0, 90), id: e.getAttribute('data-test-id') || '', href: e.hasAttribute('href'), audio: AUDIO.test(words(e)) });
      const cards = $$(SEL.card + ',audio,video').slice(0, 12).map(e => ({ tag: e.tagName.toLowerCase(), reply: !!e.closest(SEL.answer), left: outside(e), src: !!(e.currentSrc || e.src) }));
      return { cards, elements: count, reply: a ? $$('a,button,audio,video,[data-test-id]', a).slice(-40).map(look) : [], ours: sessionStorage.getItem('ljstudio.task') === '1' };
    }
  };

  chrome.runtime.onMessage.addListener(function (m, sender, reply) {
    if (!m || !Object.prototype.hasOwnProperty.call(H, m.lj)) return;
    pulse();
    Promise.resolve().then(() => H[m.lj](m))
      .then(r => { pulse(); reply({ ok: true, r }); }, e => reply({ ok: false, error: e.message || String(e) }));
    return true;
  });
})();
