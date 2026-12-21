'use strict';
// Medienordner: hier liegen hochgeladene und (optional) kopierte Audiodateien.
// Alle Zugriffe laufen ueber relative Pfade und bleiben strikt innerhalb des Medienordners.
const fs = require('fs');
const path = require('path');

const AUDIO_EXT = ['.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac', '.opus'];
const MAX_UPLOAD = 1024 * 1024 * 1024; // 1 GB je Datei
const PREFIX = 'media:'; // so steht ein Pfad im Medienordner in der gespeicherten Konfiguration

// Dateiname ohne Pfadteile und verbotene Zeichen
function safeName(name) {
  let n = String(name == null ? '' : name).split(/[\\/]/).pop();
  n = n.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  if (n.length > 150) {
    const ext = path.extname(n);
    n = n.slice(0, 150 - ext.length) + ext;
  }
  return n;
}

// Unterordner-Angabe (relativ) in saubere Teile zerlegen; null bei Ausbruchsversuch
function cleanRel(rel) {
  const parts = String(rel == null ? '' : rel).split(/[\\/]+/).filter((p) => p && p !== '.');
  const out = [];
  for (const p of parts) {
    if (p === '..') return null;
    const s = safeName(p);
    if (!s) return null;
    out.push(s);
  }
  return out;
}

// Absoluten Pfad innerhalb von root bilden; null, wenn der Pfad ausserhalb laege
function resolveIn(root, rel) {
  const parts = cleanRel(rel);
  if (!parts || !root) return null;
  const abs = path.join(root, ...parts);
  const back = path.relative(root, abs);
  if (back.startsWith('..') || path.isAbsolute(back)) return null;
  return abs;
}

// Liegt abs im Medienordner? Dann relativer Pfad mit "/" , sonst null
function relativeTo(root, abs) {
  if (!root || typeof abs !== 'string' || !abs) return null;
  const back = path.relative(root, abs);
  if (!back || back.startsWith('..') || path.isAbsolute(back)) return null;
  return back.split(path.sep).join('/');
}

function isAudio(name) {
  return AUDIO_EXT.includes(path.extname(String(name)).toLowerCase());
}

// "Gong.wav" -> "Gong (2).wav", falls es die Datei schon gibt
function uniqueName(dir, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let n = name;
  let i = 1;
  while (fs.existsSync(path.join(dir, n))) {
    i++;
    n = `${base} (${i})${ext}`;
  }
  return n;
}

function mkdirp(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

// Inhalt eines Ordners: Ordner zuerst, dann Dateien, jeweils alphabetisch
function list(root, rel) {
  const abs = resolveIn(root, rel);
  if (!abs) return { ok: false, error: 'path' };
  let names;
  try {
    names = fs.readdirSync(abs);
  } catch (e) {
    return { ok: true, dir: (cleanRel(rel) || []).join('/'), entries: [] };
  }
  const entries = [];
  for (const n of names) {
    if (n.startsWith('.') || n.endsWith('.part')) continue;
    let st;
    try {
      st = fs.statSync(path.join(abs, n));
    } catch (e) {
      continue;
    }
    if (st.isDirectory()) entries.push({ name: n, type: 'dir', mtime: Math.round(st.mtimeMs) });
    else if (isAudio(n)) entries.push({ name: n, type: 'file', size: st.size, mtime: Math.round(st.mtimeMs) });
  }
  entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }) : a.type === 'dir' ? -1 : 1));
  return { ok: true, dir: (cleanRel(rel) || []).join('/'), entries };
}

function mkdir(root, rel, name) {
  const parent = resolveIn(root, rel);
  const n = safeName(name);
  if (!parent || !n) return { ok: false, error: 'name' };
  const abs = path.join(parent, n);
  if (fs.existsSync(abs)) return { ok: false, error: 'exists' };
  mkdirp(abs);
  return { ok: true, name: n };
}

// Datei oder Ordner umbenennen (im selben Ordner). Gibt alten und neuen absoluten Pfad zurueck.
function rename(root, rel, newName) {
  const from = resolveIn(root, rel);
  const n = safeName(newName);
  if (!from || !n || from === root) return { ok: false, error: 'name' };
  let st;
  try {
    st = fs.statSync(from);
  } catch (e) {
    return { ok: false, error: 'missing' };
  }
  if (st.isFile() && !isAudio(n)) return { ok: false, error: 'ext' };
  const to = path.join(path.dirname(from), n);
  if (to === from) return { ok: true, from, to, dir: st.isDirectory() };
  if (fs.existsSync(to)) return { ok: false, error: 'exists' };
  fs.renameSync(from, to);
  return { ok: true, from, to, dir: st.isDirectory() };
}

// Alle Dateien (rekursiv) unter einem Pfad, absolut
function filesUnder(abs) {
  const out = [];
  const walk = (p) => {
    let st;
    try {
      st = fs.statSync(p);
    } catch (e) {
      return;
    }
    if (st.isDirectory()) for (const n of fs.readdirSync(p)) walk(path.join(p, n));
    else out.push(p);
  };
  walk(abs);
  return out;
}

function remove(root, rel) {
  const abs = resolveIn(root, rel);
  if (!abs || abs === root) return { ok: false, error: 'path' };
  if (!fs.existsSync(abs)) return { ok: false, error: 'missing' };
  const files = filesUnder(abs);
  fs.rmSync(abs, { recursive: true, force: true });
  return { ok: true, abs, files };
}

