'use strict';
// Engine: Tasten, Baenke, Wiedergabe-Logik. Haelt den Zustand und gibt Befehle an den
// Audio-Host weiter (audio.send). Der Audio-Host meldet Ereignisse zurueck (onAudio).
// Reines Node, ohne Electron, damit alles ohne Soundkarte testbar ist.

const { EventEmitter } = require('events');
const cfgLib = require('./config');
const volume = require('../app/volume');
const loudness = require('../app/loudness');
const relinkLib = require('./relink');
const mediaLib = require('./media');
const nodePath = require('path');
const round1 = (v) => Math.round(v * 10) / 10;
const CLIP = 1.001; // ab hier wird der Ton hoerbar abgeschnitten (1 = 0 dB)
const round2 = (v) => Math.round(v * 100) / 100;
const { PLAYLIST_METHODS, newPl } = require('./playlist');

function nameFromFile(f) {
  const base = String(f).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  return (base.replace(/_/g, ' ').trim() || 'Button').slice(0, 80);
}

class Engine extends EventEmitter {
  constructor({ config, save = () => {}, audio = { send() {} }, asio = null, fileExists = () => true, fileStat = null, saveDelay = 400, version = '0.0.0', mediaDefault = '', needLoaded = false } = {}) {
    super();
    this.mediaDefault = mediaDefault;
    this.cfg = cfgLib.normalize(config);
    this._save = save;
    this.audio = audio;
    this.asio = asio || { send() {} };
    this.fileExists = fileExists;
    this.fileStat = fileStat || ((f) => { try { const st = require('fs').statSync(f); return { mtime: Math.round(st.mtimeMs), size: st.size }; } catch (e) { return null; } });
    this.autoWanted = new Set(); // Tasten, deren gainDb nach der naechsten gueltigen Messung automatisch gesetzt wird
    this.measuring = new Set(); // Tasten, fuer die eine Messung angefordert und noch nicht gemeldet ist
    this.measTotal = 0;
    this.measDone = 0;
    this.saveDelay = saveDelay;
    this.version = version;
    this.needLoaded = !!needLoaded;
    this._timer = null;
    this._files = new Map(); // id -> Datei, zuletzt an den Audio-Host gemeldet
    this._seq = 0;
    this._lv = new Map(); // Ausgang -> [links, rechts], gesammelt bis zur naechsten Meldung
    this.rt = { bank: 0, playing: new Map(), loaded: new Map(), audioReady: false, peaks: new Map(), analysis: new Map(), loud: new Map(), devices: null, audition: null, asio: null, asioReady: false, asioErrors: new Map(), pcm: new Map(), pendingAud: null, pl: newPl() };
  }

  // ---------- Hilfen ----------
  _id(ref) {
    return cfgLib.resolveRef(this.cfg, ref);
  }
  _changed() {
    this._duckCheck();
    this.emit('state');
  }
  _event(line) {
    this.emit('event', line);
  }
  // Fehlende Dateien (Tasten UND Playlist-Titel), kurz zwischengespeichert, damit nicht bei jedem Status geprueft wird
  _missingInfo() {
    const now = Date.now();
    if (this._mi && now - this._mi.t < 3000) return this._mi;
    const missing = new Set();
    const ok = new Map();
    const chk = (f) => {
      if (typeof f !== 'string' || !f) return true;
      if (!ok.has(f)) {
        const e = !!this.fileExists(f);
        ok.set(f, e);
        if (!e) missing.add(f);
      }
      return ok.get(f);
    };
    for (const b of Object.values(this.cfg.buttons)) chk(b.file);
    const tracks = {};
    for (const pl of this.cfg.playlists) {
      const idx = [];
      pl.tracks.forEach((t, i) => { if (!chk(t.file)) idx.push(i + 1); });
      if (idx.length) tracks[pl.id] = idx;
    }
    this._mi = { t: now, count: missing.size, tracks };
    return this._mi;
  }

  _cfgChanged(sync = true) {
    this._mi = null;
    this.emit('config');
    this._scheduleSave();
    if (sync) this.syncAudio();
    else this._changed();
  }
  _scheduleSave() {
    if (this._timer) return;
    this._timer = setTimeout(() => this.flush(), this.saveDelay);
    if (this._timer.unref) this._timer.unref();
  }
  flush() {
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
    try {
      this._save(this.cfg);
    } catch (e) {
      this.emit('error-log', e);
    }
  }

  // ---------- Wiedergabe ----------
  play(ref) {
    const id = this._id(ref);
    if (!id) return 'INVALID';
    const b = this.cfg.buttons[id];
    const info = this.rt.loaded.get(id);
    if (!b.file || (info && info.ok === false)) {
      this._event(`ERROR ${id} ${(info && info.err) || 'nofile'}`);
      return 'INVALID';
    }
    // Nur Raspberry Pi: noch nicht eingelesene Dateien starten nicht, statt spaeter unerwartet loszuspielen
    if (this.needLoaded && !info) {
      this._event(`ERROR ${id} loading`);
      return 'INVALID';
    }
    const cur = this.rt.playing.get(id);
    if (cur && !cur.fading) {
      // Loop-Bereich aktiv: erneutes Druecken laesst die Taste aus dem Loop auslaufen
      if (b.loopRegion && cur.looping) return this.exitLoop(id);
      if (b.retrigger === 'ignore') return 'OK';
      if (b.retrigger === 'toggle') return this.stop(id);
    }
    this._stopOthers(id, b);
    const seq = ++this._seq;
    const tgt = this._target(id); // merken: Stopp muss auch nach einem Ausgangswechsel beim richtigen Kern ankommen
    this.rt.playing.set(id, { id, seq, pos: 0, dur: info ? info.dur : null, loop: b.loop, looping: b.loopRegion, fading: false, tgt });
    tgt.send({ t: 'play', id, seq });
    this._event(`PLAYING ${id}`);
    this._changed();
    return 'OK';
  }

  // Andere Tasten ausblenden (je Taste: aus / Gruppe / Bank / alle), jeweils mit deren eigener Ausblendzeit
  _stopOthers(id, b) {
    const mode = b.stopOthers;
    if (!mode || mode === 'off') return;
    let bankIds = null;
    if (mode === 'bank') {
      const bank = this.cfg.banks.find((x) => x.cells.includes(id));
      bankIds = new Set(bank ? bank.cells.filter(Boolean) : []);
    }
    for (const other of [...this.rt.playing.keys()]) {
      const ob = this.cfg.buttons[other];
      if (other === id || !ob) continue;
      if (mode === 'group' && !(b.group && ob.group === b.group)) continue;
      if (mode === 'bank' && !bankIds.has(other)) continue;
      const p = this.rt.playing.get(other);
      if (p && p.fading) continue;
      this._fade(other, ob.fadeOut);
    }
  }

  // Aus dem Loop-Bereich herauslaufen: Wiedergabe laeuft bis zum Ende (bzw. Out-Punkt)
  exitLoop(ref) {
    const id = this._id(ref);
    if (!id) return 'INVALID';
    const p = this.rt.playing.get(id);
    if (p && p.looping) {
      p.looping = false;
      (p.tgt || this._target(id)).send({ t: 'exit', id });
      this._event(`EXIT ${id}`);
      this._changed();
    }
    return 'OK';
  }

  stop(ref, sec) {
    const id = this._id(ref);
    if (!id) return 'INVALID';
    if (this.rt.playing.has(id)) this._fade(id, sec == null ? this.cfg.buttons[id].fadeOut : sec);
    return 'OK';
  }

  toggle(ref) {
    const id = this._id(ref);
    if (!id) return 'INVALID';
    const cur = this.rt.playing.get(id);
    return cur && !cur.fading ? this.stop(id) : this.play(id);
  }

  _fade(id, sec) {
    const p = this.rt.playing.get(id);
    if (!p) return;
    p.fading = sec > 0;
    ((this.rt.playing.get(id) || {}).tgt || this._target(id)).send({ t: 'stop', id, fade: sec });
    this._changed();
  }

