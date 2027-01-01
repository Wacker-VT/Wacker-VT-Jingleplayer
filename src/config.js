'use strict';
// Konfiguration: Standardwerte, Pruefung, Laden und Speichern.
// Reines Node, keine Abhaengigkeit von Electron (damit testbar).

const fs = require('fs');
const path = require('path');

const COLORS = ['navy', 'orange', 'green', 'red', 'blue', 'teal', 'purple', 'grey', 'black'];
const RETRIGGER = ['restart', 'toggle', 'ignore'];
const STOP_OTHERS = ['off', 'group', 'bank', 'all'];

const DEFAULT_SETTINGS = {
  tcpPort: 61012,
  udpPort: 61013, // UDP-Textbefehle (wie TCP, ohne Antwort)
  oscPort: 8010, // OSC-Eingang (UDP)
  webPort: 61090,
  webRemote: true, // Weboberflaeche auch aus dem Netzwerk erreichbar
  webEdit: false, // Web-Clients (Tablet) duerfen Tasten bearbeiten
  panicFade: 2, // Sekunden
  newButtonFadeOut: 1, // Sekunden, Vorgabe fuer neue Tasten
  panicKey: '',
  master: 100, // Pegel in Prozent (100 = 0 dB), siehe app/volume.js
  defaultOutput: '', // Ausgabegeraet (Name) fuer Tasten ohne eigenen Ausgang, leer = Windows-Standard
  asioRate: 48000, // Abtastrate fuer ASIO-Treiber
  webBanks: [], // Baenke, die per Web freigegeben sind (leer = alle)
  previewOutput: '', // Vorhoer-Ausgang: leer = nicht gewaehlt, '@main' = ueber den Standardausgang, sonst Geraetename
  duckEnabled: false, // Ducking global: Musik (Listen-Player) leiser, solange Tasten laufen
  duckDb: -12, // Absenkung in dB (negativ)
  duckAttack: 0.3, // Sekunden bis zum Absenken
  duckRelease: 1.5, // Sekunden bis zur normalen Lautstaerke
  normalize: false, // neue Tasten beim Hinzufuegen auf normalizeTarget angleichen (Wert landet in gainDb)
  normalizeTarget: -23, // Ziel-Lautheit in LUFS
  normalizeAsk: true, // beim Hinzufuegen von Dateien fragen, ob angeglichen werden soll
  mediaDir: '', // Medienordner: leer = Standardordner des Programms
  copyToMedia: false, // hinzugefuegte Dateien in den Medienordner kopieren (Opt-in)
};

const REPEAT = ['off', 'all', 'one'];
const MODES = ['continuous', 'single']; // Listen-Player: alle nacheinander oder Titel fuer Titel
const DUCK = ['', 'on', 'off']; // leer = erbt von Gruppe bzw. global

const DEFAULT_PLAYER = {
  list: '', // ID der aktiven Playlist
  output: '', // leer = Standardausgang
  volume: 80, // Pegel in Prozent (80 = -1,9 dB)
  repeat: 'all',
  shuffle: false,
  mode: 'continuous',
  crossfade: 0, // Sekunden (0 = Titel laufen bis zum Ende, keine Ueberblendung)
};

function clamp(n, lo, hi, def) {
  n = Number(n);
  if (!Number.isFinite(n)) return def;
  return Math.min(hi, Math.max(lo, n));
}
const round2 = (n) => Math.round(n * 100) / 100;
const round4 = (n) => Math.round(n * 10000) / 10000; // Pegel in Prozent, fein genug fuer 0,1 dB bei -60 dB
const round3 = (n) => Math.round(n * 1000) / 1000;
const str = (v, def = '') => (typeof v === 'string' ? v : def);
const port = (v, def) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 65535 ? n : def;
};

const MEDIA_PREFIX = 'media:';
function relInside(root, abs) {
  const back = path.relative(root, abs);
  if (!back || back.startsWith('..') || path.isAbsolute(back)) return null;
  return back.split(path.sep).join('/');
}

function trackName(f) {
  const base = String(f).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  return (base.replace(/_/g, ' ').trim() || 'Titel').slice(0, 120);
}

function slugify(s) {
  const map = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss', Ä: 'ae', Ö: 'oe', Ü: 'ue' };
  const out = String(s)
    .replace(/[äöüßÄÖÜ]/g, (c) => map[c])
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return out || 'taste';
}

function uniqueId(base, taken) {
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}

