'use strict';
// Verbindet die Engine mit Mischer, Einlesen (ffmpeg) und Analyse. Nimmt dieselben Befehle an wie der Audio-Host unter
// Windows (app/audio-host.js) und meldet dieselben Ereignisse.
const { Worker } = require('worker_threads');
const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const devices = require('./devices');

const RATE = 48000;
const BUFFERS = { fast: 1440, normal: 2880, safe: 6240 }; // Frames: 30, 60, 130 ms
const CACHE_VERSION = 1;

class PiAudio {
  constructor({ cacheDir, onEvent, extraFiles = () => [], settings = {}, helper = path.join(__dirname, 'alsa-out'), sim = '', log = () => {}, listCards = devices.list }) {
    this.cacheDir = cacheDir;
    this.emit = onEvent;
    this.extraFiles = extraFiles;
    this.st = { output: 'auto', buffer: 'normal', preview: 'browser', ...settings };
    this.log = log;
    this.listCards = listCards;
    this.sim = sim;
    this.helper = helper;
    this.cfg = new Map();
    this.ready = new Map(); // Datei -> { path, frames, mono, key }
    this.failed = new Map(); // Datei -> { key, err }
    this.queue = []; // Dateien zum Einlesen
    this.job = null;
    this.peaksOf = new Map(); // Datei -> peaks
    this.jobs = new Map();
    this.n = 0;
    this.out = { ok: false, err: 'start', target: '' };
    this.stats = { xruns: 0, starved: 0, ram: 0, voices: 0 };
    this.cards = [];
    this.lostUsb = '';
    this.loudSeq = new Map();
    this.stopped = false;
    fs.mkdirSync(cacheDir, { recursive: true });
    for (const f of fs.readdirSync(cacheDir)) if (f.endsWith('.part')) fs.rmSync(path.join(cacheDir, f), { force: true });
    this.w = new Worker(path.join(__dirname, 'audio-worker.js'), { workerData: { helper, sim, budget: Math.min(400e6, os.totalmem() * 0.18) } });
    this.w.on('message', (m) => {
      if (m.evt) this.emit(m.evt);
      else if (m.out) this.onOut(m.out);
      else if (m.stats) this.stats = m.stats;
    });
    // Ohne Ton-Thread ist der Player nutzlos: beenden, der Systemdienst startet neu
    this.w.on('error', (e) => { this.log('Ton-Thread abgestuerzt: ' + ((e && e.stack) || e)); if (!this.stopped) process.exit(1); });
    this.startAnalysis();
    this.scan(true);
    this.scanTimer = setInterval(() => { this.scan(false); this.w.postMessage({ t: 'stats' }); }, 2000);
  }

  startAnalysis() {
    this.a = new Worker(path.join(__dirname, 'analysis-worker.js'));
    this.a.on('message', (m) => { const j = this.jobs.get(m.n); this.jobs.delete(m.n); if (j) (m.ok ? j.ok(m.r) : j.no(new Error(m.err))); });
    this.a.on('error', (e) => {
      this.log('Analyse abgestuerzt: ' + e);
      const open = [...this.jobs.values()];
      this.jobs.clear();
      if (!this.stopped) this.startAnalysis();
      open.forEach((j) => j.no(e));
    });
  }
  // Nach dem Laden einer Sicherung kennt die Engine keine Dateien mehr: beim naechsten Abgleich alles neu melden
  forget() { this.cfg = new Map(); }
  // Ausschnitt fuer das Vorhoeren im Browser: { path, frames }
  pcm(file) { return this.ready.get(file) || null; }