  stopNow(id) {
    if (!this.rt.playing.has(id)) return;
    const tgt = this.rt.playing.get(id).tgt || this._target(id);
    this.rt.playing.delete(id);
    tgt.send({ t: 'stop', id, fade: 0 });
    this._event(`STOPPED ${id}`);
    this._changed();
  }

  /** PANIC: alles sofort stoppen, Jingle-Tasten und Listen-Player. */
  panic() {
    const ids = [...this.rt.playing.keys()];
    this.rt.playing.clear();
    this._both({ t: 'stopAll', fade: 0 });
    this._plHardStop(0);
    for (const id of ids) this._event(`STOPPED ${id}`);
    this._changed();
    return 'OK';
  }

  /** STOPALL [sek]: alle Jingle-Tasten ausblenden (Standard: Ausblendzeit aus den Einstellungen). Der Listen-Player läuft weiter. */
  stopAll(sec) {
    const fade = sec == null ? this.cfg.settings.panicFade : sec;
    for (const id of [...this.rt.playing.keys()]) this._fade(id, fade);
    return 'OK';
  }

  // Prozent fuer Textbefehle und Meldungen: ganze Zahl wie bisher, leise Werte nie als 0
  static pct(v) {
    return v > 0 ? Math.max(1, Math.round(v)) : 0;
  }
  // db: Wert in dB (-Infinity = stumm); step: statt dessen um so viel dB aendern
  setMasterDb(db, step) {
    return this.setMaster(volume.dbToPct(step ? volume.step(volume.pctToDb(this.cfg.settings.master), db) : db));
  }
  setPlayerVolumeDb(db, step) {
    return this.setPlayerVolume(volume.dbToPct(step ? volume.step(volume.pctToDb(this.cfg.player.volume), db) : db));
  }
  setMaster(pct) {
    const v = Math.round(cfgLib.clamp(pct, 0, 100, this.cfg.settings.master) * 10000) / 10000;
    this.cfg.settings.master = v;
    this._both({ t: 'master', v: v / 100 });
    this._event(`MASTER ${Engine.pct(v)}`);
    this._scheduleSave();
    this._changed();
    return 'OK';
  }

  setBank(ref) {
    const banks = this.cfg.banks;
    let idx = -1;
    const r = String(ref).trim();
    if (/^next$/i.test(r)) idx = (this.rt.bank + 1) % banks.length;
    else if (/^prev(ious)?$/i.test(r)) idx = (this.rt.bank - 1 + banks.length) % banks.length;
    else if (/^\d+$/.test(r)) idx = Number(r) - 1;
    else idx = banks.findIndex((b) => b.name.toLowerCase() === r.toLowerCase() || b.id === r.toLowerCase());
    if (idx < 0 || idx >= banks.length) return 'INVALID';
    this.rt.bank = idx;
    this._event(`BANK ${idx + 1}`);
    this._changed();
    return 'OK';
  }

  // ---------- Audio-Host ----------
  syncAudio() {
    const list = [];
    for (const b of Object.values(this.cfg.buttons)) {
      const prevFile = this._files.get(b.id);
      if (prevFile !== b.file) {
        this.rt.loaded.delete(b.id);
        this.rt.peaks.delete(b.id);
        this.rt.analysis.delete(b.id);
        this.rt.loud.delete(b.id);
      }
      this._files.set(b.id, b.file);
      if (!b.file) {
        this.rt.loaded.set(b.id, { ok: false, dur: 0, err: 'nofile' });
        this._measDone(b.id);
        continue;
      }
      if (!this.fileExists(b.file)) {
        this.rt.loaded.set(b.id, { ok: false, dur: 0, err: 'missing' });
        this._measDone(b.id);
        this.autoWanted.delete(b.id);
        continue;
      }
      const prev = this.rt.loaded.get(b.id);
      if (prev && prev.ok === false && (prev.err === 'missing' || prev.err === 'nofile')) this.rt.loaded.delete(b.id);
      const measure = this.needMeasure(b);
      list.push({
        id: b.id, file: b.file, gainDb: b.gainDb, fadeIn: b.fadeIn, loop: b.loop,
        inPoint: b.inPoint, outPoint: b.outPoint, loopRegion: b.loopRegion, loopStart: b.loopStart, loopEnd: b.loopEnd,
        output: this.outputOf(b), measure,
      });
    }
    for (const id of [...this.rt.loaded.keys()]) if (!this.cfg.buttons[id]) this.rt.loaded.delete(id);
    for (const id of [...this._files.keys()]) if (!this.cfg.buttons[id]) this._files.delete(id);
    for (const id of [...this.rt.peaks.keys()]) if (!this.cfg.buttons[id]) this.rt.peaks.delete(id);
    for (const id of [...this.rt.analysis.keys()]) if (!this.cfg.buttons[id]) this.rt.analysis.delete(id);
    for (const id of [...this.rt.loud.keys()]) if (!this.cfg.buttons[id]) this.rt.loud.delete(id);
    for (const id of [...this.measuring]) if (!this.cfg.buttons[id]) this.measuring.delete(id);
    for (const id of [...this.autoWanted]) if (!this.cfg.buttons[id]) this.autoWanted.delete(id);
    if (!this.measuring.size) { this.measTotal = 0; this.measDone = 0; }
    const st = this.cfg.settings;
    for (const pe of this._plEntries()) list.push(pe);
    this.audio.send({
      t: 'sync', buttons: list, master: st.master / 100,
      defaultOutput: st.defaultOutput, previewOutput: st.previewOutput,
    });
    this.asio.send({
      t: 'sync', buttons: list.filter((b) => this.asioListed(b.output)), master: st.master / 100,
      rate: st.asioRate, previewOutput: this.asioListed(this.previewLabel()) ? this.previewLabel() : '',
    });
    this._busSend(true);
    this._changed();
  }

  // Ausgang einer Taste: eigene Wahl, sonst der Gruppe, sonst Standardausgang ('' = Windows-Standard)
  outputOf(b) {
    if (b.output) return b.output;
    const g = cfgLib.findGroup(this.cfg, b.group);
    if (g && g.output) return g.output;
    return this.cfg.settings.defaultOutput || '';
  }

  // ---------- Aufteilung zwischen Windows-Host und ASIO-Kern ----------
  static isAsioLabel(l) {
    return /^ASIO: /.test(String(l || ''));
  }
  asioListed(label) {
    return Engine.isAsioLabel(label) && !!this.rt.asio && this.rt.asio.some((d) => d.label === label);
  }
  _target(id) {
    const b = this.cfg.buttons[id];
    return b && this.asioListed(this.outputOf(b)) ? this.asio : this.audio;
  }
  _both(msg) {
    this.audio.send(msg);
    this.asio.send(msg);
  }
  // Vorhoer-Ziel: '@main' bedeutet Standardausgang
  previewLabel() {
    const st = this.cfg.settings;
    return st.previewOutput === '@main' ? st.defaultOutput : st.previewOutput;
  }

  // Ausgaenge, die gewaehlt sind, aber (laut letzter Geraeteliste) nicht mehr vorhanden
  missingOutputs() {
    if (!this.rt.devices) return [];
    const have = new Set(this.rt.devices.map((d) => d.label));
    for (const d of this.rt.asio || []) have.add(d.label);
    const used = new Set();
    const st = this.cfg.settings;
    if (st.defaultOutput) used.add(st.defaultOutput);
    if (st.previewOutput && st.previewOutput !== '@main') used.add(st.previewOutput);
    if (this.cfg.player.output) used.add(this.cfg.player.output);
    for (const g of this.cfg.groups) if (g.output) used.add(g.output);
    for (const b of Object.values(this.cfg.buttons)) if (b.output) used.add(b.output);
    return [...used].filter((n) => !have.has(n));
  }

