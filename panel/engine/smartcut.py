# -*- coding: utf-8 -*-
"""
LJ Smart Cut engine — talking-head cutting by the rules of the `cutting` skill (cutting.md).

  analyze : ffmpeg -> per-frame level (AE "Convert Audio to Keyframes" scale = RMS*100)
            -> speaker / prompter separation (level clustering, auto-calibrated per video)
            -> phrases -> acoustic retake detection (same voice saying the same words again: keep the LAST take)
            -> [smart] Whisper on the kept takes only: drop coughs / crew talk, label every take with its text
            -> pieces (onset / e4 / end) with hesitation pauses closed and the 30-frame minimum respected
  build   : chosen takes -> J/L timeline (next onset at e4+2, hook pause 14f, closing pause 12f; no audio keyframes)
            -> FCP7 XML that Premiere imports as a new <name>_CUT sequence (the source clips are never touched)

  python smartcut.py analyze --out plan.json [--smart] [--hook] SRC1 [SRC2 ...]
  python smartcut.py build --plan plan.json --xml out.xml [--keep 0,1,5]
All numbers are frames at the source frame rate.
"""
import argparse, base64, json, math, os, re, subprocess, sys, time, urllib.parse
from xml.sax.saxutils import escape

import numpy as np

# ----------------------------------------------------------------------------- defaults (cutting.md)
DEF = dict(
    voiced=3.0,          # speech region threshold (ج)
    atom_gap=2,          # frames merged inside one atom
    utt_gap=25,          # silence >= this splits takes (1 s @25)
    phrase_gap=3,        # quiet frames that end a phrase (restart points)
    onset=2.5,           # first strong frame (هـ)
    soft=1.0,            # end rule: last frame > 1.0 ...
    end_quiet=5,         # ... followed by 5 frames <= 1.0
    body=4.0,            # e4 = last frame > 4 (wave body)
    pause_lvl=1.5,       # silence level inside a sentence
    pause_min=5,         # pauses >= 5 are candidates to close
    dramatic_min=8,      # pauses >= 8 right after a short lead are kept (dramatic)
    dramatic_lead=30,    # "short lead" = chunk before the pause shorter than this
    min_shot=30,         # 1.2 s @25
    gap=2,               # next onset at e4 + 2
    hook_gap=14,         # after the hook
    end_gap=12,          # before the closing line
    end_lcut=5,          # picture cuts 5f before the closing line
    pre=2,               # audio pre-roll (frames before the onset)
    tail=4,              # audio tail after the end
    hook_tail=10,        # hook audio runs to e1+10
    last_tail=12,        # last piece tail
    short_isolated=20,   # < 0.8 s isolated sound = cough / breath candidate
    speaker_ref=27.0,    # speaker p90 in the reference video -> gain normalisation
    retake_cost=0.34,    # acoustic match below this = the phrase is said again later (retake)
    retake_cost_short=0.24,
    retake_window=45.0,  # seconds to look ahead for the later take
    one_take=False,      # one sentence per prompter cue: keep the last attempt only
    jl_variety=True,     # a few J/L cuts for variety, straight cuts otherwise
    guide_on=0.02,       # guide layer above this = a part to take (its muted parts are digital silence)
)

CREW_PHRASES = [
    u"ماشي", u"كمان واحده", u"كمان مره", u"كمل", u"انا في النص", u"حلوه دي ولا اوفر", u"تمام", u"اوكي",
    u"ok", u"okay", u"يلا", u"ستوب", u"stop", u"اعيد", u"هعيد", u"تاني", u"من الاول", u"خلاص", u"اكشن", u"action",
    u"ده حلو السؤال ده ولا لا", u"ولا لا", u"صح كده", u"كده كويس", u"اخر جمله ايه", u"حلو",
]


def log(msg):
    sys.stderr.write(msg + "\n")
    sys.stderr.flush()


def progress(p, msg):
    sys.stderr.write("PROGRESS %d %s\n" % (int(p), msg))
    sys.stderr.flush()


# ----------------------------------------------------------------------------- media
def which(name):
    here = os.path.dirname(os.path.abspath(__file__))
    dirs = [os.path.join(here, "bin")]  # a portable ffmpeg/ffprobe dropped next to the engine wins
    dirs += os.environ.get("PATH", "").split(os.pathsep)
    if os.name != "nt":  # Premiere launched from the Dock has a bare PATH
        dirs += ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin"]
    for d in dirs:
        for ext in (("", ".exe") if os.name == "nt" else ("",)):
            p = os.path.join(d, name + ext)
            if os.path.isfile(p) and os.access(p, os.X_OK):
                return p
    base = os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\WinGet\Packages")
    if os.path.isdir(base):
        for root, dirs, files in os.walk(base):
            if name + ".exe" in files:
                return os.path.join(root, name + ".exe")
    return name


FFMPEG = os.environ.get("LJ_FFMPEG") or which("ffmpeg")
FFPROBE = os.environ.get("LJ_FFPROBE") or which("ffprobe")
NOWIN = 0x08000000 if os.name == "nt" else 0  # no console window when launched from Premiere


def run(cmd):
    return subprocess.run(cmd, capture_output=True, check=True, creationflags=NOWIN).stdout


def probe(path, need_audio=True):
    j = json.loads(run([FFPROBE, "-v", "error", "-print_format", "json", "-show_streams", "-show_format", path])
                   .decode("utf8", "replace"))
    v = next((s for s in j["streams"] if s.get("codec_type") == "video"
              and not (s.get("disposition") or {}).get("attached_pic")), None)  # mp3 cover art is not a picture
    a = next((s for s in j["streams"] if s.get("codec_type") == "audio"), None)
    if a is None:
        if need_audio or v is None:
            raise RuntimeError("No audio stream in " + path)
        a = {}
    rate = (v or {}).get("r_frame_rate") or (v or {}).get("avg_frame_rate") or "25/1"
    num, den = [float(x) for x in rate.split("/")]
    fps = num / den if den else 25.0
    dur = float(j["format"].get("duration") or a.get("duration") or 0)
    w, h = int((v or {}).get("width") or 1920), int((v or {}).get("height") or 1080)
    rot = (v or {}).get("tags", {}).get("rotate") or next((d.get("rotation") for d in (v or {}).get("side_data_list", [])
                                                         if "rotation" in d), 0)
    dw, dh = (h, w) if abs(int(float(rot or 0))) % 180 == 90 else (w, h)  # as shown (rotated phone/camera footage)
    # width/height stay as stored: Premiere drops the whole XML when a file's size does not match the media
    return dict(path=os.path.abspath(path), name=os.path.basename(path), fps=fps, width=w, height=h,
                disp_w=dw, disp_h=dh,
                duration=dur, frames=int(round(dur * fps)), has_video=v is not None,
                has_audio=bool(a), channels=min(2, int(a.get("channels") or 2)), samplerate=int(a.get("sample_rate") or 48000))


def levels(path, fps, sr=48000):
    """Per-frame RMS*100 over both channels — the AE 'Convert Audio to Keyframes' scale (r=0.996 on C6684)."""
    x = np.frombuffer(run([FFMPEG, "-v", "error", "-i", path, "-vn", "-ac", "2", "-ar", str(sr), "-f", "f32le", "-"]),
                      np.float32).reshape(-1, 2)
    n = int(math.floor(len(x) * fps / sr))
    edges = np.round(np.arange(n + 1) * sr / fps).astype(np.int64)
    sq = np.concatenate([[0.0], np.cumsum((x.astype(np.float64) ** 2).mean(axis=1))])
    cnt = np.maximum(edges[1:] - edges[:-1], 1)
    return np.sqrt((sq[edges[1:]] - sq[edges[:-1]]) / cnt) * 100.0


def mono16(path):
    return np.frombuffer(run([FFMPEG, "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"]),
                         np.float32)


# ----------------------------------------------------------------------------- acoustic features
_FB = {}


