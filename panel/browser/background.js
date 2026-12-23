// LJ Smart Cut - Gemini link. One job at a time: panel (127.0.0.1) -> Gemini tab -> panel.
// The job lives in storage.local, so it survives this worker being put to sleep, a reload, or the browser restarting.
// Rule: a problem is never the end by itself. Before the prompt is sent, the page is started again. After it is sent,
// the task runs at Google, so the conversation is opened again and followed for as long as it takes.
const GEMINI = 'https://gemini.google.com/app', MARK = '#ljstudio';  // the mark tells page.js that this tab is ours
const LOGIN = 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent(GEMINI);
const MIN = 60e3, TICK = 3000, CHUNK = 3 * 1024 * 1024, LIMIT = 512 * 1024 * 1024;
const VERSION = chrome.runtime.getManifest().version;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const path = u => String(u || '').split(/[?#]/)[0];
const validTab = u => /^https:\/\/gemini\.google\.com\/(?:u\/\d+\/)?(?:app|tasks?)(?:[/?#]|$)/i.test(u || '');
const chatId = u => (/\/(?:app|tasks?)\/([\w-]{6,})/i.exec(path(u)) || [])[1] || '';
const isChat = u => validTab(u) && /\/(?:app|tasks?)\/[\w-]{6,}/i.test(u);
const mediaURL = u => /^https:\/\/(?:gemini\.google\.com|(?:[\w-]+\.)*usercontent\.google\.com)\//i.test(u || '');
let running = false;

const load = async () => (await chrome.storage.local.get('job')).job || null;
// only the job that is still the current one may write or clear: a new click in Premiere replaces the old job at once
const mine = async job => { const cur = await load(); return !!cur && cur.token === job.token; };
const save = async job => { if (await mine(job)) await chrome.storage.local.set({ job }); };
const isOwn = async () => !!(await chrome.storage.local.get('own')).own;
const tabOf = job => chrome.tabs.get(job.tabId).catch(() => null);

class Fatal extends Error { constructor(m, code) { super(m); this.code = code || 'failed'; } }  // this attempt is over
class Again extends Error {}  // nothing was sent yet: begin again on a clean page

const clear = async job => {
  if (!await mine(job)) return;
  await chrome.storage.local.remove('job');
  await chrome.alarms.clear('lj');
  if (await isOwn()) return quit();
  if (job.retain || !job.backgroundTab) return;
  const tab = await tabOf(job);
  if (!tab || tab.active) return;
  if (validTab(tab.url) && (!job.chat || chatId(job.chat) === chatId(tab.url))) await chrome.tabs.remove(job.tabId).catch(() => {});
};
// The Studio browser has nothing else to do once the job is over. Closing its windows closes it and keeps the sign-in.
async function quit() {
  await sleep(1500);
  if (await load()) return;
  for (const x of await chrome.windows.getAll().catch(() => [])) await chrome.windows.remove(x.id).catch(() => {});
}

// ---------------------------------------------------------------- starting
// The Windows host only supplies a validated local job reference. Open the
// browser's own task tab inactive, even for the first cut of the session.
let studioPort = null;
async function openBackgroundTask(ref) {
  if (typeof ref !== 'string' || !/^478(?:5[1-9]|60):[a-f0-9]{32}$/.test(ref)) return;
  const [port, token] = ref.split(':');
  const base = 'http://127.0.0.1:' + port + '/ljstudio';
  const now = await load();
  if (now && now.token === token) { tell(now, now.stage, 'Working'); return loop(); }  // the panel only asks if we are still here
  const response = await fetch(base + '/ready/' + token, { redirect: 'error', cache: 'no-store' });
  if (!response.ok) return;
  const ready = await response.json();
  if (!ready.background) return;
  if (await renew(ready.version)) return;
  const windows = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter(w => !w.incognito);
  const target = windows.find(w => w.focused) || windows[0];
  // A blank background tab first avoids activating any existing tab or window.
  const tab = target ? await chrome.tabs.create({ windowId: target.id, active: false, url: 'about:blank' })
    : (await chrome.windows.create({ url: 'about:blank', focused: false, state: 'minimized' })).tabs[0];
  await chrome.tabs.update(tab.id, { url: base + '/go?t=' + token });
}
// The panel was updated and this copy is older: load the new files once, the panel then calls again.
async function renew(version) {
  if (!version || version === VERSION || await load()) return false;
  const last = (await chrome.storage.local.get('renewed')).renewed;
  if (last === version) return false;
  await chrome.storage.local.set({ renewed: version });
  chrome.runtime.reload();
  return true;
}
let retryTimer = 0;
async function connectStudio(attempt = 0) {
  if (typeof attempt !== 'number') attempt = 0;
  clearTimeout(retryTimer);
  function reconnect() {
    if (attempt < 4) retryTimer = setTimeout(() => connectStudio(attempt + 1), [900, 2100, 4100, 8200][attempt]);
  }
  if (await isOwn()) return;  // the Studio browser gets its jobs directly
  if (studioPort || !navigator.userAgent.includes('Windows') || navigator.userAgent.includes('HeadlessChrome')) return;
  try {
    const port = chrome.runtime.connectNative('com.ljsmartcut.studio.link');
    studioPort = port;
    port.onDisconnect.addListener(() => { void chrome.runtime.lastError; if (studioPort === port) { studioPort = null; reconnect(); } });
    port.onMessage.addListener(ref => openBackgroundTask(ref).catch(() => {}));
    port.postMessage(navigator.userAgent.includes('Edg/') ? 'edge' : 'chrome');
  } catch (e) { studioPort = null; reconnect(); }
}
chrome.windows.onCreated.addListener(connectStudio);
chrome.runtime.onStartup.addListener(connectStudio);
// A new Studio profile is told apart by its first job. Until then, wait a moment before taking the link of the normal browser.
setTimeout(connectStudio, 4000);

chrome.runtime.onInstalled.addListener(() => chrome.storage.local.set({ studioVersion: VERSION }));
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m.t !== 'start' || !sender.tab || !/^http:\/\/127\.0\.0\.1:\d+\/ljstudio\/go/.test(sender.url || '')) return;
  const u = new URL(sender.url);
  if (sender.frameId !== 0 || u.pathname !== '/ljstudio/go' || +u.port < 47851 || +u.port > 47860 || m.base !== u.origin + '/ljstudio' || !/^[a-f0-9]{32}$/.test(m.token) || u.searchParams.get('t') !== m.token) return;
  reply({ ok: true });
  (async () => {
    const ready = await fetch(m.base + '/ready/' + m.token, { redirect: 'error', cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
    if (ready.own) {
      await chrome.storage.local.set({ own: true });
      if (studioPort) { try { studioPort.disconnect(); } catch (e) {} studioPort = null; }
    }
    const old = await load();
    if (old && old.token === m.token) {  // called again for a job that is already on its way
      const tab = await tabOf(old);
      if (!tab) { old.tabId = sender.tab.id; await save(old); if (old.opened) await revive(old, sender.tab); }
      else if (tab.id !== sender.tab.id) await chrome.tabs.remove(sender.tab.id).catch(() => {});
      return loop();
    }
    if (old) {
      const prev = await tell(old, 'wait', 'Existing task');
      if (prev.ok) { await tell(m, 'error', 'Another Studio task is active.', { code: 'busy' }); return; }
      await chrome.storage.local.remove('job');
      if (!ready.own && old.backgroundTab && !old.retain) await chrome.tabs.remove(old.tabId).catch(() => {});
    }
    await chrome.storage.local.set({ job: { base: m.base, token: m.token, tabId: sender.tab.id, stage: ready.login ? 'login' : 'open', started: Date.now(), since: Date.now() } });
    await chrome.alarms.create('lj', { periodInMinutes: 0.5 });
    loop();
  })();
});
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'lj') loop(); });
chrome.runtime.onStartup.addListener(loop);

