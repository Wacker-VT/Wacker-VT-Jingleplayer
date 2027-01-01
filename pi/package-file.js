'use strict';
// Liest und prueft ein Update-Paket (ZIP). Gueltig ist nur, was in UPDATE.json steht, dessen Unterschrift (UPDATE.sig)
// zum mitgelieferten oeffentlichen Schluessel passt und dessen Pruefsummen stimmen.
const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');

const MAX = 200e6;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function readZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && e > buf.length - 66000 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0 || buf.readUInt32LE(e) !== 0x06054b50) throw new Error('format');
  const files = new Map();
  let p = buf.readUInt32LE(e + 16), total = 0;
  for (let i = buf.readUInt16LE(e + 10); i > 0; i--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('format');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24), n = buf.readUInt16LE(p + 28), at = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + n);
    p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (name.endsWith('/')) continue;
    if ((total += size) > MAX) throw new Error('format');
    files.set(name, () => {
      const s = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), raw = buf.subarray(s, s + csize);
      const d = method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
      if (d.length !== size) throw new Error('format');
      return d;
    });
  }
  return files;
}
const safe = (n) => typeof n === 'string' && n.length < 300 && /^[\w@.() +-]+(\/[\w@.() +-]+)*$/.test(n) && !n.split('/').some((x) => x === '..' || x === '.');

// Gibt { version, packages, files: Map(Name -> Inhalt) } zurueck oder wirft einen Fehler: format, unsigned, signature, damaged
function open(file, publicKey) {
  if (fs.statSync(file).size > MAX) throw new Error('format');
  let zip;
  try { zip = readZip(fs.readFileSync(file)); } catch (e) { throw new Error('format'); }
  const top = [...zip.keys()].map((n) => /^([\w.-]+\/)UPDATE\.json$/.exec(n)).find(Boolean);
  if (!top) throw new Error([...zip.keys()].some((n) => /\/pi\/main\.js$/.test(n)) ? 'unsigned' : 'format');
  const root = top[1], sig = zip.get(root + 'UPDATE.sig');
  if (!sig) throw new Error('unsigned');
  const raw = zip.get(root + 'UPDATE.json')();
  if (!crypto.verify(null, raw, publicKey, Buffer.from(sig().toString('utf8').trim(), 'base64'))) throw new Error('signature');
  const m = JSON.parse(raw.toString('utf8'));
  if (m.product !== 'wvt-jingle-player-pi' || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(m.version || '')) throw new Error('format');
  const files = new Map();
  for (const [n, h] of Object.entries(m.files)) {
    const get = safe(n) && zip.get(root + n);
    const d = get && get();
    if (!d || sha(d) !== h) throw new Error('damaged');
    files.set(n, d);
  }
  return { version: m.version, packages: (m.packages || []).filter((x) => /^[a-z0-9][a-z0-9+.-]+$/.test(x)), files };
}

// Vergleich wie 0.16.0-pi.2 < 0.16.0-pi.10 < 0.16.0
function compare(a, b) {
  const s = (v) => { const [n, pre] = v.split(/-(.*)/s); return [n.split('.').map(Number), pre ? pre.split('.') : null]; };
  const [na, pa] = s(a), [nb, pb] = s(b);
  for (let i = 0; i < 3; i++) if (na[i] !== nb[i]) return na[i] - nb[i];
  if (!pa || !pb) return pa ? -1 : pb ? 1 : 0;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue;
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const x = Number(pa[i]), y = Number(pb[i]);
    return Number.isNaN(x) || Number.isNaN(y) ? (pa[i] < pb[i] ? -1 : 1) : x - y;
  }
  return 0;
}
module.exports = { open, compare, sha, readZip };
