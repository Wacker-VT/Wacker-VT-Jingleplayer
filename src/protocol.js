'use strict';
// Textbefehle fuer TCP und Web (/api/cmd). Ein Befehl pro Zeile.
//
//   PLAY <id|bank/zeile/spalte>   Taste abspielen (ID oder "2/1/3" = Bank 2, Zeile 1, Spalte 3)
//   STOP <id> [sek]               Taste ausblenden (Standard: Fade-out der Taste)
//   TOGGLE <id>                   Starten oder ausblenden
//   FADEOUT <id> [sek]            wie STOP
//   PANIC                         alles sofort stoppen (Tasten und Playlist)
//   EXIT <id>                     aus dem Loop-Bereich der Taste herauslaufen
//   STOPALL [sek]                 alle Jingle-Tasten ausblenden (Standard: Ausblendzeit aus den Einstellungen)
//   MASTER [-12dB|-inf|DB]        Gesamtlautstaerke in dB setzen oder abfragen (0 bis -60, -inf = stumm)
//   MASTER STEP <+/-dB>           um so viel dB lauter oder leiser
//   MASTER [0-100]                dasselbe als Pegel in Prozent (100 = 0 dB)
//   BANK <nr|name|NEXT|PREV>      Bank umschalten
//   BUTTONS                       Tastenliste als JSON (fuer Companion)
//   STATE                         Zustand als JSON
//   UPDATES ON|OFF                Ereigniszeilen "EVENT ..." (nur TCP)
//   PLAYLIST PLAY [nr]            Playlist starten (Titel nr, sonst Anfang bzw. Fortsetzen)
//   PLAYLIST PAUSE|TOGGLE|STOP    Pause, Start/Pause umschalten, Stopp
//   PLAYLIST NEXT|PREV            naechster bzw. vorheriger Titel
//   PLAYLIST TRACK <nr>           Titel nr spielen (ab 1)
//   PLAYLIST SELECT <nr|name>     Playlist waehlen
//   PLAYLIST VOLUME ...           Lautstaerke der Playlist, Angaben wie bei MASTER
//   PLAYLIST REPEAT OFF|ALL|ONE   Wiederholen
//   PLAYLIST SHUFFLE ON|OFF|TOGGLE  Zufallswiedergabe
//   PLAYLIST MODE SINGLE|CONTINUOUS|TOGGLE  Einzelmodus (Titel fuer Titel) oder alle nacheinander
//   PLAYLISTS                     Playlists und Zustand als JSON
//   VERSION                       Programmversion
//
// Antworten: OK, ERROR (nicht lesbar), INVALID (unbekannte Taste oder falscher Zustand).

const volume = require('../app/volume');

const PROTOCOL = 1;

function tokenize(line) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  let m;
  while ((m = re.exec(String(line)))) {
    out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]);
  }
  return out;
}