def mel_fb(sr, nfft, nmel=40, fmin=60, fmax=7600):
    key = (sr, nfft)
    if key in _FB:
        return _FB[key]
    hz2mel = lambda h: 2595 * np.log10(1 + h / 700.0)
    mel2hz = lambda m: 700 * (10 ** (m / 2595.0) - 1)
    pts = mel2hz(np.linspace(hz2mel(fmin), hz2mel(fmax), nmel + 2))
    bins = np.floor((nfft + 1) * pts / sr).astype(int)
    fb = np.zeros((nmel, nfft // 2 + 1))
    for m in range(1, nmel + 1):
        a, b, c = bins[m - 1], bins[m], bins[m + 1]
        for k in range(a, b):
            fb[m - 1, k] = (k - a) / max(1, b - a)
        for k in range(b, c):
            fb[m - 1, k] = (c - k) / max(1, c - b)
    _FB[key] = fb
    return fb


def features(x, fps, sr=16000, sub=2):
    """MFCC 1..12 at fps*sub per second, global mean/var normalised (same voice, same mic)."""
    hop = sr / (fps * sub)
    win = int(0.05 * sr)
    nfft = 1 << (win - 1).bit_length()
    n = int((len(x) - win) / hop)
    if n <= 0:
        return np.zeros((0, 12), np.float32)
    dctm = np.cos(np.pi / 40 * (np.arange(40)[None, :] + 0.5) * np.arange(1, 13)[:, None])  # DCT-II rows 1..12
    fb = mel_fb(sr, nfft)
    out = []
    hann = np.hanning(win).astype(np.float32)
    for s0 in range(0, n, 20000):  # chunked to keep memory low
        idx = (np.arange(s0, min(n, s0 + 20000)) * hop).astype(np.int64)
        fr = x[idx[:, None] + np.arange(win)[None, :]] * hann
        spec = np.abs(np.fft.rfft(fr, nfft)) ** 2
        mel = np.log(spec @ fb.T + 1e-8)
        out.append(mel @ dctm.T)
    c = np.concatenate(out)
    c = (c - c.mean(0)) / (c.std(0) + 1e-8)
    return c.astype(np.float32)


def sdtw(Q, T):
    """Subsequence DTW (free start/end in T), steps (1,0),(1,1),(1,2) -> mean cosine cost of the best path."""
    Qn = Q / (np.linalg.norm(Q, axis=1, keepdims=True) + 1e-8)
    Tn = T / (np.linalg.norm(T, axis=1, keepdims=True) + 1e-8)
    C = 1 - Qn @ Tn.T
    D = C[0].copy()
    INF = np.float32(1e9)
    pad1, pad2 = np.array([INF], np.float32), np.array([INF, INF], np.float32)
    for i in range(1, len(Q)):
        D = C[i] + np.minimum(np.minimum(D, np.concatenate([pad1, D[:-1]])), np.concatenate([pad2, D[:-2]]))
    return float(D.min() / len(Q))


# ----------------------------------------------------------------------------- segmentation
def runs(mask):
    m = np.concatenate([[False], np.asarray(mask, bool), [False]]).astype(np.int8)
    d = np.diff(m)
    return [(int(s), int(e)) for s, e in zip(np.where(d == 1)[0], np.where(d == -1)[0])]


def merge(rs, gap):
    out = []
    for s, e in rs:
        if out and s - out[-1][1] <= gap:
            out[-1][1] = e
        else:
            out.append([s, e])
    return out


def otsu_log(vals, w):
    lv = np.log(vals)
    order = np.argsort(lv)
    lv, w = lv[order], w[order]
    best, thr = -1, None
    tot = w.sum()
    cw, cwl = np.cumsum(w), np.cumsum(w * lv)
    for i in range(1, len(lv)):
        w0, w1 = cw[i - 1], tot - cw[i - 1]
        if w0 < 0.04 * tot or w1 < 0.04 * tot:
            continue
        m0, m1 = cwl[i - 1] / w0, (cwl[-1] - cwl[i - 1]) / w1
        b = w0 * w1 * (m0 - m1) ** 2
        if b > best:
            best, thr = b, (lv[i - 1] + lv[i]) / 2
    if thr is None:
        return None, 0, 0
    lo = (lv[lv < thr] * w[lv < thr]).sum() / w[lv < thr].sum()
    hi = (lv[lv >= thr] * w[lv >= thr]).sum() / w[lv >= thr].sum()
    return math.exp(thr), math.exp(lo), math.exp(hi)


def find_atoms(amp, o):
    out = []
    for s, e in merge(runs(amp > o["voiced"]), o["atom_gap"]):
        seg = amp[s:e]
        out.append(dict(s=int(s), e=int(e), p90=float(np.percentile(seg, 90)), mx=float(seg.max())))
    return out


def classify(all_atoms, o, manual_thr=None):
    big = [a for a in all_atoms if a["e"] - a["s"] >= 4]
    info = dict(prompter=False, threshold=0.0)
    if big:
        vals = np.array([a["p90"] for a in big])
        w = np.array([a["e"] - a["s"] for a in big], float)
        thr, lo, hi = otsu_log(vals, w)
        info.update(auto_threshold=thr, prompter_level=lo, speaker_level=hi)
        has = bool(thr and hi / max(lo, 1e-6) >= 1.7 and (w[vals < thr].sum() / w.sum()) > 0.05)
        if manual_thr:
            thr, has = float(manual_thr), True
        info.update(threshold=float(thr) if has else 0.0, prompter=has)
    thr, has = info["threshold"], info["prompter"]
    for a in all_atoms:
        ln = a["e"] - a["s"]
        if not has:
            a["who"] = "S"
        elif ln >= 4:
            a["who"] = "S" if a["p90"] >= thr else "P"
        else:  # tiny blips (plosive tails / breaths): belong to whoever is around them
            a["who"] = "S" if a["mx"] >= thr else ("P" if a["mx"] >= 0.6 * thr else "N")
    return info


# ----------------------------------------------------------------------------- pieces
def find_end(amp, e4, limit, o):
    """End rule (هـ): last frame > 1.0 followed by 5 frames <= 1.0; stop before new speech / limit."""
    n = min(len(amp), limit)
    f = e4
    while True:
        win = amp[f + 1:min(n, f + 1 + o["end_quiet"])]
        if len(win) == 0 or np.all(win <= o["soft"]):
            return f
        k = f + 1 + int(np.argmax(win > o["soft"]))
        if amp[k] > o["body"] and k - f - 1 >= 3:  # new speech after >= 3 quiet frames
            return f
        f = k


def find_onset(amp, s, e, o):
    on = s
    for f in range(s, max(s + 1, e)):
        if amp[f] > o["onset"]:
            on = f
            break
    back = 0
    while back < 2 and on - 1 >= 0 and o["soft"] < amp[on - 1] <= o["onset"]:
        on -= 1
        back += 1
    return on


def piece_from(amp, s, e, limit, o, src):
    on = find_onset(amp, s, e, o)
    body = np.where(amp[on:e] > o["body"])[0]
    e4 = on + int(body[-1]) if len(body) else max(on, e - 1)
    end = find_end(amp, e4, max(limit, e4 + 1), o)
    return dict(src=src, on=int(on), e4=int(e4), end=int(max(end, e4)))


def split_pauses(amp, p, o, allow=True):
    """Close hesitation pauses inside a sentence (cutting.md هـ); keep dramatic ones; respect min shot."""
    if not allow:
        return [p]
    seg = amp[p["on"]:p["e4"] + 1]
    quiet = [(s, e) for s, e in runs(seg <= o["pause_lvl"]) if e - s >= o["pause_min"]]
    cuts, chunk_start = [], p["on"]
    for s, e in quiet:
        a, b = p["on"] + s, p["on"] + e
        if e - s >= o["dramatic_min"] and a - chunk_start < o["dramatic_lead"]:
            continue  # dramatic pause after a lead word ("للعلم ...") — keep it
        cuts.append((a, b, e - s))
        chunk_start = b
    if not cuts:
        return [p]
    bounds = [p["on"]] + [c for a, b, _ in cuts for c in (a, b)] + [p["e4"] + 1]
    chunks = [[bounds[i], bounds[i + 1]] for i in range(0, len(bounds), 2)]
    pauses = [c[2] for c in cuts]

    def span(c):
        b = np.where(amp[c[0]:c[1]] > o["body"])[0]
        return (int(b[-1]) if len(b) else c[1] - c[0]) + o["gap"]

    changed = True
    while changed and len(chunks) > 1:
        changed = False
        for i, c in enumerate(chunks):
            if span(c) < o["min_shot"]:
                if i == 0:
                    j = 0
                elif i == len(chunks) - 1:
                    j = i - 1
                else:
                    j = i - 1 if pauses[i - 1] <= pauses[i] else i
                chunks[j] = [chunks[j][0], chunks[j + 1][1]]
                del chunks[j + 1]
                del pauses[j]
                changed = True
                break
    out = []
    for i, c in enumerate(chunks):
        limit = chunks[i + 1][0] if i + 1 < len(chunks) else p["end"] + 1
        q = piece_from(amp, c[0], c[1], limit, o, p["src"])
        if i == len(chunks) - 1:
            q["end"] = max(q["e4"], p["end"])
        q["inner"] = i < len(chunks) - 1
        out.append(q)
    return out


# ----------------------------------------------------------------------------- text helpers
AR_NORM = [(u"[ً-ْـ]", ""), (u"[إأآا]", u"ا"), (u"ى", u"ي"),
           (u"ة", u"ه"), (r"[^\w\s]", " "), (r"\s+", " ")]


def norm(t):
    t = (t or "").lower()
    for a, b in AR_NORM:
        t = re.sub(a, b, t)
    return t.strip()


def wnorm(w):
    w = norm(w)
    if len(w) > 3 and w[0] in u"وف":  # leading و / ف conjunction
        w = w[1:]
    return w


def weq(a, b):
    if a == b:
        return True
    if not a or not b or min(len(a), len(b)) <= 2:
        return False
    import difflib
    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.75


def contain(seg, target):
    """Fraction of `seg` words found in order inside `target` (fuzzy LCS)."""
    n, m = len(seg), len(target)
    if n == 0 or m == 0:
        return 0.0
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n):
        for j in range(m):
            dp[i + 1][j + 1] = dp[i][j] + 1 if weq(seg[i], target[j]) else max(dp[i][j + 1], dp[i + 1][j])
    return dp[n][m] / n


CREW_KEYS = [u"ولا اوفر", u"اوفر", u"اخر جمله", u"في النص", u"استني", u"استنى", u"استاني", u"كمان واحده",
             u"كمان مره", u"ماشي", u"ماشا", u"من الاول", u"ستوب", u"اكشن", u"ولا لا", u"صح كده", u"كده كويس"]
HALLUCINATIONS = [u"اشتركوا في القناه", u"اشترك في القناه", u"شكرا للمشاهده", u"ترجمه", u"موسيقى", u"لا تنسوا",
                  u"subscribe", u"thanks for watching", u"نانسي قنقر"]


def is_hallucination(text):
    t = norm(text)
    return any(norm(h) in t for h in HALLUCINATIONS) and len(t.split()) <= 6


RESTART_WORDS = {u"مش"}  # said alone or at the end of a take = "that was wrong, again"


def is_crew(text):
    t = norm(text)
    if not t:
        return True
    if all(wnorm(w) in RESTART_WORDS for w in t.split()):
        return True
    words = t.split()
    if len(words) > 7:
        return False
    rest = " " + t + " "
    for ph in sorted((norm(p) for p in CREW_PHRASES), key=len, reverse=True):
        rest = rest.replace(" " + ph + " ", " ")
    if len(rest.split()) == 0:
        return True
    return any(norm(k) in t for k in CREW_KEYS)  # short line that contains a crew cue


def is_filler(text):
    """'آآ', 'حاا', 'اه', 'امم' — sounds, not words."""
    ws = [w for w in norm(text).split() if w]
    return bool(ws) and all(len(set(w)) <= 2 and len(w) <= 4 for w in ws)


def crew_prefix(words):
    """Number of leading words that are a crew cue ("في النص؟ ماشي ...")."""
    best = 0
    for k in range(1, min(5, len(words)) + 1):
        if is_crew(" ".join(w["w"] for w in words[:k])):
            best = k
    return best


def quiet_between(amp, a, b, lvl=1.5, need=2):
    a, b = max(0, a), min(len(amp), b)
    if b <= a:
        return None
    rs = [(s + a, e + a) for s, e in runs(amp[a:b] <= lvl) if e - s >= need]
    return max(rs, key=lambda r: r[1] - r[0]) if rs else None


def dedupe_words(W, amp_by_src, fps, o):
    """Retakes inside / across kept takes, on the words: delete W[q:r] when the speaker restarts at r and the
    deleted words come again right after (false start, earlier take, stutter)."""
    win = int(o["retake_window"] * fps)
    n = len(W)
    for w in W:
        w["n"] = wnorm(w["w"])

    def pause_before(k):  # a real restart point: first word of its take, or a pause right before it
        if k == 0 or W[k - 1]["src"] != W[k]["src"] or W[k].get("first"):
            return True
        a = min(W[k - 1]["e"] - 2, W[k]["s"] - 4)
        return quiet_between(amp_by_src[W[k]["src"]], a, W[k]["s"] + 3, 2.0, 2) is not None

    for r in range(1, n):
        if not W[r]["keep"] or not W[r]["n"] or not pause_before(r):
            continue
        before = [q for q in range(r - 1, -1, -1)
                  if W[q]["keep"] and W[q]["src"] == W[r]["src"] and W[r]["s"] - W[q]["s"] <= win]
        best = None
        for q in reversed(before):  # farthest first -> longest valid deletion
            if not weq(W[q]["n"], W[r]["n"]) or not pause_before(q):
                continue
            seg = [W[k]["n"] for k in sorted(k for k in before if k >= q) if W[k]["n"]]
            tgt = [W[k]["n"] for k in range(r, min(n, r + len(seg) + 4)) if W[k]["src"] == W[r]["src"]]
            if len(seg) == 1 and W[r]["s"] - W[q]["e"] > 3 * fps:
                continue  # a single repeated word far apart is content ("اسمه أجوايو. أجوايو اللي ..."), not a stutter
            if contain(seg, tgt) >= 0.6:
                best = q
                break
        if best is not None:
            for k in before:
                if k >= best:
                    W[k]["keep"], W[k]["why"] = False, "retake (said again later)"
    return W


# ----------------------------------------------------------------------------- voice ID (who is talking, by voice)
VOICE_MODEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "voxceleb_resnet34_LM.onnx")
_KFB = {}


def kaldi_fbank(x, sr=16000, nmel=80):
    """Kaldi-compatible log-mel fbank (25 ms / 10 ms, povey window, pre-emphasis 0.97, no dither) + CMN —
    the features WeSpeaker was trained on."""
    x = np.asarray(x, np.float64) * 32768.0
    n = 1 + (len(x) - 400) // 160
    if n <= 0:
        return np.zeros((0, nmel), np.float32)
    f = x[np.arange(400)[None, :] + 160 * np.arange(n)[:, None]]
    f = f - f.mean(1, keepdims=True)
    f = np.concatenate([f[:, :1] * 0.03, f[:, 1:] - 0.97 * f[:, :-1]], 1)
    if "win" not in _KFB:
        _KFB["win"] = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(400) / 399)) ** 0.85
        mel = lambda h: 1127.0 * np.log(1 + h / 700.0)
        lo, hi = mel(20.0), mel(sr / 2.0)
        c = lo + (hi - lo) / (nmel + 1) * np.arange(nmel + 2)
        m = mel(np.arange(256) * sr / 512.0)
        fb = np.zeros((nmel, 257))
        for i in range(nmel):
            l, ce, r = c[i], c[i + 1], c[i + 2]
            up, dn = (m - l) / (ce - l), (r - m) / (r - ce)
            fb[i, :256] = np.maximum(0, np.minimum(up, dn))
        _KFB["fb"] = fb
    spec = np.abs(np.fft.rfft(f * _KFB["win"], 512)) ** 2
    e = np.log(np.maximum(spec @ _KFB["fb"].T, 1.1920929e-07))
    return (e - e.mean(0)).astype(np.float32)


def voice_windows(atoms, fps, win=1.5, hop=0.75, min_len=0.6):
    """Analysis windows (seconds) over the speech atoms: long atoms are cut into 1.5 s windows."""
    out = []
    for a in atoms:
        s, e = a["s"] / fps, a["e"] / fps
        if e - s < min_len:
            continue
        if e - s <= win:
            out.append((s, e))
            continue
        t = s
        while t + win <= e + 1e-6:
            out.append((t, t + win))
            t += hop
        if out[-1][1] < e - 0.2:
            out.append((e - win, e))
    return out


def embed_windows(x, wins, sess, sr=16000):
    """Fingerprints (L2-normalised 256-d) of every window; windows of equal length are batched."""
    feats = [kaldi_fbank(x[int(s * sr):int(e * sr)]) for s, e in wins]
    emb = np.zeros((len(wins), 256), np.float32)
    by_len = {}
    for i, f in enumerate(feats):
        by_len.setdefault(len(f), []).append(i)
    for T, idx in by_len.items():
        if T < 20:
            continue
        for k in range(0, len(idx), 64):
            b = idx[k:k + 64]
            emb[b] = sess.run(None, {"feats": np.stack([feats[i] for i in b])})[0]
    nrm = np.linalg.norm(emb, axis=1, keepdims=True)
    return emb / np.maximum(nrm, 1e-8), (nrm[:, 0] > 0)


def two_voices(E, w):
    """Cosine k-means with k=2 (weights = window seconds). -> labels, centroid similarity."""
    m = (E * w[:, None]).sum(0)
    c1 = E[np.argmin(E @ m)]                 # the most unusual window
    c2 = E[np.argmin(E @ c1)]                # the one least like it
    C = np.stack([c1, c2])
    for _ in range(30):
        lab = np.argmax(E @ C.T, 1)
        newC = []
        for k in range(2):
            v = (E[lab == k] * w[lab == k, None]).sum(0)
            newC.append(v / max(np.linalg.norm(v), 1e-8) if (lab == k).any() else C[k])
        newC = np.stack(newC)
        if np.allclose(newC, C):
            break
        C = newC
    return lab, float(C[0] @ C[1]), C