// ---------------------------------------------------------------- panel
async function tell(job, stage, text, extra) {
  try {
    const r = await fetch(`${job.base}/status/${job.token}`, {
      method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stage, text, v: VERSION, ...extra })
    });
    if (r.status === 403 || r.status === 410) return { cancel: true };
    return await r.json();
  } catch (e) { return { offline: true }; }  // Premiere is closed or the panel is reloading: keep the job going
}
const note = (job, what, data) => tell(job, job.stage, 'note', { log: { what, ...data } });

// ---------------------------------------------------------------- Gemini tab
async function ask(job, lj, data, ms = 25000) {
  if (!await mine(job)) throw new Again('Task replaced');
  const tab = await tabOf(job);
  if (!tab) throw new Error('The Gemini tab was closed.');
  if (!validTab(tab.url) || (job.chat && chatId(tab.url) !== chatId(job.chat))) throw new Error('The job tab changed.');
  const beat = setInterval(() => tell(job, job.stage, 'Working'), 10000);
  let r;
  try {
    r = await Promise.race([chrome.tabs.sendMessage(job.tabId, { lj, ...data }), sleep(ms).then(() => { throw new Error('tab-timeout'); })]);
  } finally { clearInterval(beat); }
  if (!r) throw new Error('tab-timeout');
  if (!r.ok) throw Object.assign(new Error(r.error), { page: true });  // the page answered: nothing was done
  return r.r;
}
async function go(job, stage, extra) { Object.assign(job, { stage, since: Date.now(), fails: 0 }, extra); await save(job); }
const age = job => Date.now() - job.since;