  // ASIO-Protokoll auf Abruf: fragt den ASIO-Kern nach seinem Speicherprotokoll (nichts wird automatisch auf die Platte geschrieben)
  asioLog(timeoutMs = 1500) {
    const head = [
      `Wacker-VT Jingle Player ${this.version} - ASIO-Protokoll`,
      `Erstellt: ${new Date().toISOString()}`,
      `Plattform: ${process.platform} ${process.arch}`,
      `ASIO-Kern bereit: ${this.rt.asioReady ? 'ja' : 'nein'}; Treiber: ${this.rt.asio ? [...new Set(this.rt.asio.map((d) => `${d.driver} (${d.channels} Kanaele)`))].join(', ') || '-' : '-'}`,
      ...[...this.rt.asioErrors].map(([d, m]) => `Fehler ${d}: ${m}`),
      '----------------------------------------',
    ];
    return new Promise((resolve) => {
      if (!this.rt.asioReady) return resolve(head.concat('(ASIO-Kern nicht aktiv - kein Protokoll vorhanden)').join('\r\n') + '\r\n');
      const t = setTimeout(() => {
        this.rt.asioLogWait = null;
        resolve(head.concat('(keine Antwort vom ASIO-Kern)').join('\r\n') + '\r\n');
      }, timeoutMs);
      this.rt.asioLogWait = (lines) => {
        clearTimeout(t);
        resolve(head.concat(lines.length ? lines : ['(Protokoll leer)']).join('\r\n') + '\r\n');
      };
      this.asio.send({ t: 'getLog' });
    });
  }

  // ---------- Pegelmeter ----------
  // Sammelt die Spitzen aller Ausgaenge und gibt sie hoechstens alle 50 ms weiter:
  // [[Ausgang, links dB, rechts dB, zerrt links 0/1, rechts 0/1], ...], null = Stille. Gilt als Uebersteuerung, was ueber 0 dB hinausgeht und
  // deshalb abgeschnitten wird (kleine Toleranz fuer Rundung beim Einlesen).
  _level(list) {
    const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
    for (const x of Array.isArray(list) ? list : []) {
      const o = String(x.o || ''), old = this._lv.get(o) || [0, 0];
      this._lv.set(o, [Math.max(old[0], num(x.l)), Math.max(old[1], num(x.r))]);
    }
    if (this._lvTimer || !this._lv.size) return;
    const go = () => {
      this._lvTimer = null;
      this._lvAt = Date.now();
      const db = (v) => (v > 1e-4 ? Math.round(200 * Math.log10(v)) / 10 : null);
      const out = [...this._lv].map(([o, p]) => [o, db(p[0]), db(p[1]), p[0] > CLIP ? 1 : 0, p[1] > CLIP ? 1 : 0]);
      this._lv.clear();
      this.emit('level', out);
    };
    const wait = 45 - (Date.now() - (this._lvAt || 0));
    if (wait <= 0) go();
    else { this._lvTimer = setTimeout(go, wait); if (this._lvTimer.unref) this._lvTimer.unref(); }
  }

  // Ausgaenge mit eigenem Meter: Standardausgang und alles, was bei Buttons, Gruppen oder Playlist eingestellt ist.
  // Fehlende Geraete laufen ueber den Windows-Standardausgang und zaehlen deshalb dort.
  meterOutputs() {
    const have = this.rt.devices && this.rt.devicesLabeled ? new Set(this.rt.devices.map((d) => d.label)) : null;
    const real = (l) => (Engine.isAsioLabel(l) ? (this.asioListed(l) ? l : '') : !l || !have || have.has(l) ? l || '' : '');
    const set = new Set([real(this.cfg.settings.defaultOutput)]);
    for (const b of Object.values(this.cfg.buttons)) set.add(real(this.outputOf(b)));
    if (this.cfg.playlists.some((p) => p.tracks.length)) set.add(real(this._plOutput()));
    return [...set];
  }

  onAudio(e) {
    if (!e || typeof e !== 'object') return;
    if (e.t === 'level') { this._level(e.list); return; }
    if (typeof e.id === 'string' && e.id.startsWith('pl:') && this._plAudio(e)) return;
    switch (e.t) {
      case 'ready':
        this.rt.audioReady = true;
        this.syncAudio();
        break;
      case 'loaded': {
        const b = this.cfg.buttons[e.id];
        if (!b || b.file !== e.file) break; // veraltete Meldung
        this.rt.loaded.set(e.id, { ok: !!e.ok, dur: Number(e.dur) || 0, err: e.err || '' });
        if (e.ok && Array.isArray(e.peaks)) this.rt.peaks.set(e.id, { file: e.file, dur: Number(e.dur) || 0, peaks: e.peaks });
        const p = this.rt.playing.get(e.id);
        if (p && !p.dur) p.dur = Number(e.dur) || 0;
        if (!e.ok) { this._event(`ERROR ${e.id} ${e.err || 'decode'}`); this._measDone(e.id); this.autoWanted.delete(e.id); }
        this._changed();
        break;
      }
      case 'started': {
        const p = this.rt.playing.get(e.id);
        if (p && p.seq === e.seq) {
          p.dur = Number(e.dur) || p.dur;
          this._changed();
        }
        break;
      }
      case 'ended': {
        const p = this.rt.playing.get(e.id);
        if (p && p.seq === e.seq) {
          this.rt.playing.delete(e.id);
          this._event(`STOPPED ${e.id}`);
          this._changed();
        }
        break;
      }
      case 'tick':
        for (const v of e.voices || []) {
          if (typeof v.id === 'string' && v.id.startsWith('pl:')) {
            this._plTick(v);
            continue;
          }
          const p = this.rt.playing.get(v.id);
          if (p && p.seq === v.seq) {
            p.pos = v.pos;
            p.dur = v.dur;
            p.fading = !!v.fading;
            p.looping = !!v.looping;
          }
        }
        this._changed();
        break;
      case 'pcm': {
        this.rt.pcm.set(e.file, e.path);
        this.asio.send({ t: 'pcm', file: e.file, path: e.path });
        const pa = this.rt.pendingAud;
        if (pa && pa.file === e.file) {
          this.rt.pendingAud = null;
          this.asio.send(pa);
        }
        break;
      }
      case 'asioDevices':
        this.rt.asio = (Array.isArray(e.list) ? e.list : [])
          .map((d) => ({
            label: String(d.label || ''),
            driver: String(d.driver || ''),
            ch: Number(d.ch) || 1,
            mono: d.mono === true,
            channels: Number(d.channels) || 2,
          }))
          .filter((d) => d.label);
        this.rt.asioReady = true;
        this.syncAudio();
        break;
      case 'log': {
        const w = this.rt.asioLogWait;
        this.rt.asioLogWait = null;
        if (w) w(Array.isArray(e.lines) ? e.lines.map(String) : []);
        break;
      }
      case 'asioStatus':
        if (e.ok) this.rt.asioErrors.delete(e.driver);
        else this.rt.asioErrors.set(String(e.driver || '?'), String(e.err || 'error'));
        this._changed();
        break;
      case 'asioDown': {
        this.rt.asio = null;
        this.rt.asioReady = false;
        if (Engine.isAsioLabel(this._plOutput())) this._plHardStop(0);
        for (const id of [...this.rt.playing.keys()]) {
          const b = this.cfg.buttons[id];
          if (b && Engine.isAsioLabel(this.outputOf(b))) {
            this.rt.playing.delete(id);
            this._event(`STOPPED ${id}`);
          }
        }
        this.syncAudio();
        break;
      }
      case 'asioReady':
        // Kern (neu) gestartet: alle bekannten PCM-Dateien nachreichen
        this.rt.asioReady = true;
        for (const [file, path] of this.rt.pcm) this.asio.send({ t: 'pcm', file, path });
        this.syncAudio();
        break;
      case 'devices':
        this.rt.devices = (Array.isArray(e.list) ? e.list : []).map((d) => ({ id: String(d.id || ''), label: String(d.label || '') })).filter((d) => d.label);
        this.rt.devicesLabeled = !!e.labeled;
        this._changed();
        break;
      case 'auditionPos':
        if (this.rt.audition) {
          this.rt.audition.pos = Number(e.pos) || 0;
          this.rt.audition.dur = Number(e.dur) || this.rt.audition.dur || 0;
          if (!e.playing) this.rt.audition.playing = false;
          this._changed();
        }
        break;
      case 'analysis': {
        const b = this.cfg.buttons[e.id];
        if (!b || b.file !== e.file) break;
        const cur = this.rt.analysis.get(e.id) || {};
        if (e.seq != null && cur.seq !== e.seq) break; // Ergebnis einer aelteren Suche
        const base = { from: cur.from || 0, to: cur.to || 0, seq: cur.seq };
        this.rt.analysis.set(e.id, e.ok ? { ...base, status: 'done', cands: e.cands || [], info: e.info || null } : { ...base, status: 'error', err: e.err || 'analysis', cands: [] });
        this._changed();
        break;
      }
      case 'error': {
        const p = this.rt.playing.get(e.id);
        if (p && (e.seq == null || p.seq === e.seq)) this.rt.playing.delete(e.id);
        this._event(`ERROR ${e.id} ${e.err || 'audio'}`);
        this._changed();
        break;
      }
      case 'loudness': {
        const b = this.cfg.buttons[e.id];
        if (!b || b.file !== e.file) break; // veraltete Meldung
        if (Math.abs((Number(e.from) || 0) - b.inPoint) > 1e-6 || Math.abs((Number(e.to) || 0) - b.outPoint) > 1e-6) break; // Bereich inzwischen geaendert
        const lufs = Number.isFinite(e.lufs) ? e.lufs : null;
        const peak = Number.isFinite(e.peak) ? e.peak : null;
        this.rt.loud.set(e.id, { lufs, peak, short: !!e.short });
        this._measDone(e.id);
        const st = this.fileStat(b.file) || { mtime: 0, size: 0 };
        const prev = b.loud;
        b.loud = cfgLib.cleanLoud({ lufs, peak, short: !!e.short, file: b.file, mtime: st.mtime, size: st.size, from: b.inPoint, to: b.outPoint, auto: prev ? prev.auto : null });
        const applied = this.autoWanted.has(e.id) && this.applyAuto(b);
        this._cfgChanged(!!applied);
        break;
      }
      default:
        break;
    }
  }

