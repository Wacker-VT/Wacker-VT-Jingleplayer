'use strict';
// Stream Deck am USB-Anschluss. Eigener Prozess: Faellt er aus, laeuft der Ton weiter.
// Vom Player kommt { st } (Zustand) und { opt: { panic, brightness } }, zurueck gehen { cmd }, { decks } und { log }.
const path = require('path');
const V = require('./deck-view');
const Vol = require('../app/volume');
const SD = require(process.env.WVT_DECK_LIB || path.join(__dirname, 'vendor', 'node_modules', '@elgato-stream-deck', 'node'));
const jpeg = require('./vendor/node_modules/jpeg-js');
const encodeJPEG = async (data, width, height) => jpeg.encode({ data, width, height }, 88).data;

let st = null;
let opt = { panic: true, brightness: 70 };
const open = new Map(); // Pfad -> Deck
const bad = new Map(); // Pfad -> Meldung
const out = (m) => { if (process.connected) process.send(m); };
const cmd = (line) => out({ cmd: line });

class Deck {
  constructor(dev, info) {
    this.dev = dev;
    this.info = info;
    this.name = SD.getStreamDeckModelName(info.model);
    const btn = dev.CONTROLS.filter((c) => c.type === 'button');
    this.keys = btn.length;
    this.px = btn[0].pixelSize.width;
    this.lcd = dev.CONTROLS.find((c) => c.type === 'lcd-segment') || null;
    this.view = { bank: 0, page: 0 };
    this.shown = [];
    this.cache = new Map(); // fertige Bilder: Taste + Inhalt -> Datenpakete
    this.turn = {};
    this.bright = -1;
    dev.on('error', (e) => drop(info.path, e));
    dev.on('down', (c) => this.down(c));
    dev.on('rotate', (c, n) => this.rotate(c.index, n));
  }
  down(c) {
    if (c.type === 'encoder') { if (c.index === 0) cmd('STOPALL'); else if (c.index === 1) cmd('PLAYLIST TOGGLE'); return; }
    if (c.type !== 'button') return;
    const K = V.KINDS[this.keys];
    if (opt.panic && c.index === K.panic) { cmd('PANIC'); return; } // zuerst und ohne Umweg
    if (!st) return;
    const d = V.layout(st, this.view, this.keys, opt.panic)[c.index];
    if (!d) return;
    if (d.kind === 'jingle') { if (d.state !== 'loading' && d.state !== 'missing') cmd('PLAY ' + d.id); } else if (d.kind === 'stop') cmd('STOPALL');
    else if (d.kind === 'nav') { this.view = V.step(st, this.view, this.keys, opt.panic, c.index === K.back ? -1 : 1); this.draw(); }
  }
  rotate(i, n) {
    if (!st) return;
    const p = V.pageInfo(st, this.view, this.keys, opt.panic);
    if (i < 2) {
      const k = i ? 'volume' : 'master', T = this.turn[k];
      // Waehrend des Drehens vom eigenen Wert aus zaehlen, der Player meldet etwas spaeter
      const from = T && Date.now() - T.at < 600 ? T.v : st[k] == null ? -Infinity : st[k];
      const v = Vol.step(from, n); // 1 dB je Raste
      this.turn[k] = { v, at: Date.now() };
      st[k] = v === -Infinity ? null : v;
      cmd((i ? 'PLAYLIST VOLUME ' : 'MASTER ') + Vol.wire(v));
    } else if (i === 2) this.view = { bank: p.bi, page: Math.max(0, Math.min(p.pages - 1, p.page + Math.sign(n))) };
    else if (i === 3 && p.banks) this.view = { bank: (p.bi + Math.sign(n) + p.banks) % p.banks, page: 0 };
    this.draw();
  }
  async picture(i, d, k) {
    const id = i + k;
    let p = this.cache.get(id);
    if (p) this.cache.delete(id); // wieder ans Ende: zuletzt benutzt
    else p = await this.dev.prepareFillKeyBuffer(i, V.drawKey(d, this.px), { format: 'rgb' });
    this.cache.set(id, p);
    if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value);
    return p;
  }
  // Nachbarseiten im Voraus rechnen, damit beim Blaettern nur noch uebertragen wird
  async ahead() {
    if (this.busyAhead || !st) return;
    this.busyAhead = true;
    try {
      const views = [V.step(st, this.view, this.keys, opt.panic, 1), V.step(st, this.view, this.keys, opt.panic, -1)];
      const p = V.pageInfo(st, this.view, this.keys, opt.panic);
      if (this.lcd && p.banks > 1) views.push({ bank: (p.bi + 1) % p.banks, page: 0 }, { bank: (p.bi - 1 + p.banks) % p.banks, page: 0 });
      for (const v of views) {
        const L = V.layout(st, v, this.keys, opt.panic);
        for (let i = 0; i < L.length; i++) {
          if (this.closed) return;
          const k = JSON.stringify(L[i]);
          if (this.cache.has(i + k)) continue;
          await this.picture(i, L[i], k);
          await new Promise((r) => setTimeout(r, 5)); // Tastendruecke gehen vor
        }
      }
    } catch (e) { /* beim naechsten Zeichnen */ } finally { this.busyAhead = false; }
  }
  async draw() {
    if (this.drawing) { this.again = true; return; }
    this.drawing = true;
    try {
      do {
        this.again = false;
        if (!st || this.closed) break;
        if (this.bright !== opt.brightness) { this.bright = opt.brightness; await this.dev.setBrightness(this.bright); }
        const L = V.layout(st, this.view, this.keys, opt.panic);
        for (let i = 0; i < L.length && !this.closed; i++) {
          const k = JSON.stringify(L[i]);
          if (this.shown[i] === k) continue;
          this.shown[i] = k;
          await this.dev.sendPreparedBuffer(await this.picture(i, L[i], k));
        }
        if (this.lcd && !this.closed) {
          const f = V.strip(st, this.view, opt.panic), k = JSON.stringify(f);
          if (this.shownLcd !== k) { this.shownLcd = k; await this.dev.fillLcd(this.lcd.id, V.drawStrip(f, this.lcd.pixelSize.width, this.lcd.pixelSize.height), { format: 'rgb' }); }
        }
      } while (this.again);
      this.ahead();
    } catch (e) { drop(this.info.path, e); } finally { this.drawing = false; }
  }
}