// Another address and back, because only the mark differs and that alone does not load the page again.
async function visit(job, url) {
  const own = await isOwn();
  let tab = await tabOf(job);
  const elsewhere = tab && !validTab(tab.url) && tab.active && !own;  // the user went on browsing in it: leave it alone
  if (!tab || elsewhere) {
    const windows = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter(w => !w.incognito);
    tab = windows.length ? await chrome.tabs.create({ windowId: (windows.find(w => w.focused) || windows[0]).id, active: own, url: 'about:blank' })
      : (await chrome.windows.create({ url: 'about:blank', focused: false })).tabs[0];
    job.tabId = tab.id;
    job.backgroundTab = !own;
  } else {
    await chrome.tabs.update(tab.id, { url: 'about:blank' });
    await sleep(400);
  }
  job.visited = Date.now();
  await save(job);
  await chrome.tabs.update(job.tabId, { url: url + MARK, autoDiscardable: false });
}
async function revive(job, tab) {
  if (job.chat) return visit(job, path(job.chat));
  if (job.stage === 'login') return chrome.tabs.update(tab.id, { url: LOGIN });
  return restart(job, 'The browser was closed');
}
async function online(job) {  // no internet is waited out, it never costs an attempt
  while (!navigator.onLine) {
    const r = await tell(job, 'net', 'No internet connection');
    if (r.cancel || !await mine(job)) return;
    await sleep(5000);
  }
}
async function restart(job, why) {
  await online(job);
  job.restarts = (job.restarts || 0) + 1;
  await note(job, 'restart', { n: job.restarts, why, stage: job.stage });
  if (job.restarts > 8) throw new Fatal(why, 'attach');
  for (const k of ['chat', 'bad', 'nudges', 'answers', 'fileSince', 'sig', 'calm', 'front', 'missing']) delete job[k];
  await sleep(Math.min(20000, 1500 * job.restarts));
  await go(job, 'open', { opened: true });
  await visit(job, GEMINI);
}

async function audioType(file) {
  const u = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sig = String.fromCharCode(...u);
  if (sig.startsWith('RIFF') && sig.slice(8, 12) === 'WAVE') return 'audio/wav';
  if (sig.startsWith('OggS')) return 'audio/ogg';
  if (sig.startsWith('fLaC')) return 'audio/flac';
  if (sig.slice(4, 8) === 'ftyp') return 'audio/mp4';
  if (sig.startsWith('ID3') || (u[0] === 255 && (u[1] & 224) === 224)) return 'audio/mpeg';
  throw new Error('Not a sound file.');
}