  // ---------- Medienordner ----------
  mediaRoot() {
    return cfgLib.mediaRoot(this.cfg, this.mediaDefault);
  }

  // Relative Namen im Medienordner in volle Pfade verwandeln (nur vorhandene Dateien, nie ausserhalb)
  mediaPaths(rels = []) {
    const root = this.mediaRoot();
    const out = [];
    for (const r of rels) {
      const abs = typeof r === 'string' ? mediaLib.resolveIn(root, r) : null;
      if (abs && abs !== root && mediaLib.isAudio(abs) && this.fileExists(abs)) out.push(abs);
    }
    return out;
  }

  // Ist "Hinzugefuegte Dateien kopieren" an, Dateien in den Medienordner uebernehmen (optional in Unterordner)
  ingest(files = [], sub = '') {
    if (!this.cfg.settings.copyToMedia) return { files, copied: 0, failed: 0 };
    const root = this.mediaRoot();
    const out = [];
    let copied = 0;
    let failed = 0;
    for (const f of files) {
      if (typeof f !== 'string' || !f) continue;
      let r;
      try {
        r = mediaLib.copyIn(root, sub, f);
      } catch (e) {
        r = { ok: false };
      }
      if (r.ok) {
        out.push(r.abs);
        if (!r.reused) copied++;
      } else {
        out.push(f); // Kopieren gescheitert: Datei bleibt an ihrem Ort
        failed++;
      }
    }
    return { files: out, copied, failed };
  }

  // Pfade in Tasten und Playlists nachfuehren: fn(alt) -> neu oder null
  _remapFiles(fn) {
    let n = 0;
    for (const b of Object.values(this.cfg.buttons)) {
      const nf = fn(b.file);
      if (nf && nf !== b.file) {
        const ld = b.loud && b.loud.file === b.file ? nf : null;
        b.file = nf;
        if (ld) b.loud.file = ld;
        this.rt.loaded.delete(b.id);
        n++;
      }
    }
    for (const pl of this.cfg.playlists) {
      for (const t of pl.tracks) {
        const nf = fn(t.file);
        if (nf && nf !== t.file) { t.file = nf; n++; }
      }
    }
    return n;
  }

  // Wie oft werden diese Dateien (absolut) von Tasten und Playlist-Titeln benutzt?
  mediaUsage(absFiles = []) {
    const set = new Set(absFiles);
    let n = 0;
    for (const b of Object.values(this.cfg.buttons)) if (set.has(b.file)) n++;
    for (const pl of this.cfg.playlists) for (const t of pl.tracks) if (set.has(t.file)) n++;
    return n;
  }

  // Alle genutzten Dateien ausserhalb des Medienordners (Tasten und Playlist-Titel)
  _outsideMedia() {
    const root = this.mediaRoot();
    const seen = new Map();
    const add = (f) => {
      if (typeof f !== 'string' || !f || seen.has(f)) return;
      seen.set(f, mediaLib.relativeTo(root, f) === null);
    };
    for (const b of Object.values(this.cfg.buttons)) add(b.file);
    for (const pl of this.cfg.playlists) for (const t of pl.tracks) add(t.file);
    const out = [];
    for (const [f, outside] of seen) if (outside) out.push(f);
    return out;
  }

  // Vorschau: wie viele genutzte Dateien liegen ausserhalb, wie gross, wie viele fehlen
  mediaPlan() {
    let count = 0;
    let bytes = 0;
    let missing = 0;
    for (const f of this._outsideMedia()) {
      try {
        bytes += require('fs').statSync(f).size;
        count++;
      } catch (e) {
        missing++;
      }
    }
    return { ok: true, count, bytes, missing };
  }

  // Genutzte Dateien in den Medienordner kopieren (Originale bleiben immer erhalten).
  // Laeuft im Hintergrund; Stand ueber mediaConsolidateStatus(), Abbruch ueber mediaConsolidateCancel().
  mediaConsolidateStart() {
    if (this.rt.cons && this.rt.cons.running) return { ok: false, error: 'busy' };
    const root = this.mediaRoot();
    const files = this._outsideMedia();
    const job = { running: true, finished: false, cancelled: false, total: 0, done: 0, bytes: 0, bytesTotal: 0, copied: 0, failed: 0, missing: 0, current: '' };
    const items = [];
    const btnFiles = new Set(Object.values(this.cfg.buttons).map((b) => b.file));
    for (const f of files) {
      try {
        const st = require('fs').statSync(f);
        items.push({ src: f, size: st.size, sub: btnFiles.has(f) ? 'Jingles' : 'Playlist' });
        job.bytesTotal += st.size;
      } catch (e) {
        job.missing++;
      }
    }
    job.total = items.length;
    this.rt.cons = job;
    const map = new Map();
    const run = async () => {
      for (const it of items) {
        if (job.cancelled) break;
        job.current = nodePath.basename(it.src);
        let plan;
        try {
          plan = mediaLib.planCopy(root, it.sub, it.src);
        } catch (e) {
          plan = { ok: false, error: 'copy' };
        }
        if (!plan.ok) {
          if (plan.error === 'missing') job.missing++; else job.failed++;
          job.bytes += it.size;
          job.done++;
          continue;
        }
        if (plan.reused) {
          map.set(it.src, plan.abs);
          job.bytes += it.size;
          job.done++;
          continue;
        }
        let counted = 0;
        const r = await mediaLib.copyFileProgress(it.src, plan.abs, plan.st, (n) => { counted += n; job.bytes += n; }, () => job.cancelled);
        if (r.ok) {
          map.set(it.src, plan.abs);
          job.copied++;
          job.done++;
        } else {
          job.bytes -= counted;
          if (r.error !== 'cancelled') { job.failed++; job.bytes += it.size; job.done++; }
        }
      }
      // Fertig kopierte Dateien in Tasten und Playlists umstellen (auch bei Abbruch)
      if (map.size && this.rt.pl.state !== 'stopped') this.plStop(0);
      for (const [f] of map) for (const b of Object.values(this.cfg.buttons)) if (b.file === f) this.stopNow(b.id);
      job.changed = this._remapFiles((f) => map.get(f) || null);
      if (job.changed) this._cfgChanged();
      job.current = '';
      job.running = false;
      job.finished = true;
      return { ...job };
    };
    job.promise = run();
    return { ok: true, total: job.total, promise: job.promise };
  }

