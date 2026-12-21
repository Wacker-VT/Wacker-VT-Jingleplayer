'use strict';
// Fehlende Audiodateien wiederfinden: einen Ordnerbaum nach Dateinamen durchsuchen.
// Reines Node ohne Zusatzpakete. Die Suche arbeitet asynchron, damit das Programm nicht haengt.
const fs = require('fs');
const path = require('path');

const AUDIO = new Set(['.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.wma', '.aif', '.aiff']);
const segs = (p) => String(p).split(/[\\/]+/).filter(Boolean).map((s) => s.toLowerCase());
const baseOf = (p) => { const s = String(p).split(/[\\/]+/).filter(Boolean); return s.length ? s[s.length - 1] : ''; };

// Alle Dateien einer Konfiguration (Tasten und Playlist-Titel), die es nicht gibt; jede Datei einmal.
function missingFiles(cfg, exists = (f) => fs.existsSync(f)) {
  const seen = new Set();
  const out = [];
  const add = (f) => {
    if (typeof f !== 'string' || !f || seen.has(f)) return;
    seen.add(f);
    if (!exists(f)) out.push(f);
  };
  for (const b of Object.values((cfg && cfg.buttons) || {})) add(b.file);
  for (const pl of (cfg && cfg.playlists) || []) for (const t of pl.tracks || []) add(t.file);
  return out;
}

const tick = () => new Promise((r) => setImmediate(r));

// Ordnerbaum einlesen: Dateiname (klein) -> Liste voller Pfade. Nur Audiodateien. Begrenzt gegen Endlosbaeume.
async function buildIndex(root, { maxEntries = 400000, maxDepth = 30, isCancelled = () => false } = {}) {
  const index = new Map();
  let n = 0;
  const skip = new Set(['$recycle.bin', 'system volume information', 'node_modules', '.git']);
  async function walk(dir, depth) {
    if (depth > maxDepth || n > maxEntries || isCancelled()) return;
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (++n % 500 === 0) await tick();
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!skip.has(e.name.toLowerCase())) await walk(full, depth + 1);
      } else if (e.isFile() && AUDIO.has(path.extname(e.name).toLowerCase())) {
        const k = e.name.toLowerCase();
        if (!index.has(k)) index.set(k, []);
        index.get(k).push(full);
      }
    }
  }
  await walk(root, 0);
  return index;
}

// Wie viele Pfadteile (von hinten, inklusive Dateiname) stimmen ueberein?
function tail(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

// Zu jeder fehlenden Datei den besten Treffer waehlen. Gleichstand = nicht eindeutig (dann keine Zuordnung).
function matchFiles(missing, index) {
  const map = {};
  const ambiguous = [];
  const notFound = [];
  for (const old of missing) {
    const cands = index.get(baseOf(old).toLowerCase()) || [];
    if (!cands.length) { notFound.push(old); continue; }
    if (cands.length === 1) { map[old] = cands[0]; continue; }
    const os = segs(old);
    let best = -1, bestList = [];
    for (const c of cands) {
      const sc = tail(os, segs(c));
      if (sc > best) { best = sc; bestList = [c]; } else if (sc === best) bestList.push(c);
    }
    if (bestList.length === 1) map[old] = bestList[0];
    else ambiguous.push(old);
  }
  return { map, ambiguous, notFound };
}

async function relink(cfg, root, { exists, isCancelled } = {}) {
  const missing = missingFiles(cfg, exists);
  if (!missing.length) return { total: 0, map: {}, found: 0, ambiguous: [], notFound: [] };
  const index = await buildIndex(root, { isCancelled });
  const r = matchFiles(missing, index);
  return { total: missing.length, map: r.map, found: Object.keys(r.map).length, ambiguous: r.ambiguous, notFound: r.notFound };
}

module.exports = { missingFiles, buildIndex, matchFiles, relink, baseOf };