function newBank(id, name, cols = 6, rows = 4) {
  return { id, name, cols, rows, cells: new Array(cols * rows).fill(null) };
}

function defaultConfig() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    buttons: {},
    groups: [],
    banks: [newBank('bank-1', 'Bank 1')],
    playlists: [],
    player: { ...DEFAULT_PLAYER },
  };
}

function findGroup(cfg, name) {
  const n = String(name || '').trim().toLowerCase();
  return n ? (cfg.groups || []).find((g) => g.name.toLowerCase() === n) || null : null;
}

function cleanButton(b, id) {
  b = b && typeof b === 'object' ? b : {};
  return {
    id,
    name: str(b.name, id).slice(0, 80),
    file: str(b.file),
    color: COLORS.includes(b.color) ? b.color : 'navy',
    gainDb: round2(clamp(b.gainDb, -60, 12, 0)),
    fadeIn: round2(clamp(b.fadeIn, 0, 30, 0)),
    fadeOut: round2(clamp(b.fadeOut, 0, 30, 1)),
    loop: b.loop === true,
    inPoint: round3(clamp(b.inPoint, 0, 86400, 0)),
    outPoint: round3(clamp(b.outPoint, 0, 86400, 0)), // 0 = bis zum Ende
    loopRegion: b.loopRegion === true,
    loopStart: round3(clamp(b.loopStart, 0, 86400, 0)),
    loopEnd: round3(clamp(b.loopEnd, 0, 86400, 0)),
    stopOthers: STOP_OTHERS.includes(b.stopOthers) ? b.stopOthers : str(b.group).trim() ? 'group' : 'off',
    retrigger: RETRIGGER.includes(b.retrigger) ? b.retrigger : 'restart',
    group: str(b.group).trim().slice(0, 40),
    output: str(b.output).slice(0, 200), // leer = wie Gruppe bzw. Standardausgang
    duck: DUCK.includes(b.duck) ? b.duck : '', // Ducking: leer = wie Gruppe bzw. global
    loud: cleanLoud(b.loud), // gespeicherte Lautheitsmessung (Cache)
    hotkey: str(b.hotkey).slice(0, 40),
  };
}

// Gespeicherte Lautheitsmessung einer Taste: Messwerte, Datei-Kennung (Pfad, Aenderungsdatum, Groesse) und Bereich.
// auto = der Wert in gainDb, der automatisch gesetzt wurde (zum Erkennen von Handkorrekturen), sonst null.
function cleanLoud(l) {
  if (!l || typeof l !== 'object') return null;
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const lufs = num(l.lufs);
  if (lufs == null && l.lufs !== null) return null;
  const peak = num(l.peak);
  const auto = num(l.auto);
  return {
    lufs: lufs == null ? null : round2(lufs),
    peak: peak == null ? null : round2(peak),
    short: l.short === true,
    file: str(l.file).slice(0, 1000),
    mtime: Math.max(0, Math.round(Number(l.mtime) || 0)),
    size: Math.max(0, Math.round(Number(l.size) || 0)),
    from: round3(clamp(l.from, 0, 86400, 0)),
    to: round3(clamp(l.to, 0, 86400, 0)),
    auto: auto == null ? null : round2(auto),
  };
}

function cleanSettings(s) {
  s = s && typeof s === 'object' ? s : {};
  const d = DEFAULT_SETTINGS;
  return {
    tcpPort: port(s.tcpPort, d.tcpPort),
    udpPort: port(s.udpPort, d.udpPort),
    oscPort: port(s.oscPort, d.oscPort),
    webPort: port(s.webPort, d.webPort),
    webRemote: s.webRemote !== false,
    webEdit: s.webEdit === true,
    panicFade: round2(clamp(s.panicFade, 0, 30, d.panicFade)),
    newButtonFadeOut: round2(clamp(s.newButtonFadeOut, 0, 30, d.newButtonFadeOut)),
    panicKey: str(s.panicKey).slice(0, 40),
    master: round4(clamp(s.master, 0, 100, d.master)),
    defaultOutput: str(s.defaultOutput).slice(0, 200),
    previewOutput: str(s.previewOutput).slice(0, 200),
    asioRate: [44100, 48000, 88200, 96000].includes(Number(s.asioRate)) ? Number(s.asioRate) : d.asioRate,
    duckEnabled: s.duckEnabled === true,
    duckDb: round2(clamp(s.duckDb, -60, 0, d.duckDb)),
    duckAttack: round2(clamp(s.duckAttack, 0, 10, d.duckAttack)),
    duckRelease: round2(clamp(s.duckRelease, 0, 20, d.duckRelease)),
    normalize: s.normalize === true,
    normalizeTarget: round2(clamp(s.normalizeTarget, -40, -6, d.normalizeTarget)),
    normalizeAsk: s.normalizeAsk !== false,
    mediaDir: str(s.mediaDir).slice(0, 500),
    copyToMedia: s.copyToMedia === true,
    webBanks: (Array.isArray(s.webBanks) ? s.webBanks : []).map((x) => str(x)).filter(Boolean).slice(0, 50),
  };
}