  mediaConsolidateStatus() {
    const j = this.rt.cons;
    if (!j) return { ok: true, running: false, finished: false };
    const { promise, ...rest } = j;
    return { ok: true, ...rest };
  }

  mediaConsolidateCancel() {
    if (this.rt.cons && this.rt.cons.running) this.rt.cons.cancelled = true;
    return { ok: true };
  }

  mediaList(rel = '') {
    const r = mediaLib.list(this.mediaRoot(), rel);
    if (!r.ok) return r;
    const root = this.mediaRoot();
    const used = new Map();
    const bump = (f) => { used.set(f, (used.get(f) || 0) + 1); };
    for (const b of Object.values(this.cfg.buttons)) bump(b.file);
    for (const pl of this.cfg.playlists) for (const t of pl.tracks) bump(t.file);
    for (const e of r.entries) {
      if (e.type !== 'file') continue;
      const abs = mediaLib.resolveIn(root, (r.dir ? r.dir + '/' : '') + e.name);
      e.used = abs ? used.get(abs) || 0 : 0;
    }
    return { ...r, root: this.mediaRoot() };
  }

  mediaMkdir(rel, name) {
    return mediaLib.mkdir(this.mediaRoot(), rel, name);
  }

  mediaRename(rel, newName) {
    const root = this.mediaRoot();
    const r = mediaLib.rename(root, rel, newName);
    if (!r.ok) return r;
    const sep = nodePath.sep;
    const n = this._remapFiles((f) => {
      if (typeof f !== 'string') return null;
      if (!r.dir) return f === r.from ? r.to : null;
      return f.startsWith(r.from + sep) ? r.to + f.slice(r.from.length) : null;
    });
    if (n) {
      if (this.rt.pl.state !== 'stopped') this.plStop(0);
      this._cfgChanged();
    }
    return { ok: true, changed: n };
  }

  // Loescht Datei oder Ordner. Werden Dateien noch benutzt, nur mit force (die Tasten zeigen dann ins Leere).
  mediaDelete(rel, force = false) {
    const root = this.mediaRoot();
    const abs = mediaLib.resolveIn(root, rel);
    if (!abs || abs === root) return { ok: false, error: 'path' };
    const files = mediaLib.filesUnder(abs);
    const used = this.mediaUsage(files);
    if (used && !force) return { ok: false, error: 'in-use', used };
    for (const b of Object.values(this.cfg.buttons)) if (files.includes(b.file)) this.stopNow(b.id);
    const r = mediaLib.remove(root, rel);
    if (!r.ok) return r;
    if (used) this._cfgChanged();
    return { ok: true, used };
  }

  // ---------- Fehlende Dateien ----------
  missingFiles() {
    return relinkLib.missingFiles(this.cfg, (f) => this.fileExists(f));
  }

  // Dateien ersetzen: map = { alterPfad: neuerPfad } (Tasten und Playlist-Titel)
  relinkFiles(map = {}) {
    let n = 0;
    for (const b of Object.values(this.cfg.buttons)) {
      const nf = map[b.file];
      if (typeof nf === 'string' && nf && nf !== b.file) { this.stopNow(b.id); b.file = nf; b.loud = null; n++; }
    }
    for (const pl of this.cfg.playlists) {
      for (const t of pl.tracks) {
        const nf = map[t.file];
        if (typeof nf === 'string' && nf && nf !== t.file) { t.file = nf; n++; }
      }
    }
    if (n) {
      if (this.rt.pl.state !== 'stopped') this.plStop(0);
      this._cfgChanged();
    }
    return { ok: true, changed: n };
  }

  // Gibt es fuer die Taste keine gueltige gespeicherte Messung (Datei, Aenderungsdatum, Groesse, Bereich)? Dann muss gemessen werden.
  // Gueltige Messungen werden nebenbei in den Laufzeitspeicher uebernommen.
  needMeasure(b) {
    if (!b.file) return false;
    const l = b.loud;
    if (l && l.file === b.file && Math.abs(l.from - b.inPoint) < 1e-6 && Math.abs(l.to - b.outPoint) < 1e-6) {
      const st = this.fileStat(b.file);
      if (st && st.mtime === l.mtime && st.size === l.size) {
        if (!this.rt.loud.has(b.id)) this.rt.loud.set(b.id, { lufs: l.lufs, peak: l.peak, short: l.short });
        return false;
      }
    }
    this.rt.loud.delete(b.id);
    if (!this.measuring.has(b.id)) { this.measuring.add(b.id); this.measTotal++; }
    return true;
  }

  _measDone(id) {
    if (this.measuring.delete(id)) this.measDone++;
    if (!this.measuring.size) { this.measTotal = 0; this.measDone = 0; }
  }

  // Lautheit neu messen lassen (Knopf im Tasten-Editor)
  measureLoud(id) {
    const b = this.cfg.buttons[id];
    const info = this.rt.loaded.get(id);
    if (!b || !b.file || !info || info.ok === false) return { ok: false, error: 'file' };
    if (!this.measuring.has(id)) { this.measuring.add(id); this.measTotal++; }
    this.audio.send({ t: 'measure', id });
    this._changed();
    return { ok: true };
  }

  // Vorschlag fuer die Lautstaerke einer Taste aus der Messung (dB, begrenzt auf den Bereich des Feldes)
  proposal(b) {
    const m = this.rt.loud.get(b.id);
    if (!m || m.lufs == null) return null;
    const c = loudness.correction(m.lufs, m.peak, this.cfg.settings.normalizeTarget);
    const db = round2(Math.max(-60, Math.min(12, c.db)));
    return { db, limited: c.limited || db !== round2(c.db) };
  }

  // Berechneten Wert in das Feld "Lautstaerke (dB)" der Taste eintragen
  applyAuto(b) {
    this.autoWanted.delete(b.id);
    const pr = this.proposal(b);
    if (!pr) return false;
    b.gainDb = pr.db;
    if (b.loud) b.loud.auto = pr.db;
    return true;
  }

  // Eine Taste angleichen (jetzt, sonst nach der Messung)
  normalizeButton(id) {
    const b = this.cfg.buttons[id];
    if (!b || !b.file || String(id).startsWith('pl:')) return { ok: false, error: 'unknown' };
    if (this.rt.loud.has(id) && this.rt.loud.get(id).lufs != null) {
      this.applyAuto(b);
      this._cfgChanged();
      return { ok: true, applied: true };
    }
    this.autoWanted.add(id);
    const r = this.measureLoud(id);
    return r.ok ? { ok: true, applied: false } : r;
  }

  // Alle Jingle-Tasten angleichen; onlyUnset: nur Tasten mit Lautstaerke 0 dB
  normalizeAll({ onlyUnset = false } = {}) {
    let n = 0, pending = 0, skipped = 0;
    const ids = [];
    for (const b of Object.values(this.cfg.buttons)) {
      if (!b.file) continue;
      if (onlyUnset && b.gainDb !== 0) { skipped++; continue; }
      const r = this.normalizeButton(b.id);
      if (r.ok) ids.push(b.id);
      if (r.ok && r.applied) n++;
      else if (r.ok) pending++;
    }
    return { ok: true, applied: n, pending, skipped, ids };
  }

