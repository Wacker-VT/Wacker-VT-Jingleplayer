'use strict';
// Loop-Vorschlag: sucht Bereiche einer Audiodatei, die sich nahtlos wiederholen lassen.
// Reine Rechenlogik ohne Browser- oder Node-Abhaengigkeit (laeuft im Audio-Host und in den Tests).
// Ablauf: grobe Klangmerkmale je Abschnitt -> Aehnlichkeit aller Paare (Anfang, Ende) ->
// beste, verschiedene Kandidaten -> Feinabgleich auf Sample-Ebene und Nulldurchgang.
(function (root) {
  const BANDS = 24;

  function fftInPlace(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = i + k + len / 2;
          const xr = re[b] * cr - im[b] * ci;
          const xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = t;
        }
      }
    }
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  // Merkmale je Abschnitt: logarithmierte Bandenergien (24 Baender, 40 Hz bis 8 kHz)
  async function features(x, sr, hop) {
    const N = 2048;
    const frames = Math.max(0, Math.floor((x.length - N) / hop) + 1);
    const F = new Float32Array(frames * BANDS);
    const edges = [];
    for (let b = 0; b <= BANDS; b++) edges.push(Math.round((40 * Math.pow(8000 / 40, b / BANDS) * N) / sr));
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let f = 0; f < frames; f++) {
      const o = f * hop;
      for (let i = 0; i < N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
      fftInPlace(re, im);
      for (let b = 0; b < BANDS; b++) {
        let e = 0;
        const lo = Math.max(1, edges[b]), hi = Math.max(lo + 1, edges[b + 1]);
        for (let k = lo; k < hi; k++) e += re[k] * re[k] + im[k] * im[k];
        F[f * BANDS + b] = e / (hi - lo);
      }
      if (f % 40 === 39) await tick();
    }
    // Logarithmieren mit relativem Boden, dann ueber 3 Abschnitte glaetten (unempfindlich gegen die Rasterlage)
    let mx = 0;
    for (let i = 0; i < F.length; i++) if (F[i] > mx) mx = F[i];
    const floor = mx * 1e-6 + 1e-12;
    for (let i = 0; i < F.length; i++) F[i] = Math.log(F[i] + floor);
    const G = new Float32Array(F.length);
    for (let f = 0; f < frames; f++) {
      const a = Math.max(0, f - 1), c = Math.min(frames - 1, f + 1);
      for (let b = 0; b < BANDS; b++) G[f * BANDS + b] = (F[a * BANDS + b] + F[f * BANDS + b] + F[c * BANDS + b]) / 3;
    }
    F.set(G);
    // Mittelwert je Band abziehen, Streuung bestimmen
    const mean = new Float64Array(BANDS);
    for (let f = 0; f < frames; f++) for (let b = 0; b < BANDS; b++) mean[b] += F[f * BANDS + b];
    let varSum = 0;
    for (let b = 0; b < BANDS; b++) mean[b] /= Math.max(1, frames);
    for (let f = 0; f < frames; f++) for (let b = 0; b < BANDS; b++) { const v = (F[f * BANDS + b] -= mean[b]); varSum += v * v; }
    const sd = Math.sqrt(varSum / Math.max(1, frames * BANDS)) || 1;
    return { F, frames, sd };
  }

  function refineEnd(x, s0, e0, search) {
    // Verschiebung von e, bei der das Stueck ab e dem Stueck ab s am besten gleicht
    const N = 2048;
    let best = 0, bestScore = -Infinity;
    for (let d = -search; d <= search; d += 1) {
      const e = e0 + d, s = s0;
      if (e < N || e + N >= x.length || s + N >= x.length) continue;
      let c = 0, n1 = 0, n2 = 0;
      for (let i = -N / 2; i < N / 2; i += 2) {
        const a = x[s + i] || 0, b = x[e + i];
        c += a * b; n1 += a * a; n2 += b * b;
      }
      const sc = c / Math.sqrt(n1 * n2 + 1e-12);
      if (sc > bestScore) { bestScore = sc; best = d; }
    }
    return { shift: best, score: bestScore };
  }

  function zeroCross(x, pos, range) {
    // naechster Nulldurchgang von negativ nach positiv
    for (let d = 0; d <= range; d++) {
      for (const p of d === 0 ? [pos] : [pos - d, pos + d]) {
        if (p > 0 && p < x.length && x[p - 1] <= 0 && x[p] > 0) return p;
      }
    }
    return pos;
  }

  /**
   * x: mono Float32Array, sr: Abtastrate. Liefert { cands: [{start, end, score}], info }.
   * start/end in Sekunden. score 0..1 (Aehnlichkeit der Umgebung von Loop-Anfang und -Ende).
   */
  async function findLoops(x, sr, opts = {}) {
    const dur = x.length / sr;
    const minLoop = opts.minLoop || 2;
    const max = opts.max || 20; // so viele Vorschlaege hoechstens, die besten zuerst
    if (dur < minLoop * 2 + 1) return { cands: [], info: { reason: 'short' } };
    // Rechenaufwand begrenzen: hoechstens ca. 2400 Abschnitte
    const hop = Math.max(1024, Math.ceil((x.length - 2048) / 2400 / 256) * 256);
    const { F, frames, sd } = await features(x, sr, hop);
    const fs = hop / sr; // Sekunden je Abschnitt
    const W = Math.max(6, Math.round(2.0 / fs)); // Vergleichsfenster ca. 2 s
    const half = Math.floor(W / 2);
    const apart = Math.max(3, Math.round(2 / fs));
    const minLen = Math.max(4, Math.round(minLoop / fs));
    const inv = 1 / (2 * 0.09 * sd * sd * BANDS); // scharfer Massstab: nur echte Wiederholungen erreichen hohe Werte

    // Fuer jeden Abstand (Lag) die Abstaende je Abschnitt bilden und per Summentabelle ueber das Fenster mitteln
    const cand = [];
    const pre = new Float64Array(frames + 1);
    for (let lag = minLen; lag < frames - 2 * half; lag++) {
      const cnt = frames - lag;
      for (let t = 0; t < cnt; t++) {
        const a = t * BANDS, b = (t + lag) * BANDS;
        let d2 = 0;
        for (let q = 0; q < BANDS; q++) { const v = F[a + q] - F[b + q]; d2 += v * v; }
        pre[t + 1] = pre[t] + d2;
      }
      // je Abstand die besten Startstellen (hoechstens 4, aus verschiedenen 2-s-Abschnitten; begrenzt den Speicher)
      const top = [];
      let blk = -1, bestS = -1, bestSc = 0.5;
      const keep = () => {
        if (bestS < 0) return;
        top.push({ s: bestS, e: bestS + lag, score: bestSc, len: lag });
        if (top.length > 4) { top.sort((p, q) => q.score - p.score); top.length = 4; }
      };
      for (let s0 = half; s0 + half <= cnt; s0++) {
        const k = Math.floor(s0 / apart);
        if (k !== blk) { keep(); blk = k; bestS = -1; bestSc = 0.5; }
        const score = Math.exp(-((pre[s0 + half] - pre[s0 - half]) / W) * inv);
        if (score > bestSc) { bestSc = score; bestS = s0; }
      }
      keep();
      for (const c of top) cand.push(c);
      if (lag % 10 === 0) await tick();
    }
    if (!cand.length) return { cands: [], info: { reason: 'none' } };
    // Bewertung: Aehnlichkeit, laengere Loops leicht bevorzugt
    for (const c of cand) c.rank = c.score + 0.04 * Math.log(c.len * fs);
    cand.sort((a, b) => b.rank - a.rank);
    const picked = [];
    const distinct = (c) => picked.every((p) => Math.abs(p.s - c.s) > apart || Math.abs(p.e - c.e) > apart);
    // zuerst Kandidaten mit verschiedener Laenge, dann auffuellen
    for (const c of cand) {
      if (picked.length >= 5) break;
      if (distinct(c) && picked.every((p) => Math.abs(p.len - c.len) / p.len > 0.05)) picked.push(c);
    }
    for (const c of cand) {
      if (picked.length >= max) break;
      if (!picked.includes(c) && distinct(c)) picked.push(c);
    }
    const cands = [];
    for (const c of picked) {
      let s0 = Math.round(c.s * hop + 1024), e0 = Math.round(c.e * hop + 1024);
      const r = refineEnd(x, s0, e0, hop);
      e0 += r.shift;
      const s1 = zeroCross(x, s0, 600);
      e0 += s1 - s0;
      const e1 = zeroCross(x, e0, 600);
      if (e1 - s1 < minLoop * sr * 0.8) continue;
      if (cands.some((k) => Math.abs(k.start - s1 / sr) < 0.1 && Math.abs(k.end - e1 / sr) < 0.1)) continue; // nach dem Feinabgleich gleich
      cands.push({ start: +(s1 / sr).toFixed(3), end: +(e1 / sr).toFixed(3), score: +Math.max(0, Math.min(1, (c.score + Math.max(0, r.score)) / 2)).toFixed(3) });
    }
    cands.sort((a, b) => b.score - a.score);
    return { cands, info: { hop: fs, frames } };
  }

  const api = { findLoops };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LoopFinder = api;
})(typeof self !== 'undefined' ? self : this);