def voice_labels(x, atoms, amp, fps, sess):
    """Per-frame who-is-talking from the voice itself: 0 unknown, 1 speaker, 2 other voice (prompter / crew).
    The speaker is the voice with the most talking time (they say every line, often several times)."""
    n = len(amp)
    wins = voice_windows(atoms, fps)
    info = dict(windows=len(wins), voices=1)
    lab = np.zeros(n, np.int8)
    if len(wins) < 6:
        return lab, info
    E, ok = embed_windows(x, wins, sess)
    W = np.array([e - s for s, e in wins])
    E, W, wins = E[ok], W[ok], [w for w, k in zip(wins, ok) if k]
    lab2, sim, C = two_voices(E, W)
    dur = [float(W[lab2 == k].sum()) for k in range(2)]
    info.update(similarity=round(sim, 3), seconds=[round(d, 1) for d in dur])
    if sim > 0.55 or min(dur) < 4.0:       # one voice only (or the second is a few stray seconds)
        lab[:] = 0
        return lab, info
    spk = int(np.argmax(dur))
    if dur[1 - spk] > 0.8 * dur[spk]:      # nearly equal talking time: the louder voice is the speaker
        lv = []
        for k in range(2):
            fr = np.concatenate([np.arange(int(s * fps), int(e * fps)) for (s, e), l in zip(wins, lab2) if l == k])
            lv.append(float(np.percentile(amp[np.clip(fr, 0, n - 1)], 90)))
        spk = int(np.argmax(lv))
    info["voices"] = 2
    # frame votes, with a confidence margin: windows close to both voices do not vote
    score = np.zeros((n, 2))
    sims = E @ C.T
    for (s, e), sv in zip(wins, sims):
        margin = abs(sv[0] - sv[1])
        if margin < 0.04:
            continue
        k = 0 if sv[0] > sv[1] else 1
        score[int(s * fps):int(math.ceil(e * fps)), k] += margin
    has = score.sum(1) > 0
    lab[has] = np.where(np.argmax(score[has], 1) == spk, 1, 2)
    info["speaker_share"] = round(dur[spk] / sum(dur), 2)
    return lab, info


def load_voice_model():
    import onnxruntime as ort
    so = ort.SessionOptions()
    so.intra_op_num_threads = max(1, (os.cpu_count() or 4) - 1)
    return ort.InferenceSession(VOICE_MODEL, so, providers=["CPUExecutionProvider"])


# ----------------------------------------------------------------------------- SRT (manual transcript)
SRT_TS = re.compile(r"(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)")
# "Speaker 2: ...", "[Speaker 2] ...", "(Speaker 2)", "SPEAKER_01: ...", "المتحدث 2: ...", "Spk 2 - ..."
SRT_SPK = re.compile(u"^\\s*[\\[\\(<]?\\s*(?:speaker|spk|متحدث|المتحدث)\\s*[_#\\-]?\\s*(\\d+)\\s*[\\]\\)>]?\\s*[:：\\-–]?\\s*",
                     re.I)
SRT_JUNK = re.compile(r"\(\s*Transcribed by TurboScribe[^)]*\)|Go Unlimited to remove this message\.?", re.I)


def srt_read(path):
    raw = open(path, "rb").read()
    for enc in ("utf-8-sig", "utf-16", "cp1256", "latin-1"):
        try:
            txt = raw.decode(enc)
            if enc != "utf-16" or raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
                break
        except UnicodeDecodeError:
            continue
    return txt


TXT_SPK = re.compile(u"^\\s*(?:speaker|spk|متحدث|المتحدث)\\s*[_#\\-]?\\s*(\\d+)\\s*:?\\s*$", re.I)
TXT_TOK = re.compile(r"\((\d+):(\d{2})(?::(\d{2}))?\)|\S+")


def parse_speaker_txt(path):
    """TurboScribe TXT export with speakers ("Speaker 2" line, then "(0:01) text (0:08) text ...")
    -> words [(normalised word, speaker, seconds)]."""
    out, spk, t = [], None, 0.0
    for line in srt_read(path).splitlines():
        m = TXT_SPK.match(line)
        if m:
            spk = str(int(m.group(1)))
            continue
        for tk in TXT_TOK.finditer(SRT_JUNK.sub("", line)):
            if tk.group(1) is not None:
                a, b, c = tk.group(1), tk.group(2), tk.group(3)
                t = int(a) * 3600 + int(b) * 60 + int(c) if c else int(a) * 60 + int(b)
                continue
            w = wnorm(tk.group(0))
            if w and spk is not None:
                out.append((w, spk, float(t)))
    return out


def merge_speakers(srt_path, txt_path, out_path):
    """Write a copy of the SRT with 'Speaker N: ' on every line, taken from the TXT transcript of the same
    clip: the two texts are aligned word by word; lines with no matching words take the speaker nearest in time."""
    import difflib
    cues, _ = parse_srt(srt_path, keep_junk=True)
    tw = parse_speaker_txt(txt_path)
    if not tw:
        raise RuntimeError("No 'Speaker N' lines found in " + os.path.basename(txt_path))
    A, owner = [], []
    for i, c in enumerate(cues):
        for w in c["text"].split():
            if wnorm(w):
                A.append(wnorm(w))
                owner.append(i)
    votes = [dict() for _ in cues]
    sm = difflib.SequenceMatcher(None, A, [w for w, _, _ in tw], autojunk=False)
    for a, b, n in sm.get_matching_blocks():
        for k in range(n):
            v = votes[owner[a + k]]
            v[tw[b + k][1]] = v.get(tw[b + k][1], 0) + 1
    by_time = 0
    for c, v in zip(cues, votes):
        if v:
            c["spk"] = max(v, key=v.get)
        else:
            c["spk"] = min(tw, key=lambda x: abs(x[2] - c["s"]))[1]
            by_time += 1
    def ts(x):
        ms = int(round(x * 1000))
        return "%02d:%02d:%02d,%03d" % (ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, ms % 1000)
    with open(out_path, "w", encoding="utf-8") as f:
        for i, c in enumerate(cues):
            f.write("%d\n%s --> %s\nSpeaker %s: %s\n\n" % (i + 1, ts(c["s"]), ts(c["e"]), c["spk"], c["text"]))
    cnt = {}
    for c in cues:
        cnt[c["spk"]] = cnt.get(c["spk"], 0) + 1
    matched = sum(n for _, _, n in sm.get_matching_blocks())
    return dict(out=os.path.abspath(out_path), lines=len(cues), speakers=cnt, by_time=by_time,
                matched_words=matched, srt_words=len(A), txt_words=len(tw))


def parse_srt(path, keep_junk=False):
    """-> (cues, labeled). cue = dict(s, e (seconds), spk ('2' / None), text). Unlabeled lines inherit the
    speaker of the line before them (transcripts often label only speaker changes)."""
    cues = []
    for block in re.split(r"\r?\n[ \t]*\r?\n", srt_read(path).strip()):
        lines = [l.strip() for l in block.splitlines() if l.strip()]
        ti = next((i for i, l in enumerate(lines) if SRT_TS.search(l)), None)
        if ti is None:
            continue
        g = SRT_TS.search(lines[ti]).groups()
        ms = lambda h, m, s, f: int(h) * 3600 + int(m) * 60 + int(s) + int(f) / 10.0 ** len(f)
        s, e = ms(*g[:4]), ms(*g[4:])
        spk, out = None, []
        for l in lines[ti + 1:]:
            l = SRT_JUNK.sub("", l).strip()
            m = SRT_SPK.match(l)
            if m and (m.end() < len(l) or not out):
                spk = str(int(m.group(1)))
                l = l[m.end():].strip()
            if l:
                out.append(l)
        cues.append(dict(s=s, e=max(e, s + 0.04), spk=spk, text=" ".join(out)))
    cues.sort(key=lambda c: c["s"])
    # transcriber junk: the same line repeated 4+ times in a row ("امسى لسن" x25) or a known hallucination
    i = 0
    while i < len(cues):
        j = i
        while j + 1 < len(cues) and norm(cues[j + 1]["text"]) == norm(cues[i]["text"]):
            j += 1
        if j - i + 1 >= 4 or is_hallucination(cues[i]["text"]):
            for c in cues[i:j + 1]:
                c["junk"] = True
        i = j + 1
    if not keep_junk:
        cues = [c for c in cues if not c.get("junk") and norm(c["text"])]
    labeled = any(c["spk"] is not None for c in cues)
    last = None
    for c in cues:
        if c["spk"] is None:
            c["spk"] = last
        last = c["spk"]
    return cues, labeled


def srt_labels(cues, fps, n, drop):
    """Per-frame who-is-talking from the SRT: 0 unknown, 1 speaker, 2 prompter (a dropped speaker)."""
    lab = np.zeros(n, np.int8)
    for c in cues:
        if c["spk"] is None:
            continue
        a, b = int(round(c["s"] * fps)), int(round(c["e"] * fps))
        lab[max(0, a):min(n, b)] = 2 if c["spk"] in drop else 1
    return lab


def apply_srt(atoms, lab):
    """The SRT speaker labels override the level-based guess for every atom they cover (or touch within 6 f).
    The prompter is often as loud as the speaker, so the labels win over the level."""
    n, hit = len(lab), 0
    for a in atoms:
        seg = lab[a["s"]:a["e"]]
        k, d = int((seg == 1).sum()), int((seg == 2).sum())
        if not k and not d:
            near = lab[max(0, a["s"] - 6):min(n, a["e"] + 6)]
            k, d = int((near == 1).sum()), int((near == 2).sum())
        if k or d:
            a["who"] = "S" if k >= d else "P"
            hit += 1
    return hit


def srt_words(cues, amp, fps, o, drop):
    """Words of the kept speakers with frame times: each cue's words are spread over its voiced frames by length."""
    W = []
    for c in cues:
        if c.get("force") == "P" or (c.get("force") != "S" and c["spk"] is not None and c["spk"] in drop):
            continue
        toks = [t for t in c["text"].split() if norm(t)]
        if not toks:
            continue
        a = max(0, int(round(c["s"] * fps)))
        b = min(len(amp), max(a + 1, int(round(c["e"] * fps))))
        if b <= a:
            continue
        fr = np.where(amp[a:b] > o["voiced"])[0] + a
        if len(fr) < len(toks):
            fr = np.arange(a, b)
        cum = np.concatenate([[0], np.cumsum([max(1, len(norm(t))) for t in toks])]) / float(sum(max(1, len(norm(t))) for t in toks))
        L = len(fr)
        for i, t in enumerate(toks):
            i0 = min(L - 1, int(cum[i] * L))
            i1 = min(L - 1, max(i0, int(math.ceil(cum[i + 1] * L)) - 1))
            W.append(dict(w=t, s=int(fr[i0]), e=int(fr[i1]) + 1))
    return W


def words_to_phrases(W, phrases, maxd=12):
    """Give every SRT word to the speaker phrase it falls in (or the nearest one within maxd frames)."""
    for ph in phrases:
        ph["words"] = []
    if not phrases:
        return
    starts = [p["s"] for p in phrases]
    import bisect
    for w in W:
        mid = (w["s"] + w["e"]) / 2.0
        i = bisect.bisect_right(starts, mid)
        best, bd = None, maxd + 1
        for j in (i - 1, i):
            if 0 <= j < len(phrases):
                p = phrases[j]
                d = max(0, p["s"] - mid, mid - p["e"])
                if d < bd:
                    best, bd = p, d
        if best is not None:
            s = min(max(w["s"], best["s"]), best["e"] - 1)  # keep the word inside its phrase
            best["words"].append(dict(w=w["w"], s=s, e=max(s + 1, min(w["e"], best["e"]))))
    for ph in phrases:
        ph["words"].sort(key=lambda w: w["s"])
        ph["text"] = " ".join(w["w"] for w in ph["words"])


EGY_WHISPER = "Marwan101/whisper-large-v3-turbo-egyptian-arabic-ct2-int8"  # large-v3-turbo fine-tuned on Egyptian Arabic


class Whisper:
    def __init__(self, model_name=None):
        from faster_whisper import WhisperModel
        name = model_name or os.environ.get("LJ_WHISPER_MODEL") or EGY_WHISPER
        if name == EGY_WHISPER:  # Egyptian fine-tune; the stock model if it cannot be loaded (offline, first run)
            try:
                from huggingface_hub import snapshot_download
                try:  # already downloaded: no network call at all
                    name = snapshot_download(EGY_WHISPER, local_files_only=True)
                except Exception:
                    name = snapshot_download(EGY_WHISPER)
            except Exception as ex:
                log("Egyptian model unavailable, using large-v3-turbo: %s" % ex)
                name = "large-v3-turbo"
        try:
            import ctranslate2
            dev = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
        except Exception:
            dev = "cpu"
        self.model = None
        if dev == "cuda":  # the GPU only if it really runs (missing cuBLAS / cuDNN DLLs fail at the first call)
            try:
                m = WhisperModel(name, device="cuda", compute_type="float16")
                list(m.transcribe(np.zeros(16000, np.float32), language="ar", beam_size=1)[0])
                self.model, self.device = m, "cuda"
            except Exception as ex:
                log("GPU not usable, using CPU: %s" % ex)
        if self.model is None:
            self.model, self.device = WhisperModel(name, device="cpu", compute_type="int8",
                                                   cpu_threads=max(1, os.cpu_count() or 4)), "cpu"

    def label(self, x, fps, items, lang="ar", cb=None, max_chunk=28.0):
        """Transcribe many short regions in <=28 s batches (Whisper pads every call to 30 s).
        items: dicts with src-frame s/e; x: 16 kHz mono of that source. Sets item['text']."""
        sr = 16000
        gap = np.zeros(int(0.6 * sr), np.float32)
        for it in items:
            it["text"], it["_w"] = "", []
        chunks, cur, dur = [], [], 0.0
        for it in items:
            d = (it["e"] - it["s"] + 6) / fps + 0.6
            if cur and dur + d > max_chunk:
                chunks.append(cur)
                cur, dur = [], 0.0
            cur.append(it)
            dur += d
        if cur:
            chunks.append(cur)
        for ci, ch in enumerate(chunks):
            if cb:
                cb(ci, len(chunks))
            parts, offs, t = [], [], 0.0
            for it in ch:
                a = max(0, int((it["s"] - 3) * sr / fps))
                b = min(len(x), int((it["e"] + 3) * sr / fps))
                seg = x[a:b][: int(max_chunk * sr)]
                offs.append((t, t + len(seg) / sr, it, a / sr))
                parts += [seg, gap]
                t += (len(seg) + len(gap)) / sr
            segs, _ = self.model.transcribe(np.concatenate(parts).astype(np.float32), language=lang, beam_size=1,
                                            vad_filter=False, word_timestamps=True,
                                            condition_on_previous_text=False, no_speech_threshold=0.6)
            for sg in segs:
                self._collect(sg, offs, fps)
        # Whisper may swallow a phrase that sounds like its neighbour in the batch: re-listen to those alone
        for it in items:
            if not it["_w"] and it["e"] - it["s"] >= 12:
                a = max(0, int((it["s"] - 3) * sr / fps))
                b = min(len(x), int((it["e"] + 3) * sr / fps))
                segs, _ = self.model.transcribe(x[a:b].astype(np.float32), language=lang, beam_size=1,
                                                vad_filter=False, word_timestamps=True,
                                                condition_on_previous_text=False)
                for sg in segs:
                    self._collect(sg, [(0.0, (b - a) / sr, it, a / sr)], fps)
        for it in items:
            it["words"] = sorted(it.pop("_w"), key=lambda w: w["s"])
            if is_hallucination(" ".join(w["w"] for w in it["words"])):
                it["words"] = []
            it["text"] = " ".join(w["w"] for w in it["words"])

    @staticmethod
    def _collect(sg, offs, fps):
        if sg.no_speech_prob > 0.85 and sg.avg_logprob < -1.0:
            return
        for w in (sg.words or []):
            mid = (w.start + w.end) / 2
            hit = next((o_ for o_ in offs if o_[0] - 0.05 <= mid <= o_[1] + 0.05), None)
            if not hit or not w.word.strip():
                continue
            t0, t1, it = hit[0], hit[1], hit[2]
            src0 = hit[3] if len(hit) > 3 else max(0, (it["s"] - 3)) / fps
            s = int(round((src0 + max(w.start, t0) - t0) * fps))
            e = int(round((src0 + min(w.end, t1) - t0) * fps))
            it["_w"].append(dict(w=w.word.strip(), s=s, e=max(e, s + 1)))