// JSON nur mit ASCII-Zeichen (Umlaute als \uXXXX), damit die Zeile ueberall gleich ankommt
function asciiJson(v) {
  return JSON.stringify(v).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function num(s) {
  if (!/^\d+([.,]\d+)?$/.test(String(s))) return NaN;
  return Number(String(s).replace(',', '.'));
}

// dB-Angaben: "-12dB", "-inf", "STEP -3dB" (oder "STEP -3"), "DB" allein fragt ab. Ohne dB gilt der Wert wie bisher in Prozent.
function dbArgs(a) {
  const w = a[0].toUpperCase();
  if (w === 'DB' && a.length === 1) return { ask: true };
  const step = w === 'STEP', rest = step ? a.slice(1) : a;
  let db = rest.length ? volume.parse(rest) : NaN;
  if (Number.isNaN(db) && step && rest.length === 1) db = volume.parse([rest[0] + 'dB']);
  return Number.isNaN(db) ? null : { db, step };
}

function exec(engine, line, ctx = {}) {
  const tok = tokenize(line);
  if (!tok.length) return 'ERROR';
  const cmd = tok[0].toUpperCase();
  const a = tok.slice(1);
  switch (cmd) {
    case 'PLAY':
      return a.length === 1 ? engine.play(a[0]) : 'ERROR';
    case 'EXIT':
      return a.length === 1 ? engine.exitLoop(a[0]) : 'ERROR';
    case 'TOGGLE':
      return a.length === 1 ? engine.toggle(a[0]) : 'ERROR';
    case 'STOP':
    case 'FADEOUT': {
      if (a.length < 1 || a.length > 2) return 'ERROR';
      let sec;
      if (a.length === 2) {
        sec = num(a[1]);
        if (Number.isNaN(sec)) return 'ERROR';
      }
      return engine.stop(a[0], sec);
    }
    case 'PANIC':
      return a.length === 0 ? engine.panic() : 'ERROR';
    case 'STOPALL': {
      if (a.length > 1) return 'ERROR';
      if (a.length === 0) return engine.stopAll();
      const sec = num(a[0]);
      return Number.isNaN(sec) ? 'ERROR' : engine.stopAll(sec);
    }
    case 'MASTER': {
      if (a.length === 0) return `MASTER ${engine.constructor.pct(engine.cfg.settings.master)}`;
      const d = dbArgs(a);
      if (d) return d.ask ? `MASTER ${volume.wire(volume.pctToDb(engine.cfg.settings.master))}` : engine.setMasterDb(d.db, d.step);
      if (a.length !== 1) return 'ERROR';
      const v = num(a[0]);
      return Number.isNaN(v) ? 'ERROR' : engine.setMaster(v);
    }
    case 'BANK':
      return a.length >= 1 ? engine.setBank(a.join(' ')) : 'ERROR';
    case 'BUTTONS':
      return `BUTTONS ${asciiJson(engine.buttonsList())}`;
    case 'STATE':
      return `STATE ${asciiJson({ ...engine.snapshot(), banks: engine.cfg.banks.map((b) => ({ id: b.id, name: b.name })) })}`;
    case 'UPDATES': {
      if (a.length !== 1 || !/^(on|off)$/i.test(a[0])) return 'ERROR';
      if (!ctx.setUpdates) return 'INVALID';
      ctx.setUpdates(/^on$/i.test(a[0]));
      return 'OK';
    }
    case 'PLAYLISTS':
      return `PLAYLISTS ${asciiJson({ player: engine.playerSnapshot(), lists: engine.cfg.playlists.map((l, i) => ({ nr: i + 1, id: l.id, name: l.name, tracks: l.tracks.map((t) => t.name) })) })}`;
    case 'PLAYLIST': {
      if (!a.length) return 'ERROR';
      const sub = a[0].toUpperCase();
      const arg = a.slice(1);
      switch (sub) {
        case 'PLAY': {
          if (arg.length === 0) return engine.plPlay();
          const n = num(arg[0]);
          return arg.length === 1 && n >= 1 ? engine.plPlay(n - 1) : 'ERROR';
        }
        case 'PAUSE':
          return arg.length === 0 ? engine.plPause() : 'ERROR';
        case 'TOGGLE':
          return arg.length === 0 ? engine.plToggle() : 'ERROR';
        case 'STOP':
          return arg.length === 0 ? engine.plStop() : 'ERROR';
        case 'NEXT':
          return arg.length === 0 ? engine.plNext() : 'ERROR';
        case 'PREV':
          return arg.length === 0 ? engine.plPrev() : 'ERROR';
        case 'SEEK': {
          const n = num(arg[0]);
          return arg.length === 1 && !Number.isNaN(n) ? engine.plSeek(n) : 'ERROR';
        }
        case 'PICK': {
          const n = num(arg[0]);
          return arg.length === 1 && n >= 1 ? engine.plPick(n - 1) : 'ERROR';
        }
        case 'TRACK': {
          const n = num(arg[0]);
          return arg.length === 1 && n >= 1 ? engine.plTrack(n - 1) : 'ERROR';
        }
        case 'SELECT':
          return arg.length >= 1 ? engine.plSelect(arg.join(' ')) : 'ERROR';
        case 'VOLUME': {
          if (arg.length === 0) return `PLAYLIST VOLUME ${engine.constructor.pct(engine.cfg.player.volume)}`;
          const d = dbArgs(arg);
          if (d) return d.ask ? `PLAYLIST VOLUME ${volume.wire(volume.pctToDb(engine.cfg.player.volume))}` : engine.setPlayerVolumeDb(d.db, d.step);
          const v = num(arg[0]);
          return arg.length === 1 && !Number.isNaN(v) ? engine.setPlayerVolume(v) : 'ERROR';
        }
        case 'REPEAT': {
          if (arg.length !== 1 || !/^(off|all|one)$/i.test(arg[0])) return 'ERROR';
          return engine.setPlayer({ repeat: arg[0].toLowerCase() }).ok ? 'OK' : 'INVALID';
        }
        case 'SHUFFLE': {
          if (arg.length !== 1 || !/^(on|off|toggle)$/i.test(arg[0])) return 'ERROR';
          const w = arg[0].toLowerCase();
          return engine.setPlayer({ shuffle: w === 'toggle' ? !engine.cfg.player.shuffle : w === 'on' }).ok ? 'OK' : 'INVALID';
        }
        case 'MODE': {
          if (arg.length !== 1 || !/^(single|continuous|toggle)$/i.test(arg[0])) return 'ERROR';
          const w = arg[0].toLowerCase();
          const mode = w === 'toggle' ? (engine.cfg.player.mode === 'single' ? 'continuous' : 'single') : w;
          return engine.setPlayer({ mode }).ok ? 'OK' : 'INVALID';
        }
        default:
          return 'ERROR';
      }
    }
    case 'VERSION':
      return `VERSION WVT-JINGLE ${engine.version} PROTOCOL ${PROTOCOL}`;
    default:
      return 'ERROR';
  }
}

module.exports = { exec, tokenize, asciiJson, PROTOCOL };
