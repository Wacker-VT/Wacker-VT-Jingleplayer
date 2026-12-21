'use strict';
// Konfigurationsarchiv (.wvtjp): ZIP-Container mit manifest.json, config.json und optional audio/*.
// Reines Node, ohne Zusatzpakete. Audiodateien werden unkomprimiert abgelegt (Method 0),
// damit grosse Dateien schnell gepackt sind und das Archiv mit 7-Zip lesbar bleibt.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const cfgLib = require('./config');

const EXT = '.wvtjp';
const FORMAT = 'wvtjp';
const FORMAT_VERSION = 1;
const MAX = 0xfffffffe; // ohne ZIP64

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crcUpdate(crc, buf) {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function writeAll(fd, buf, pos) {
  let off = 0;
  while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off, pos + off);
  return pos + buf.length;
}

// Schreibt ein ZIP. entries: [{name, data?: Buffer, file?: Pfad}]
function writeZip(outFile, entries) {
  const tmp = `${outFile}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  const central = [];
  let pos = 0;
  const { time, date } = dosTime(new Date());
  try {
    for (const e of entries) {
      const name = Buffer.from(e.name, 'utf8');
      const offset = pos;
      if (offset > MAX) throw new Error('zip-too-large');
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(0x0808, 6); // Datendeskriptor + UTF-8-Namen
      lh.writeUInt16LE(0, 8); // gespeichert
      lh.writeUInt16LE(time, 10);
      lh.writeUInt16LE(date, 12);
      lh.writeUInt16LE(name.length, 26);
      pos = writeAll(fd, lh, pos);
      pos = writeAll(fd, name, pos);
      let crc = 0;
      let size = 0;
      if (e.data) {
        crc = crcUpdate(0, e.data);
        size = e.data.length;
        pos = writeAll(fd, e.data, pos);
      } else {
        const src = fs.openSync(e.file, 'r');
        try {
          const buf = Buffer.alloc(1 << 20);
          let n;
          while ((n = fs.readSync(src, buf, 0, buf.length, null)) > 0) {
            const chunk = buf.subarray(0, n);
            crc = crcUpdate(crc, chunk);
            size += n;
            if (size > MAX) throw new Error('zip-too-large');
            pos = writeAll(fd, chunk, pos);
          }
        } finally {
          fs.closeSync(src);
        }
      }
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc, 4);
      dd.writeUInt32LE(size, 8);
      dd.writeUInt32LE(size, 12);
      pos = writeAll(fd, dd, pos);
      central.push({ name, offset, crc, size });
    }
    const cdStart = pos;
    for (const c of central) {
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0);
      ch.writeUInt16LE(20, 4);
      ch.writeUInt16LE(20, 6);
      ch.writeUInt16LE(0x0808, 8);
      ch.writeUInt16LE(0, 10);
      ch.writeUInt16LE(time, 12);
      ch.writeUInt16LE(date, 14);
      ch.writeUInt32LE(c.crc, 16);
      ch.writeUInt32LE(c.size, 20);
      ch.writeUInt32LE(c.size, 24);
      ch.writeUInt16LE(c.name.length, 28);
      ch.writeUInt32LE(c.offset, 42);
      pos = writeAll(fd, ch, pos);
      pos = writeAll(fd, c.name, pos);
    }
    const cdSize = pos - cdStart;
    if (pos > MAX) throw new Error('zip-too-large');
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(cdStart, 16);
    pos = writeAll(fd, end, pos);
    fs.closeSync(fd);
    fs.renameSync(tmp, outFile);
  } catch (err) {
    try { fs.closeSync(fd); } catch (e) { /* ok */ }
    try { fs.unlinkSync(tmp); } catch (e) { /* ok */ }
    throw err;
  }
}

// Liest das Inhaltsverzeichnis eines ZIP
function listZip(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 70000);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let e = -1;
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('not-a-zip');
    const count = tail.readUInt16LE(e + 10);
    const cdSize = tail.readUInt32LE(e + 12);
    const cdOff = tail.readUInt32LE(e + 16);
    if (cdOff === 0xffffffff || count === 0xffff) throw new Error('zip64-unsupported');
    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOff);
    const out = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('bad-zip');
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const csize = cd.readUInt32LE(p + 20);
      const usize = cd.readUInt32LE(p + 24);
      const nl = cd.readUInt16LE(p + 28);
      const xl = cd.readUInt16LE(p + 30);
      const cl = cd.readUInt16LE(p + 32);
      const off = cd.readUInt32LE(p + 42);
      const name = cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nl);
      out.push({ name, method, csize, usize, off });
      p += 46 + nl + xl + cl;
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

// Entpackt einen Eintrag: nach Datei oder als Buffer (dest = null)
function extractEntry(file, ent, dest) {
  const fd = fs.openSync(file, 'r');
  try {
    const lh = Buffer.alloc(30);
    fs.readSync(fd, lh, 0, 30, ent.off);
    if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('bad-zip');
    const start = ent.off + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    if (ent.method !== 0 && ent.method !== 8) throw new Error('method-unsupported');
    const raw = [];
    let outFd = null;
    let crc = 0;
    let total = 0;
    const sink = (chunk) => {
      crc = crcUpdate(crc, chunk);
      total += chunk.length;
      if (outFd != null) writeAll(outFd, chunk, total - chunk.length);
      else raw.push(Buffer.from(chunk));
    };
    if (dest) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      outFd = fs.openSync(dest, 'w');
    }
    try {
      const buf = Buffer.alloc(1 << 20);
      let left = ent.csize;
      let at = start;
      if (ent.method === 0) {
        while (left > 0) {
          const n = fs.readSync(fd, buf, 0, Math.min(buf.length, left), at);
          if (n <= 0) throw new Error('truncated');
          sink(buf.subarray(0, n));
          at += n;
          left -= n;
        }
      } else {
        const parts = [];
        while (left > 0) {
          const n = fs.readSync(fd, buf, 0, Math.min(buf.length, left), at);
          if (n <= 0) throw new Error('truncated');
          parts.push(Buffer.from(buf.subarray(0, n)));
          at += n;
          left -= n;
        }
        sink(zlib.inflateRawSync(Buffer.concat(parts)));
      }
    } finally {
      if (outFd != null) fs.closeSync(outFd);
    }
    return dest ? total : Buffer.concat(raw);
  } finally {
    fs.closeSync(fd);
  }
}

function safeName(s) {
  const base = path.basename(String(s)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '');
  return (base || 'datei').slice(0, 80);
}

// Archiv schreiben. Gibt {files, missing, bytes} zurueck.
function exportArchive(cfg, outFile, { withAudio = true, version = '', exists = (f) => fs.existsSync(f) } = {}) {
  const copy = JSON.parse(JSON.stringify(cfg));
  const entries = [];
  const map = new Map(); // Originalpfad -> Archivpfad
  const used = new Set();
  const missing = [];
  let seq = 0;
  const pack = (file) => {
    if (!file || !withAudio) return file;
    if (map.has(file)) return map.get(file);
    if (!exists(file)) {
      missing.push(file);
      map.set(file, file);
      return file;
    }
    let n = `audio/${String(++seq).padStart(3, '0')}-${safeName(file)}`;
    while (used.has(n)) n = `audio/${String(++seq).padStart(3, '0')}-${safeName(file)}`;
    used.add(n);
    map.set(file, n);
    entries.push({ name: n, file });
    return n;
  };
  for (const b of Object.values(copy.buttons || {})) b.file = pack(b.file);
  for (const pl of copy.playlists || []) for (const t of pl.tracks) t.file = pack(t.file);
  const manifest = { format: FORMAT, formatVersion: FORMAT_VERSION, app: 'Wacker-VT Jingle Player', version, created: new Date().toISOString(), audio: withAudio };
  const head = [
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
    { name: 'config.json', data: Buffer.from(JSON.stringify(copy, null, 2), 'utf8') },
  ];
  writeZip(outFile, head.concat(entries));
  return { files: entries.length, missing, bytes: fs.statSync(outFile).size };
}

// Archiv lesen: Audio nach destDir entpacken, Pfade in der Konfiguration absolut setzen.
// Gibt die (noch nicht normalisierte) Konfiguration zurueck.
// Kurzblick ins Archiv: Namen der eingepackten Audiodateien (ohne zu entpacken)
function peekArchive(file) {
  const list = listZip(file);
  if (!list.find((e) => e.name === 'manifest.json') || !list.find((e) => e.name === 'config.json')) throw new Error('not-wvtjp');
  const audio = list.filter((e) => /^audio\//.test(e.name)).map((e) => path.basename(e.name));
  return { audio };
}

// onExists: 'replace' (Standard) ueberschreibt vorhandene Dateien, 'skip' nimmt die vorhandene Datei
function importArchive(file, destDir, { onExists = 'replace' } = {}) {
  const list = listZip(file);
  const find = (n) => list.find((e) => e.name === n);
  const mf = find('manifest.json');
  const cf = find('config.json');
  if (!mf || !cf) throw new Error('not-wvtjp');
  let manifest;
  try { manifest = JSON.parse(extractEntry(file, mf, null).toString('utf8')); } catch (e) { throw new Error('not-wvtjp'); }
  if (!manifest || manifest.format !== FORMAT) throw new Error('not-wvtjp');
  if (Number(manifest.formatVersion) > FORMAT_VERSION) throw new Error('too-new');
  const cfg = JSON.parse(extractEntry(file, cf, null).toString('utf8'));
  const done = new Map();
  const root = path.resolve(destDir);
  const resolve = (f) => {
    if (typeof f !== 'string' || !/^audio\//.test(f)) return f; // nicht eingepackt: Originalpfad
    if (done.has(f)) return done.get(f);
    const ent = find(f);
    if (!ent) { done.set(f, f); return f; }
    const target = path.resolve(root, path.basename(f));
    if (path.dirname(target) !== root) throw new Error('bad-path');
    if (!(onExists === 'skip' && fs.existsSync(target))) extractEntry(file, ent, target);
    done.set(f, target);
    return target;
  };
  for (const b of Object.values(cfg.buttons || {})) b.file = resolve(b.file);
  for (const pl of cfg.playlists || []) for (const t of pl.tracks || []) t.file = resolve(t.file);
  return { config: cfg, manifest, audioFiles: done.size };
}

module.exports = { peekArchive, EXT, writeZip, listZip, extractEntry, exportArchive, importArchive, crcUpdate };