// Macht aus beliebigen (auch kaputten) Daten eine gueltige Konfiguration.
function normalize(raw) {
  const cfg = defaultConfig();
  if (!raw || typeof raw !== 'object') return cfg;
  cfg.settings = cleanSettings(raw.settings);

  const idMap = new Map();
  const taken = new Set();
  cfg.buttons = {};
  for (const [oldId, b] of Object.entries(raw.buttons || {})) {
    const base = /^[a-z0-9][a-z0-9-]*$/.test(oldId) ? oldId : slugify(oldId);
    const id = uniqueId(base, taken);
    taken.add(id);
    idMap.set(oldId, id);
    cfg.buttons[id] = cleanButton(b, id);
  }

  const banks = [];
  const bankIds = new Set();
  const used = new Set();
  for (const [n, rb] of (Array.isArray(raw.banks) ? raw.banks : []).entries()) {
    if (!rb || typeof rb !== 'object') continue;
    const cols = Math.round(clamp(rb.cols, 1, 12, 6));
    const rows = Math.round(clamp(rb.rows, 1, 12, 4));
    const id = uniqueId(slugify(str(rb.id, `bank-${n + 1}`)), bankIds);
    bankIds.add(id);
    const src = Array.isArray(rb.cells) ? rb.cells : [];
    const cells = Array.from({ length: cols * rows }, (_, i) => {
      const mapped = idMap.get(src[i]);
      if (!mapped || used.has(mapped)) return null;
      used.add(mapped);
      return mapped;
    });
    banks.push({ id, name: str(rb.name, `Bank ${n + 1}`).slice(0, 40) || `Bank ${n + 1}`, cols, rows, cells });
  }
  cfg.banks = banks.length ? banks : [newBank('bank-1', 'Bank 1')];

  cfg.settings.webBanks = cfg.settings.webBanks.filter((id) => cfg.banks.some((b) => b.id === id));

  // Gruppen: eigene Liste (auch ohne Tasten), Namen ohne Beachtung der Gross-/Kleinschreibung eindeutig
  cfg.groups = [];
  for (const g of Array.isArray(raw.groups) ? raw.groups : []) {
    const name = str(g && g.name).trim().slice(0, 40);
    if (name && !findGroup(cfg, name)) cfg.groups.push({ name, output: str(g.output).slice(0, 200), duck: DUCK.includes(g.duck) ? g.duck : '' });
  }
  for (const b of Object.values(cfg.buttons)) {
    if (!b.group) continue;
    const g = findGroup(cfg, b.group);
    if (g) b.group = g.name;
    else cfg.groups.push({ name: b.group, output: '', duck: '' });
  }

  // Playlists (Listen-Player)
  cfg.playlists = [];
  const plIds = new Set();
  for (const [n, pl] of (Array.isArray(raw.playlists) ? raw.playlists : []).entries()) {
    if (!pl || typeof pl !== 'object') continue;
    const id = uniqueId(slugify(str(pl.id, `liste-${n + 1}`)), plIds);
    plIds.add(id);
    const tracks = [];
    for (const t of Array.isArray(pl.tracks) ? pl.tracks : []) {
      const file = str(t && t.file);
      if (file) tracks.push({ file, name: str(t.name, '').slice(0, 120) || trackName(file) });
    }
    cfg.playlists.push({ id, name: str(pl.name, `Liste ${n + 1}`).slice(0, 40) || `Liste ${n + 1}`, tracks: tracks.slice(0, 2000) });
  }
  const rp = raw.player && typeof raw.player === 'object' ? raw.player : {};
  cfg.player = {
    list: cfg.playlists.some((p) => p.id === rp.list) ? rp.list : cfg.playlists.length ? cfg.playlists[0].id : '',
    output: str(rp.output).slice(0, 200),
    volume: round4(clamp(rp.volume, 0, 100, DEFAULT_PLAYER.volume)),
    repeat: REPEAT.includes(rp.repeat) ? rp.repeat : DEFAULT_PLAYER.repeat,
    shuffle: rp.shuffle === true,
    mode: MODES.includes(rp.mode) ? rp.mode : DEFAULT_PLAYER.mode,
    crossfade: round2(clamp(rp.crossfade, 0, 12, DEFAULT_PLAYER.crossfade)),
  };

  // Tasten ohne Platz in einer Bank: in freie Zellen setzen, sonst verwerfen
  for (const id of Object.keys(cfg.buttons)) {
    if (used.has(id)) continue;
    let placed = false;
    for (const bank of cfg.banks) {
      const i = bank.cells.indexOf(null);
      if (i >= 0) {
        bank.cells[i] = id;
        placed = true;
        break;
      }
    }
    if (!placed) delete cfg.buttons[id];
  }
  return cfg;
}