# ----------------------------------------------------------------------------- analyze
def analyze(paths, o, smart=False, hook=False, manual_thr=None, whisper_model=None, srt=None, drop=None):
    """srt: {source index: path to an .srt of that clip}; drop: speaker numbers in the SRT to cut (the prompter)."""
    t0 = time.time()
    srt = {int(k): v for k, v in (srt or {}).items() if v}
    drop = set(str(int(x)) for x in (drop or []) if str(x).strip().isdigit())
    cues = {}
    for si, sp in srt.items():
        if si < len(paths):
            cues[si], lab_ok = parse_srt(sp)
            if not lab_ok:
                for c in cues[si]:
                    c["spk"] = None
    srcs, amps, feats, monos, voice = [], [], [], [], {}
    vsess, vinfo = None, {}
    if o.get("voice_id", True):
        try:
            vsess = load_voice_model()
        except Exception as ex:
            log("Voice ID unavailable: %s" % ex)
            vinfo["error"] = str(ex)
    for i, p in enumerate(paths):
        progress(2 + 22 * i / len(paths), "Reading audio: " + os.path.basename(p))
        info = probe(p)
        srcs.append(info)
        amps.append(levels(p, info["fps"]))
        x = mono16(p)
        feats.append(features(x, info["fps"]))
        if vsess is not None:
            progress(4 + 22 * (i + 0.6) / len(paths), "Recognising voices: " + os.path.basename(p))
            try:
                voice[i] = voice_labels(x, find_atoms(amps[i], o), amps[i], info["fps"], vsess)
                vinfo[str(i)] = voice[i][1]
            except Exception as ex:
                log("Voice ID failed on %s: %s" % (p, ex))
                vinfo["error"] = str(ex)
        monos.append(x if smart else None)
    sub = 2

    # ---- who is talking, per frame: SRT labels + voice ID. Where the voice clearly contradicts an SRT
    #      line (>= 80 % of >= 10 voiced frames), the voice wins and the take is flagged for a listen.
    labs, overrides = {}, []
    for si in range(len(srcs)):
        fps, n = srcs[si]["fps"], len(amps[si])
        v_lab = voice[si][0] if si in voice and voice[si][1].get("voices") == 2 else None
        if si not in cues:
            if v_lab is not None:
                labs[si] = v_lab
            continue
        lab = srt_labels(cues[si], fps, n, drop)
        if v_lab is not None:
            for c in cues[si]:
                if c["spk"] is None:
                    continue
                a, b = int(round(c["s"] * fps)), min(n, int(round(c["e"] * fps)))
                vv = v_lab[a:b]
                k1, k2 = int((vv == 1).sum()), int((vv == 2).sum())
                want = 2 if c["spk"] in drop else 1
                vote = 1 if k1 >= k2 else 2
                if k1 + k2 >= 10 and vote != want and max(k1, k2) >= 0.8 * (k1 + k2):
                    lab[a:b] = vote
                    c["force"] = "S" if vote == 1 else "P"
                    overrides.append(dict(src=si, s=a, e=b, to=c["force"], text=c["text"][:50]))
            fill = (lab == 0) & (v_lab > 0)
            lab[fill] = v_lab[fill]
        labs[si] = lab
    if vinfo:
        vinfo["overrides"] = overrides
        cinfo_voice = vinfo
    else:
        cinfo_voice = None

    def who_from_srt(atoms_by):
        return sum(apply_srt(atoms_by[si], lab) for si, lab in labs.items())

    # ---- speaker / prompter (ج), with gain normalisation so the skill's absolute numbers hold
    progress(26, "Separating speaker / prompter" + (" (voice + SRT)" if voice and cues else " (voice)" if voice
                                                    else " (SRT)" if cues else ""))
    atoms_by = [find_atoms(a, o) for a in amps]
    cinfo = classify([a for at in atoms_by for a in at], o, manual_thr)
    who_from_srt(atoms_by)
    gain = 1.0
    spk = [a["p90"] for at in atoms_by for a in at if a["who"] == "S" and a["e"] - a["s"] >= 4]
    if spk:
        gain = float(np.clip(o["speaker_ref"] / np.median(spk), 0.25, 4.0))
    if abs(gain - 1) > 0.08:
        amps = [a * gain for a in amps]
        atoms_by = [find_atoms(a, o) for a in amps]
        cinfo = classify([a for at in atoms_by for a in at], o, manual_thr * gain if manual_thr else None)
    cinfo["gain"] = round(gain, 3)
    if labs:
        who_from_srt(atoms_by)
    if cinfo_voice is not None:
        cinfo["voice"] = cinfo_voice
        if any(isinstance(v, dict) and v.get("voices") == 2 for v in cinfo_voice.values()):
            cinfo["prompter"] = True
    if cues:
        hit = who_from_srt(atoms_by)
        spk_count = {}
        for c in (c for cs in cues.values() for c in cs):
            if c["spk"] is not None:
                spk_count[c["spk"]] = spk_count.get(c["spk"], 0) + 1
        dropped = sorted(k for k in spk_count if k in drop)
        if dropped:
            cinfo["prompter"] = True
        cinfo["srt"] = dict(files={str(si): os.path.basename(srt[si]) for si in cues}, lines=sum(len(c) for c in cues.values()),
                            speakers=spk_count, drop=dropped, labeled=bool(spk_count), atoms=hit)
        late = [si for si, cs in cues.items() if cs and cs[-1]["e"] > srcs[si]["duration"] + 5]
        if late:
            cinfo["srt"]["warn"] = "SRT runs past the end of " + ", ".join(srcs[si]["name"] for si in late) + " — is it the right clip?"

    # ---- events: speaker takes / prompter lines
    events = []
    for si, atoms in enumerate(atoms_by):
        cur = None
        for a in atoms:
            who = a["who"]
            if who == "N":
                if cur and cur["who"] == "S" and a["s"] - cur["e"] <= o["utt_gap"]:
                    cur["e"] = max(cur["e"], a["e"])
                continue
            if cur and cur["who"] == who and a["s"] - cur["e"] < o["utt_gap"]:
                cur["e"] = a["e"]
            else:
                if cur:
                    events.append(cur)
                cur = dict(src=si, who=who, s=a["s"], e=a["e"])
        if cur:
            events.append(cur)
    for k, ev in enumerate(events):
        ev["id"] = k
        seg = amps[ev["src"]][ev["s"]:ev["e"]]
        ev["mean"] = round(float(seg.mean()), 2)

    # ---- phrases inside speaker takes (restart points = quiet >= phrase_gap)
    progress(32, "Finding phrases")
    phrases = []
    for ev in events:
        if ev["who"] != "S":
            continue
        amp = amps[ev["src"]]
        q = [(s + ev["s"], e + ev["s"]) for s, e in runs(amp[ev["s"]:ev["e"]] <= o["pause_lvl"]) if e - s >= o["phrase_gap"]]
        b = [ev["s"]] + [x for s, e in q for x in (s, e)] + [ev["e"]]
        for i in range(0, len(b), 2):
            if b[i + 1] - b[i] >= 3:
                phrases.append(dict(src=ev["src"], ev=ev["id"], s=int(b[i]), e=int(b[i + 1]), keep=True, why=""))

    # ---- acoustic retakes: walk backwards, a phrase said again later (by the speaker) is dropped
    progress(40, "Detecting retakes")
    kept = []
    for ph in reversed(phrases):
        if not ph["keep"]:  # already decided (SRT prompter) — not a take to compare against
            continue
        fps = srcs[ph["src"]]["fps"]
        W = o["retake_window"] * fps
        later = [x for x in kept if x["src"] == ph["src"] and x["s"] - ph["e"] <= W]
        F = feats[ph["src"]]
        Q = F[ph["s"] * sub:ph["e"] * sub]
        ph["cost"] = None
        if later and len(Q) >= 6:
            T = np.concatenate([F[x["s"] * sub:x["e"] * sub] for x in later])
            if len(T) >= 4:
                c = sdtw(Q, T)
                ph["cost"] = round(c, 3)
                lim = o["retake_cost"] if ph["e"] - ph["s"] >= 15 else o["retake_cost_short"]
                if c < lim:
                    ph["keep"], ph["why"] = False, "retake (said again later)"
                    continue
        kept.insert(0, ph)

    # ---- one attempt per prompter cue: inside a cue block only the last continuous attempt survives
    if o["one_take"] and cinfo["prompter"]:
        block = []

        def close(block):
            kp = [p for p in block if p["keep"]]
            if not kp:
                return
            last_ev = kp[-1]["ev"]
            for p in kp:
                if p["ev"] != last_ev:
                    p["keep"], p["why"] = False, "earlier attempt (same prompter cue)"
        order = sorted([("P", ev["src"], ev["s"], ev) for ev in events if ev["who"] == "P"] +
                       [("S", p["src"], p["s"], p) for p in phrases], key=lambda x: (x[1], x[2]))
        cur_src = None
        for kind, src, _, obj in order:
            if kind == "P" or src != cur_src:
                close(block)
                block = []
                cur_src = src
            if kind == "S":
                block.append(obj)
        close(block)

    # ---- SRT text: the manual transcript gives every phrase it covers its words. Stretches the SRT
    #      leaves empty (transcriber gave up / junk) fall back to Whisper (smart) or the level decision (fast).
    for ph in phrases:
        ph["tx"] = False
    gaps_all = []
    for si, cs in cues.items():
        progress(44, "Reading SRT words")
        fps, n = srcs[si]["fps"], len(amps[si])
        cov = np.zeros(n + 1, bool)
        for c in cs:
            cov[max(0, int(c["s"] * fps) - 6):min(n, int(math.ceil(c["e"] * fps)) + 6)] = True
        mine = sorted((ph for ph in phrases if ph["src"] == si), key=lambda p: p["s"])
        words_to_phrases(srt_words(cs, amps[si], fps, o, drop), mine)
        for ph in mine:
            ph["tx"] = bool(cov[ph["s"]:ph["e"]].mean() >= 0.5) or bool(ph["words"])
            if not ph["tx"]:
                ph.pop("words", None)
                ph.pop("text", None)
        for s, e in runs(~cov[:n]):
            if e - s >= 20 * fps and any(ph["s"] < e and ph["e"] > s for ph in mine):
                gaps_all.append("%s %d:%02d–%d:%02d" % (srcs[si]["name"], s // fps // 60, s // fps % 60, e // fps // 60, e // fps % 60))
        # the prompter's own lines = the script, for the off-script check
        pc = [(int(c["s"] * fps), int(math.ceil(c["e"] * fps)), c["text"]) for c in cs
              if c.get("force") == "P" or (c.get("force") != "S" and c["spk"] is not None and c["spk"] in drop)]
        for ev in events:
            if ev["src"] == si and ev["who"] == "P" and cov[ev["s"]:ev["e"]].mean() >= 0.5:
                ev["ptext"] = [w for a, b, t in pc if a < ev["e"] + 6 and b > ev["s"] - 6
                               for w in (wnorm(x) for x in t.split()) if w]
    if gaps_all:
        cinfo["srt"]["gaps"] = gaps_all

    # ---- isolated blips (cough / breath) in fast mode
    for ph in phrases:
        ev = events[ph["ev"]]
        if ph["keep"] and ev["e"] - ev["s"] < o["short_isolated"]:
            if ph["tx"]:  # the SRT decides: words -> speech, none -> dropped later as noise
                ph["review"] = True
                continue
            ph["keep"], ph["why"], ph["review"] = (not smart), "short isolated sound (cough/breath?)", True

    # ---- smart: Whisper on the kept phrases (no repetition left, so Whisper stays accurate) and on the
    #      borderline acoustic retakes (to double-check them with the words) — only where no SRT text
    unsure = [ph for ph in phrases if not ph["keep"] and ph["why"].startswith("retake")
              and ph.get("cost") is not None and ph["cost"] >= o["retake_cost_short"]]
    need = [ph for ph in phrases if not ph["tx"] and (ph["keep"] or ph in unsure)]
    wm = None
    if smart and need:
        progress(45, "Loading Whisper (first run ~10 s)")
        try:
            wm = Whisper(whisper_model)
        except Exception as ex:
            log("Whisper unavailable: %s" % ex)
            cinfo["smart_error"] = str(ex)
    if wm is not None:
        for ph in need:
            ph["tx"] = True
    textmode = any(ph["tx"] for ph in phrases)
    if textmode:
        jobs = []
        for si in range(len(srcs)):
            if wm is None:
                break
            jobs.append((si, [ph for ph in need if ph["src"] == si and ph["keep"]]))
            jobs.append((si, [ph for ph in need if ph["src"] == si and not ph["keep"]]))
            if o.get("script_check", True):  # the prompter's lines too: they are the script
                jobs.append((si, [ev for ev in events if ev["src"] == si and ev["who"] == "P"
                                  and "ptext" not in ev and ev["e"] - ev["s"] >= 12]))
        tot = sum(len(j[1]) for j in jobs) or 1
        done = [0]
        for si, items in jobs:
            if not items:
                continue
            share = 40.0 * len(items) / tot
            base = 48 + 40.0 * done[0] / tot
            wm.label(monos[si], srcs[si]["fps"], items,
                     cb=lambda i, n, base=base, share=share: progress(base + share * i / max(1, n),
                                                                      "Listening %d/%d" % (i + 1, n)))
            done[0] += len(items)
        for ev in events:
            if ev["who"] == "P" and "words" in ev:
                ev["ptext"] = [x for x in (wnorm(w["w"]) for w in ev.pop("words")) if x]
                ev["text"] = ev.get("text", "")
        # restore a borderline "retake" when its words are not actually said again later
        for ph in sorted(unsure, key=lambda p: (p["src"], -p["s"])):  # latest first: a restored final take
            wi = [wnorm(w["w"]) for w in ph.get("words", []) if wnorm(w["w"])]  # then blocks its earlier copies
            if not wi:
                continue
            fps = srcs[ph["src"]]["fps"]
            later = [wnorm(w["w"]) for x in phrases if x["keep"] and x["src"] == ph["src"]
                     and 0 <= x["s"] - ph["e"] <= o["retake_window"] * fps for w in x.get("words", [])]
            if len(wi) >= 2:
                ok = contain(wi, later) < 0.34
            else:  # a lone word only when it is glued to a kept phrase of the same take ("... في المكسيك")
                glued = any(x["keep"] and x["ev"] == ph["ev"] and (0 <= ph["s"] - x["e"] <= 8 or 0 <= x["s"] - ph["e"] <= 8)
                            for x in phrases)
                ok = glued and contain(wi, later[:6]) < 1.0
            if ok:
                ph["keep"], ph["why"] = True, ""

    # ---- candidates = contiguous phrases of one take with the same decision
    cands = []
    for ph in phrases:
        c = cands[-1] if cands else None
        if c and c["ev"] == ph["ev"] and c["keep"] == ph["keep"] and c["why"] == ph["why"]:
            c["e"] = ph["e"]
            c["ph"].append(ph)
        else:
            cands.append(dict(src=ph["src"], ev=ph["ev"], s=ph["s"], e=ph["e"], keep=ph["keep"], why=ph["why"],
                              review=bool(ph.get("review")), ph=[ph]))
    for c in cands:
        c["tx"] = any(ph["tx"] for ph in c["ph"])
        if c["tx"]:
            c["words"] = [dict(w) for ph in c["ph"] for w in ph.get("words", [])]
            if c["words"]:
                c["words"][0]["first"] = True
            c["text"] = " ".join(w["w"] for w in c["words"])
    if textmode:
        progress(88, "Removing retakes inside takes")
        # word-level cleanup of the kept takes: restarts the acoustics missed + crew cues glued to a take
        W = []
        for c in cands:
            if c["keep"] and c["tx"]:
                for w in c["words"]:
                    w.update(src=c["src"], keep=True, why="")
                    W.append(w)
                k = crew_prefix(c["words"])
                if 0 < k < len(c["words"]):
                    for w in c["words"][:k]:
                        w["keep"], w["why"] = False, "crew talk"
                # "... بعده مش" — the speaker's own "wrong, again" marker glued to the end of a take
                ws_ = c["words"]
                while len(ws_) > 1 and wnorm(ws_[-1]["w"]) in RESTART_WORDS and ws_[-1]["keep"]:
                    ws_[-1]["keep"], ws_[-1]["why"] = False, "restart marker (مش)"
                    ws_ = ws_[:-1]
        W.sort(key=lambda w: (w["src"], w["s"]))
        dedupe_words(W, amps, srcs[0]["fps"], o)
        new = []
        for c in cands:
            if not c["tx"]:  # no SRT text and no Whisper here: keep the acoustic decision
                new.append(c)
                continue
            ws = c.get("words") or []
            if not c["keep"] or not ws:
                if c["keep"]:
                    c["keep"], c["why"], c["review"] = False, "no words (cough / breath / noise)", True
                new.append(c)
                continue
            amp = amps[c["src"]]
            gaps = [(c["ph"][i]["e"], c["ph"][i + 1]["s"]) for i in range(len(c["ph"]) - 1)]

            def snap(f, gaps=gaps, amp=amp):  # the real pause nearest to frame f -> (end_before, start_after)
                g = min(gaps, key=lambda g: abs(g[1] - f), default=None)
                if g and abs(g[1] - f) <= 8:
                    return g
                qb = quiet_between(amp, f - 6, f + 3, 1.5, 2)
                return qb if qb else (f, f)
            groups = []
            for w in ws:
                if groups and groups[-1]["keep"] == w["keep"]:
                    groups[-1]["w"].append(w)
                else:
                    groups.append(dict(keep=w["keep"], why=w.get("why", ""), w=[w]))
            for gi, g in enumerate(groups):
                s = c["s"] if gi == 0 else snap(g["w"][0]["s"])[1]
                e = c["e"] if gi == len(groups) - 1 else snap(groups[gi + 1]["w"][0]["s"])[0]
                if e - s < 3:
                    continue
                new.append(dict(src=c["src"], ev=c["ev"], s=int(s), e=int(e), keep=g["keep"], tx=True,
                                why=g["why"] if not g["keep"] else "", review=False, words=g["w"],
                                text=" ".join(w["w"] for w in g["w"])))
        cands = new
        for c in cands:
            if not c["keep"] or not c.get("tx"):
                continue
            if not norm(c.get("text", "")):
                c["keep"], c["why"], c["review"] = False, "no words (cough / breath / noise)", True
            elif is_crew(c["text"]):
                c["keep"], c["why"] = False, "crew talk"
            elif is_filler(c["text"]) and c["e"] - c["s"] < 25:
                c["keep"], c["why"], c["review"] = False, "filler sound", True
        # a kept take whose words all come again in a later kept take, or that restarts the same sentence
        # (same first two words) shortly before it, is an earlier attempt: drop it and list it under Check
        K = [c for c in cands if c["keep"] and c.get("tx") and c.get("words")]
        for i, a in enumerate(K):
            wa = [x for x in (wnorm(w["w"]) for w in a["words"]) if x]
            fps = srcs[a["src"]]["fps"]
            for b in K[i + 1:]:
                if b["src"] != a["src"] or not b["keep"]:
                    continue
                if b["s"] - a["e"] > o["retake_window"] * fps:
                    break
                wb = [x for x in (wnorm(w["w"]) for w in b["words"]) if x]
                said_again = wa and len(wa) <= len(wb) and contain(wa, wb) >= 0.8
                restart = (len(wa) >= 2 and b["s"] - a["e"] <= 20 * fps and
                           any(weq(wa[0], wb[j]) and weq(wa[1], wb[j + 1]) for j in range(min(3, len(wb) - 1))))
                if said_again or restart:
                    a["keep"], a["why"], a["review"] = False, "retake (words said again later)", True
                    break
        # off-script: a kept take that matches nothing the prompter read in the last minute is side talk
        # ("لا لا انا مبحسبهاش", jokes, counting years). Judged only when the latest prompter line before
        # it has text; never the clip's last take (the sign-off is not on the prompter).
        if o.get("script_check", True):
            P = sorted((ev for ev in events if ev["who"] == "P" and ev["e"] - ev["s"] >= 12), key=lambda e: (e["src"], e["s"]))
            last_kept = {}
            for c in cands:
                if c["keep"]:
                    last_kept[c["src"]] = c
            off = 0
            for c in cands:
                if not c["keep"] or not c.get("tx") or last_kept.get(c["src"]) is c:
                    continue
                wc = [x for x in (wnorm(w["w"]) for w in c.get("words", [])) if x]
                if len(wc) < 2:
                    continue
                fps = srcs[c["src"]]["fps"]
                before = [ev for ev in P if ev["src"] == c["src"] and ev["e"] <= c["s"] + 2]
                if not before or not before[-1].get("ptext"):
                    continue
                near = [w for ev in P if ev["src"] == c["src"] and c["s"] - 60 * fps <= ev["s"] <= c["s"] + 5 * fps
                        for w in ev.get("ptext") or []]
                if len(near) >= 4 and contain(wc, near) < 0.3:
                    c["keep"], c["why"], c["review"] = False, "off-script (not in the prompter's lines)", True
                    off += 1
            cinfo["off_script"] = off
        for c in cands:
            if "words" in c:
                c["words"] = [dict(w=w["w"], s=w["s"], e=w["e"]) for w in c["words"]]

    # ---- tiny leftovers (a word or two, < 1 s, nothing kept next to it) cannot make a 30-frame shot:
    #      usually a warm-up word, a fragment of a retake or a remark — drop and flag (cutting.md هـ)
    for i, c in enumerate(cands):
        if not c["keep"] or c["e"] - c["s"] >= 26:
            continue
        nb = [d for d in cands if d is not c and d["keep"] and d["ev"] == c["ev"]
              and (abs(d["s"] - c["e"]) <= 10 or abs(c["s"] - d["e"]) <= 10)]
        if not nb:
            c["keep"], c["why"], c["review"] = False, "tiny fragment (< 1 s)", True

    # ---- takes where the voice overruled the SRT: flag them so the editor listens once
    for c in cands:
        if any(ov["src"] == c["src"] and ov["s"] < c["e"] and ov["e"] > c["s"] for ov in overrides):
            c["review"] = True
            if c["keep"]:
                c["why"] = "voice ≠ SRT: kept as speaker"

    # ---- pieces per candidate
    progress(90, "Cutting pieces")
    first_kept = next((i for i, c in enumerate(cands) if c["keep"]), None)
    pieces = []
    for ci, c in enumerate(cands):
        amp = amps[c["src"]]
        ev = events[c["ev"]]
        nxt = next((x["s"] for x in phrases if x["src"] == c["src"] and x["s"] >= c["e"]), len(amp))
        nxt_ev = next((x["s"] for x in events if x["src"] == c["src"] and x["s"] >= c["e"]), len(amp))
        p = piece_from(amp, c["s"], c["e"], min(nxt, nxt_ev), o, c["src"])
        is_hook = bool(hook and ci == first_kept)
        c["hook"] = is_hook
        c["pieces"] = []
        for q in split_pauses(amp, p, o, allow=not is_hook):
            q.update(cand=ci, hook=is_hook, len=q["e4"] - q["on"] + 1)
            c["pieces"].append(len(pieces))
            pieces.append(q)
        c["on"], c["end"] = p["on"], p["end"]
        c.pop("ph", None)
        c["text"] = c.get("text", "")
    progress(99, "Done")
    for ph in phrases:
        ph.pop("review", None)
    return dict(version=3, sources=srcs, options=o, hook=hook, smart=bool(wm), srt=bool(cues), info=cinfo,
                events=events, phrases=phrases, cands=cands, pieces=pieces,
                amps=[[round(float(x), 2) for x in a] for a in amps], seconds=round(time.time() - t0, 1))


# ----------------------------------------------------------------------------- cut only (sound already prepared)
def analyze_cut(videos, audio, o):
    """The editor laid a GUIDE sound layer (Gemini: unwanted parts muted to digital silence, synced to the picture).
    The guide only says WHERE to cut: its audible stretches are the parts to take. The cut itself (onsets, ends,
    pauses, tails) is measured on the camera's ORIGINAL sound, and the new sequence uses that original sound,
    so every cut can be extended later into what the guide muted.
    videos = [dict(info=probe(...), offset=f, s0=f, s1=f)] in timeline order: offset = picture frame - sound frame at
    the same moment; s0..s1 = the stretch of the sound (in its frames) that this camera clip covers on the timeline."""
    t0 = time.time()
    progress(5, "Reading the guide layer")
    fps = videos[0]["info"]["fps"]
    a = probe(audio)
    a.update(fps=fps, frames=int(round(a["duration"] * fps)), has_video=False)
    guide = levels(audio, fps)
    n = len(guide)
    # 1) rough cut from the guide: what is not muted there is kept
    keep_mask = guide > o["guide_on"]
    # 2) the original sound of the camera clip(s), laid on the guide's frames
    progress(20, "Reading the original sound")
    orig, have, cache = np.zeros(n), np.zeros(n, bool), {}
    for v in videos:
        info = v["info"]
        if not info.get("has_audio", True):
            continue
        if info["path"] not in cache:
            cache[info["path"]] = levels(info["path"], fps)
        lv = cache[info["path"]]
        f = np.arange(max(0, v["s0"]), min(n, v["s1"]))
        f = f[(f + v["offset"] >= 0) & (f + v["offset"] < len(lv))]
        orig[f] = lv[f + v["offset"]]
        have[f] = True
    use_orig = bool(have.any())
    if use_orig:
        orig[~have] = guide[~have]  # no camera sound here: the guide is all there is
    else:
        orig = guide.copy()
    progress(60, "Finding silences")
    raw = orig
    spk = [x["p90"] for x in find_atoms(orig * keep_mask, o) if x["e"] - x["s"] >= 4]
    gain = float(np.clip(o["speaker_ref"] / np.median(spk), 0.25, 4.0)) if spk else 1.0
    if abs(gain - 1) > 0.08:  # the cutting rules use absolute levels (speaker p90 = 27)
        raw = orig * gain
    amp = raw * keep_mask  # the original sound, silent wherever the guide is muted
    atoms = find_atoms(amp, o)
    spk = [x["p90"] for x in atoms if x["e"] - x["s"] >= 4]
    gain = float(np.clip(o["speaker_ref"] / np.median(spk), 0.25, 4.0)) if spk else 1.0
    if abs(gain - 1) > 0.08:  # the cutting rules use absolute levels (speaker p90 = 27)
        amp = amp * gain
        atoms = find_atoms(amp, o)
    big = [x for x in atoms if x["e"] - x["s"] >= 4]
    events = []
    for x in atoms:
        if x["e"] - x["s"] < 4 and not any(-o["utt_gap"] < y["s"] - x["e"] < o["utt_gap"] or
                                           -o["utt_gap"] < x["s"] - y["e"] < o["utt_gap"] for y in big):
            continue  # a lone click / bump (< 4 frames, no speech within 1 s either side) is not speech
        if events and x["s"] - events[-1]["e"] < o["utt_gap"]:
            events[-1]["e"] = x["e"]
        else:
            events.append(dict(src=0, who="S", s=x["s"], e=x["e"]))
    for k, ev in enumerate(events):
        ev["id"] = k
    progress(80, "Cutting pieces")
    cands, pieces = [], []
    for ci, ev in enumerate(events):
        limit = events[ci + 1]["s"] if ci + 1 < len(events) else len(amp)
        p = piece_from(amp, ev["s"], ev["e"], limit, o, 0)
        c = dict(src=0, ev=ev["id"], s=ev["s"], e=ev["e"], keep=True, why="", review=False, hook=False,
                 text="", on=p["on"], end=p["end"], pieces=[])
        for q in split_pauses(amp, p, o):
            q.update(cand=ci, hook=False, len=q["e4"] - q["on"] + 1)
            c["pieces"].append(len(pieces))
            pieces.append(q)
        cands.append(c)
    if not cands:
        raise RuntimeError("No sound found in " + os.path.basename(audio))
    progress(99, "Done")
    vids = [dict(v["info"], offset=int(v["offset"]), s0=int(v["s0"]), s1=int(v["s1"])) for v in videos]
    return dict(version=3, cut_only=True, sources=[a], video=vids[0], videos=vids, options=o, hook=False, smart=False, srt=False,
                info=dict(prompter=False, gain=round(gain, 3), original_sound=use_orig), events=events, phrases=[],
                cands=cands, pieces=pieces, amps=[[round(float(x), 2) for x in amp]],
                raw=[[round(float(x), 2) for x in raw]], original_sound=use_orig, seconds=round(time.time() - t0, 1))


# ----------------------------------------------------------------------------- build (timeline + XML)
def plan_timeline(plan, keep=None, ending=True):
    o = plan["options"]
    amps = [np.array(a) for a in plan["amps"]]
    raws = [np.array(a) for a in plan["raw"]] if plan.get("raw") else amps  # unmasked original: pre-roll / tails
    if keep is None:
        keep = {i for i, c in enumerate(plan["cands"]) if c["keep"]}
    P = [p for p in plan["pieces"] if p["cand"] in keep]
    P.sort(key=lambda p: (p["src"], p["on"]))
    if not P:
        raise RuntimeError("No takes selected")
    # the hook only counts if it is the first piece
    for k, p in enumerate(P):
        p = P[k] = dict(p)
        if p.get("hook") and P[0]["cand"] != p["cand"]:
            p["hook"] = False
    n = len(P)
    clips_a, clips_v, markers = [], [], []
    onsetTL = []
    for k, p in enumerate(P):
        amp = raws[p["src"]]
        nsrc = len(amp)
        pre = o["pre"]  # pre-roll: clean unless the 2 frames before carry other speech
        if p["on"] - pre < 0 or np.any(amp[max(0, p["on"] - pre):p["on"]] > o["onset"]):
            pre = 0
        if k == 0:
            t = pre
        else:
            prev = P[k - 1]
            g = o["gap"]
            if prev.get("hook") and not p.get("hook"):
                g = o["hook_gap"]
            elif ending and k == n - 1 and n > 2 and not prev.get("inner"):
                g = o["end_gap"]
            t = onsetTL[-1] + (prev["e4"] - prev["on"]) + g
        onsetTL.append(t)
        if p.get("hook") and (k + 1 >= n or not P[k + 1].get("hook")):
            tail_end = p["end"] + o["hook_tail"]
        elif k == n - 1:
            tail_end = p["end"] + o["last_tail"]
        else:
            tail_end = p["end"] + o["tail"]
        stop = p["end"] + 1  # never run the tail into another sound (prompter / other take)
        while stop < min(nsrc, tail_end + 1) and amp[stop] <= o["pause_lvl"] * 1.4:
            stop += 1
        tail_end = max(p["end"], min(tail_end, stop - 1, nsrc - 1))
        a_in, a_out = p["on"] - pre, tail_end + 1
        clips_a.append(dict(src=p["src"], tl=t - pre, sin=a_in, sout=a_out, name="A%02d" % (k + 1)))

    # picture: straight cut on the first letter; L after the hook; picture-first before the closing line;
    # a few J / L for variety (cutting.md و)
    cut = [0]
    for k in range(1, n):
        prev = P[k - 1]
        off = 0
        if prev.get("hook") and not P[k].get("hook"):
            off = -3
        elif ending and k == n - 1 and n > 2 and not prev.get("inner"):
            off = -o["end_lcut"]
        elif o.get("jl_variety") and k % 6 == 3:
            off = 2 if (k // 6) % 2 == 0 else -3
        cut.append(onsetTL[k] + off)
    cut.append(max(c["tl"] + c["sout"] - c["sin"] for c in clips_a))
    for k in range(1, n):
        if cut[k] - cut[k - 1] < o["min_shot"]:
            cut[k] = max(cut[k], min(cut[k - 1] + o["min_shot"], onsetTL[k] + 3))
    for k, p in enumerate(P):
        nsrc = len(amps[p["src"]])
        s_in = max(0, p["on"] + (cut[k] - onsetTL[k]))
        dur = cut[k + 1] - cut[k]
        s_out = min(s_in + dur, nsrc)
        clips_v.append(dict(src=p["src"], tl=cut[k], sin=s_in, sout=s_out, name="V%02d" % (k + 1)))
        if dur < o["min_shot"]:
            markers.append(dict(t=cut[k], name="Short shot %d f" % dur, comment="under the 30-frame minimum"))
    last_end = [-1, -1]  # alternate audio tracks so overlapping tails never collide
    for c in clips_a:
        tr = 0 if c["tl"] >= last_end[0] else (1 if c["tl"] >= last_end[1] else int(last_end[1] < last_end[0]))
        c["track"] = tr
        last_end[tr] = c["tl"] + c["sout"] - c["sin"]
    seen = set()
    for k, p in enumerate(P):
        c = plan["cands"][p["cand"]]
        if c.get("review") and p["cand"] not in seen:
            seen.add(p["cand"])
            markers.append(dict(t=onsetTL[k], name="Check", comment=c.get("why") or "listen"))
    return dict(audio=clips_a, video=clips_v, markers=markers, duration=int(cut[-1]), pieces=P, onsets=onsetTL)


PATH_SAFE = "/&'()!,;=+@$~-_.[]"


def pathurl(p):
    p = os.path.abspath(p).replace("\\", "/")
    if re.match(r"^[A-Za-z]:/", p):
        return escape("file://localhost/" + p[0] + "%3a" + urllib.parse.quote(p[2:], safe=PATH_SAFE))
    return escape("file://localhost" + urllib.parse.quote(p, safe=PATH_SAFE))


def rate_xml(fps):
    tb = int(round(fps))
    return "<rate><timebase>%d</timebase><ntsc>%s</ntsc></rate>" % (tb, "TRUE" if abs(fps - tb) > 0.01 else "FALSE")


def write_xml(plan, tl, path, seq_name):
    S = list(plan["sources"])
    vids = plan.get("videos") or ([dict(plan["video"], s0=-10 ** 9, s1=10 ** 9)] if plan.get("video") else [])
    if vids:  # cut-only: picture from the camera clip(s) under each moment
        base = len(S)
        S.extend(vids)

        def to_cams(clips, cams, fallback):
            """Re-point clips (in guide-sound frames) at the camera file(s) under them. fallback=True: stretches
            no camera covers stay on the guide layer (sound); False: they take the nearest camera (picture)."""
            out = []
            for c in clips:
                segs = sorted((max(c["sin"], vids[j]["s0"]), min(c["sout"], vids[j]["s1"]), j)
                              for j in cams if min(c["sout"], vids[j]["s1"]) > max(c["sin"], vids[j]["s0"]))
                pieces, at = [], c["sin"]
                for lo, hi, j in segs:  # no overlaps, no holes: each clip is fully covered
                    lo = max(lo, at)
                    if lo > at:
                        pieces.append([at, lo, None])
                    if hi > lo:
                        pieces.append([lo, hi, j])
                        at = hi
                if at < c["sout"]:
                    pieces.append([at, c["sout"], None])
                if not fallback:
                    if not any(j is not None for _, _, j in pieces):
                        j = min(cams, key=lambda j: max(vids[j]["s0"] - c["sout"], c["sin"] - vids[j]["s1"], 0))
                        pieces = [[c["sin"], c["sout"], j]]
                    else:  # holes take the camera next to them
                        for k, pc in enumerate(pieces):
                            if pc[2] is None:
                                pc[2] = next((q[2] for q in pieces[k + 1:] + pieces[:k][::-1] if q[2] is not None))
                merged = []
                for pc in pieces:
                    if merged and merged[-1][2] == pc[2] and merged[-1][1] == pc[0]:
                        merged[-1][1] = pc[1]
                    else:
                        merged.append(pc)
                for n, (lo, hi, j) in enumerate(merged):
                    nm = c["name"] + ("" if len(merged) == 1 else "-%d" % (n + 1))
                    if j is None:
                        out.append(dict(c, tl=c["tl"] + lo - c["sin"], sin=lo, sout=hi, name=nm))
                        continue
                    v = vids[j]
                    off, vf = v.get("offset", 0), v["frames"]
                    out.append(dict(c, src=base + j, tl=c["tl"] + lo - c["sin"], sin=max(0, min(vf - 1, lo + off)),
                                    sout=max(1, min(vf, hi + off)), name=nm))
            return out

        tl = dict(tl, video=to_cams(tl["video"], list(range(len(vids))), False))
        if plan.get("original_sound"):  # sound from the camera's own audio, not from the guide layer
            snd = [j for j, v in enumerate(vids) if v.get("has_audio", True)]
            if snd:
                tl = dict(tl, audio=to_cams(tl["audio"], snd, True))
    vs = next((s for s in S if s["has_video"]), S[0])
    R = rate_xml(vs["fps"])
    written = set()

    def file_el(si):
        s = S[si]
        fid = "file-%d" % (si + 1)
        if fid in written:
            return '<file id="%s"/>' % fid
        written.add(fid)
        vid = ""
        if s["has_video"]:
            vid = ("<video><samplecharacteristics>%s<width>%d</width><height>%d</height><anamorphic>FALSE</anamorphic>"
                   "<pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance>"
                   "</samplecharacteristics></video>") % (rate_xml(s["fps"]), s["width"], s["height"])
        return ('<file id="%s"><name>%s</name><pathurl>%s</pathurl>%s<duration>%d</duration>'
                '<timecode>%s<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>'
                '<media>%s<audio><samplecharacteristics><depth>16</depth><samplerate>%d</samplerate></samplecharacteristics>'
                '<channelcount>%d</channelcount></audio></media></file>') % (
            fid, escape(s["name"]), pathurl(s["path"]), rate_xml(s["fps"]), s["frames"], rate_xml(s["fps"]), vid,
            48000, s["channels"])

    L = []
    A = L.append
    A('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="4">')
    A('<sequence id="sequence-1"><name>%s</name><duration>%d</duration>%s' % (escape(seq_name), tl["duration"], R))
    A('<timecode>%s<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>' % R)
    A('<media><video><format><samplecharacteristics>%s<width>%d</width><height>%d</height><anamorphic>FALSE</anamorphic>'
      '<pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance><colordepth>24</colordepth>'
      '</samplecharacteristics></format><track>' % (R, vs["width"], vs["height"]))
    for i, c in enumerate(tl["video"]):
        if not S[c["src"]]["has_video"]:
            continue
        A('<clipitem id="v-%d"><name>%s</name><enabled>TRUE</enabled><duration>%d</duration>%s'
          '<start>%d</start><end>%d</end><in>%d</in><out>%d</out>%s</clipitem>' % (
              i + 1, c["name"], S[c["src"]]["frames"], R, c["tl"], c["tl"] + c["sout"] - c["sin"], c["sin"], c["sout"],
              file_el(c["src"])))
    A('<enabled>TRUE</enabled><locked>FALSE</locked></track></video>')
    A('<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth>'
      '<samplerate>48000</samplerate></samplecharacteristics></format>')
    for tr in (0, 1):
        for ch in (1, 2):
            A('<track currentExplodedTrackIndex="%d" totalExplodedTrackCount="2" premiereTrackType="Stereo">' % (ch - 1))
            for i, c in enumerate(tl["audio"]):
                if c["track"] != tr:
                    continue
                srcch = min(ch, S[c["src"]]["channels"])
                A('<clipitem id="a-%d-%d" premiereChannelType="stereo"><name>%s</name><enabled>TRUE</enabled>'
                  '<duration>%d</duration>%s<start>%d</start><end>%d</end><in>%d</in><out>%d</out>%s'
                  '<sourcetrack><mediatype>audio</mediatype><trackindex>%d</trackindex></sourcetrack>'
                  '<link><linkclipref>a-%d-1</linkclipref><mediatype>audio</mediatype><trackindex>%d</trackindex>'
                  '<clipindex>1</clipindex><groupindex>1</groupindex></link>'
                  '<link><linkclipref>a-%d-2</linkclipref><mediatype>audio</mediatype><trackindex>%d</trackindex>'
                  '<clipindex>1</clipindex><groupindex>1</groupindex></link></clipitem>' % (
                      i + 1, ch, c["name"], S[c["src"]]["frames"], R, c["tl"], c["tl"] + c["sout"] - c["sin"],
                      c["sin"], c["sout"], file_el(c["src"]), srcch, i + 1, tr * 2 + 1, i + 1, tr * 2 + 2))
            A('<enabled>TRUE</enabled><locked>FALSE</locked><outputchannelindex>%d</outputchannelindex></track>' % ch)
    A('</audio></media>')
    for m in tl["markers"]:
        A('<marker><name>%s</name><comment>%s</comment><in>%d</in><out>-1</out></marker>' % (
            escape(m["name"]), escape(m.get("comment", "")), m["t"]))
    A('</sequence></xmeml>')
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(L))


def build(plan, xml_path, keep=None, seq_name=None, ending=True):
    tl = plan_timeline(plan, keep, ending)
    name = seq_name or (os.path.splitext((plan.get("video") or plan["sources"][-1])["name"])[0] + "_CUT")
    write_xml(plan, tl, xml_path, name)
    fps = plan["sources"][0]["fps"]
    level = (plan.get("raw") or plan["amps"])[0]
    return dict(xml=os.path.abspath(xml_path), sequence=name, pieces=len(tl["pieces"]), duration_frames=tl["duration"],
                duration_sec=round(tl["duration"] / fps, 2), markers=len(tl["markers"]),
                picture=dict(seconds=round(len(level) / fps, 2), curve=curve(level, fps),
                             pieces=[[round(c["sin"] / fps, 3), round((c["sout"] - c["sin"]) / fps, 3)] for c in tl["video"]]))


def summary(plan):
    C = plan["cands"]
    return dict(sources=[s["name"] for s in plan["sources"]], fps=plan["sources"][0]["fps"],
                takes=len(C), kept=sum(1 for c in C if c["keep"]), pieces=len(plan["pieces"]),
                info=plan["info"], seconds=plan["seconds"], smart=plan["smart"])


# ----------------------------------------------------------------------------- automatic guide (Gemini round trip)
def raw_mix(clips, out):
    """The untouched sound of the selected camera clips, laid exactly as on the timeline (gaps = silence), as one MP3.
    Read straight from the camera files, so nothing has to be rendered in Premiere."""
    SR, BPF = 48000, 4  # 16-bit stereo
    cams, seen = [], set()
    for c in clips:
        if not c.get("path") or c.get("start") is None:
            continue
        info = probe(c["path"], need_audio=False)
        if not info["has_audio"]:
            continue
        key = (os.path.abspath(c["path"]).lower(), round(float(c["start"]), 3))
        if key in seen:
            continue
        seen.add(key)
        st, i = float(c["start"]), float(c.get("in") or 0)
        en = float(c["end"]) if c.get("end") is not None else st + info["duration"] - i
        if en > st:
            cams.append((st, en, i, c["path"]))
    if not cams:
        raise RuntimeError("The selected clips have no sound to send.")
    cams.sort(key=lambda x: x[0])
    t0, t1 = cams[0][0], max(c[1] for c in cams)
    total = int(round((t1 - t0) * SR))
    kbps = int(max(32, min(128, 90e6 * 8 / 1000 / max(1.0, t1 - t0))))  # stays under Gemini's 100 MB per file
    enc = subprocess.Popen([FFMPEG, "-y", "-v", "error", "-f", "s16le", "-ar", str(SR), "-ac", "2", "-i", "-",
                            "-c:a", "libmp3lame", "-b:a", "%dk" % kbps, out],
                           stdin=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=NOWIN)
    pos = 0  # samples written so far
    meter = Meter(SR)

    def put(buf):
        enc.stdin.write(buf)
        meter.add(buf)

    def silence(n):
        while n > 0:
            k = min(n, SR * 10)
            put(b"\0" * (k * BPF))
            n -= k

    for st, en, i, path in cams:
        a, b = int(round((st - t0) * SR)), int(round((en - t0) * SR))
        if b <= pos:  # fully under a clip that is already in
            continue
        if a < pos:  # overlap: the earlier clip keeps the sound
            i += (pos - a) / SR
            a = pos
        silence(a - pos)
        pos, need = a, (b - a) * BPF
        dec = subprocess.Popen([FFMPEG, "-v", "error", "-ss", "%.6f" % i, "-i", path, "-t", "%.6f" % ((b - a) / SR), "-vn",
                                "-ac", "2", "-ar", str(SR), "-f", "s16le", "-"],
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=NOWIN)
        while need > 0:
            buf = dec.stdout.read(min(need, SR * BPF * 5))
            if not buf:
                break
            put(buf)
            need -= len(buf)
            progress(100.0 * (b - need / BPF) / total, "Exporting the sound")
        dec.stdout.close()
        if dec.wait() != 0 or need > (b - a) * BPF * 0.99:
            enc.stdin.close()
            enc.wait()
            raise RuntimeError("Audio decoding failed. Check the source clips.")
        if need % BPF:
            put(b"\0" * (need % BPF))
            need -= need % BPF
        silence(need // BPF)
        pos = b
    enc.stdin.close()
    err = enc.stderr.read().decode("utf8", "replace")
    if enc.wait() != 0:
        raise RuntimeError("Could not write the MP3: " + err[-300:])
    return dict(mp3=os.path.abspath(out), t0=t0, duration=total / SR, samples=total, clips=len(cams), kbps=kbps,
                bytes=os.path.getsize(out), curve=curve(meter.level(), 100))


def curve(level, rate, hz=12.5):
    """The loudness of a recording for the picture in the panel: hz bytes a second, 0 = the room, 255 = the loudest speech."""
    level = np.asarray(level, np.float64)
    if not len(level):
        return dict(hz=hz, env="")
    hz = min(hz, 90000.0 * rate / len(level))  # a very long recording gets fewer, wider steps
    n = int(math.ceil(len(level) * hz / rate - 1e-6))
    top = np.maximum.reduceat(level, np.minimum((np.arange(n) * rate / hz + 1e-6).astype(np.int64), len(level) - 1))
    low, high = np.percentile(top, [10, 99.2])
    low = min(low, high * 0.15)
    v = np.clip((top - low) / (high - low), 0, 1) ** 0.6 if high > 0.05 else top * 0
    return dict(hz=round(hz, 4), env=base64.b64encode((v * 255).astype(np.uint8).tobytes()).decode("ascii"))


class Meter:
    """Loudness 100 times a second of the 16-bit stereo sound that passes through, without reading it twice."""
    def __init__(self, sr):
        self.size, self.rest, self.out = sr // 100 * 4, b"", []

    def add(self, buf):
        buf = self.rest + buf
        n = len(buf) // self.size
        self.rest = buf[n * self.size:]
        if n:
            x = np.frombuffer(buf, np.int16, n * self.size // 2).reshape(n, -1).astype(np.float32)
            self.out.append(np.sqrt((x * x).mean(axis=1)) / 327.68)

    def level(self):
        return np.concatenate(self.out) if self.out else np.zeros(0)


def envelope(path, hz=100, sr=8000):
    x = np.frombuffer(run([FFMPEG, "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"]), np.float32)
    k = sr // hz
    n = len(x) // k
    return np.sqrt((x[:n * k].reshape(n, k).astype(np.float64) ** 2).mean(axis=1)) * 100.0


def is_guide(path):
    """A guide has long stretches of digital silence (what Gemini muted); a recording always has room noise."""
    e = envelope(path)
    return len(e) > 0 and sum(b - a for a, b in runs(e < 0.02) if b - a >= 50) / len(e) > 0.2


def rescue_guide(raw, guide, out, samples, guide_on=0.02, hz=100, custom=False):
    """Gemini sometimes deletes the unwanted parts instead of muting them, or its file drifts. What it kept is still our
    own sound, so every half second of it is looked up in the recording by its waveform, and a proper guide is made:
    the recording itself, silent wherever nothing of the returned file belongs. None = it is not our sound."""
    import wave
    sr = 2000
    dec = lambda p: np.frombuffer(run([FFMPEG, "-v", "error", "-i", p, "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"]),
                                  np.float32).astype(np.float64)
    R, G = dec(raw), dec(guide)
    win, hop, k = sr // 2, sr // 8, sr // hz
    if len(R) < win * 2 or len(G) < win * 2:
        return None
    size = 1 << int(np.ceil(np.log2(len(R) + win)))
    FR = np.fft.rfft(R, size)
    E = np.concatenate([[0.0], np.cumsum(R * R)])
    n = len(R) // k
    owner, score = np.full(len(G) // k + 1, -1, np.int64), np.zeros(len(G) // k + 1)
    asked = found = 0
    last = None
    for a in range(0, len(G) - win + 1, hop):
        w = G[a:a + win]
        if np.sqrt((w * w).mean()) * 100 < 0.3:
            continue
        if asked >= 30 and found < 0.3 * asked:  # clearly some other sound
            return None
        nw, asked, hit = np.sqrt((w * w).sum()), asked + 1, None

        def at(pos):
            if pos < 0 or pos + win > len(R):
                return 0.0
            return float((R[pos:pos + win] * w).sum() / (nw * np.sqrt(max(E[pos + win] - E[pos], 1e-9))))

        if last is not None:  # the same shift as just before, almost always
            c, pos = max((at(a + last + d), a + last + d) for d in range(-4, 5))
            if c > 0.8:
                hit = (c, pos)
        if hit is None:
            c = np.fft.irfft(FR * np.conj(np.fft.rfft(w, size)), size)[:len(R) - win + 1]
            c = c / (nw * np.sqrt(np.maximum(E[win:] - E[:-win], 1e-3)))
            pos = int(np.argmax(c))
            if c[pos] > 0.6:
                hit = (float(c[pos]), pos)
        if hit is None:
            continue
        found, last = found + 1, hit[1] - a
        for f in range(a // k, (a + win) // k):  # the window that fits best decides for each hundredth of a second
            if hit[0] > score[f]:
                score[f], owner[f] = hit[0], last
    if asked < 4 or found < 0.8 * asked:
        return None
    keep = np.zeros(n + 1, bool)
    for f in np.where(owner != -1)[0]:
        g = G[f * k:(f + 1) * k]
        if len(g) and np.sqrt((g * g).mean()) * 100 > guide_on:
            t = int(round((f * k + owner[f]) / k))
            if 0 <= t < n:
                keep[t] = True
    for a, b in runs(~keep[:n]):  # rounding leaves pinholes, they are not cuts
        if b - a <= 4 and a > 0 and b < n:
            keep[a:b] = True
    env = np.sqrt((R[:n * k].reshape(n, k) ** 2).mean(axis=1)) * 100
    loud = env > 0.2
    kept = float((loud & keep[:n]).sum()) / max(1, int(loud.sum()))
    if kept < 0.01 or int((loud & ~keep[:n]).sum()) < (4 if custom else 0.03 * loud.sum()):
        return None
    pcm = np.frombuffer(run([FFMPEG, "-v", "error", "-i", raw, "-vn", "-ac", "2", "-ar", "48000", "-f", "s16le", "-"]), np.int16)
    pcm = pcm[:len(pcm) // 2 * 2].reshape(-1, 2)[:samples]
    mask = np.repeat(keep[:n], 48000 // hz)[:len(pcm)]
    pcm = pcm[:len(mask)] * mask[:, None].astype(np.int16)
    with wave.open(out, "wb") as f:
        f.setnchannels(2)
        f.setsampwidth(2)
        f.setframerate(48000)
        f.writeframes(pcm.tobytes())
        f.writeframes(b"\0" * 4 * (samples - len(pcm)))
    return dict(guide=os.path.abspath(out), match=round(found / asked, 3), lag=0.0, fixed=True, rescued=True,
                kept=round(kept, 3), sent_sec=round(len(R) / sr, 2), got_sec=round(len(G) / sr, 2))


def guide_check(raw, guide, out, guide_on=0.02, hz=100, samples=None, custom=False):
    """The normal check first. A file that fails only because its timing moved is rebuilt from the recording."""
    try:
        return guide_fits(raw, guide, out, guide_on, hz, samples, custom)
    except RuntimeError:
        fixed = rescue_guide(raw, guide, out, samples, guide_on, hz, custom) if samples else None
        if not fixed:
            raise
        return fixed


def guide_fits(raw, guide, out, guide_on=0.02, hz=100, samples=None, custom=False):
    """Is the file that came back really the sound we sent, with parts muted, on the same timeline?
    A constant shift or a different length is repaired; anything else is refused (wrong cuts are worse than no cuts)."""
    R, G = envelope(raw, hz), envelope(guide, hz)
    dr, dg = len(R) / hz, len(G) / hz
    if len(G) < hz:
        raise RuntimeError("The file from Gemini is empty.")
    on = np.where(G > guide_on)[0]
    heard = max(1, int((R > 0.2).sum()))
    kept = float((G > 0.2).sum()) / heard
    if len(on) < hz or (not custom and kept < 0.01):
        raise RuntimeError("Gemini returned a silent file. Run it again.")
    if not custom and kept > 0.97:
        raise RuntimeError("Gemini returned the sound without muting anything. Run it again.")
    lr, lg = np.log10(R + 0.05), np.log10(G + 0.05)

    def best_lag(idx, span=300):
        g, best = lg[idx], (-2.0, 0)
        for lag in range(-span, span + 1):  # lag > 0: the guide is late
            j = idx - lag
            m = (j >= 0) & (j < len(lr))
            if m.sum() < max(50, 0.5 * len(idx)):
                continue
            a, b = g[m], lr[j[m]]
            sa, sb = a.std(), b.std()
            if sa < 1e-6 or sb < 1e-6:
                continue
            c = float(((a - a.mean()) * (b - b.mean())).mean() / (sa * sb))
            if c > best[0]:
                best = (c, lag)
        return best

    corr, lag = best_lag(on)
    parts = [best_lag(p) for p in np.array_split(on, 6) if len(p) >= 3 * hz]
    off = [l for c, l in parts if c > 0.6 and abs(l - lag) > 10]
    if off:  # checked first: a drifting file also has a poor overall match
        raise RuntimeError("The timing inside Gemini's file drifts (by %.1f s), so cuts would land in the wrong place. "
                           "Run it again." % (max(abs(l - lag) for l in off) / hz))
    if corr < 0.6:
        raise RuntimeError("The file from Gemini does not match the sound that was sent (match %d%%). Run it again."
                           % round(max(0, corr) * 100))
    fixed, path = False, guide
    if samples is not None:
        # Use the exact exported sample count, not the duration of the MP3 container.
        # Preserve silence at both ends, without stretching the intervening audio.
        import wave
        sr = 48000
        if samples < 1 or abs(samples / sr - dr) > 0.1 or abs(dg - dr) > abs(lag) / hz + 0.2:
            raise RuntimeError("Guide duration does not match the source timeline.")
        if custom:
            # A single unwanted interjection can cover much less than 3% of a recording.
            a, b = max(0, -lag), max(0, lag)
            n = min(len(R) - a, len(G) - b)
            muted = (R[a:a+n] > 0.2) & (G[b:b+n] <= guide_on)
            if int(muted.sum()) < 4:
                raise RuntimeError("Guide returned without muting any source audio.")
        delta = round(lag * sr / hz)
        filters = ["aresample=48000"]
        if delta > 0:
            filters.append("atrim=start_sample=%d" % delta)
        elif delta < 0:
            filters.append("adelay=%dS:all=1" % -delta)
        filters += ["apad=whole_len=%d" % samples, "atrim=end_sample=%d" % samples, "asetpts=N/SR/TB"]
        run([FFMPEG, "-y", "-v", "error", "-i", guide, "-map", "0:a:0", "-vn",
             "-af", ",".join(filters), "-ar", str(sr), "-ac", "2", "-c:a", "pcm_s16le", out])
        with wave.open(out, "rb") as wav:
            if wav.getframerate() != sr or wav.getnframes() != samples:
                raise RuntimeError("Guide duration does not match the source timeline.")
        fixed, path = bool(lag or abs(dg - dr) > 0.01), out
    elif abs(lag) >= 2 or abs(dg - dr) > 0.1:
        f = ("atrim=start=%.3f,asetpts=PTS-STARTPTS," % (lag / hz)) if lag > 0 else \
            ("adelay=%d:all=1," % round(-lag * 1000 / hz)) if lag < 0 else ""
        run([FFMPEG, "-y", "-v", "error", "-i", guide, "-vn", "-af", f + "apad", "-t", "%.3f" % probe(raw)["duration"],
             "-c:a", "libmp3lame", "-b:a", "128k", out])
        fixed, path = True, out
    return dict(guide=os.path.abspath(path), match=round(corr, 3), lag=lag / hz, fixed=fixed, kept=round(kept, 3),
                sent_sec=round(dr, 2), got_sec=round(dg, 2))


# ----------------------------------------------------------------------------- cli
def main():
    ap = argparse.ArgumentParser()
    sp = ap.add_subparsers(dest="cmd", required=True)
    a = sp.add_parser("analyze")
    a.add_argument("sources", nargs="+")
    a.add_argument("--out", required=True)
    a.add_argument("--smart", action="store_true")
    a.add_argument("--hook", action="store_true")
    a.add_argument("--threshold", type=float, default=None)
    a.add_argument("--model", default=None)
    a.add_argument("--opts", default=None, help="JSON overrides for DEF")
    a.add_argument("--srt", default=None, help='JSON {"source index": "path.srt"} — manual transcript per clip')
    a.add_argument("--drop", default="2", help="comma list of SRT speaker numbers to cut (the prompter)")
    s = sp.add_parser("srtinfo")
    s.add_argument("srt")
    k = sp.add_parser("cut", help="sound already prepared: cut silences + J/L, picture from the camera file")
    k.add_argument("--clips", required=True, help='JSON [{"path":..., "start": s, "in": s}] — the picture and the sound')
    k.add_argument("--xml", required=True)
    k.add_argument("--plan", default=None)
    k.add_argument("--name", default=None)
    k.add_argument("--opts", default=None)
    k.add_argument("--no-ending", action="store_true")
    k.add_argument("--frame", default=None, help="WxH of the editor's sequence (the new sequence copies it)")
    k.add_argument("--fps", type=float, default=None, help="sequence frame rate, used when the A-roll is sound only")
    m = sp.add_parser("mergespk", help="add 'Speaker N:' from a TurboScribe TXT (with speakers) to an SRT")
    m.add_argument("srt")
    m.add_argument("txt")
    m.add_argument("--out", required=True)
    q = sp.add_parser("roles", help="which of these sound files are guides (muted parts) and which are recordings")
    q.add_argument("--paths", required=True)
    r = sp.add_parser("rawmix", help="the untouched sound of the selected clips as one MP3")
    r.add_argument("--clips", required=True)
    r.add_argument("--out", required=True)
    g = sp.add_parser("guidecheck", help="check (and align) the guide that came back from Gemini")
    g.add_argument("--raw", required=True)
    g.add_argument("--guide", required=True)
    g.add_argument("--out", required=True)
    g.add_argument("--samples", type=int)
    g.add_argument("--custom", action="store_true")
    b = sp.add_parser("build")
    b.add_argument("--plan", required=True)
    b.add_argument("--xml", required=True)
    b.add_argument("--keep", default=None, help="comma list of take ids (default: engine's choice)")
    b.add_argument("--name", default=None)
    b.add_argument("--no-ending", action="store_true")
    b.add_argument("--opts", default=None)
    args = ap.parse_args()
    for field in ("clips", "paths"):
        if getattr(args, field, None) == "-":
            setattr(args, field, sys.stdin.buffer.read().decode("utf8"))
    if args.cmd == "analyze":
        o = dict(DEF)
        if args.opts:
            o.update(json.loads(args.opts))
        plan = analyze(args.sources, o, smart=args.smart, hook=args.hook, manual_thr=args.threshold,
                       whisper_model=args.model, srt=json.loads(args.srt) if args.srt else None,
                       drop=[x.strip() for x in (args.drop or "").split(",")])
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(plan, f, ensure_ascii=False)
        print(json.dumps(dict(ok=True, plan=os.path.abspath(args.out), **summary(plan)), ensure_ascii=False))
    elif args.cmd == "cut":
        o = dict(DEF)
        if args.opts:
            o.update(json.loads(args.opts))
        clips, seen, infos = [], set(), {}
        for c in json.loads(args.clips):
            if not c.get("path"):
                continue
            key = (os.path.abspath(c["path"]).lower(), None if c.get("start") is None else round(float(c["start"]), 3))
            if key in seen:
                continue
            seen.add(key)
            if key[0] not in infos:
                infos[key[0]] = probe(c["path"], need_audio=False)
            c["info"] = infos[key[0]]
            clips.append(c)
        # picture = a file with video that sits on a video track; sound = audio-only file, or a clip that is
        # selected on the timeline only as audio (a sound layer exported as .mp4)
        def is_pic(c):
            if c.get("role"):  # the panel already knows: A-roll ("source", may be sound only) or the guide
                return c["role"] == "source"
            t = c.get("types")
            return c["info"]["has_video"] and (not t or "Video" in t)
        vids = [c for c in clips if is_pic(c)]
        auds = [c for c in clips if not is_pic(c)]
        if not vids:
            raise RuntimeError("No camera video in the selection. Select the video clip(s) and your sound layer.")
        if len(auds) != 1:
            raise RuntimeError("Select one sound layer with the video clip(s) (found %d sound clips)." % len(auds))
        a = auds[0]
        timed = a.get("start") is not None and all(v.get("start") is not None for v in vids)
        if not timed:  # picked in the Project panel: no positions, so take the camera file that matches the sound's length
            vids = [min(vids, key=lambda v: abs(v["info"]["duration"] - a["info"]["duration"]))]
        vids.sort(key=lambda v: v.get("start") or 0)
        if not any(v["info"]["has_video"] for v in vids):  # sound-only A-roll: frames of the editor's sequence
            for v in vids:
                f = args.fps or v["info"]["fps"]
                v["info"] = dict(v["info"], fps=f, frames=int(round(v["info"]["duration"] * f)))
                if args.frame:
                    v["info"]["width"], v["info"]["height"] = [int(x) for x in args.frame.lower().split("x")]
        fps = vids[0]["info"]["fps"]
        cams = []
        for v in vids:
            if not timed:
                cams.append(dict(info=v["info"], offset=0, s0=-10 ** 9, s1=10 ** 9))
                continue
            a0 = a["start"] - a.get("in", 0)  # timeline time of the sound file's first frame
            end = v.get("end")
            if end is None:
                end = v["start"] + v["info"]["duration"] - v.get("in", 0)
            cams.append(dict(info=v["info"], offset=int(round((a0 - (v["start"] - v.get("in", 0))) * fps)),
                             s0=int(round((v["start"] - a0) * fps)), s1=int(round((end - a0) * fps))))
        # the sound must be under at least one camera clip
        if timed and not any(c["s1"] > 0 and c["s0"] < a["info"]["duration"] * fps for c in cams):
            raise RuntimeError("The sound layer does not sit under any of the selected video clips on the timeline.")
        plan = analyze_cut(cams, a["path"], o)
        if args.frame:
            plan["frame"] = [int(x) for x in args.frame.lower().split("x")]
        off = cams[0]["offset"]
        if args.plan:
            with open(args.plan, "w", encoding="utf-8") as f:
                json.dump(plan, f, ensure_ascii=False)
        r = build(plan, args.xml, None, args.name, not args.no_ending)
        print(json.dumps(dict(ok=True, video=" + ".join(c["info"]["name"] for c in cams), videos=len(cams),
                              audio=a["info"]["name"], offset=off, original_sound=plan["original_sound"],
                              gain=plan["info"]["gain"], **r), ensure_ascii=False))
    elif args.cmd == "roles":
        print(json.dumps(dict(ok=True, guide={p: bool(is_guide(p)) for p in json.loads(args.paths)}), ensure_ascii=False))
    elif args.cmd == "rawmix":
        print(json.dumps(dict(ok=True, **raw_mix(json.loads(args.clips), args.out)), ensure_ascii=False))
    elif args.cmd == "guidecheck":
        print(json.dumps(dict(ok=True, **guide_check(args.raw, args.guide, args.out,
                         samples=args.samples, custom=args.custom)), ensure_ascii=False))
    elif args.cmd == "mergespk":
        print(json.dumps(dict(ok=True, **merge_speakers(args.srt, args.txt, args.out)), ensure_ascii=False))
    elif args.cmd == "srtinfo":
        cues, labeled = parse_srt(args.srt)
        spk = {}
        for c in cues:
            if labeled and c["spk"] is not None:
                d = spk.setdefault(c["spk"], dict(lines=0, sample=""))
                d["lines"] += 1
                if len(d["sample"]) < 40 and len(c["text"]) > len(d["sample"]):
                    d["sample"] = c["text"][:60]
        print(json.dumps(dict(ok=True, lines=len(cues), labeled=labeled, speakers=spk,
                              end=round(cues[-1]["e"], 2) if cues else 0), ensure_ascii=False))
    else:
        with open(args.plan, encoding="utf-8") as f:
            plan = json.load(f)
        if args.opts:
            plan["options"].update(json.loads(args.opts))
        keep = None
        if args.keep is not None:
            keep = set(int(x) for x in args.keep.split(",") if x.strip() != "")
        print(json.dumps(dict(ok=True, **build(plan, args.xml, keep, args.name, not args.no_ending)), ensure_ascii=False))


if __name__ == "__main__":
    try:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8")
            sys.stderr.reconfigure(encoding="utf-8")
        main()
    except Exception as ex:
        import traceback
        traceback.print_exc()
        print(json.dumps(dict(ok=False, error=str(ex)), ensure_ascii=False))
        sys.exit(1)
