'use strict';
// Rechnet im Hintergrund mit niedriger Prioritaet: Wellenform, Lautheit, Loop-Vorschlaege. Quelle ist der Zwischenspeicher.
const { parentPort } = require('worker_threads');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');

const Loudness = require('../app/loudness');
const LoopFinder = require('../app/loopfinder');

try { os.setPriority(0, 15); } catch (e) { /* ok */ }
const RATE = 48000;
const LONG = 10 * 60; // laengere Bereiche misst ffmpeg, das braucht kaum Speicher

function eachBlock(file, a, z, fn) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(65536 * 4);
    for (let p = a; p < z;) {
      const got = fs.readSync(fd, buf, 0, Math.min(buf.length, (z - p) * 4), p * 4);
      if (got < 4) break;
      const n = got >> 2;
      fn(new Int16Array(buf.buffer, buf.byteOffset, n * 2), p - a, n);
      p += n;
    }
  } finally { fs.closeSync(fd); }
}

function peaks(file, frames, bins = 600) {
  const out = new Array(bins * 2).fill(0), per = frames / bins;
  eachBlock(file, 0, frames, (d, at, n) => {
    for (let i = 0; i < n; i++) {
      const b = Math.min(bins - 1, Math.floor((at + i) / per)) * 2;
      const l = d[i * 2], r = d[i * 2 + 1];
      const lo = l < r ? l : r, hi = l > r ? l : r;
      if (lo < out[b]) out[b] = lo;
      if (hi > out[b + 1]) out[b + 1] = hi;
    }
  });
  return out.map((v) => Math.round((v * 2 / 32768) * 1000) / 1000);
}

function ebur(file, from, len, mono) {
  return new Promise((resolve, reject) => {
    const af = (mono ? 'pan=mono|c0=c0,' : '') + 'volume=2:precision=float,ebur128=peak=true:framelog=quiet';
    execFile('nice', ['-n', '19', 'ffmpeg', '-hide_banner', '-nostdin', '-nostats', '-f', 's16le', '-ar', String(RATE), '-ac', '2', '-ss', String(from), '-t', String(len), '-i', file, '-af', af, '-f', 'null', '-'], { maxBuffer: 1e7 }, (err, so, se) => {
      if (err) return reject(err);
      const s = se.slice(se.lastIndexOf('Summary:'));
      const I = /I:\s+(-?[\d.]+) LUFS/.exec(s), P = /Peak:\s+(-?[\d.]+) dBFS/.exec(s);
      if (!I) return reject(new Error('ebur128'));
      return resolve({ lufs: Number(I[1]), peak: P ? Number(P[1]) : 0, short: false });
    });
  });
}

async function measure(m) {
  const a = Math.max(0, Math.round((m.from || 0) * RATE)), z = m.to > 0 ? Math.min(m.frames, Math.round(m.to * RATE)) : m.frames;
  if ((z - a) / RATE > LONG) return ebur(m.path, a / RATE, (z - a) / RATE, m.mono);
  const ch = m.mono ? [new Float32Array(z - a)] : [new Float32Array(z - a), new Float32Array(z - a)];
  eachBlock(m.path, a, z, (d, at, n) => {
    for (let c = 0; c < ch.length; c++) for (let i = 0; i < n; i++) ch[c][at + i] = d[i * 2 + c] * 2 / 32768;
  });
  return Loudness.measureAsync(ch, RATE, 0, 0);
}

async function analyze(m) {
  const a = Math.max(0, Math.round((m.from || 0) * RATE)), z = m.to > 0 ? Math.min(m.frames, Math.round(m.to * RATE)) : m.frames;
  if ((z - a) / RATE > 20 * 60) throw new Error('too-long');
  const x = new Float32Array(Math.max(0, (z - a) >> 1));
  eachBlock(m.path, a, z, (d, at, n) => {
    for (let i = 0; i < n; i++) { const k = (at + i) >> 1; if (k < x.length) x[k] += (d[i * 2] + d[i * 2 + 1]) / 2 / 32768; }
  });
  const r = await LoopFinder.findLoops(x, RATE / 2);
  const t0 = a / RATE, t1 = z / RATE;
  const abs = (v) => Math.min(t1, Math.max(t0, Math.round((v + t0) * 1000) / 1000));
  return { cands: r.cands.filter((c) => c.score >= 0.5).map((c) => ({ start: abs(c.start), end: abs(c.end), score: c.score })), info: r.info };
}

let chain = Promise.resolve();
parentPort.on('message', (m) => {
  chain = chain.then(async () => {
    try {
      const r = m.kind === 'peaks' ? { peaks: peaks(m.path, m.frames) } : m.kind === 'measure' ? await measure(m) : await analyze(m);
      parentPort.postMessage({ n: m.n, ok: true, r });
    } catch (e) {
      parentPort.postMessage({ n: m.n, ok: false, err: String((e && e.message) || e) });
    }
  });
});

