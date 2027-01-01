'use strict';
// Was auf welcher Taste des Stream Decks liegt und wie sie aussieht. Ohne Geraetezugriff, damit es sich testen laesst.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const Vol = require('../app/volume');

const FONT = {};
for (const [s, f] of Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, 'deck-font.json'), 'utf8')))) FONT[s] = { g: f.g, px: zlib.inflateSync(Buffer.from(f.d, 'base64')) };

const COLORS = { navy: '254562', orange: 'e78f0a', green: '2e8b57', red: 'c62828', blue: '3d7ab8', teal: '1f8a8a', purple: '7b4fa3', grey: '6b7a89', black: '1b1b1b' };
const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
const glyph = (c, size) => FONT[size].g[c] || FONT[size].g['?'];

class Canvas {
  constructor(w, h, bg = [0, 0, 0]) { this.w = w; this.h = h; this.d = Buffer.alloc(w * h * 3); this.rect(0, 0, w, h, bg); }
  rect(x, y, w, h, c) {
    for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++) for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) { const o = (j * this.w + i) * 3; this.d[o] = c[0]; this.d[o + 1] = c[1]; this.d[o + 2] = c[2]; }
  }
  frame(t, c) { this.rect(0, 0, this.w, t, c); this.rect(0, this.h - t, this.w, t, c); this.rect(0, 0, t, this.h, c); this.rect(this.w - t, 0, t, this.h, c); }
  text(s, x, y, size, c) {
    const f = FONT[size];
    for (const ch of s) {
      const [o, w, h, bx, by, adv] = glyph(ch, size), px = Math.round(x) + bx, py = Math.round(y) + by;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const X = px + i, Y = py + j;
        if (X < 0 || Y < 0 || X >= this.w || Y >= this.h) continue;
        const a = f.px[o + j * w + i] / 255, q = (Y * this.w + X) * 3;
        for (let k = 0; k < 3; k++) this.d[q + k] = Math.round(this.d[q + k] * (1 - a) + c[k] * a);
      }
      x += adv;
    }
  }
}
// Zeichen, die es in der Schrift nicht gibt (z. B. Emojis), fallen weg
const clean = (s) => [...String(s || '').normalize('NFC')].filter((c) => FONT[16].g[c] || /\s/.test(c)).join('').replace(/\s+/g, ' ').trim();
const width = (s, size) => [...s].reduce((a, c) => a + glyph(c, size)[5], 0);
function cut(s, size, w) {
  if (width(s, size) <= w) return s;
  while (s && width(s + '…', size) > w) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}
// Umbruch: groesste Schrift, bei der alles passt; sonst die kleinste mit Auslassung
function wrap(s, sizes, w, h) {
  let last = null;
  for (const size of sizes) {
    const lh = Math.round(size * 1.15), max = Math.max(1, Math.floor(h / lh)), lines = [];
    let fits = true, cur = '';
    for (const word of s.split(' ')) {
      const t = cur ? cur + ' ' + word : word;
      if (width(t, size) <= w) { cur = t; continue; }
      if (cur) lines.push(cur);
      cur = word;
      if (width(word, size) > w) fits = false;
      while (width(cur, size) > w) { // langes Wort mit Strich trennen, mindestens drei Zeichen in die naechste Zeile
        let n = Math.max(1, cur.length - 3);
        while (n > 1 && width(cur.slice(0, n) + '-', size) > w) n--;
        lines.push(cur.slice(0, n) + '-');
        cur = cur.slice(n);
      }
    }
    if (cur) lines.push(cur);
    last = { size, lh, lines: lines.length > max ? [...lines.slice(0, max - 1), cut(lines.slice(max - 1).join(' ').replace(/- /g, ''), size, w)] : lines };
    if (fits && lines.length <= max) return last;
  }
  return last;
}

