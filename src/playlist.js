'use strict';
// Listen-Player (Hintergrundmusik) und Ducking als Erweiterung der Engine.
// Jeder Titel laeuft als "Stimme" mit der ID "pl:<n>" ueber dieselbe Wiedergabe wie die Tasten
// (Windows-Host oder ASIO-Kern). Alle Musik-Stimmen haengen an einem Bus ("music"); ueber den Bus
// wirken Lautstaerke des Listen-Players und Ducking (message { t: 'bus', gain, ramp }).

const cfgLib = require('./config');
const volume = require('../app/volume');

function newPl() {
  return {
    state: 'stopped', // stopped | playing | paused
    order: [], // Reihenfolge der Titelnummern (bei Zufall gemischt)
    pos: -1, // Position in order
    cur: null, // laufender Titel
    nxt: null, // vorgeladener naechster Titel
    old: [], // ausblendende Titel (bleiben bis zum Ende in der Synchronisation)
    n: 0,
    pausePos: 0,
    pauseIndex: -1,
    pend: -1, // Einzelmodus: naechster Titel nach dem Ende (-1 = keiner)
    duckActive: false,
    lastBus: null,
  };
}

const PLAYLIST_METHODS = {
  // ---------- Hilfen ----------
  _plList() {
    return this.cfg.playlists.find((p) => p.id === this.cfg.player.list) || null;
  },
  _plOutput() {
    return this.cfg.player.output || this.cfg.settings.defaultOutput || '';
  },
  _plSend(entry, msg) {
    const out = entry ? entry.output : this._plOutput();
    (this.asioListed(out) ? this.asio : this.audio).send(msg);
  },
  _plSingle() {
    return this.cfg.player.mode === 'single';
  },
  // Einblendzeit eines vorgeladenen Titels: im Einzelmodus hart, sonst Ueberblendzeit
  _plFadeIn() {
    return this._plSingle() ? 0 : this.cfg.player.crossfade;
  },
  _plEntry(index, { fadeIn = 0, from = 0, replaces = null } = {}) {
    const list = this._plList();
    const t = list && list.tracks[index];
    if (!t) return null;
    const pl = this.rt.pl;
    return {
      vid: `pl:${++pl.n}`, index, file: t.file, name: t.name, fadeIn, from, replaces,
      output: this._plOutput(), ready: false, want: false, sent: false, ended: false, fading: false,
      seq: 0, pos: 0, dur: 0, full: 0, err: '',
    };
  },
  _plEntries() {
    const pl = this.rt.pl;
    const out = [];
    for (const e of [pl.cur, pl.nxt, ...pl.old]) {
      if (!e) continue;
      out.push({
        id: e.vid, file: e.file, gainDb: 0, fadeIn: e.fadeIn, loop: false,
        inPoint: e.from, outPoint: 0, loopRegion: false, loopStart: 0, loopEnd: 0,
        output: e.output, bus: 'music',
      });
    }
    return out;
  },
  _plFind(vid) {
    const pl = this.rt.pl;
    if (pl.cur && pl.cur.vid === vid) return pl.cur;
    if (pl.nxt && pl.nxt.vid === vid) return pl.nxt;
    return pl.old.find((e) => e.vid === vid) || null;
  },
  _plBuildOrder(startIndex) {
    const pl = this.rt.pl;
    const list = this._plList();
    const n = list ? list.tracks.length : 0;
    let order = Array.from({ length: n }, (_, i) => i);
    if (this.cfg.player.shuffle) {
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      const k = order.indexOf(startIndex);
      if (k > 0) [order[0], order[k]] = [order[k], order[0]];
    }
    pl.order = order;
    pl.pos = order.indexOf(startIndex);
  },
  _plNextIndex() {
    const pl = this.rt.pl;
    if (!pl.cur || !pl.order.length) return -1;
    // ausgewaehlter Titel (PLAYLIST PICK) kommt als Naechstes
    const lst = this._plList();
    if (pl.pend >= 0 && lst && pl.pend < lst.tracks.length) return pl.pend;
    const rep = this.cfg.player.repeat;
    if (rep === 'one') return pl.cur.index;
    if (pl.pos + 1 < pl.order.length) return pl.order[pl.pos + 1];
    return rep === 'all' ? pl.order[0] : -1;
  },
  // naechsten Titel vorladen
  _plPrepareNext() {
    const pl = this.rt.pl;
    if (pl.state !== 'playing' || !pl.cur) {
      // Einzelmodus nach dem Ende eines Titels: der vorgeladene naechste Titel bleibt bereit
      if (!(this._plSingle() && pl.pend >= 0 && pl.nxt)) pl.nxt = null;
      return;
    }
    const idx = this._plNextIndex();
    if (idx < 0) pl.nxt = null;
    else if (!pl.nxt || pl.nxt.index !== idx || pl.nxt.fadeIn !== this._plFadeIn() || pl.nxt.output !== this._plOutput()) {
      pl.nxt = this._plEntry(idx, { fadeIn: this._plFadeIn() });
    }
  },
  // abgeloesten Titel in der Synchronisation halten, bis der neue bereit ist
  _plHold(entry) {
    const pl = this.rt.pl;
    if (entry && !pl.old.includes(entry)) pl.old.push(entry);
  },
  _plRetireHeld(sec, sendStop) {
    for (const e of [...this.rt.pl.old]) if (!e.fading) this._plRetire(e, sec, sendStop);
  },
  _plRun(entry) {
    entry.want = true;
    if (entry.ready) this._plSendPlay(entry);
  },
  _plSendPlay(entry) {
    if (entry.sent) return;
    entry.sent = true;
    entry.seq = ++this._seq;
    // der abgeloeste Titel wird erst jetzt ausgeblendet (neuer Titel ist geladen)
    if (entry.replaces && !entry.replaces.ended && !entry.replaces.fading) {
      this._plRetire(entry.replaces, Math.max(0.05, this.cfg.player.crossfade), true);
    }
    entry.replaces = null;
    this._plSend(entry, { t: 'play', id: entry.vid, seq: entry.seq });
  },
  // Titel ausblenden lassen und bis zum Ende in der Synchronisation halten
  _plRetire(entry, sec, sendStop) {
    const pl = this.rt.pl;
    entry.fading = true;
    if (sendStop && entry.sent && !entry.ended) this._plSend(entry, { t: 'stop', id: entry.vid, fade: sec });
    if (!pl.old.includes(entry)) pl.old.push(entry);
    if (pl.cur === entry) pl.cur = null;
    if (pl.nxt === entry) pl.nxt = null;
    const t = setTimeout(() => {
      const i = pl.old.indexOf(entry);
      if (i >= 0) {
        pl.old.splice(i, 1);
        this.syncAudio();
      }
    }, (sec + 1.5) * 1000);
    if (t.unref) t.unref();
  },
  _plEvent(line) {
    this._event(`PLAYLIST ${line}`);
  },

  // ---------- Steuerung ----------
  plPlay(index) {
    const list = this._plList();
    if (!list || !list.tracks.length) return 'INVALID';
    const pl = this.rt.pl;
    if (index == null && pl.state === 'paused') return this._plResume();
    // Einzelmodus: Play waehrend ein Titel laeuft beendet ihn und spielt den naechsten an
    if (index == null && pl.state === 'playing') return this._plSingle() ? this._plStep(1) : 'OK';
    if (index == null && pl.pend >= 0 && pl.pend < list.tracks.length) index = pl.pend;
    let start = index == null ? 0 : Number(index);
    if (!(start >= 0 && start < list.tracks.length)) return 'INVALID';
    if (index == null && this.cfg.player.shuffle) start = Math.floor(Math.random() * list.tracks.length);
    const old = pl.cur;
    pl.state = 'playing';
    this._plBuildOrder(start);
    // Einzelmodus: der vorgeladene Titel (ohne Einblendung) wird direkt uebernommen
    const pre = !old && this._plSingle() && pl.pend === start && pl.nxt && pl.nxt.index === start && pl.nxt.ready && pl.nxt.output === this._plOutput() ? pl.nxt : null;
    pl.pend = -1;
    pl.nxt = null;
    pl.cur = pre || this._plEntry(start, { fadeIn: old ? this._plFadeIn() : 0, replaces: old });
    this._plHold(old);
    this._plPrepareNext();
    this.syncAudio();
    this._plRun(pl.cur);
    this._plEvent('PLAYING');
    this._plEvent(`TRACK ${start + 1}`);
    return 'OK';
  },
  _plResume() {
    const pl = this.rt.pl;
    const list = this._plList();
    if (!list || pl.pauseIndex < 0 || pl.pauseIndex >= list.tracks.length) {
      pl.state = 'stopped';
      return this.plPlay(0);
    }
    pl.state = 'playing';
    pl.cur = this._plEntry(pl.pauseIndex, { fadeIn: 0.4, from: pl.pausePos });
    this._plBuildOrder(pl.pauseIndex);
    this._plPrepareNext();
    this.syncAudio();
    this._plRun(pl.cur);
    this._plEvent('PLAYING');
    return 'OK';
  },
  plPause() {
    const pl = this.rt.pl;
    if (pl.state !== 'playing' || !pl.cur) return 'INVALID';
    const c = pl.cur;
    pl.pausePos = c.from + (c.pos || 0);
    pl.pauseIndex = c.index;
    pl.pauseDur = c.full || c.from + (c.dur || 0);
    pl.state = 'paused';
    pl.nxt = null;
    this._plRetire(c, 0.4, true);
    this.syncAudio();
    this._plEvent('PAUSED');
    return 'OK';
  },
  plToggle() {
    const s = this.rt.pl.state;
    if (s === 'playing' && this._plSingle()) return this.plPlay(); // Einzelmodus: Play = naechster Titel
    return s === 'playing' ? this.plPause() : this.plPlay();
  },
  plStop(sec = 1) {
    const pl = this.rt.pl;
    if (pl.state === 'stopped' && !pl.cur) {
      // Einzelmodus: Stopp loescht den vorgemerkten naechsten Titel
      if (pl.pend >= 0) {
        pl.pend = -1;
        pl.nxt = null;
        this.syncAudio();
      }
      return 'OK';
    }
    // der zuletzt gespielte Titel bleibt in der Liste markiert (ausgewaehlt) und startet mit Play erneut
    const last = pl.cur ? pl.cur.index : pl.state === 'paused' ? pl.pauseIndex : -1;
    if (pl.cur) this._plRetire(pl.cur, sec, true);
    this._plRetireHeld(sec, true);
    pl.nxt = null;
    pl.pend = last;
    pl.state = 'stopped';
    pl.pauseIndex = -1;
    this.syncAudio();
    this._plEvent('STOPPED');
    return 'OK';
  },
  // Panik oder alles stoppen: die Stimmen blenden schon aus, nur den Zustand zuruecksetzen
  _plHardStop(sec) {
    const pl = this.rt.pl;
    if (pl.state === 'stopped' && !pl.cur && !pl.nxt) return;
    if (pl.cur) this._plRetire(pl.cur, sec || 0, false);
    this._plRetireHeld(sec || 0, false);
    pl.nxt = null;
    pl.pend = -1;
    pl.state = 'stopped';
    pl.pauseIndex = -1;
    this._plEvent('STOPPED');
  },
  plNext() {
    return this._plStep(1);
  },
  plPrev() {
    return this._plStep(-1);
  },
  _plStep(dir) {
    const pl = this.rt.pl;
    const list = this._plList();
    if (!list || !list.tracks.length) return 'INVALID';
    if (pl.state !== 'playing' || !pl.cur) return this.plPlay();
    let idx;
    if (dir > 0) {
      idx = this._plNextIndex();
      if (idx < 0) return this.plStop();
    } else {
      // innerhalb der ersten 3 Sekunden: vorheriger Titel, sonst Anfang des Titels
      const posNow = pl.cur.from + (pl.cur.pos || 0);
      if (posNow > 3 || pl.pos <= 0) idx = pl.cur.index;
      else idx = pl.order[pl.pos - 1];
    }
    return this._plJump(idx);
  },
  // Wiedergabeposition setzen (Sekunden im Titel): laufend = springen, pausiert = Fortsetzpunkt merken
  plSeek(sec) {
    const pl = this.rt.pl;
    if (!Number.isFinite(sec) || sec < 0) return 'INVALID';
    if (pl.state === 'paused') {
      const d = pl.pauseDur || 0;
      pl.pausePos = d > 0 ? Math.min(sec, Math.max(0, d - 0.3)) : sec;
      this._changed();
      return 'OK';
    }
    if (pl.state !== 'playing' || !pl.cur) return 'INVALID';
    const old = pl.cur;
    const d = old.full || old.from + (old.dur || 0);
    const to = d > 0 ? Math.min(sec, Math.max(0, d - 0.3)) : sec;
    pl.nxt = null;
    pl.cur = this._plEntry(old.index, { fadeIn: 0.05, from: to, replaces: old });
    pl.cur.full = d;
    this._plHold(old);
    this._plPrepareNext();
    this.syncAudio();
    this._plRun(pl.cur);
    return 'OK';
  },
  // Titel nur auswaehlen (nicht abspielen): steht ruhend als Startpunkt bereit, laeuft gerade etwas, kommt er als Naechstes
  plPick(index) {
    const list = this._plList();
    if (!list || !(index >= 0 && index < list.tracks.length)) return 'INVALID';
    const pl = this.rt.pl;
    pl.pend = index;
    if (pl.state === 'playing' && pl.cur) {
      this._plPrepareNext();
      this.syncAudio();
    } else {
      pl.nxt = null;
      this._changed();
    }
    return 'OK';
  },
  plTrack(index) {
    const list = this._plList();
    if (!list || !(index >= 0 && index < list.tracks.length)) return 'INVALID';
    if (this.rt.pl.state !== 'playing') return this.plPlay(index);
    return this._plJump(index);
  },
  _plJump(idx) {
    const pl = this.rt.pl;
    pl.pend = -1;
    const old = pl.cur;
    if (pl.nxt && pl.nxt.index === idx && pl.nxt.ready && old) {
      // vorgeladener Titel: sofort uebernehmen
      pl.cur = pl.nxt;
      pl.nxt = null;
      pl.cur.replaces = old;
    } else {
      pl.nxt = null;
      pl.cur = this._plEntry(idx, { fadeIn: this._plFadeIn(), replaces: old });
    }
    this._plHold(old);
    pl.pos = pl.order.indexOf(idx);
    if (pl.pos < 0) this._plBuildOrder(idx);
    this._plPrepareNext();
    this.syncAudio();
    this._plRun(pl.cur);
    this._plEvent(`TRACK ${idx + 1}`);
    return 'OK';
  },
  // Ende des laufenden Titels (oder Ueberblendpunkt): naechsten Titel starten
  // Einzelmodus: Titel ist zu Ende, Player haelt an, der naechste Titel ist vorgemerkt
  _plFinishSingle() {
    const pl = this.rt.pl;
    const old = pl.cur;
    const idx = this._plNextIndex();
    if (old) this._plRetire(old, 0.05, !old.ended);
    pl.cur = null;
    pl.state = 'stopped';
    pl.pauseIndex = -1;
    pl.pend = idx;
    if (idx < 0) pl.nxt = null;
    this.syncAudio();
    this._plEvent('STOPPED');
    if (idx >= 0) this._plEvent(`NEXT ${idx + 1}`);
  },
  _plAdvance() {
    const pl = this.rt.pl;
    if (this._plSingle()) return this._plFinishSingle();
    const old = pl.cur;
    const nx = pl.nxt;
    if (!nx) {
      // Ende der Liste
      if (old) this._plRetire(old, 0.05, !old.ended);
      pl.cur = null;
      pl.state = 'stopped';
      pl.pauseIndex = -1;
      this.syncAudio();
      this._plEvent('STOPPED');
      return;
    }
    pl.cur = nx;
    pl.nxt = null;
    pl.pend = -1;
    nx.replaces = old;
    this._plHold(old);
    pl.pos = pl.order.indexOf(nx.index);
    if (pl.pos < 0) this._plBuildOrder(nx.index);
    else if (this.cfg.player.repeat === 'all' && pl.pos === 0 && this.cfg.player.shuffle) this._plBuildOrder(nx.index);
    this._plPrepareNext();
    this.syncAudio();
    this._plRun(nx);
    this._plEvent(`TRACK ${nx.index + 1}`);
  },
  _plRefresh() {
    const pl = this.rt.pl;
    const list = this._plList();
    if (pl.state !== 'playing' || !pl.cur) {
      // Liste geaendert: vorgemerkter Titel waere evtl. falsch
      if (pl.state === 'stopped') { pl.pend = -1; pl.nxt = null; }
      return;
    }
    if (!list || !list.tracks.length) {
      this.plStop();
      return;
    }
    let i = list.tracks[pl.cur.index] && list.tracks[pl.cur.index].file === pl.cur.file ? pl.cur.index : list.tracks.findIndex((t) => t.file === pl.cur.file);
    if (i < 0) i = Math.min(pl.cur.index, list.tracks.length - 1);
    pl.cur.index = i;
    this._plBuildOrder(i);
    pl.nxt = null;
    this._plPrepareNext();
    this.syncAudio();
  },

  // ---------- Meldungen des Audio-Hosts / ASIO-Kerns ----------
  // true = Meldung gehoert dem Listen-Player
  _plAudio(e) {
    const e0 = this._plFind(e.id);
    const pl = this.rt.pl;
    switch (e.t) {
      case 'loaded':
        if (!e0) return true;
        if (e.ok) {
          e0.ready = true;
          e0.full = Number(e.dur) || 0;
          if (e0.want) this._plSendPlay(e0);
        } else {
          e0.err = e.err || 'decode';
          this._plEvent(`ERROR ${e0.index + 1} ${e0.err}`);
          if (e0 === pl.cur && pl.state === 'playing') {
            // nicht ladbarer Titel: ueberspringen
            pl.nxt = pl.nxt && pl.nxt !== e0 ? pl.nxt : null;
            if (!pl.nxt) this._plPrepareNext();
            this._plAdvance();
          } else if (e0 === pl.nxt) {
            pl.nxt = null;
          }
        }
        this._changed();
        return true;
      case 'started':
        if (e0) {
          e0.dur = Number(e.dur) || e0.dur;
          this._changed();
        }
        return true;
      case 'ended':
        if (!e0) return true;
        e0.ended = true;
        if (e0 === pl.cur && pl.state === 'playing' && !e0.fading) {
          this._plAdvance();
        } else {
          const i = pl.old.indexOf(e0);
          if (i >= 0) {
            pl.old.splice(i, 1);
            this.syncAudio();
          }
        }
        this._changed();
        return true;
      case 'error':
        if (!e0) return true;
        this._plEvent(`ERROR ${e0.index + 1} ${e.err || 'audio'}`);
        if (e0 === pl.cur && pl.state === 'playing') this._plAdvance();
        this._changed();
        return true;
      default:
        return false;
    }
  },
  _plTick(v) {
    const e = this._plFind(v.id);
    if (!e) return;
    e.pos = v.pos;
    e.dur = v.dur;
    const pl = this.rt.pl;
    if (e === pl.cur && pl.state === 'playing' && !e.fading) {
      const cf = this.cfg.player.crossfade;
      const nx = pl.nxt;
      if (cf > 0 && !this._plSingle() && nx && nx.ready && !nx.sent && e.dur > 0 && e.dur - e.pos <= cf + 0.05) this._plAdvance();
    }
  },

  // ---------- Einstellungen des Listen-Players ----------
  setPlayer(patch = {}) {
    const pl = this.rt.pl;
    const p = this.cfg.player;
    const before = { ...p };
    if ('volume' in patch) p.volume = Math.round(cfgLib.clamp(patch.volume, 0, 100, p.volume) * 10000) / 10000;
    if ('repeat' in patch && cfgLib.REPEAT.includes(patch.repeat)) p.repeat = patch.repeat;
    if ('shuffle' in patch) p.shuffle = patch.shuffle === true;
    if ('mode' in patch && cfgLib.MODES.includes(patch.mode)) p.mode = patch.mode;
    if ('crossfade' in patch) p.crossfade = Math.round(cfgLib.clamp(patch.crossfade, 0, 12, p.crossfade) * 100) / 100;
    if ('output' in patch) p.output = String(patch.output || '').slice(0, 200);
    if ('list' in patch) {
      if (!patch.list) p.list = '';
      else if (this.cfg.playlists.some((x) => x.id === patch.list)) p.list = patch.list;
      else return { ok: false, error: 'unknown' };
    }
    if (p.list !== before.list || p.output !== before.output) {
      if (pl.state !== 'stopped' || pl.cur) this.plStop(1);
      pl.pauseIndex = -1;
      pl.pend = -1;
    } else if (p.mode !== before.mode) {
      pl.pend = -1;
      if (pl.state === 'stopped') pl.nxt = null;
      else this._plRefresh();
      this.syncAudio();
    } else if (p.shuffle !== before.shuffle || p.repeat !== before.repeat || p.crossfade !== before.crossfade) {
      this._plRefresh();
    }
    this._busSend();
    this._cfgChanged(false);
    if (p.output !== before.output) this.syncAudio();
    if (p.repeat !== before.repeat) this._plEvent(`REPEAT ${p.repeat.toUpperCase()}`);
    if (p.shuffle !== before.shuffle) this._plEvent(`SHUFFLE ${p.shuffle ? 'ON' : 'OFF'}`);
    if (p.mode !== before.mode) this._plEvent(`MODE ${p.mode === 'single' ? 'SINGLE' : 'CONTINUOUS'}`);
    return { ok: true };
  },
  setPlayerVolume(v) {
    // Wie der Master: nur Pegel und Status senden (kein Neuaufbau der Oberflaeche), damit der Regler beim Ziehen live wirkt
    const p = this.cfg.player;
    p.volume = Math.round(cfgLib.clamp(v, 0, 100, p.volume) * 10000) / 10000;
    this._busSend(false, 0.05);
    this._scheduleSave();
    this._changed();
    this._plEvent(`VOLUME ${this.constructor.pct(this.cfg.player.volume)}`);
    return 'OK';
  },
  plSelect(ref) {
    const r = String(ref).trim();
    let pl = /^\d+$/.test(r) ? this.cfg.playlists[Number(r) - 1] : this.cfg.playlists.find((p) => p.name.toLowerCase() === r.toLowerCase() || p.id === r.toLowerCase());
    if (!pl) return 'INVALID';
    return this.setPlayer({ list: pl.id }).ok ? 'OK' : 'INVALID';
  },

  // ---------- Playlists bearbeiten ----------
  addPlaylist(name) {
    if (this.cfg.playlists.length >= 30) return { ok: false, error: 'limit' };
    const nm = String(name || '').trim().slice(0, 40) || `Liste ${this.cfg.playlists.length + 1}`;
    const id = cfgLib.uniqueId(cfgLib.slugify(nm), new Set(this.cfg.playlists.map((p) => p.id)));
    this.cfg.playlists.push({ id, name: nm, tracks: [] });
    if (!this.cfg.player.list) this.cfg.player.list = id;
    this._cfgChanged(false);
    return { ok: true, id };
  },
  renamePlaylist(id, name) {
    const p = this.cfg.playlists.find((x) => x.id === id);
    const nm = String(name || '').trim().slice(0, 40);
    if (!p) return { ok: false, error: 'unknown' };
    if (!nm) return { ok: false, error: 'empty' };
    p.name = nm;
    this._cfgChanged(false);
    return { ok: true };
  },
  deletePlaylist(id) {
    const i = this.cfg.playlists.findIndex((x) => x.id === id);
    if (i < 0) return { ok: false, error: 'unknown' };
    if (this.cfg.player.list === id) this.plStop(1);
    this.cfg.playlists.splice(i, 1);
    if (this.cfg.player.list === id) this.cfg.player.list = this.cfg.playlists.length ? this.cfg.playlists[0].id : '';
    this._cfgChanged(false);
    return { ok: true };
  },
  addTracks(id, files = [], index) {
    const p = this.cfg.playlists.find((x) => x.id === (id || this.cfg.player.list));
    if (!p) return { ok: false, error: 'unknown' };
    const add = [];
    for (const f of files) if (typeof f === 'string' && f) add.push({ file: f, name: cfgLib.trackName(f) });
    if (!add.length) return { ok: false, error: 'none' };
    const at = index == null ? p.tracks.length : Math.max(0, Math.min(Number(index) || 0, p.tracks.length));
    p.tracks.splice(at, 0, ...add);
    if (p.tracks.length > 2000) p.tracks.length = 2000;
    if (p.id === this.cfg.player.list) this._plRefresh();
    this._cfgChanged(false);
    return { ok: true, added: add.length };
  },
  removeTrack(id, index) {
    const p = this.cfg.playlists.find((x) => x.id === id);
    if (!p || !(index >= 0 && index < p.tracks.length)) return { ok: false, error: 'unknown' };
    p.tracks.splice(index, 1);
    if (p.id === this.cfg.player.list) this._plRefresh();
    this._cfgChanged(false);
    return { ok: true };
  },
  moveTrack(id, from, to) {
    const p = this.cfg.playlists.find((x) => x.id === id);
    if (!p || !(from >= 0 && from < p.tracks.length) || !(to >= 0 && to < p.tracks.length)) return { ok: false, error: 'position' };
    const [t] = p.tracks.splice(from, 1);
    p.tracks.splice(to, 0, t);
    if (p.id === this.cfg.player.list) this._plRefresh();
    this._cfgChanged(false);
    return { ok: true };
  },

  // ---------- Ducking und Bus ----------
  _duckOn(b) {
    if (b.duck === 'on') return true;
    if (b.duck === 'off') return false;
    const g = cfgLib.findGroup(this.cfg, b.group);
    if (g && g.duck === 'on') return true;
    if (g && g.duck === 'off') return false;
    return this.cfg.settings.duckEnabled;
  },
  _duckActive() {
    for (const id of this.rt.playing.keys()) {
      const b = this.cfg.buttons[id];
      if (b && this._duckOn(b)) return true;
    }
    return false;
  },
  _duckCheck() {
    const pl = this.rt.pl;
    const a = this._duckActive();
    if (a !== pl.duckActive) {
      pl.duckActive = a;
      this._busSend();
    }
  },
  _busSend(force = false, rampSec = null) {
    const pl = this.rt.pl;
    const st = this.cfg.settings;
    const active = pl.duckActive;
    const gain = Math.round((this.cfg.player.volume / 100) * (active ? Math.pow(10, st.duckDb / 20) : 1) * 10000) / 10000;
    if (!force && pl.lastBus === gain) return;
    pl.lastBus = gain;
    const ramp = rampSec != null ? rampSec : force ? 0.05 : active ? st.duckAttack : st.duckRelease;
    this._both({ t: 'bus', gain, ramp });
  },

  // ---------- Auskunft ----------
  playerSnapshot() {
    const pl = this.rt.pl;
    const p = this.cfg.player;
    const list = this._plList();
    const c = pl.cur;
    const idx = c ? c.index : pl.state === 'paused' ? pl.pauseIndex : -1;
    const t = list && idx >= 0 ? list.tracks[idx] : null;
    return {
      state: pl.state,
      list: p.list,
      listName: list ? list.name : '',
      index: idx >= 0 ? idx + 1 : 0,
      name: t ? t.name : '',
      pos: c ? c.from + (c.pos || 0) : pl.state === 'paused' ? pl.pausePos : 0,
      dur: c ? c.full || c.from + (c.dur || 0) : pl.state === 'paused' ? pl.pauseDur || 0 : 0,
      volume: this.constructor.pct(p.volume),
      volumeDb: volume.jsonDb(p.volume),
      repeat: p.repeat,
      shuffle: p.shuffle,
      mode: p.mode,
      next: pl.pend >= 0 ? pl.pend + 1 : 0,
      // Titel, die gerade ausblenden (Ueberblendung), 1-basiert
      outgoing: [...new Set(pl.old.filter((e) => e.sent && !e.ended && (!c || e.index !== c.index)).map((e) => e.index + 1))],
      crossfade: p.crossfade,
      output: p.output,
      ducked: !!pl.duckActive && pl.state === 'playing',
    };
  },
  // Ausgaenge, ueber die gerade Ton laeuft (Tasten und Musik)
  outputsInUse() {
    const def = this.cfg.settings.defaultOutput || '';
    const map = new Map();
    const add = (label, music) => {
      const key = label || '';
      const e = map.get(key) || { label: key, buttons: 0, music: false, isDefault: key === def };
      if (music) e.music = true;
      else e.buttons++;
      map.set(key, e);
    };
    for (const id of this.rt.playing.keys()) {
      const b = this.cfg.buttons[id];
      if (b) add(this.outputOf(b), false);
    }
    if (this.rt.pl.state === 'playing') add(this._plOutput(), true);
    return [...map.values()];
  },
};

module.exports = { PLAYLIST_METHODS, newPl };
