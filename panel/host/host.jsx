// LJ Smart Cut — Premiere Pro host side (ExtendScript, ES3)

function ljstudio_q(s) {
    s = String(s);
    s = s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
    return '"' + s + '"';
}

function ljstudio_ser(v) {
    if (v === null || v === undefined) return "null";
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (typeof v === "string") return ljstudio_q(v);
    if (v instanceof Array) {
        var a = [];
        for (var i = 0; i < v.length; i++) a.push(ljstudio_ser(v[i]));
        return "[" + a.join(",") + "]";
    }
    var o = [];
    for (var k in v) if (v.hasOwnProperty(k)) o.push(ljstudio_q(k) + ":" + ljstudio_ser(v[k]));
    return "{" + o.join(",") + "}";
}

function ljstudio_ping() {
    return ljstudio_ser({ok: true, app: app.name, version: app.version, project: app.project ? app.project.name : ""});
}

// Motion values (Scale, Position, Rotation, Anchor...) of a timeline clip, skipping keyframed ones
function ljstudio_motionComp(ti) {
    try {
        for (var c = 0; c < ti.components.numItems; c++) {
            var comp = ti.components[c];
            if (comp && (comp.matchName === "AE.ADBE Motion" || comp.displayName === "Motion")) return comp;
        }
    } catch (e) {}
    return null;
}
function ljstudio_motion(ti) {
    var out = [], comp = ljstudio_motionComp(ti);
    if (!comp) return out;
    for (var k = 0; k < comp.properties.numItems; k++) {
        try {
            var pr = comp.properties[k];
            if (pr.isTimeVarying()) continue;
            var val = pr.getValue();
            if (val === undefined || val === null) continue;
            out.push({i: k, name: pr.displayName, v: val});
        } catch (e) {}
    }
    return out;
}
function ljstudio_norm(p) { return String(p).replace(/\//g, "\\").toLowerCase(); }

// Clips to cut: selected clips in the timeline (in time order), else the selection in the Project panel.
function ljstudio_selection() {
    var out = [], seen = {}, i, seqInfo = null;
    try {
        var seq = app.project.activeSequence;
        if (seq) {
            try { seqInfo = {id: seq.sequenceID, name: seq.name, w: seq.frameSizeHorizontal, h: seq.frameSizeVertical,
                             fps: 254016000000 / Number(seq.timebase)}; } catch (eS) {}
            var sel = seq.getSelection();
            var arr = [], byPath = {};
            for (i = 0; sel && i < sel.length; i++) {
                var ti = sel[i];
                var pi = ti.projectItem;
                if (!pi) continue;  // a title or a graphic drawn on the timeline has no file of its own
                try { if (pi.isOffline && pi.isOffline()) return ljstudio_ser({ok:false,error:"Offline or unsupported selection"}); } catch (eOff) {}
                var p = pi.getMediaPath();
                if (!p && !/\.[a-z0-9]{2,4}$/i.test(String(pi.name))) continue;  // adjustment layer, colour, bars
                if (!p) return ljstudio_ser({ok:false,error:"Offline or unsupported selection"});
                if ((ti.getSpeed && Math.abs(ti.getSpeed()-1)>0.0001) || (ti.isSpeedReversed && ti.isSpeedReversed())) return ljstudio_ser({ok:false,error:"Use normal speed clips"});
                if (ti.disabled && !/_GUIDE(?:_synced)?\./i.test(p)) continue;
                var mt = "";
                try { mt = String(ti.mediaType); } catch (eMt) {}
                var st = ti.start.seconds, key = p + "@" + Math.round(st * 1000);
                if (byPath[key]) {  // the same clip's picture and linked sound: one clip, both types
                    if (mt && ("," + byPath[key].types.join(",") + ",").indexOf("," + mt + ",") < 0) byPath[key].types.push(mt);
                    if (mt === "Video" && !byPath[key].motion.length) byPath[key].motion = ljstudio_motion(ti);
                    continue;
                }
                seen[p] = 1;
                var inS = 0, endS = null;
                try { inS = ti.inPoint.seconds; } catch (eIn) {}
                try { endS = ti.end.seconds; } catch (eEnd) {}
                byPath[key] = {path: p, name: pi.name, start: st, end: endS, "in": inS, types: mt ? [mt] : [], from: "timeline",
                                motion: mt === "Video" ? ljstudio_motion(ti) : []};
                arr.push(byPath[key]);
            }
            arr.sort(function (a, b) { return a.start - b.start; });
            for (i = 0; i < arr.length; i++) out.push(arr[i]);
        }
    } catch (e1) { return ljstudio_ser({ok:false,error:"Cannot read selection"}); }
    if (!out.length) {
        try {
            var vs = app.getCurrentProjectViewSelection();
            for (i = 0; vs && i < vs.length; i++) {
                var it = vs[i];
                if (it.type !== ProjectItemType.CLIP && it.type !== 1) continue;
                var mp = it.getMediaPath();
                if (!mp || seen[mp]) continue;
                seen[mp] = 1;
                out.push({path: mp, name: it.name, from: "project"});
            }
        } catch (e2) {}
    }
    return ljstudio_ser({ok: true, clips: out, seq: seqInfo, project: app.project ? String(app.project.path || "") : "", doc: ljstudio_doc(app.project)});
}

// Cheap fingerprint of what the editor is on (project, sequence, selected clips) — the panel refreshes when it changes
function ljstudio_key() {
    var k = "";
    try {
        k = app.project ? String(app.project.path) : "";
        var seq = app.project.activeSequence;
        if (seq) {
            k += "|" + seq.sequenceID;
            var sel = seq.getSelection();
            for (var i = 0; sel && i < sel.length; i++) {
                try { k += "|" + sel[i].nodeId; } catch (e1) { k += "|" + sel[i].name + "@" + sel[i].start.seconds; }
            }
        }
    } catch (e) {}
    return ljstudio_ser({ok: true, key: k});
}

// What is selected, for one line in the panel: how many clips, and from where to where. The panel asks every second or two,
// so a long selection is read once and then remembered.
var ljstudio_seen = null;
function ljstudio_glance() {
    var o = {ok: true, open: false, n: 0, seconds: 0};
    try {
        var seq = app.project ? app.project.activeSequence : null;
        if (!seq) return ljstudio_ser(o);
        o.open = true;
        var sel = seq.getSelection(), len = sel ? sel.length : 0, key = "", i;
        if (!len) return ljstudio_ser(o);
        if (len > 16) {
            key = [app.project.path, seq.sequenceID, len, sel[0].nodeId, sel[len - 1].nodeId].join("|");
            if (ljstudio_seen && ljstudio_seen.key === key) return ljstudio_ser(ljstudio_seen.o);
        }
        if (len > 150) { o.n = len; o.many = true; }
        else {
            var kinds = {v: {n: 0, a: 1e12, b: 0, ids: {}}, a: {n: 0, a: 1e12, b: 0, ids: {}}};
            for (i = 0; i < len; i++) {
                var ti = sel[i];
                if (!ti || !ti.projectItem) continue;
                var name = String(ti.name), k = String(ti.mediaType) === "Audio" ? kinds.a : kinds.v;
                if (/_GUIDE(?:_synced)?\./i.test(name)) { o.guide = true; continue; }
                if (ti.disabled) continue;
                var s = ti.start.seconds, e = ti.end.seconds, id = name + "@" + Math.round(s * 1000);
                if (s < k.a) k.a = s;
                if (e > k.b) k.b = e;
                if (!k.ids[id]) { k.ids[id] = 1; k.n++; }
            }
            var use = kinds.v.n ? kinds.v : kinds.a;  // a camera clip and its own sound are one clip
            o.n = use.n;
            o.seconds = use.n ? Math.round((use.b - use.a) * 100) / 100 : 0;
        }
        ljstudio_seen = {key: key, o: o};
    } catch (e1) { return ljstudio_ser({ok: false}); }
    return ljstudio_ser(o);
}

function ljstudio_projectDir() {
    try {
        if (app.project && app.project.path) {
            var f = new File(app.project.path);
            if (f.parent && f.parent.exists) return ljstudio_ser({ok: true, dir: f.parent.fsName, name: app.project.name});
        }
    } catch (e) {}
    return ljstudio_ser({ok: true, dir: "", name: ""});
}

function ljstudio_projectPath() {
    try { return ljstudio_ser({ok: true, path: String(app.project.path), name: app.project.name}); } catch (e) { return ljstudio_ser({ok: true, path: "", name: ""}); }
}

// Put the guide on an audio track that is empty under the selected clips (a new track if there is none).
// The camera clips and whatever else is on the timeline are never overwritten.
// A cut can finish an hour after it began. The project it came from is looked up by itself, in front or not.
function ljstudio_doc(p) { try { return p && p.documentID ? String(p.documentID) : ""; } catch (e) { return ""; } }
function ljstudio_proj(path, doc) {
    function same(p) {
        return p && ((path && ljstudio_norm(p.path) === ljstudio_norm(path)) || (doc && ljstudio_doc(p) === String(doc)));
    }
    if (same(app.project)) return app.project;
    try { for (var i = 0; i < app.projects.numProjects; i++) if (same(app.projects[i])) return app.projects[i]; } catch (e) {}
    return null;
}
function ljstudio_where(path, doc, seqId) {
    var p = ljstudio_proj(path, doc);
    return ljstudio_ser({ok: true, open: !!p, sequence: !!(p && ljstudio_seqById(p, seqId))});
}
function ljstudio_active(p) { try { return p.activeSequence ? String(p.activeSequence.sequenceID) : ""; } catch (e) { return ""; } }
function ljstudio_placeGuide(path, seqId, t0, dur, project, doc) {
    var proj = ljstudio_proj(project, doc);
    if (!proj) return ljstudio_ser({ok:false,error:"Project is closed"});
    try {
        var seq = ljstudio_seqById(proj, seqId), bin = ljstudio_findBin(proj, "LJ Smart Cut"), want = ljstudio_norm(path), item = null, i, t, c;
        if (!seq) return ljstudio_ser({ok: false, error: "the sequence is not in this project any more"});
        function find() {
            for (i = 0; i < bin.children.numItems; i++) {
                try { if (ljstudio_norm(bin.children[i].getMediaPath()) === want) return bin.children[i]; } catch (e) {}
            }
            return null;
        }
        item = find();
        if (!item) proj.importFiles([path], true, bin, false);
        for (var tries = 0; tries < 20 && !item; tries++) { item = find(); if (!item) $.sleep(250); }
        if (!item) return ljstudio_ser({ok: false, error: "Premiere did not import the guide"});
        function free() {
            for (t = 1; t < seq.audioTracks.numTracks; t++) {
                var tr = seq.audioTracks[t];
                try { if (tr.isLocked && tr.isLocked()) continue; } catch (e) {}
                if (tr.clips.numItems === 0) return t;
            }
            return -1;
        }
        var k = free();
        if (k < 0) {
            try {
                // Only the sequence in front can get a new track, so the right one is brought there for a moment.
                app.enableQE();
                var was = ljstudio_active(proj);
                if (proj === app.project || ljstudio_norm(proj.path) === ljstudio_norm(app.project.path)) {
                    if (was !== String(seqId)) proj.openSequence(seqId);
                    if (ljstudio_active(proj) === String(seqId)) qe.project.getActiveSequence().addTracks(0, 0, 1, 1, seq.audioTracks.numTracks);
                    if (was && was !== String(seqId)) proj.openSequence(was);
                }
            } catch (eQ) {}
            k = free();
        }
        if (k < 0 || seq.audioTracks[k].clips.numItems) return ljstudio_ser({ok: false, error: "there is no empty audio track under the clips"});
        seq.audioTracks[k].overwriteClip(item, t0);
        for (c = 0; c < seq.audioTracks[k].clips.numItems; c++) {
            try { if (ljstudio_norm(seq.audioTracks[k].clips[c].projectItem.getMediaPath()) === want) {
                var placed = seq.audioTracks[k].clips[c];
                try { placed.disabled = true; } catch (ignored) {}
                return ljstudio_ser({ok: true, muted: !!placed.disabled, track: "A" + (k + 1)});
            } } catch (e2) {}
        }
        return ljstudio_ser({ok: false, error: "Premiere did not place the guide"});
    } catch (e3) {
        return ljstudio_ser({ok: false, error: String(e3)});
    }
}

function ljstudio_findBin(proj, name) {
    var root = proj.rootItem;
    for (var i = 0; i < root.children.numItems; i++) {
        var c = root.children[i];
        if (c && c.type === ProjectItemType.BIN && c.name === name) return c;
    }
    return root.createBin(name);
}

// Import the FCP XML the engine wrote and open the new sequence. The source clips are never modified.
function ljstudio_seqById(proj, id) {
    for (var i = 0; i < proj.sequences.numSequences; i++)
        if (String(proj.sequences[i].sequenceID) === String(id)) return proj.sequences[i];
    return null;
}
function ljstudio_match(proj, found, ctx) {
    var notes = [];
    if (!ctx) return notes;
    var src = ctx.seqId ? ljstudio_seqById(proj, ctx.seqId) : null;
    if (src) {
        try { found.setSettings(src.getSettings()); } catch (e) { notes.push("settings: " + e); }
    }
    var mot = ctx.motion || [], n = 0;
    if (!mot.length) return notes;
    for (var t = 0; t < found.videoTracks.numTracks; t++) {
        var tr = found.videoTracks[t];
        for (var c = 0; c < tr.clips.numItems; c++) {
            var cl = tr.clips[c], p = "";
            try { p = ljstudio_norm(cl.projectItem.getMediaPath()); } catch (e) { continue; }
            var m = null;
            for (var j = 0; j < mot.length; j++) if (ljstudio_norm(mot[j].path) === p) { m = mot[j]; break; }
            if (!m || !m.props.length) continue;
            var comp = ljstudio_motionComp(cl);
            if (!comp) continue;
            for (var k = 0; k < m.props.length; k++) {
                try {
                    var pr = comp.properties[m.props[k].i];
                    if (pr && pr.displayName === m.props[k].name) pr.setValue(m.props[k].v, true);
                } catch (e) {}
            }
            n++;
        }
    }
    if (n) notes.push("motion copied to " + n + " shots");
    return notes;
}

function ljstudio_import(xmlPath, seqName, ctx) {
    try {
        var proj = ctx ? ljstudio_proj(ctx.project, ctx.doc) : null;
        if (!proj) return ljstudio_ser({ok:false,error:"Project is closed"});
        var before = {}, i;
        for (i = 0; i < proj.sequences.numSequences; i++) before[proj.sequences[i].sequenceID] = 1;
        ctx.was = ljstudio_active(proj);
        proj.importFiles([xmlPath], true, ljstudio_findBin(proj, "LJ Smart Cut"), false);
        return ljstudio_landed({ids: before, was: ctx.was}, seqName, ctx);
    } catch (e) {
        return ljstudio_ser({ok: false, error: String(e)});
    }
}
// The imported sequence can show up a moment later. The panel asks again, so Premiere is never held up.
function ljstudio_landed(before, seqName, ctx) {
    try {
        var proj = ljstudio_proj(ctx.project, ctx.doc), found = null;
        if (!proj) return ljstudio_ser({ok:false,error:"Project is closed"});
        for (var i = 0; i < proj.sequences.numSequences; i++) {
            var s = proj.sequences[i];
            if (before.ids[s.sequenceID]) continue;
            if (!found || s.name === seqName) found = s;
        }
        if (!found) return ljstudio_ser({ok: false, pending: true, before: before, error: "Premiere did not make a sequence from the XML."});
        var notes = ljstudio_match(proj, found, ctx), here = !before.was || before.was === String(ctx.seqId);
        var front = ljstudio_norm(proj.path) === ljstudio_norm(app.project.path);
        // Someone who went on to edit something else keeps their timeline.
        if (here && front) proj.openSequence(found.sequenceID);
        else if (before.was && ljstudio_active(proj) !== before.was) proj.openSequence(before.was);
        return ljstudio_ser({ok: true, sequence: found.name, id: found.sequenceID, notes: notes, opened: here && front});
    } catch (e) {
        return ljstudio_ser({ok: false, error: String(e)});
    }
}
