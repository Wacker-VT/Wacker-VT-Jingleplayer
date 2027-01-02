'use strict';
// Mischer der Raspberry-Pi-Fassung. Rechnet Stereo-Float bei 48 kHz; Verhalten wie app/audio-host.js (Windows).
// Die Dateien liegen als Stereo-16-bit im Zwischenspeicher auf der Karte (halber Pegel, damit Spitzen ueber 0 dB
// erhalten bleiben). Im Arbeitsspeicher sind nur Abschnitte: Anfang, Loop-Anfang und was gleich gebraucht wird.
const fs = require('fs');

const RATE = 48000;
const CHUNK = 32768; // Frames je Abschnitt (0,68 s)
const CBYTES = CHUNK * 4;
const SCALE = 2 / 32768;
const AHEAD = 5; // Abschnitte im Voraus
const PIN = 2;

class Mixer {
  constructor({ send = () => {}, budget = 300e6, read = null } = {}) {
    this.send = send;
    this.budget = budget;
    this.read = read || ((fd, buf, pos, cb) => fs.read(fd, buf, 0, buf.length, pos, cb));
    this.files = new Map(); // Datei -> { fd, frames, chunks, pend, pins }
    this.cfg = new Map();
    this.voices = new Map();
    this.dying = [];
    this.aud = null; // Vorhoeren: eigene Stimme, unabhaengig von Master und Tasten
    this.pending = new Map(); // id -> { seq, file } Start wartet auf Daten
    this.master = this.masterT = 1;
    this.bus = { v: 1, to: 1, left: 0 };
    this.now = 0; // Frames
    this.starved = 0;
    this.lastTick = 0;
    this.tone = null;
    this.muted = 0;
    this.peak = [0, 0]; // Pegelmeter: Spitze je Kanal seit der letzten Meldung
    this.lastLevel = 0;
    this.metering = false;
  }

  // ---------- Dateien ----------
  addFile(file, path, frames) {
    this.dropFile(file);
    let fd;
    try { fd = fs.openSync(path, 'r'); } catch (e) { return this.failFile(file, 'decode'); }
    this.files.set(file, { fd, frames, chunks: new Map(), pend: new Map(), pins: new Set() });
    this.repin();
    for (const [id, p] of [...this.pending]) if (p.file === file) this.play(id, p.seq);
    return undefined;
  }
  failFile(file, err) {
    for (const [id, p] of [...this.pending]) if (p.file === file) { this.pending.delete(id); this.send({ t: 'error', id, seq: p.seq, err }); }
  }
  dropFile(file) {
    const f = this.files.get(file);
    if (!f) return;
    this.files.delete(file);
    for (const [id, v] of [...this.voices]) if (v.f === f) this.kill(id, true);
    this.dying = this.dying.filter((v) => v.f !== f);
    if (this.aud && this.aud.f === f) this.audStop();
    f.closed = true;
    if (!f.pend.size) fs.close(f.fd, () => {});
  }
  chunk(f, i) {
    const c = f.chunks.get(i);
    if (c) { c.used = this.now; return c.data; }
    this.request(f, i);
    return null;
  }
  request(f, i, cb) {
    if (i < 0 || i * CHUNK >= f.frames || f.closed) { if (cb) cb(); return; }
    if (f.chunks.has(i)) { f.chunks.get(i).used = this.now; if (cb) cb(); return; }
    if (f.pend.has(i)) { if (cb) f.pend.get(i).push(cb); return; }
    const cbs = cb ? [cb] : [];
    f.pend.set(i, cbs);
    const buf = Buffer.alloc(CBYTES);
    this.read(f.fd, buf, i * CBYTES, (err) => {
      f.pend.delete(i);
      if (f.closed) { if (!f.pend.size) fs.close(f.fd, () => {}); return; }
      if (!err) f.chunks.set(i, { data: new Int16Array(buf.buffer, buf.byteOffset, CHUNK * 2), used: this.now });
      cbs.forEach((fn) => fn(err));
    });
  }
  // Abschnitte entlang des Abspielwegs ab pos (mit Loop-Spruengen)
  path(r, pos, count, looping) {
    const out = [];
    const a = looping ? r.ls : r.inP, z = looping ? r.le : r.outP;
    const wrap = looping || r.loop;
    let p = pos;
    for (let k = 0; k < count * 3 && out.length < count; k++) {
      const c = Math.floor(p / CHUNK);
      if (!out.includes(c)) out.push(c);
      p = (c + 1) * CHUNK;
      if (p >= z) { if (!wrap) break; p = a; }
    }
    return out;
  }
  // Welche Abschnitte dauerhaft im Speicher bleiben: Anfaenge immer, kurze Dateien ganz (bis zum Budget)
  repin() {
    for (const f of this.files.values()) f.pins = new Set();
    for (const c of this.cfg.values()) {
      const f = this.files.get(c.file);
      if (!f) continue;
      const r = this.ranges(c, f);
      this.path(r, r.inP, PIN, r.region).forEach((i) => f.pins.add(i));
      if (r.region) this.path(r, r.ls, PIN, true).forEach((i) => f.pins.add(i));
    }
    let left = this.budget;
    for (const f of this.files.values()) left -= f.pins.size * CBYTES;
    const used = new Set([...this.cfg.values()].map((c) => c.file));
    for (const [, f] of [...this.files].filter(([k]) => used.has(k)).sort((x, y) => x[1].frames - y[1].frames)) {
      const n = Math.ceil(f.frames / CHUNK);
      const need = (n - f.pins.size) * CBYTES;
      if (f.frames > 60 * RATE || need > left) break;
      left -= need;
      for (let i = 0; i < n; i++) f.pins.add(i);
    }
    for (const f of this.files.values()) f.pins.forEach((i) => this.request(f, i));
  }
  housekeeping() {
    for (const v of this.voices.values()) this.path(v, v.pos, AHEAD, v.looping).forEach((i) => this.request(v.f, i));
    if (this.aud) this.path(this.aud, this.aud.pos, AHEAD, this.aud.looping).forEach((i) => this.request(this.aud.f, i));
    for (const f of this.files.values()) for (const [i, c] of f.chunks) if (!f.pins.has(i) && this.now - c.used > 8 * RATE) f.chunks.delete(i);
  }
  memory() {
    let n = 0;
    for (const f of this.files.values()) n += f.chunks.size;
    return n * CBYTES;
  }