// Datei aus einem Strom in den Medienordner schreiben (erst .part, dann umbenennen)
function saveStream(root, rel, name, stream, { maxBytes = MAX_UPLOAD, overwrite = false } = {}) {
  return new Promise((resolve) => {
    const dirAbs = resolveIn(root, rel);
    const n = safeName(name);
    if (!dirAbs || !n) return resolve({ ok: false, error: 'name' });
    if (!isAudio(n)) return resolve({ ok: false, error: 'ext' });
    mkdirp(dirAbs);
    const finalName = overwrite ? n : uniqueName(dirAbs, n);
    const target = path.join(dirAbs, finalName);
    const tmp = `${target}.part`;
    const out = fs.createWriteStream(tmp);
    let size = 0;
    let done = false;
    const fail = (error) => {
      if (done) return;
      done = true;
      // Erst nach dem Schliessen loeschen, sonst kann die noch oeffnende Datei wieder auftauchen
      out.once('close', () => {
        try { fs.rmSync(tmp, { force: true }); } catch (e) { /* ok */ }
        resolve({ ok: false, error });
      });
      out.destroy();
    };
    stream.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        fail('too-large');
        try {
          stream.destroy();
        } catch (e) { /* ok */ }
      }
    });
    stream.on('error', () => fail('stream'));
    stream.on('aborted', () => fail('aborted'));
    out.on('error', () => fail('write'));
    out.on('finish', () => {
      if (done) return;
      if (size === 0) return fail('empty');
      done = true;
      try {
        fs.renameSync(tmp, target);
      } catch (e) {
        try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* ok */ }
        return resolve({ ok: false, error: 'write' });
      }
      return resolve({ ok: true, name: finalName, path: relativeTo(root, target), abs: target, size });
    });
    stream.pipe(out);
  });
}

// Datei in den Medienordner kopieren. Gleiche Datei (Name und Groesse) wird wiederverwendet.
function copyIn(root, rel, srcAbs) {
  const dirAbs = resolveIn(root, rel);
  if (!dirAbs) return { ok: false, error: 'name' };
  const n = safeName(path.basename(srcAbs));
  if (!n) return { ok: false, error: 'name' };
  let st;
  try {
    st = fs.statSync(srcAbs);
  } catch (e) {
    return { ok: false, error: 'missing' };
  }
  const direct = path.join(dirAbs, n);
  if (path.resolve(srcAbs) === path.resolve(direct)) return { ok: true, abs: direct, reused: true };
  try {
    if (fs.existsSync(direct) && fs.statSync(direct).size === st.size) return { ok: true, abs: direct, reused: true };
  } catch (e) { /* weiter */ }
  mkdirp(dirAbs);
  const name = uniqueName(dirAbs, n);
  const target = path.join(dirAbs, name);
  fs.copyFileSync(srcAbs, target);
  try { fs.utimesSync(target, st.atime, st.mtime); } catch (e) { /* Zeitstempel ist nur ein Zusatz */ }
  return { ok: true, abs: target, reused: false };
}

// Gesamtgroesse und Anzahl der Audiodateien im Medienordner
function stats(root) {
  let size = 0;
  let count = 0;
  for (const f of filesUnder(root)) {
    if (!isAudio(f)) continue;
    try {
      size += fs.statSync(f).size;
      count++;
    } catch (e) { /* weg */ }
  }
  return { size, count };
}

// Zieldatei fuer eine Kopie bestimmen (gleiche Datei im Ordner wird wiederverwendet)
function planCopy(root, rel, srcAbs) {
  const dirAbs = resolveIn(root, rel);
  if (!dirAbs) return { ok: false, error: 'name' };
  const n = safeName(path.basename(srcAbs));
  if (!n) return { ok: false, error: 'name' };
  let st;
  try {
    st = fs.statSync(srcAbs);
  } catch (e) {
    return { ok: false, error: 'missing' };
  }
  const direct = path.join(dirAbs, n);
  if (path.resolve(srcAbs) === path.resolve(direct)) return { ok: true, abs: direct, reused: true, size: st.size };
  try {
    if (fs.existsSync(direct) && fs.statSync(direct).size === st.size) return { ok: true, abs: direct, reused: true, size: st.size };
  } catch (e) { /* weiter */ }
  mkdirp(dirAbs);
  return { ok: true, abs: path.join(dirAbs, uniqueName(dirAbs, n)), reused: false, size: st.size, st };
}

// Datei kopieren und dabei die Bytes melden; isCancelled() bricht ab und raeumt auf
function copyFileProgress(src, dst, st, onBytes, isCancelled) {
  return new Promise((resolve) => {
    const tmp = `${dst}.part`;
    const rd = fs.createReadStream(src);
    const wr = fs.createWriteStream(tmp);
    let done = false;
    const end = (ok, error) => {
      if (done) return;
      done = true;
      const finish = () => {
        if (ok) {
          try {
            fs.renameSync(tmp, dst);
            try { fs.utimesSync(dst, st.atime, st.mtime); } catch (e) { /* nur ein Zusatz */ }
          } catch (e) {
            try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* ok */ }
            return resolve({ ok: false, error: 'write' });
          }
          return resolve({ ok: true });
        }
        try { fs.rmSync(tmp, { force: true }); } catch (e) { /* ok */ }
        return resolve({ ok: false, error });
      };
      if (wr.closed) finish();
      else {
        wr.once('close', finish);
        wr.destroy();
      }
    };
    rd.on('data', (c) => {
      onBytes(c.length);
      if (isCancelled()) {
        rd.destroy();
        end(false, 'cancelled');
      }
    });
    rd.on('error', () => end(false, 'read'));
    wr.on('error', () => end(false, 'write'));
    wr.on('finish', () => end(true));
    rd.pipe(wr);
  });
}

module.exports = { planCopy, copyFileProgress, stats, AUDIO_EXT, MAX_UPLOAD, PREFIX, safeName, cleanRel, resolveIn, relativeTo, isAudio, uniqueName, list, mkdir, rename, remove, saveStream, copyIn, filesUnder };