function report() { out({ decks: [...[...open.values()].map((d) => ({ name: d.name, keys: d.keys, ok: true })), ...bad.values()] }); }
function drop(p, e) {
  const d = open.get(p);
  if (!d) return;
  d.closed = true;
  open.delete(p);
  out({ log: `Stream Deck getrennt (${d.name}): ${(e && e.message) || e}` });
  Promise.resolve().then(() => d.dev.close()).catch(() => {});
  report();
}
function reject(info, r) {
  if (bad.has(info.path)) return;
  bad.set(info.path, { name: SD.getStreamDeckModelName(info.model), keys: 0, ok: false, err: r });
  report();
}
let scanning = false;
async function scan() {
  if (scanning) return;
  scanning = true;
  try {
    const list = await SD.listStreamDecks(), seen = new Set(list.map((d) => d.path));
    for (const p of [...open.keys()]) if (!seen.has(p)) drop(p, 'abgezogen');
    for (const p of [...bad.keys()]) if (!seen.has(p)) { bad.delete(p); report(); }
    for (const info of list) {
      if (open.has(info.path) || (bad.get(info.path) || {}).err === 'model') continue;
      try {
        const dev = await SD.openStreamDeck(info.path, { encodeJPEG });
        const n = dev.CONTROLS.filter((c) => c.type === 'button').length;
        if (!V.KINDS[n] || info.model === 'neo') { await dev.close(); reject(info, 'model'); continue; }
        const d = new Deck(dev, info);
        await dev.clearPanel();
        open.set(info.path, d);
        bad.delete(info.path);
        out({ log: `Stream Deck verbunden: ${d.name}, ${n} Tasten` });
        report();
        d.draw();
      } catch (e) {
        if (!bad.has(info.path)) out({ log: `Stream Deck laesst sich nicht oeffnen: ${e.message}` });
        reject(info, 'open');
      }
    }
  } catch (e) { out({ log: 'Stream Deck suchen: ' + e.message }); } finally { scanning = false; }
}
async function quit() {
  for (const d of open.values()) { d.closed = true; try { await d.dev.resetToLogo(); await d.dev.close(); } catch (e) { /* ok */ } }
  process.exit(0);
}
process.on('message', (m) => {
  if (m.opt) opt = { ...opt, ...m.opt };
  if (m.st) st = m.st;
  if (m.quit) { quit(); return; }
  open.forEach((d) => d.draw());
});
process.on('disconnect', quit);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => {}); // der Player beendet diesen Prozess selbst
report();
scan();
setInterval(scan, 2000);