  // ---------- Bereiche wie im Windows-Host ----------
  ranges(c, f) {
    const dur = f.frames / RATE;
    const inS = Math.min(Math.max(0, c.inPoint || 0), Math.max(0, dur - 0.01));
    const outS = c.outPoint > inS + 0.01 ? Math.min(c.outPoint, dur) : dur;
    const region = !!c.loopRegion && c.loopStart >= inS && c.loopEnd <= outS + 1e-6 && c.loopEnd - c.loopStart >= 0.05;
    const F = (s) => Math.round(s * RATE);
    return { inP: F(inS), outP: Math.min(f.frames, Math.max(F(inS) + 1, F(outS))), region, ls: F(c.loopStart || 0), le: Math.min(F(c.loopEnd || 0), F(outS), f.frames), loop: !region && !!c.loop };
  }

  // ---------- Steuerung ----------
  command(m) {
    switch (m.t) {
      case 'sync': {
        this.cfg = new Map((m.buttons || []).map((b) => [b.id, b]));
        for (const id of [...this.voices.keys()]) if (!this.cfg.has(id)) this.kill(id, true);
        for (const id of [...this.pending.keys()]) if (!this.cfg.has(id)) this.pending.delete(id);
        this.masterT = Number.isFinite(m.master) ? m.master : 1;
        this.repin();
        break;
      }
      case 'file': this.addFile(m.file, m.path, m.frames); break;
      case 'fileFail': this.failFile(m.file, m.err); break;
      case 'fileDrop': this.dropFile(m.file); break;
      case 'play': this.play(m.id, m.seq); break;
      case 'stop': this.stop(m.id, m.fade); break;
      case 'audition': this.audStart(m); break;
      case 'auditionStop': this.audStop(); break;
      case 'stopAll': this.audStop(); [...this.voices.keys(), ...this.pending.keys()].forEach((id) => this.stop(id, m.fade)); break;
      case 'exit': { const v = this.voices.get(m.id); if (v && v.region) v.looping = false; break; }
      case 'master': this.masterT = m.v; break;
      case 'bus': {
        const to = Number.isFinite(m.gain) ? m.gain : 1;
        this.bus.to = to;
        this.bus.left = Math.round(Math.max(0.005, Number(m.ramp) || 0) * RATE);
        break;
      }
      case 'tone': this.tone = { pos: 0 }; break;
      default: break;
    }
  }