  // ---------- Ausgang ----------
  scan(force) {
    const cards = this.listCards();
    const sig = (c) => c.map((x) => x.card + x.id).join();
    if (!force && sig(cards) === sig(this.cards)) return;
    this.cards = cards;
    this.emit({ t: 'devices', list: cards.map((c) => ({ id: c.id, label: c.label })), labeled: true });
    this.applyOutput(force);
  }
  pick() {
    if (this.st.output === 'auto') return devices.best(this.cards);
    return this.cards.find((c) => c.id === this.st.output) || null;
  }
  // Vorhoeren: 'browser', 'main' (Ausgang des Pi) oder eine zweite Karte. Fehlt die Karte oder laeuft auf ihr gerade der
  // Hauptton, wird im Browser vorgehoert, damit nichts ungewollt ins Publikum geht.
  previewMode() {
    const p = this.st.preview;
    if (p === 'browser' || p === 'main') return p;
    return this.cards.some((c) => c.id === p) && !(this.cur && this.cur.id === p) ? 'card' : 'browser';
  }
  applyPreview() {
    if (this.sim) return;
    const c = this.previewMode() === 'card' ? this.cards.find((x) => x.id === this.st.preview) : null, key = c ? c.id + '|' + this.st.buffer : '';
    if (key === (this.pvKey || '')) return;
    this.pvKey = key;
    if (this.pv) { const w = this.pv; this.pv = null; this.emit({ t: 'auditionPos', pos: 0, dur: 0, playing: false }); w.postMessage({ t: 'quit' }); }
    if (!c) return;
    if (c.kind === 'usb' || c.kind === 'jack') this.hwVolume(c);
    const w = (this.pv = new Worker(path.join(__dirname, 'audio-worker.js'), { workerData: { helper: this.helper, sim: '', budget: 0 } }));
    w.on('message', (m) => { if (this.pv !== w) return; if (m.evt) this.emit(m.evt); else if (m.out) this.log(m.out.ok ? `Vorhoer-Ausgang: ${m.out.dev}` : `Kein Vorhoer-Ausgang (${c.id}): ${m.out.err}`); });
    w.on('error', (e) => { this.log('Vorhoer-Thread: ' + e); if (this.pv === w) { this.pv = null; this.pvKey = ''; } });
    w.postMessage({ t: 'output', target: { id: c.id, names: c.names, buffer: BUFFERS[this.st.buffer] || BUFFERS.normal } });
  }
  applyOutput(force) {
    this.applyMain(force);
    this.applyPreview();
  }
  applyMain(force) {
    if (this.sim) return;
    const c = this.pick();
    const key = c ? c.id + '|' + this.st.buffer : '';
    if (!force && key === this.curKey) return;
    if (this.cur && this.cur.kind === 'usb' && !this.cards.some((x) => x.id === this.cur.id)) this.lostUsb = this.cur.label;
    if (c && c.kind === 'usb') this.lostUsb = '';
    this.cur = c;
    this.curKey = key;
    if (c && (c.kind === 'usb' || c.kind === 'jack')) this.hwVolume(c);
    this.w.postMessage({ t: 'output', target: c ? { id: c.id, names: c.names, buffer: BUFFERS[this.st.buffer] || BUFFERS.normal } : null });
  }
  // Hardware-Regler auf vollen Pegel, die Lautstaerke regelt der Player
  hwVolume(c) {
    execFile('amixer', ['-c', c.id, 'scontrols'], (err, so) => {
      if (err) return;
      for (const m of String(so).matchAll(/^Simple mixer control '(.+?)',(\d+)/gm)) {
        if (!/^(PCM|Master|Speaker|Headphone|Line Out)$/i.test(m[1])) continue;
        execFile('amixer', ['-c', c.id, '-q', 'sset', `${m[1]},${m[2]}`, c.kind === 'jack' ? '0dB' : '100%', 'unmute'], () => {});
      }
    });
  }
  onOut(o) {
    if (o.ok !== this.out.ok || o.err !== this.out.err || o.target !== this.out.target) this.log(o.ok ? `Tonausgabe: ${o.dev} (${o.ms} ms)` : `Keine Tonausgabe (${o.target || '-'}): ${o.err}`);
    this.out = o;
  }
  setOutput(patch) {
    if (typeof patch.output === 'string') { this.st.output = patch.output; this.lostUsb = ''; }
    if (BUFFERS[patch.buffer]) this.st.buffer = patch.buffer;
    if (typeof patch.preview === 'string') { this.send({ t: 'auditionStop' }); this.st.preview = patch.preview; }
    this.applyOutput(false);
  }
  testTone() { this.w.postMessage({ t: 'tone' }); }
  status() {
    return {
      ok: this.sim ? true : this.out.ok, err: this.out.err || '', ms: this.out.ms || 0,
      current: this.cur ? this.cur.label : '', format: this.cur && this.out.ok ? devices.format(this.cur.card) : null, lostUsb: this.lostUsb, setting: { ...this.st }, preview: this.previewMode(),
      cards: this.cards.map((c) => ({ id: c.id, label: c.label })),
      ...this.stats, decoding: this.queue.length + (this.job ? 1 : 0),
    };
  }

