'use strict';
// Startet den Stream-Deck-Prozess, haelt ihn am Leben und reicht Zustand und Befehle durch.
const { fork } = require('child_process');
const path = require('path');

class DeckHost {
  constructor({ engine, exec, opt, log }) {
    Object.assign(this, { engine, exec, opt, log, decks: [], timer: null, stopped: false, fails: 0 });
    this.onChange = () => { if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.push(); }, 100); };
    engine.on('state', this.onChange);
    engine.on('config', this.onChange);
    this.start();
  }
  start() {
    if (this.stopped) return;
    const p = (this.p = fork(path.join(__dirname, 'deck.js'), [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })), t0 = Date.now();
    p.on('message', (m) => {
      if (m.cmd) this.exec(m.cmd);
      else if (m.decks) { this.decks = m.decks; this.push(); } else if (m.log) this.log(m.log);
    });
    p.on('error', (e) => this.log('Stream-Deck-Prozess: ' + e.message));
    p.on('exit', (c) => {
      if (this.stopped || this.p !== p) return;
      this.decks = [];
      this.fails = Date.now() - t0 > 60000 ? 0 : this.fails + 1;
      this.log(`Stream-Deck-Prozess beendet (${c}), neuer Start`);
      setTimeout(() => this.start(), Math.min(30000, 1000 * 2 ** this.fails));
    });
    this.send({ opt: this.opt });
  }
  send(m) { if (this.p && this.p.connected) this.p.send(m, () => {}); }
  setOpt(o) { this.opt = { ...this.opt, ...o }; this.send({ opt: this.opt }); }
  push() {
    if (!this.decks.some((d) => d.ok) || this.stopped) return;
    const c = this.engine.cfg, s = this.engine.snapshot(), buttons = {}, loaded = {}, playing = {};
    for (const b of Object.values(c.buttons)) { buttons[b.id] = { name: b.name, color: b.color, loop: b.loop }; const l = s.loaded[b.id]; if (l) loaded[b.id] = { ok: l.ok, dur: l.dur }; }
    for (const p of s.playing) playing[p.id] = { pos: p.pos, dur: p.dur, fading: p.fading, looping: p.looping };
    this.send({ st: { banks: c.banks.map((b) => ({ name: b.name, ids: b.cells.filter((i) => i && c.buttons[i]) })), buttons, loaded, playing, master: s.masterDb, volume: s.player.volumeDb, plState: s.player.state } });
  }
  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const p = this.p;
    if (!p || p.exitCode !== null) return;
    this.send({ quit: true });
    await new Promise((r) => { p.once('exit', r); setTimeout(() => { p.kill('SIGKILL'); r(); }, 600); });
  }
}
module.exports = { DeckHost };