const STAGES = {
  // Only in the Studio browser, and only when the user pressed the sign-in button. The user signs in on Google's own page.
  async login(job) {
    const tab = await tabOf(job);
    if (!tab) throw new Fatal('The sign-in window was closed.', 'closed');
    if (!job.opened) {
      job.info = await (await fetch(`${job.base}/job/${job.token}`)).json();
      job.opened = true;
      await save(job);
      await chrome.tabs.update(tab.id, { url: job.info.change ? 'https://accounts.google.com/Logout?continue=' + encodeURIComponent(LOGIN) : LOGIN });
      return tell(job, 'login', 'Waiting for sign in');
    }
    // A new window can finish the sign-in too, so every tab counts.
    for (const t of await chrome.tabs.query({ url: 'https://gemini.google.com/*' })) {
      if (t.status !== 'complete') continue;
      const p = await chrome.tabs.sendMessage(t.id, { lj: 'probe' }).then(r => r.ok && r.r).catch(() => null);
      if (!p || !p.editor || p.signIn) continue;
      if (p.dialog && age(job) < 5 * MIN) return tell(job, 'login', 'Waiting for the welcome steps');  // Google's own first steps are the user's to accept
      job.seen = (job.seen || 0) + 1;
      await save(job);
      if (job.seen < 2 || (!p.toggle && job.seen < 8)) return tell(job, 'login', 'Signed in');
      await tell(job, 'signed', 'Signed in', { task: p.toggle });
      return { finished: true };
    }
    return tell(job, 'login', 'Waiting for sign in');
  },

  async open(job) {
    const tab = await tabOf(job);
    if (!tab) return restart(job, 'The Gemini tab was closed.');
    if (!job.opened) {
      job.info = await (await fetch(`${job.base}/job/${job.token}`)).json();
      if (!job.info.prompt) throw new Error('Panel unavailable.');
      job.backgroundTab = !!job.info.background && !job.info.own;
      if (job.backgroundTab && tab.active) {  // hand the window back to the tab the user was on
        const others = (await chrome.tabs.query({ windowId: tab.windowId })).filter(t => t.id !== tab.id);
        const prior = others.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
        if (prior) await chrome.tabs.update(prior.id, { active: true }).catch(() => {});
      }
      job.opened = true;
      await save(job);
      await chrome.tabs.update(tab.id, { url: GEMINI + MARK, autoDiscardable: false });
      return tell(job, 'open', 'Opening Gemini');
    }
    if (tab.status !== 'complete' && age(job) < 45000) return tell(job, 'open', 'Opening Gemini');
    const p = validTab(tab.url) ? await ask(job, 'probe', {}, 8000).catch(() => null) : null;
    if (p && p.editor && p.toggle && !p.signIn) return go(job, 'prepare');
    if (p && p.editor && !p.signIn) {
      if (age(job) < 40000) return tell(job, 'open', 'Opening Gemini');
      job.missing = (job.missing || 0) + 1;
      if (job.missing > 2) throw new Fatal('Task unavailable on this account.', 'notask');
      await save(job);
      await visit(job, GEMINI);
      return go(job, 'open');
    }
    if (age(job) < 15000) return tell(job, 'open', 'Opening Gemini');
    if (p?.signIn || !validTab(tab.url)) {
      if (age(job) > 20 * MIN) throw new Fatal('Sign in to Gemini in the linked browser.', 'signin');
      if (!job.asked) { job.asked = true; await save(job); if (p?.signIn) await chrome.tabs.update(tab.id, { url: LOGIN }); }
      return tell(job, 'signin', 'Waiting for sign in', { attention: true });
    }
    if (age(job) > 60000) return restart(job, 'Gemini did not open.');
    return tell(job, 'open', 'Opening Gemini');
  },

  async prepare(job) {
    const wanted = job.info.model, tries = job.restarts || 0;
    const model = tries > 3 ? 'current' : tries > 1 ? 'auto' : wanted;  // a cut with another model beats no cut
    await tell(job, 'prepare', 'Choosing Task and ' + model);
    await ask(job, 'prepare', { model, prompt: job.info.prompt }, 60000);
    await tell(job, 'upload', 'Uploading the sound to Gemini');
    const res = await fetch(`${job.base}/audio/${job.token}`);
    if (!res.ok) throw new Error('The panel did not hand over the sound.');
    const u = new Uint8Array(await res.arrayBuffer());
    for (let i = 0, o = 0; o < u.length; i++, o += CHUNK) {
      const part = u.subarray(o, o + CHUNK);
      let s = '';
      for (let k = 0; k < part.length; k += 32768) s += String.fromCharCode.apply(null, part.subarray(k, k + 32768));
      await ask(job, 'chunk', { i, b64: btoa(s) }, 60000);
    }
    await go(job, 'attaching');
    const way = ['paste', 'paste', 'drop', 'input'][tries % 4];
    const r = await ask(job, 'attach', { name: job.info.name, size: u.length, way, prompt: job.info.prompt }, 60000);
    await note(job, 'attach', r);
  },

  // The file is with Gemini, its card can take a while to show.
  async attaching(job) {
    const s = await ask(job, 'upload', {});
    if (s.chips === 1) return go(job, 'upload', { quiet: 0 });
    if (s.chips > 1) throw new Again('Gemini attached the sound twice.');
    if (age(job) > 25000 && !job.front) await front(job);
    if (age(job) > 90000) throw new Again('Gemini did not accept the sound file.');
    return tell(job, 'upload', 'Uploading the sound to Gemini');
  },

  async upload(job) {
    const s = await ask(job, 'upload', {});
    if (s.chips !== 1) throw new Again('Gemini dropped the sound file during the upload.');
    if (s.bad && age(job) > 5000) throw new Again('Gemini could not upload the sound file.');
    if (s.busy) {
      job.quiet = 0;
      if (age(job) > 45 * MIN) throw new Again('The upload to Gemini did not finish.');
      return tell(job, 'upload', 'Uploading the sound to Gemini');
    }
    job.quiet = (job.quiet || 0) + 1;
    await save(job);
    if (job.quiet < 2) return tell(job, 'upload', 'Uploading the sound to Gemini');
    await back(job);
    await go(job, 'sending');  // saved before the click: a restart here first looks whether it was sent
    try { await ask(job, 'send', { prompt: job.info.prompt }, 60000); }
    catch (e) { if (e.page) throw new Again(e.message); throw e; }
    return tell(job, 'sent', 'Prompt sent');
  },

  async sending(job) {
    const s = await ask(job, 'sent', { prompt: job.info.prompt });
    if (s.sent && (isChat(s.url) || age(job) > 60000)) return go(job, 'wait', { chat: isChat(s.url) ? path(s.url) : '', after: 0, sentAt: Date.now() });
    if (!s.sent && age(job) > 40000) {
      // The prompt is still in the box, so it never left. Anything else is a page that lost it.
      if (s.draft && !job.pressed) { job.pressed = true; await save(job); await ask(job, 'send', { prompt: job.info.prompt }, 60000); }
      else if (age(job) > 90000) throw new Again('Gemini did not start the task.');
    }
    return tell(job, 'sent', 'Starting the task');
  },

  async wait(job) {
    if (!job.chat) {  // the address of the conversation can come a little later
      const tab = await tabOf(job);
      if (tab && isChat(tab.url)) { job.chat = path(tab.url); await save(job); }
    }
    const s = await ask(job, 'result', { after: job.after, bad: job.bad, name: job.info.name });
    const now = Date.now();
    if (job.sig !== s.sig || job.state !== s.state) { job.sig = s.sig; job.state = s.state; job.changed = now; await save(job); }
    if (job.calm !== s.calm) { job.calm = s.calm; job.moved = now; await save(job); }
    const still = now - job.changed, calm = now - job.moved;  // calm: nothing moves except perhaps a clock

    if (s.state === 'done' || s.state === 'finishing' || (s.state === 'maybe' && still > 20000)) {
      if (!job.fileSince) { job.fileSince = now; await save(job); }
      if (now - job.fileSince >= (s.state === 'finishing' ? 45000 : 4000)) return go(job, 'fetch', { tries: 0 });
      return tell(job, 'ready', 'Guide detected');
    }
    if (job.fileSince) { delete job.fileSince; await save(job); }

    if (s.state === 'asking' && calm > 20000) {
      if ((job.answers || 0) < 2) return follow(job, s, 'answers');
      if (calm > 10 * MIN) throw new Fatal('Gemini kept asking instead of working.', 'nofile');
    }
    // The reply looks finished but there is no file. Look again on a fresh page first, then ask for the file.
    const ended = ['nofile', 'failed', 'asking'].includes(s.state) && (still > 90000 || calm > 30 * MIN);
    if (ended && s.state !== 'asking') {
      if (!job.looked || job.looked < job.after + 1) {
        job.looked = job.after + 1;
        await note(job, 'nofile', { state: s.state, shape: await ask(job, 'shape', {}).catch(() => null) });
        await visit(job, job.chat || GEMINI);
        return go(job, 'wait', { changed: now });
      }
      if ((job.nudges || 0) < 2) return follow(job, s, 'nudges');
      throw new Fatal('No guide file in the reply.', 'nofile');
    }
    // The task runs at Google, so loading the conversation again is safe and brings back a page that got stuck.
    if (still > 6 * MIN && now - (job.reloaded || 0) > 10 * MIN && job.chat) {
      job.reloaded = now;
      await save(job);
      await visit(job, job.chat);
    }
    if (calm > 180 * MIN) throw new Fatal('Gemini stopped working on the task.', 'stuck');
    return tell(job, 'wait', s.step || 'Gemini is listening to the sound', { chat: job.chat });
  },

  async fetch(job) {
    const s = await ask(job, 'result', { after: job.after, bad: job.bad, name: job.info.name });
    const f = s.files[0];
    if (!f) return go(job, 'wait', { changed: Date.now() });
    const here = await tell(job, 'fetch', 'Getting the guide');
    if (!here.ok) return here;
    // Found by the second look only: the page has changed. The log then holds what is needed to follow it.
    if (f.key.startsWith('loose:') && !job.tries) await note(job, 'page-changed', { shape: await ask(job, 'shape', {}).catch(() => null) });
    const why = [];
    const attempt = async (name, fn) => { try { return await fn(); } catch (e) { why.push(name + ': ' + (e.message || e)); return null; } };
    const urls = [];
    for (const u of [f.src, f.link]) if (u) urls.push(u);
    let blob = null, file = '';
    for (const u of urls) blob = blob || await attempt('link', () => read(job, u));
    if (!blob && f.click) {
      const got = await attempt('button', () => press(job, f));
      if (got?.path) file = got.path;
      else if (got?.url) { urls.push(got.url); blob = await attempt('address', () => read(job, got.url)); }
    }
    if (!blob && !file) for (const u of urls.filter(u => u.startsWith('https:'))) file = file || await attempt('download', () => save2disk(u));
    if (blob) await attempt('panel', async () => { await deliver(job, blob); blob = 'sent'; });
    else if (file) await attempt('panel', async () => {
      const r = await fetch(job.base + '/file/' + job.token, { method: 'POST', body: JSON.stringify({ path: file }), signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error('refused ' + r.status);
      blob = 'sent';
    });
    if (blob === 'sent') return { finished: true };
    job.tries = (job.tries || 0) + 1;
    await note(job, 'fetch', { n: job.tries, kind: f.kind, why });
    if (f.kind === 'maybe' && job.tries >= 2) {  // it was some other file, keep looking
      job.bad = (job.bad || []).concat(f.key);
      return go(job, 'wait', { changed: Date.now() });
    }
    if (job.tries >= 8) {
      if ((job.nudges || 0) < 2) return follow(job, s, 'nudges');
      throw new Fatal('Guide transfer failed.', 'transfer');
    }
    await save(job);
    if (job.tries % 2 === 0) await visit(job, job.chat || GEMINI);
    await sleep(Math.min(30000, 3000 * job.tries));
  }
};

// Asks once more, in the same conversation, for the file itself.
async function follow(job, s, counter) {
  if (!job.info.followUp) throw new Fatal('No guide file in the reply.', 'nofile');
  job[counter] = (job[counter] || 0) + 1;
  Object.assign(job, { after: s.turns, changed: Date.now(), moved: Date.now() });
  await save(job);
  await note(job, 'follow', { counter, n: job[counter], state: s.state });
  await ask(job, 'send', { prompt: job.info.followUp, followUp: true }, 60000);
  await go(job, 'wait', { tries: 0 });
  return tell(job, 'wait', 'Asking Gemini to attach the file');
}

// In the user's own browser only: a tab that never painted is brought forward for a moment, then the old one returns.
async function front(job) {
  job.front = 1;
  const tab = await tabOf(job);
  if (tab && !tab.active && job.backgroundTab) {
    const [now] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
    job.front = now ? now.id : 1;
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  }
  await save(job);
}
async function back(job) {
  if (!job.front || job.front === 1) return;
  const tab = await tabOf(job);
  if (tab?.active) await chrome.tabs.update(job.front, { active: true }).catch(() => {});
  job.front = 1;
}

// ---------------------------------------------------------------- collecting the file
function drive(u) {  // a Drive page is not the file, but it names it
  const m = /^https:\/\/(?:drive|docs)\.google\.com\/.*?(?:\/d\/|[?&]id=)([\w-]{20,})/.exec(u);
  return m ? 'https://drive.usercontent.google.com/download?export=download&confirm=t&id=' + m[1] : u;
}
async function read(job, src) {
  src = drive(src);
  if (mediaURL(src)) {
    try {
      const r = await fetch(src, { credentials: 'include', signal: AbortSignal.timeout(180000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const b = await r.blob();
      if (b.size <= 4000 || b.size > LIMIT) throw new Error('Unexpected size.');
      return new Blob([b], { type: await audioType(b) });
    } catch (e) { if (/Not a sound/.test(e.message)) throw e; }
  }
  // The page can read what this worker cannot: its own blob files, and addresses that answer only to Gemini.
  const parts = [];
  let offset = 0, total = 0, mime;
  do {
    const chunk = await ask(job, 'readAudio', { src, offset }, 190000);
    const bytes = Uint8Array.from(atob(chunk.data), c => c.charCodeAt(0));
    if (!bytes.length || chunk.size > LIMIT || (total && chunk.size !== total)) throw new Error('Invalid audio preview.');
    parts.push(bytes); offset += bytes.length; total = chunk.size; mime = chunk.mime;
  } while (offset < total);
  return new Blob(parts, { type: mime });
}

const SOUND = /\.(mp3|wav|m4a|aac|flac|ogg|mp4)$/i;
function finished(id, ms) {
  return new Promise((resolve, reject) => {
    const end = (fn, v) => { clearTimeout(timer); chrome.downloads.onChanged.removeListener(look); fn(v); };
    const look = async d => {
      if (d && d.id !== id) return;
      const [x] = await chrome.downloads.search({ id }).catch(() => []);
      if (!x) return;
      if (x.state === 'complete') SOUND.test(x.filename) ? end(resolve, x.filename) : end(reject, new Error('Not a sound file.'));
      else if (x.state === 'interrupted') end(reject, new Error('Download interrupted: ' + x.error));
    };
    const timer = setTimeout(() => end(reject, new Error('Download timeout.')), ms);
    chrome.downloads.onChanged.addListener(look);
    look();
  });
}
async function save2disk(url) { return finished(await chrome.downloads.download({ url: drive(url), saveAs: false, conflictAction: 'uniquify' }), 10 * MIN); }

// Same thing the editor does by hand: press the file. Either Gemini's address is caught, or a download begins.
async function press(job, f) {
  let id = null, seen;
  const began = new Promise(r => { seen = r; });
  const made = d => {
    if (id !== null || d.incognito) return;
    const urls = [d.url, d.finalUrl, d.referrer].filter(Boolean).map(u => u.replace(/^blob:/, ''));
    if (!urls.some(u => /^https:\/\/(?:[\w-]+\.)*(?:google\.com|googleusercontent\.com)\//i.test(u)) || /^(?:text|image)\//i.test(d.mime || '')) return;
    id = d.id;
    seen({});
  };
  chrome.downloads.onCreated.addListener(made);
  try {
    const got = await Promise.race([ask(job, 'collect', { key: f.key }, 40000), began]);
    if (got.url) return { url: got.url };
    if (id === null) await Promise.race([began, sleep(8000)]);
    if (id === null) throw new Error('Nothing opened.');
    return { path: await finished(id, 10 * MIN) };
  } finally { chrome.downloads.onCreated.removeListener(made); }
}

async function deliver(job, blob) {
  const r = await fetch(`${job.base}/result/${job.token}`, { method: 'POST', signal: AbortSignal.timeout(180000), headers: { 'X-Type': blob.type || '' }, body: blob });
  if (!r.ok) throw new Error('refused ' + r.status);
}

// ---------------------------------------------------------------- loop
async function loop() {
  if (running) return;
  running = true;
  let away = 0;
  try {
    for (;;) {
      const job = await load();
      if (!job) break;
      let r;
      try {
        const current = await tell(job, job.stage, 'Working');
        if (current.cancel) { await clear(job); break; }
        if (current.offline) {
          // Premiere is closed. The task goes on at Google, and the panel picks it up here when it is back.
          away = away || Date.now();
          const long = Date.now() - away;
          if (job.stage === 'login' && long > 20000) { await clear(job); break; }
          if (Date.now() - job.started > 48 * 60 * MIN) { await clear(job); break; }
          if (long > 10 * MIN && await isOwn()) {  // no hidden browser is left behind; the job stays saved
            for (const x of await chrome.windows.getAll()) await chrome.windows.remove(x.id).catch(() => {});
            break;
          }
          await sleep(long > MIN ? 10000 : 4000);
          continue;
        }
        away = 0;
        r = await STAGES[job.stage](job);
        if (job.fails && !(r && r.offline)) { job.fails = 0; await save(job); }
      } catch (e) {
        try { r = await trouble(job, e); }
        catch (last) { r = await over(job, last); }
      }
      if (r && (r.cancel || r.finished || r.failed)) { await clear(job); if (!await load()) break; }
      await sleep(TICK);
    }
  } finally { running = false; }
}
async function over(job, e) {
  if (job.chat) job.retain = true;
  await tell(job, 'error', e.message, { code: e.code || 'failed', chat: job.chat });
  return { failed: true };
}
async function trouble(job, e) {
  if (!await mine(job)) return {};
  if (e instanceof Fatal) return over(job, e);
  await online(job);
  job.fails = (job.fails || 0) + 1;
  await save(job);
  await note(job, 'trouble', { stage: job.stage, n: job.fails, why: e.message });
  if (job.stage === 'login') return {};
  if (e instanceof Again) return restart(job, e.message);
  if (['open', 'prepare', 'attaching', 'upload'].includes(job.stage)) {
    // One missed answer is normal while the page is busy. An answer that says no is not.
    return e.page || job.fails > 2 || job.stage === 'attaching' && job.fails > 1 ? restart(job, e.message) : {};
  }
  if (job.stage === 'sending') return age(job) > 3 * MIN ? restart(job, 'Gemini did not start the task.') : {};
  // Sent: the task is safe at Google. Open the conversation again and carry on.
  if (!job.chat) return job.fails > 20 ? over(job, new Fatal(e.message)) : {};
  const tab = await tabOf(job);
  const loading = Date.now() - (job.visited || 0) < 45000;  // give a slow page its time
  if (!tab || (!loading && (chatId(tab.url) !== chatId(job.chat) || job.fails % 3 === 0))) await visit(job, job.chat);
  if (job.fails > 30) return over(job, new Fatal(e.message));
  await sleep(Math.min(30000, 2000 * job.fails));
  return {};
}

loop();