// ---------- Belegung ----------
const KINDS = { 32: { jingles: 28, back: 28, next: 29, stop: 30, panic: 31 }, 15: { jingles: 12, next: 12, stop: 13, panic: 14 }, 8: { jingles: 7, panic: 7 } };
function pageInfo(st, view, keys, panicOn) {
  const K = KINDS[keys], per = K.jingles + (panicOn ? 0 : 1);
  const bi = Math.min(Math.max(0, view.bank), Math.max(0, st.banks.length - 1));
  const ids = st.banks[bi] ? st.banks[bi].ids : [];
  const pages = Math.max(1, Math.ceil(ids.length / per)), page = Math.min(Math.max(0, view.page), pages - 1);
  return { K, per, bi, ids, pages, page, bank: st.banks[bi] ? st.banks[bi].name : '', banks: st.banks.length };
}
// Blaettern: erst die Seiten der Bank, dann die naechste Bank (rundherum)
function step(st, view, keys, panicOn, dir) {
  const p = pageInfo(st, view, keys, panicOn), n = Math.max(1, p.banks), page = p.page + dir;
  if (page >= p.pages) return { bank: (p.bi + 1) % n, page: 0 };
  if (page >= 0) return { bank: p.bi, page };
  const bank = (p.bi - 1 + n) % n;
  return { bank, page: pageInfo(st, { bank, page: 0 }, keys, panicOn).pages - 1 };
}
const secs = (s) => { s = Math.max(0, Math.ceil(s - 0.05)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

function layout(st, view, keys, panicOn) {
  const p = pageInfo(st, view, keys, panicOn), out = new Array(keys).fill(null), slots = [];
  for (let i = 0; i < p.K.jingles; i++) slots.push(i);
  if (!panicOn) slots.push(p.K.panic);
  slots.forEach((k, i) => {
    const id = p.ids[p.page * p.per + i], b = id && st.buttons[id];
    if (!b) return;
    const pl = st.playing[id], l = st.loaded[id];
    const state = !l ? 'loading' : !l.ok ? 'missing' : !pl ? 'idle' : pl.fading ? 'fading' : pl.looping || b.loop ? 'loop' : 'playing';
    const d = { kind: 'jingle', id, name: clean(b.name) || id, color: COLORS[b.color] ? b.color : 'navy', state, time: '', bar: 0 };
    if (pl && pl.dur) d.bar = Math.round(Math.min(1, pl.pos / pl.dur) * 32);
    d.time = state === 'loading' ? 'lädt …' : state === 'missing' ? 'fehlt' : state === 'loop' ? 'Loop' : pl ? (pl.dur && !b.loop ? '-' + secs(pl.dur - pl.pos) : '') : secs(l.dur);
    out[k] = d;
  });
  if (p.K.back != null) out[p.K.back] = { kind: 'nav', text: '<', sub: 'Zurück' };
  if (p.K.next != null) out[p.K.next] = { kind: 'nav', text: '>', sub: clean(p.bank), extra: p.pages > 1 ? `${p.page + 1}/${p.pages}` : '' };
  if (p.K.stop != null) out[p.K.stop] = { kind: 'stop' };
  if (panicOn) out[p.K.panic] = { kind: 'panic' };
  return out;
}

// ---------- Zeichnen ----------
const W = [255, 255, 255];
function drawKey(d, n) {
  if (!d) return new Canvas(n, n).d;
  const pad = Math.round(n * 0.09), sizes = n >= 110 ? [25, 20, 16] : n >= 90 ? [20, 16, 13] : [16, 13], small = n >= 110 ? 20 : n >= 90 ? 16 : 13;
  const center = (c, lines, size, y, col) => lines.forEach((l, i) => c.text(l, (n - width(l, size)) / 2, y + i * Math.round(size * 1.15), size, col));
  if (d.kind === 'panic' || d.kind === 'stop') {
    const c = new Canvas(n, n, rgb(d.kind === 'panic' ? 'c62828' : '3a4754')), t = d.kind === 'panic' ? ['PANIC'] : ['Stop', 'all'];
    const s = n >= 90 ? 25 : 20;
    center(c, t, s, Math.round(n / 2 - t.length * s * 0.6), W);
    return c.d;
  }
  if (d.kind === 'nav') {
    const c = new Canvas(n, n, rgb('12202d'));
    center(c, [d.text], 32, Math.round(n * 0.1), rgb('e78f0a'));
    center(c, [cut(d.sub, 13, n - 8)], 13, n - (d.extra ? 36 : 24), W);
    if (d.extra) center(c, [d.extra], 13, n - 20, rgb('a9cdee'));
    return c.d;
  }
  let bg = rgb(COLORS[d.color]), fg = d.color === 'orange' ? rgb('1b3349') : W;
  const dim = d.state === 'loading' || d.state === 'missing';
  if (dim) { bg = bg.map((v) => Math.round(v * 0.35)); fg = [150, 160, 170]; }
  const c = new Canvas(n, n, bg), bh = Math.round(n * 0.07), th = Math.round(small * 1.25);
  const act = d.state === 'playing' || d.state === 'loop' || d.state === 'fading';
  if (act) c.frame(Math.round(n * 0.05), rgb(d.state === 'playing' ? '43d17a' : d.state === 'loop' ? 'ffd21f' : 'ff6b5e'));
  const t = wrap(d.name, sizes, n - pad * 2, n - pad * 2 - th - bh);
  t.lines.forEach((l, i) => c.text(l, pad, pad - 2 + i * t.lh, t.size, fg));
  c.text(d.time, pad, n - pad - bh - th, small, dim ? [255, 210, 31] : fg);
  if (act) { c.rect(pad, n - pad - bh, n - pad * 2, bh, bg.map((v) => Math.round(v * 0.5))); c.rect(pad, n - pad - bh, Math.round((n - pad * 2) * d.bar / 32), bh, fg); }
  return c.d;
}
// Streifen des Stream Deck +: vier Felder ueber den Drehreglern
const db = (v) => (v == null ? 'stumm' : Vol.fmt(v).replace('−', '-'));
const pos = (v) => Math.round(Vol.dbToPos(v == null ? -Infinity : v) * 100) / 100;
function strip(st, view, panicOn) {
  const p = pageInfo(st, view, 8, panicOn);
  return [
    { t: 'Master', v: db(st.master), bar: pos(st.master), s: 'Stop all' },
    { t: 'Playlist', v: db(st.volume), bar: pos(st.volume), s: st.plState === 'playing' ? 'Pause' : 'Start' },
    { t: 'Seite', v: `${p.page + 1}/${p.pages}`, s: '' },
    { t: 'Bank', v: clean(p.bank), s: '' },
  ];
}
function drawStrip(f, w, h) {
  const c = new Canvas(w, h, rgb('12202d')), q = Math.floor(w / 4);
  f.forEach((e, i) => {
    const x = i * q + 14;
    if (i) c.rect(i * q, 12, 2, h - 24, rgb('3a4754'));
    c.text(e.t, x, 8, 16, rgb('a9cdee'));
    c.text(e.s, i * q + q - 12 - width(e.s, 13), 10, 13, rgb('8796a5'));
    const s = width(e.v, 32) <= q - 26 ? 32 : 20;
    c.text(cut(e.v, s, q - 26), x, s === 32 ? 32 : 40, s, W);
    if (e.bar != null) { c.rect(x, h - 16, q - 28, 8, rgb('3a4754')); c.rect(x, h - 16, Math.round((q - 28) * e.bar), 8, rgb('e78f0a')); }
  });
  return c.d;
}
module.exports = { layout, step, pageInfo, drawKey, strip, drawStrip, clean, wrap, width, KINDS };