  // Lautheits-Normalisierung: gilt die Taste als normalisiert, und welche Korrektur (dB) folgt daraus
  normInfo(b) {
    const st = this.cfg.settings;
    const on = b.normalize === 'on' || (b.normalize === '' && st.normalize);
    const m = this.rt.loud.get(b.id);
    if (!m || m.lufs == null) return { on, db: 0, limited: false, lufs: m ? m.lufs : null, peak: m ? m.peak : null, short: m ? m.short : false };
    if (!on) return { on, db: 0, limited: false, lufs: m.lufs, peak: m.peak, short: m.short };
    const c = loudness.correction(m.lufs, m.peak, st.normalizeTarget);
    return { on, db: c.db, limited: c.limited, lufs: m.lufs, peak: m.peak, short: m.short };
  }

  // ---------- Loop-Vorschlag und Probehoeren ----------
  // from/to = Suchbereich in Sekunden (Vorgabe: Start und Ende der Taste, to 0 = Dateiende)
  analyzeLoop(id, range = {}) {
    const b = this.cfg.buttons[id];
    const info = this.rt.loaded.get(id);
    if (!b || !b.file || !info || info.ok === false) return { ok: false, error: 'file' };
    const num = (v, d) => (Number.isFinite(Number(v)) && v != null ? Math.max(0, Number(v)) : d);
    const from = num(range && range.from, b.inPoint);
    const to = num(range && range.to, b.outPoint);
    const seq = (this._anSeq = (this._anSeq || 0) + 1);
    this.rt.analysis.set(id, { status: 'running', cands: [], from, to, seq });
    this.audio.send({ t: 'analyze', id, file: b.file, from, to, seq });
    this._changed();
    return { ok: true };
  }

  // Vorhoeren: Datei ab `from` (absolut, Sekunden) bis `hi`; optional Schleife loopStart..loopEnd.
  audition(id, p = {}) {
    const b = this.cfg.buttons[id];
    if (!b || !b.file) return { ok: false, error: 'file' };
    if (!this.cfg.settings.previewOutput) return { ok: false, error: 'no-preview-output' };
    const n = (v) => Math.max(0, Number(v) || 0);
    const loopStart = n(p.loopStart);
    const loopEnd = n(p.loopEnd);
    const msg = {
      t: 'audition', file: b.file, gainDb: b.gainDb, from: n(p.from), hi: n(p.hi),
      loopStart: loopEnd > loopStart ? loopStart : 0, loopEnd: loopEnd > loopStart ? loopEnd : 0,
    };
    this.rt.audition = { id, pos: msg.from, dur: (this.rt.loaded.get(id) || {}).dur || 0, playing: true };
    const pl = this.previewLabel();
    if (this.asioListed(pl)) {
      // ASIO-Vorhoeren: der Kern spielt die vom Host geschriebene PCM-Datei
      const am = { ...msg, output: pl };
      this.audio.send({ t: 'auditionStop' });
      if (this.rt.pcm.has(b.file)) this.asio.send(am);
      else {
        this.rt.pendingAud = am;
        this.audio.send({ t: 'preparePcm', file: b.file });
      }
    } else {
      this.asio.send({ t: 'auditionStop' });
      this.audio.send(msg);
    }
    this._changed();
    return { ok: true };
  }

  auditionStop() {
    this.audio.send({ t: 'auditionStop' });
    this.asio.send({ t: 'auditionStop' });
    this.rt.pendingAud = null;
    if (this.rt.audition) this.rt.audition.playing = false;
    this._changed();
    return { ok: true };
  }

  peaks(id) {
    const e = this.rt.peaks.get(id);
    const b = this.cfg.buttons[id];
    return e && b && e.file === b.file ? { dur: e.dur, peaks: e.peaks } : null;
  }

  // ---------- Konfiguration bearbeiten ----------
  addButtons({ bank, index = 0, files = [], normalize = '' } = {}) {
    const doNorm = normalize === 'on' || normalize === true || ((normalize === '' || normalize == null) && this.cfg.settings.normalize);
    const bi = bank == null ? this.rt.bank : bank;
    const b = this.cfg.banks[bi];
    if (!b) return { ok: false, error: 'bank' };
    const added = [];
    let skipped = 0;
    const taken = new Set(Object.keys(this.cfg.buttons));
    let pos = Math.max(0, Math.min(Number(index) || 0, b.cells.length - 1));
    for (const f of files) {
      if (typeof f !== 'string' || !f) continue;
      let i = b.cells.findIndex((c, k) => k >= pos && !c);
      if (i < 0) i = b.cells.findIndex((c) => !c);
      if (i < 0) {
        skipped++;
        continue;
      }
      const name = nameFromFile(f);
      const id = cfgLib.uniqueId(cfgLib.slugify(name), taken);
      taken.add(id);
      this.cfg.buttons[id] = cfgLib.cleanButton(
        { name, file: f, fadeOut: this.cfg.settings.newButtonFadeOut },
        id
      );
      if (doNorm) this.autoWanted.add(id);
      b.cells[i] = id;
      pos = i + 1;
      added.push(id);
    }
    if (added.length) this._cfgChanged();
    return { ok: added.length > 0, added, skipped, error: added.length ? undefined : skipped ? 'full' : 'none' };
  }

  updateButton(id, patch = {}) {
    const b = this.cfg.buttons[id];
    if (!b) return { ok: false, error: 'unknown' };
    const next = { ...b };
    for (const k of ['name', 'color', 'gainDb', 'fadeIn', 'fadeOut', 'loop', 'inPoint', 'outPoint', 'loopRegion', 'loopStart', 'loopEnd', 'stopOthers', 'retrigger', 'group', 'output', 'duck', 'hotkey', 'file']) {
      if (k in patch) next[k] = patch[k];
    }
    let newId = id;
    if (patch.id !== undefined && patch.id !== id) {
      if (String(patch.id).trim() === '') return { ok: false, error: 'id-empty' };
      newId = cfgLib.slugify(patch.id);
      if (newId !== id && this.cfg.buttons[newId]) return { ok: false, error: 'id-taken' };
      if (newId !== id && this.rt.playing.has(id)) return { ok: false, error: 'playing' };
    }
    const clean = cfgLib.cleanButton(next, newId);
    if (clean.group) {
      const g = cfgLib.findGroup(this.cfg, clean.group);
      if (g) clean.group = g.name;
      else this.cfg.groups.push({ name: clean.group, output: '', duck: '' });
    }
    const rangeChanged = clean.file !== b.file || clean.inPoint !== b.inPoint || clean.outPoint !== b.outPoint;
    if (rangeChanged && b.loud && b.loud.auto != null && b.gainDb === b.loud.auto && clean.gainDb === b.gainDb) this.autoWanted.add(newId);
    if (clean.file !== b.file) { this.stopNow(id); this.rt.loud.delete(id); clean.loud = null; }
    if (clean.loud && clean.file === b.file) {
      // Entspricht der gespeicherte Wert genau dem Vorschlag, gilt er als automatisch gesetzt
      const pr = this.proposal({ ...clean, id });
      if (pr && clean.gainDb === pr.db) clean.loud.auto = pr.db;
      else if (clean.gainDb !== b.gainDb) clean.loud.auto = clean.loud.auto === b.gainDb ? null : clean.loud.auto;
    }
    if (newId === id) {
      this.cfg.buttons[id] = clean;
    } else {
      delete this.cfg.buttons[id];
      this.cfg.buttons[newId] = clean;
      for (const bank of this.cfg.banks) bank.cells = bank.cells.map((c) => (c === id ? newId : c));
      this.rt.loaded.delete(id);
      this._files.delete(id);
    }
    this._cfgChanged();
    return { ok: true, id: newId };
  }