  audStart(m) {
    this.audStop();
    const f = this.files.get(m.file);
    if (!f) { this.send({ t: 'auditionPos', pos: m.from || 0, dur: 0, playing: false }); return; }
    const F = (s) => Math.round((s || 0) * RATE);
    const hi = m.hi > 0 ? Math.min(f.frames, F(m.hi)) : f.frames, le = Math.min(F(m.loopEnd), hi), ls = F(m.loopStart), pos = Math.min(F(m.from), hi - 1);
    const looping = le - ls >= 0.05 * RATE && pos < le;
    const v = { f, pos, inP: 0, outP: hi, ls, le, looping, loop: false, g: Math.pow(10, (m.gainDb || 0) / 20), ready: false };
    this.aud = v;
    this.request(f, Math.floor(pos / CHUNK), (err) => { if (this.aud !== v) return; if (err) this.audStop(); else v.ready = true; });
  }
  audStop() {
    const v = this.aud;
    if (!v) return;
    this.aud = null;
    if (v.ready) this.dying.push({ ...v, audition: true });
    this.send({ t: 'auditionPos', pos: v.pos / RATE, dur: v.f.frames / RATE, playing: false });
  }

  play(id, seq) {
    const c = this.cfg.get(id);
    if (!c) return this.send({ t: 'error', id, seq, err: 'unknown' });
    const f = this.files.get(c.file);
    const token = { seq, file: c.file };
    this.pending.set(id, token);
    if (!f) return undefined; // wird noch eingelesen, addFile startet spaeter
    const r = this.ranges(c, f);
    const need = this.path(r, r.inP, 1, r.region);
    let open = need.length;
    const go = (err) => {
      if (this.pending.get(id) !== token) return;
      if (err) { this.pending.delete(id); this.send({ t: 'error', id, seq, err: 'decode' }); return; }
      if (--open > 0) return;
      this.pending.delete(id);
      this.kill(id, false);
      const target = Math.pow(10, (c.gainDb || 0) / 20);
      this.voices.set(id, { id, seq, f, ...r, pos: r.inP, age: 0, fadeIn: Math.round((c.fadeIn || 0) * RATE), target, looping: r.region, fading: false, fadePos: 0, fadeLen: 0, g: c.fadeIn > 0 ? 0 : target, bus: !!c.bus });
      this.path(r, r.inP, AHEAD, r.region).forEach((i) => this.request(f, i));
      this.send({ t: 'started', id, seq, dur: (r.outP - r.inP) / RATE });
    };
    need.forEach((i) => this.request(f, i, go));
    return undefined;
  }
  stop(id, fade) {
    const p = this.pending.get(id);
    if (p) { this.pending.delete(id); if (!this.voices.has(id)) this.send({ t: 'ended', id, seq: p.seq }); }
    const v = this.voices.get(id);
    if (!v) return;
    if (!(fade > 0)) { this.kill(id, true); return; }
    if (v.fading) return;
    v.fading = true;
    v.fadeFrom = v.g;
    v.fadePos = 0;
    v.fadeLen = Math.max(1, Math.round(fade * RATE));
  }
  // Sofort beenden; der letzte Block klingt in wenigen Millisekunden aus, damit es nicht knackt
  kill(id, report) {
    const v = this.voices.get(id);
    if (!v) return;
    this.voices.delete(id);
    this.dying.push(v);
    if (report) this.send({ t: 'ended', id, seq: v.seq });
  }

  gainAt(v, extra) {
    if (v.fading) {
      const s = Math.min(1, (v.fadePos + extra) / v.fadeLen);
      if (s >= 1) return 0;
      return v.fadeFrom * Math.pow(10, (-60 * (1 - Math.cos(Math.PI * s)) / 2) / 20);
    }
    if (v.fadeIn > 0 && v.age + extra < v.fadeIn) return v.target * (v.age + extra) / v.fadeIn;
    return v.target;
  }