function mapFiles(cfg, fn) {
  for (const b of Object.values(cfg.buttons || {})) {
    b.file = fn(b.file);
    if (b.loud && typeof b.loud.file === 'string') b.loud.file = fn(b.loud.file);
  }
  for (const pl of cfg.playlists || []) for (const t of pl.tracks || []) t.file = fn(t.file);
}

// Medienordner: Standard oder die Einstellung der Konfiguration
function mediaRoot(cfg, mediaDefault) {
  const d = cfg && cfg.settings && cfg.settings.mediaDir;
  return d || mediaDefault || '';
}

function load(file, mediaDefault) {
  let txt;
  try {
    txt = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return defaultConfig();
  }
  try {
    const cfg = normalize(JSON.parse(txt));
    // "media:Unterordner/datei.wav" wieder zu einem vollen Pfad machen
    const root = mediaRoot(cfg, mediaDefault);
    if (root) {
      mapFiles(cfg, (f) => (typeof f === 'string' && f.startsWith(MEDIA_PREFIX) ? path.join(root, ...f.slice(MEDIA_PREFIX.length).split('/')) : f));
    }
    return cfg;
  } catch (e) {
    try {
      fs.copyFileSync(file, `${file}.defekt-${Date.now()}`);
    } catch (e2) {
      /* Sicherung ist nur ein Zusatz */
    }
    return defaultConfig();
  }
}

// Dateien im Medienordner werden relativ gespeichert, damit die Konfiguration samt Ordner umziehen kann.
function save(file, cfg, mediaDefault) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  const root = mediaRoot(cfg, mediaDefault);
  let out = cfg;
  if (root) {
    out = JSON.parse(JSON.stringify(cfg));
    mapFiles(out, (f) => {
      const rel = typeof f === 'string' && f && !f.startsWith(MEDIA_PREFIX) ? relInside(root, f) : null;
      return rel ? MEDIA_PREFIX + rel : f;
    });
  }
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
  fs.renameSync(tmp, file);
}

function findCell(cfg, id) {
  for (let b = 0; b < cfg.banks.length; b++) {
    const i = cfg.banks[b].cells.indexOf(id);
    if (i >= 0) return { bank: b, index: i };
  }
  return null;
}

// "gong" (ID) oder "2/1/3" (Bank 2, Zeile 1, Spalte 3; jeweils ab 1, Zeile von oben, Spalte von links) -> ID oder null
function resolveRef(cfg, ref) {
  if (typeof ref !== 'string' || !ref) return null;
  const m = /^(\d+)\/(\d+)\/(\d+)$/.exec(ref);
  if (m) {
    const bank = cfg.banks[+m[1] - 1];
    const row = +m[2];
    const col = +m[3];
    if (!bank || row < 1 || col < 1 || row > bank.rows || col > bank.cols) return null;
    return bank.cells[(row - 1) * bank.cols + (col - 1)] || null;
  }
  const id = ref.toLowerCase();
  return cfg.buttons[id] ? id : null;
}

module.exports = {
  cleanLoud,
  REPEAT,
  MODES,
  DUCK,
  DEFAULT_PLAYER,
  trackName,
  COLORS,
  RETRIGGER,
  DEFAULT_SETTINGS,
  clamp,
  slugify,
  uniqueId,
  newBank,
  defaultConfig,
  cleanButton,
  cleanSettings,
  normalize,
  load,
  save,
  mediaRoot,
  MEDIA_PREFIX,
  findCell,
  resolveRef,
  findGroup,
};