  // Mehrere Tasten in einem Schritt aendern. Nur Einstellungen, die fuer alle gleich sein koennen.
  // gainRel = Lautstaerke um x dB aendern; normalize = Lautheit angleichen. Gibt ein Rueckgaengig-Kennzeichen zurueck.
  updateButtons(ids, patch = {}) {
    const list = this._ownIds(ids);
    if (!list.length) return { ok: false, error: 'unknown' };
    const set = {};
    for (const k of ['color', 'gainDb', 'fadeIn', 'fadeOut', 'loop', 'stopOthers', 'retrigger', 'group', 'output', 'duck']) {
      if (patch && k in patch) set[k] = patch[k];
    }
    const rel = patch && patch.gainRel != null ? Number(patch.gainRel) : 0;
    const norm = !!(patch && patch.normalize === true);
    if (!Number.isFinite(rel) || (!Object.keys(set).length && !rel && !norm)) return { ok: false, error: 'none' };
    if (typeof set.group === 'string' && set.group.trim()) {
      const g = cfgLib.findGroup(this.cfg, set.group.trim().slice(0, 40));
      if (g) set.group = g.name;
      else {
        set.group = set.group.trim().slice(0, 40);
        this.cfg.groups.push({ name: set.group, output: '', duck: '' });
      }
    }
    const keys = Object.keys(set);
    if ((rel || norm) && !keys.includes('gainDb')) keys.push('gainDb');
    const undo = { token: `u${++this._seq}`, norm, items: [] };
    let pending = 0, limited = 0;
    for (const id of list) {
      const b = this.cfg.buttons[id];
      const next = { ...b, ...set };
      if (rel) {
        next.gainDb = b.gainDb + rel;
        if (next.gainDb > 12 || next.gainDb < -60) limited++;
      }
      const clean = cfgLib.cleanButton(next, id);
      if (clean.loud && clean.gainDb !== b.gainDb) {
        const pr = this.proposal({ ...clean, id });
        clean.loud.auto = pr && clean.gainDb === pr.db ? pr.db : null;
      }
      const item = { id, before: {}, after: {}, auto: b.loud ? b.loud.auto : null };
      for (const k of keys) item.before[k] = b[k];
      this.cfg.buttons[id] = clean;
      if (norm && clean.file) {
        if (this.rt.loud.has(id) && this.rt.loud.get(id).lufs != null) this.applyAuto(clean);
        else {
          this.autoWanted.add(id);
          if (this.measureLoud(id).ok) pending++;
          else this.autoWanted.delete(id);
        }
      }
      for (const k of keys) item.after[k] = clean[k];
      undo.items.push(item);
    }
    this._batchUndo = undo;
    this._cfgChanged();
    return { ok: true, n: list.length, pending, limited, undo: undo.token };
  }

  // Letzte gemeinsame Aenderung zuruecknehmen. Was danach einzeln geaendert wurde, bleibt.
  undoButtons(token) {
    const u = this._batchUndo;
    if (!u || u.token !== token) return { ok: false, error: 'undo' };
    this._batchUndo = null;
    let n = 0;
    for (const it of u.items) {
      if (!Object.prototype.hasOwnProperty.call(this.cfg.buttons, it.id)) continue;
      const b = this.cfg.buttons[it.id];
      const next = { ...b };
      if (u.norm) this.autoWanted.delete(it.id);
      for (const k of Object.keys(it.before)) {
        const byNorm = k === 'gainDb' && u.norm && b.loud && b.loud.auto === b.gainDb;
        if (b[k] === it.after[k] || byNorm) next[k] = it.before[k];
      }
      if (next.group && !cfgLib.findGroup(this.cfg, next.group)) next.group = '';
      const clean = cfgLib.cleanButton(next, it.id);
      if (clean.loud && clean.gainDb !== b.gainDb) clean.loud.auto = it.auto;
      this.cfg.buttons[it.id] = clean;
      n++;
    }
    this._cfgChanged();
    return { ok: true, n };
  }

  deleteButtons(ids) {
    const list = this._ownIds(ids);
    if (!list.length) return { ok: false, error: 'unknown' };
    const del = new Set(list);
    for (const id of list) {
      this.stopNow(id);
      delete this.cfg.buttons[id];
    }
    for (const bank of this.cfg.banks) bank.cells = bank.cells.map((c) => (del.has(c) ? null : c));
    this._cfgChanged();
    return { ok: true, n: list.length };
  }