  // Mischt eine Stimme; ga/gb = Pegel am Blockanfang/-ende. Gibt false zurueck, wenn sie zu Ende ist.
  mix(v, out, n, ga, gb) {
    let i = 0;
    const step = (gb - ga) / n;
    while (i < n) {
      if (v.looping && v.pos >= v.le) v.pos = v.ls + ((v.pos - v.le) % (v.le - v.ls));
      else if (!v.looping && v.pos >= v.outP) {
        if (!v.loop) return false;
        v.pos = v.inP;
      }
      const ci = Math.floor(v.pos / CHUNK), off = v.pos - ci * CHUNK;
      const run = Math.min(n - i, CHUNK - off, (v.looping ? v.le : v.outP) - v.pos);
      const d = this.chunk(v.f, ci);
      if (d) {
        let g = (ga + step * i) * SCALE;
        const gs = step * SCALE;
        for (let k = 0, s = off * 2, o = i * 2; k < run; k++, s += 2, o += 2, g += gs) { out[o] += d[s] * g; out[o + 1] += d[s + 1] * g; }
      } else this.starved++;
      v.pos += run;
      i += run;
    }
    return true;
  }

  // Spitzen sammeln und alle 50 ms melden, solange Ton laeuft (danach einmal Stille)
  level(out, n) {
    const on = this.voices.size > 0;
    if (!on && !this.metering) return;
    this.metering = true;
    const p = this.peak;
    for (let i = 0; i < n * 2; i++) { const a = Math.abs(out[i]); if (a > p[i & 1]) p[i & 1] = a; }
    if (this.now - this.lastLevel < RATE / 20) return;
    this.lastLevel = this.now;
    if (!on && p[0] === 0 && p[1] === 0) this.metering = false;
    this.send({ t: 'level', list: [{ o: '', l: p[0], r: p[1] }] });
    this.peak = [0, 0];
  }

  render(out) {
    const n = out.length / 2;
    out.fill(0);
    const busA = this.bus.v;
    if (this.bus.left > 0) {
      const k = Math.min(1, n / this.bus.left);
      this.bus.v += (this.bus.to - this.bus.v) * k;
      this.bus.left = Math.max(0, this.bus.left - n);
      if (!this.bus.left) this.bus.v = this.bus.to;
    }
    const mA = this.master, mB = (this.master += (this.masterT - this.master) * 0.6);
    if (Math.abs(this.master - this.masterT) < 1e-4) this.master = this.masterT;
    for (const [id, v] of [...this.voices]) {
      const ga = v.g, gb = this.gainAt(v, n);
      const alive = this.mix(v, out, n, ga * mA * (v.bus ? busA : 1), gb * mB * (v.bus ? this.bus.v : 1));
      v.g = gb;
      v.age += n;
      if (v.fading) v.fadePos += n;
      if (!alive || (v.fading && v.fadePos >= v.fadeLen)) {
        this.voices.delete(id);
        this.send({ t: 'ended', id, seq: v.seq });
      }
    }
    const dying = this.dying;
    this.dying = [];
    for (const v of dying) if (!v.audition) this.mix(v, out, n, v.g * mA * (v.bus ? busA : 1), 0);
    this.level(out, n); // vor dem Vorhoeren und vor der Begrenzung
    for (const v of dying) if (v.audition) this.mix(v, out, n, v.g, 0);
    if (this.aud && this.aud.ready && !this.mix(this.aud, out, n, this.aud.g, this.aud.g)) { this.aud.ready = false; this.audStop(); }
    if (this.tone) {
      // Testton: 1 s links, 1 s rechts
      const T = this.tone;
      for (let i = 0; i < n; i++, T.pos++) {
        const s = T.pos % RATE;
        out[i * 2 + (T.pos < RATE ? 0 : 1)] += 0.12 * Math.sin((2 * Math.PI * 440 * T.pos) / RATE) * Math.min(1, s / 960, (RATE - s) / 960);
      }
      if (T.pos >= 2 * RATE - n) this.tone = null;
    }
    for (let i = 0; i < out.length; i++) { const x = out[i]; if (x > 1) out[i] = 1; else if (x < -1) out[i] = -1; }
    this.now += n;
    if (this.now - this.lastTick >= RATE / 10) {
      this.lastTick = this.now;
      this.housekeeping();
      if (this.aud && this.aud.ready) this.send({ t: 'auditionPos', pos: this.aud.pos / RATE, dur: this.aud.f.frames / RATE, playing: true });
      if (this.voices.size) {
        const voices = [];
        for (const v of this.voices.values()) voices.push({ id: v.id, seq: v.seq, pos: Math.max(0, v.pos - v.inP) / RATE, dur: (v.outP - v.inP) / RATE, fading: v.fading, looping: v.region && v.looping });
        this.send({ t: 'tick', voices });
      }
    }
    return out;
  }
}

module.exports = { Mixer, RATE, CHUNK, CBYTES, SCALE };