  // ---------- Einlesen ----------
  keyOf(file) {
    const st = fs.statSync(file);
    return crypto.createHash('sha1').update(`${CACHE_VERSION}|${file}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex').slice(0, 24);
  }
  // Datei bereitstellen; first = wird gleich gebraucht
  want(file, first) {
    if (this.ready.has(file)) return;
    if (this.job && this.job.file === file) return;
    let key;
    try { key = this.keyOf(file); } catch (e) { this.fail(file, '', 'missing'); return; }
    const old = this.failed.get(file);
    if (old && old.key === key) { this.fail(file, key, old.err); return; }
    const pcm = path.join(this.cacheDir, key + '.pcm'), meta = path.join(this.cacheDir, key + '.json');
    try {
      const m = JSON.parse(fs.readFileSync(meta, 'utf8'));
      if (fs.statSync(pcm).size === m.frames * 4 && m.frames > 0) { this.done(file, { key, path: pcm, frames: m.frames, mono: !!m.mono }, m.peaks); return; }
    } catch (e) { /* noch nicht eingelesen */ }
    const i = this.queue.indexOf(file);
    if (i >= 0) { if (!first) return; this.queue.splice(i, 1); }
    if (first) this.queue.unshift(file); else this.queue.push(file);
    this.next();
  }
  fail(file, key, err) {
    if (key) this.failed.set(file, { key, err });
    this.w.postMessage({ t: 'fileFail', file, err: 'decode' });
    for (const [id, c] of this.cfg) if (c.file === file) this.emit({ t: 'loaded', id, file, ok: false, dur: 0, err });
  }
  next() {
    if (this.job || !this.queue.length || this.stopped) return;
    const file = this.queue.shift();
    let key;
    try { key = this.keyOf(file); } catch (e) { this.fail(file, '', 'missing'); this.next(); return; }
    try {
      const s = fs.statfsSync(this.cacheDir);
      if (s.bavail * s.bsize < 300e6) { this.fail(file, '', 'disk-full'); this.next(); return; }
    } catch (e) { /* alte Node-Version */ }
    const job = (this.job = { file });
    const part = path.join(this.cacheDir, key + '.part'), pcm = path.join(this.cacheDir, key + '.pcm');
    const end = (err, info) => {
      if (this.job !== job) return;
      this.job = null;
      if (this.stopped) return;
      if (err) { fs.rm(part, { force: true }, () => {}); this.log(`Einlesen fehlgeschlagen: ${file}: ${err}`); this.fail(file, key, 'decode'); this.next(); return; }
      fs.renameSync(part, pcm);
      const inf = { key, path: pcm, frames: info.frames, mono: info.mono };
      this.publish(file, inf); // spielbar, bevor die Wellenform fertig ist
      this.analysis({ kind: 'peaks', path: pcm, frames: info.frames }).then((r) => r.peaks, () => null).then((pk) => {
        fs.writeFile(path.join(this.cacheDir, key + '.json'), JSON.stringify({ frames: info.frames, mono: info.mono, peaks: pk, file }), () => {});
        if (this.ready.get(file) === inf) this.done(file, inf, pk);
      });
      this.next();
    };
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', file], (e1, so) => {
      if (this.stopped) return;
      const ch = parseInt(so, 10);
      if (e1 || !(ch > 0)) { end('keine Tonspur'); return; }
      const af = (ch === 1 ? 'pan=stereo|c0=c0|c1=c0,' : '') + `volume=0.5:precision=float,aresample=${RATE}:osf=s16:dither_method=triangular`;
      const p = spawn('nice', ['-n', '19', 'ffmpeg', '-v', 'error', '-nostdin', '-y', '-threads', '1', '-i', file, '-map', '0:a:0', '-af', af, '-ac', '2', '-ar', String(RATE), '-f', 's16le', part], { stdio: ['ignore', 'ignore', 'pipe'] });
      job.proc = p;
      let msg = '';
      p.stderr.on('data', (d) => { if (msg.length < 500) msg += d; });
      p.on('error', (e) => end(e.code));
      p.on('close', (code) => {
        let frames = 0;
        try { frames = Math.floor(fs.statSync(part).size / 4); } catch (e) { /* keine Daten */ }
        if (code !== 0 && frames < RATE / 10) end(msg.trim() || 'code ' + code);
        else if (frames < 1) end('leer');
        else end(null, { frames, mono: ch === 1 });
      });
    });
  }
  publish(file, info) {
    if (this.ready.get(file) === info) return;
    this.ready.set(file, info);
    this.failed.delete(file);
    this.w.postMessage({ t: 'file', file, path: info.path, frames: info.frames });
  }
  done(file, info, pk) {
    this.publish(file, info);
    if (pk) this.peaksOf.set(file, pk);
    for (const [id, c] of this.cfg) if (c.file === file) this.loaded(id, c);
  }
  loaded(id, c) {
    const i = this.ready.get(c.file);
    if (!i) return;
    this.emit({ t: 'loaded', id, file: c.file, ok: true, dur: i.frames / RATE, peaks: this.peaksOf.get(c.file) || [] });
    if (c.measure) this.measure(id);
  }
  // Playlist-Titel im Voraus einlesen (auch die, die noch nicht an der Reihe sind)
  poke() {
    clearTimeout(this.pokeT);
    this.pokeT = setTimeout(() => {
      if (this.stopped) return;
      for (const f of new Set(this.extraFiles())) if (!this.ready.has(f) && !this.failed.has(f) && fs.existsSync(f)) this.want(f, false);
      this.cleanup();
    }, 300);
  }
  // Nicht mehr benutzte Dateien aus dem Zwischenspeicher entfernen
  cleanup() {
    const used = new Set([...[...this.cfg.values()].map((c) => c.file), ...this.extraFiles()]);
    this.queue = this.queue.filter((f) => used.has(f));
    for (const f of [...this.ready.keys()]) if (!used.has(f)) { this.ready.delete(f); this.peaksOf.delete(f); this.w.postMessage({ t: 'fileDrop', file: f }); }
    for (const f of [...this.failed.keys()]) if (!used.has(f)) this.failed.delete(f);
    clearTimeout(this.sweepT);
    this.sweepT = setTimeout(() => {
      if (this.job || this.queue.length) return;
      const keep = new Set([...this.ready.values()].map((i) => i.key));
      for (const n of fs.readdirSync(this.cacheDir)) if (!n.endsWith('.part') && !keep.has(n.split('.')[0])) fs.rm(path.join(this.cacheDir, n), { force: true }, () => {});
    }, 60000);
    if (this.sweepT.unref) this.sweepT.unref();
  }

  // ---------- Analyse ----------
  analysis(m) {
    return new Promise((ok, no) => { const n = ++this.n; this.jobs.set(n, { ok, no }); this.a.postMessage({ ...m, n }); });
  }
  measure(id) {
    const c = this.cfg.get(id), i = c && this.ready.get(c.file);
    if (!i || String(id).startsWith('pl:')) return;
    const seq = (this.loudSeq.get(id) || 0) + 1, file = c.file, from = c.inPoint || 0, to = c.outPoint || 0;
    this.loudSeq.set(id, seq);
    this.analysis({ kind: 'measure', path: i.path, frames: i.frames, mono: i.mono, from, to }).then((r) => {
      if (this.loudSeq.get(id) === seq) this.emit({ t: 'loudness', id, file, from, to, lufs: r.lufs, peak: r.peak, short: r.short });
    }).catch((e) => this.log('Lautheit: ' + e.message));
  }

  // ---------- Befehle der Engine ----------
  send(m) {
    if (this.stopped) return;
    switch (m.t) {
      case 'sync': {
        const old = this.cfg;
        this.cfg = new Map((m.buttons || []).map((b) => [b.id, b]));
        this.w.postMessage(m);
        for (const [id, c] of this.cfg) {
          const o = old.get(id);
          const stale = this.ready.get(c.file);
          // Datei unter gleichem Namen ersetzt?
          if (stale && (!o || o.file !== c.file)) { let k = ''; try { k = this.keyOf(c.file); } catch (e) { /* fehlt */ } if (k !== stale.key) { this.ready.delete(c.file); this.w.postMessage({ t: 'fileDrop', file: c.file }); } }
          if (!o || o.file !== c.file) { if (this.ready.has(c.file)) this.loaded(id, c); else this.want(c.file, false); } else if (c.measure && ((o.inPoint || 0) !== (c.inPoint || 0) || (o.outPoint || 0) !== (c.outPoint || 0))) this.measure(id);
        }
        this.poke();
        break;
      }
      case 'play': {
        const c = this.cfg.get(m.id);
        this.w.postMessage(m);
        if (c && !this.ready.has(c.file)) this.want(c.file, true);
        break;
      }
      case 'measure': this.measure(m.id); break;
      case 'analyze': {
        const i = this.ready.get(m.file), back = { t: 'analysis', id: m.id, file: m.file, seq: m.seq };
        if (!i) { this.emit({ ...back, ok: false, err: 'loading' }); break; }
        this.analysis({ kind: 'analyze', path: i.path, frames: i.frames, from: m.from, to: m.to }).then((r) => this.emit({ ...back, ok: true, ...r }), (e) => this.emit({ ...back, ok: false, err: e.message }));
        break;
      }
      case 'audition': {
        const mode = this.previewMode(), i = this.ready.get(m.file), w = mode === 'card' ? this.pv : mode === 'main' ? this.w : null;
        if (!i || !w) { this.emit({ t: 'auditionPos', pos: m.from || 0, dur: 0, playing: false }); break; }
        if (w === this.pv) { if (this.pvFile) w.postMessage({ t: 'fileDrop', file: this.pvFile }); this.pvFile = m.file; w.postMessage({ t: 'file', file: m.file, path: i.path, frames: i.frames }); }
        w.postMessage(m);
        break;
      }
      case 'auditionStop': case 'stopAll': this.w.postMessage(m); if (this.pv) this.pv.postMessage(m); break;
      case 'preparePcm': break;
      default: this.w.postMessage(m);
    }
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.scanTimer);
    clearTimeout(this.sweepT);
    clearTimeout(this.pokeT);
    if (this.job && this.job.proc) { try { this.job.proc.kill('SIGKILL'); } catch (e) { /* ok */ } }
    this.w.postMessage({ t: 'quit' });
    if (this.pv) this.pv.postMessage({ t: 'quit' });
    await new Promise((r) => setTimeout(r, 120));
    await Promise.all([this.w.terminate(), this.a.terminate()]);
  }
}
module.exports = { PiAudio, BUFFERS };