  _ownIds(ids) {
    if (!Array.isArray(ids)) return [];
    return [...new Set(ids)].filter((id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(this.cfg.buttons, id));
  }

  deleteButton(id) {
    if (!this.cfg.buttons[id]) return { ok: false, error: 'unknown' };
    this.stopNow(id);
    delete this.cfg.buttons[id];
    for (const bank of this.cfg.banks) bank.cells = bank.cells.map((c) => (c === id ? null : c));
    this._cfgChanged();
    return { ok: true };
  }

  moveButton({ from, to } = {}) {
    const fb = this.cfg.banks[from && from.bank];
    const tb = this.cfg.banks[to && to.bank];
    if (!fb || !tb || !(from.index >= 0 && from.index < fb.cells.length)) return { ok: false, error: 'position' };
    let ti = to.index;
    if (ti === -1) {
      // auf einen Bank-Reiter gezogen: erster freier Platz der Bank
      ti = tb.cells.findIndex((c) => !c);
      if (ti < 0) return { ok: false, error: 'full' };
    }
    if (!(ti >= 0 && ti < tb.cells.length)) return { ok: false, error: 'position' };
    const a = fb.cells[from.index];
    fb.cells[from.index] = tb.cells[ti];
    tb.cells[ti] = a;
    this._cfgChanged(false);
    return { ok: true };
  }

  updateBank(bankId, patch = {}) {
    const bank = this.cfg.banks.find((b) => b.id === bankId);
    if (!bank) return { ok: false, error: 'unknown' };
    const cols = patch.cols !== undefined ? Math.round(cfgLib.clamp(patch.cols, 1, 12, bank.cols)) : bank.cols;
    const rows = patch.rows !== undefined ? Math.round(cfgLib.clamp(patch.rows, 1, 12, bank.rows)) : bank.rows;
    if (cols !== bank.cols || rows !== bank.rows) {
      const cells = new Array(cols * rows).fill(null);
      for (let i = 0; i < bank.cells.length; i++) {
        const id = bank.cells[i];
        if (!id) continue;
        const r = Math.floor(i / bank.cols);
        const c = i % bank.cols;
        if (r >= rows || c >= cols) return { ok: false, error: 'occupied' };
        cells[r * cols + c] = id;
      }
      bank.cols = cols;
      bank.rows = rows;
      bank.cells = cells;
    }
    if (typeof patch.name === 'string' && patch.name.trim()) bank.name = patch.name.trim().slice(0, 40);
    this._cfgChanged(false);
    return { ok: true };
  }

  addBank() {
    if (this.cfg.banks.length >= 20) return { ok: false, error: 'limit' };
    const taken = new Set(this.cfg.banks.map((b) => b.id));
    let n = this.cfg.banks.length + 1;
    while (taken.has(`bank-${n}`)) n++;
    this.cfg.banks.push(cfgLib.newBank(`bank-${n}`, `Bank ${n}`));
    this._cfgChanged(false);
    return { ok: true, id: `bank-${n}` };
  }

  deleteBank(bankId) {
    const idx = this.cfg.banks.findIndex((b) => b.id === bankId);
    if (idx < 0) return { ok: false, error: 'unknown' };
    if (this.cfg.banks.length <= 1) return { ok: false, error: 'last' };
    for (const id of this.cfg.banks[idx].cells) {
      if (!id) continue;
      this.stopNow(id);
      delete this.cfg.buttons[id];
    }
    const gone = this.cfg.banks[idx].id;
    this.cfg.banks.splice(idx, 1);
    this.cfg.settings.webBanks = this.cfg.settings.webBanks.filter((x) => x !== gone);
    if (this.rt.bank >= this.cfg.banks.length) this.rt.bank = this.cfg.banks.length - 1;
    this._cfgChanged();
    return { ok: true };
  }

  // ---------- Gruppen ----------
  addGroup(name) {
    const nm = String(name || '').trim().slice(0, 40);
    if (!nm) return { ok: false, error: 'empty' };
    const ex = cfgLib.findGroup(this.cfg, nm);
    if (ex) return { ok: true, name: ex.name, existed: true };
    this.cfg.groups.push({ name: nm, output: '', duck: '' });
    this._cfgChanged(false);
    return { ok: true, name: nm };
  }

  renameGroup(oldName, newName) {
    const g = cfgLib.findGroup(this.cfg, oldName);
    if (!g) return { ok: false, error: 'unknown' };
    const nm = String(newName || '').trim().slice(0, 40);
    if (!nm) return { ok: false, error: 'empty' };
    const other = cfgLib.findGroup(this.cfg, nm);
    if (other && other !== g) return { ok: false, error: 'taken' };
    const old = g.name;
    g.name = nm;
    for (const b of Object.values(this.cfg.buttons)) if (b.group === old) b.group = nm;
    this._cfgChanged();
    return { ok: true, name: nm };
  }

  deleteGroup(name) {
    const g = cfgLib.findGroup(this.cfg, name);
    if (!g) return { ok: false, error: 'unknown' };
    this.cfg.groups = this.cfg.groups.filter((x) => x !== g);
    for (const b of Object.values(this.cfg.buttons)) if (b.group === g.name) b.group = '';
    this._cfgChanged();
    return { ok: true };
  }

  updateGroup(name, patch = {}) {
    const g = cfgLib.findGroup(this.cfg, name);
    if (!g) return { ok: false, error: 'unknown' };
    if ('output' in patch) g.output = String(patch.output || '').slice(0, 200);
    if ('duck' in patch) g.duck = cfgLib.DUCK.includes(patch.duck) ? patch.duck : '';
    this._cfgChanged();
    return { ok: true };
  }

  updateSettings(patch = {}) {
    const allowed = ['tcpPort', 'webPort', 'webRemote', 'webEdit', 'panicFade', 'newButtonFadeOut', 'panicKey', 'defaultOutput', 'previewOutput', 'asioRate', 'webBanks', 'duckEnabled', 'duckDb', 'duckAttack', 'duckRelease', 'normalize', 'normalizeTarget', 'normalizeAsk', 'mediaDir', 'copyToMedia'];
    const before = this.cfg.settings;
    const merged = { ...before };
    for (const k of allowed) if (k in patch) merged[k] = patch[k];
    if (typeof merged.mediaDir === 'string' && merged.mediaDir && !nodePath.isAbsolute(merged.mediaDir)) merged.mediaDir = before.mediaDir;
    this.cfg.settings = cfgLib.cleanSettings(merged);
    this.cfg.settings.master = before.master;
    const restart = ['tcpPort', 'udpPort', 'oscPort', 'webPort', 'webRemote'].some((k) => before[k] !== this.cfg.settings[k]);
    const audioChanged = ['defaultOutput', 'previewOutput', 'asioRate'].some((k) => before[k] !== this.cfg.settings[k]);
    this._cfgChanged(audioChanged);
    this._busSend();
    if (before.defaultOutput !== this.cfg.settings.defaultOutput && !this.cfg.player.output && this.rt.pl.state !== 'stopped') this.plStop(1);
    return { ok: true, restart };
  }

  // Komplette Konfiguration ersetzen (Archiv laden). Stoppt alle Wiedergaben.
  replaceConfig(raw) {
    const before = this.cfg.settings;
    this.panic();
    const cfg = cfgLib.normalize(raw);
    // Das Fenster selbst (Master) bleibt wie geladen, Ports und Netzfreigabe aus dem Archiv
    this.cfg = cfg;
    this.rt.bank = 0;
    this.rt.loaded.clear();
    this.rt.peaks.clear();
    this.rt.analysis.clear();
    this.rt.loud.clear();
    this.measuring.clear();
    this.autoWanted.clear();
    this.measTotal = 0;
    this.measDone = 0;
    this.rt.pcm.clear();
    this._files.clear();
    this.rt.pl = newPl();
    const restart = ['tcpPort', 'udpPort', 'oscPort', 'webPort', 'webRemote'].some((k) => before[k] !== cfg.settings[k]);
    this._both({ t: 'master', v: cfg.settings.master / 100 });
    this._cfgChanged(true);
    this._busSend(true);
    return { ok: true, restart };
  }

  // Werksreset: alles auf Auslieferungszustand (leere Bank 1, Standardeinstellungen)
  resetAll() {
    return this.replaceConfig(cfgLib.defaultConfig());
  }

  // ---------- Auskunft ----------
  snapshot() {
    return {
      master: Engine.pct(this.cfg.settings.master),
      masterDb: volume.jsonDb(this.cfg.settings.master),
      bank: this.rt.bank,
      audioReady: this.rt.audioReady,
      playing: [...this.rt.playing.values()].map((p) => ({
        id: p.id,
        pos: p.pos,
        dur: p.dur,
        fading: p.fading,
        loop: p.loop,
        looping: !!p.looping,
      })),
      loaded: Object.fromEntries(this.rt.loaded),
      analysis: Object.fromEntries(this.rt.analysis),
      loudness: this.loudnessMap(),
      missingCount: this._missingInfo().count,
      missingTracks: this._missingInfo().tracks,
      measuring: { done: this.measDone, total: this.measTotal, ids: [...this.measuring] },
      devices: this.rt.devices ? this.rt.devices.map((d) => d.label) : null,
      asioDevices: this.rt.asio ? this.rt.asio.map((d) => ({ ...d })) : [],
      asioReady: this.rt.asioReady,
      asioErrors: Object.fromEntries(this.rt.asioErrors),
      devicesLabeled: !!this.rt.devicesLabeled,
      missingOutputs: this.missingOutputs(),
      audition: this.rt.audition,
      player: this.playerSnapshot(),
      outputs: this.outputsInUse(),
      meterOutputs: this.meterOutputs(),
    };
  }

  loudnessMap() {
    const out = {};
    for (const b of Object.values(this.cfg.buttons)) {
      const m = this.rt.loud.get(b.id);
      if (!m || m.lufs == null) continue;
      const pr = this.proposal(b);
      out[b.id] = { lufs: round1(m.lufs), peak: m.peak == null ? null : round1(m.peak), short: m.short, auto: b.loud ? b.loud.auto : null, propose: pr ? pr.db : null, limited: pr ? pr.limited : false };
    }
    return out;
  }

  buttonsList() {
    const out = [];
    this.cfg.banks.forEach((bank, bi) => {
      bank.cells.forEach((id, i) => {
        if (!id) return;
        const b = this.cfg.buttons[id];
        const info = this.rt.loaded.get(id);
        out.push({
          id,
          name: b.name,
          color: b.color,
          bank: bi + 1,
          bankName: bank.name,
          row: Math.floor(i / bank.cols) + 1,
          col: (i % bank.cols) + 1,
          addr: `${bi + 1}/${Math.floor(i / bank.cols) + 1}/${(i % bank.cols) + 1}`,
          group: b.group,
          output: b.output,
          duck: b.duck,
          lufs: this.rt.loud.has(id) && this.rt.loud.get(id).lufs != null ? round1(this.rt.loud.get(id).lufs) : null,
          loop: b.loop,
          loopRegion: b.loopRegion,
          stopOthers: b.stopOthers,
          retrigger: b.retrigger,
          dur: info && info.ok ? info.dur : null,
          ok: !(info && info.ok === false),
        });
      });
    });
    return out;
  }
}

Object.assign(Engine.prototype, PLAYLIST_METHODS);

module.exports = { Engine, nameFromFile };
