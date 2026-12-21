'use strict';
// Lautheitsmessung nach ITU-R BS.1770 / EBU R128 (LUFS). Reine Rechenlogik ohne Browser- oder Node-Abhaengigkeit
// (laeuft im Audio-Host und in den Tests).
// - K-Gewichtung (Hochton-Anhebung + Hochpass), 400-ms-Bloecke mit 75 % Ueberlappung
// - Gating: absolut -70 LUFS, relativ -10 LU
// - Kurze Bereiche (< 400 ms): Messung ohne Gating ueber den ganzen Bereich
// - Spitzenpegel ist der Sample-Spitzenwert (kein True Peak)
(function (root) {
  // Biquad-Koeffizienten der K-Gewichtung fuer beliebige Abtastrate (wie ebur128 / pyloudnorm)
  function kFilters(fs) {
    const f0s = 1681.974450955533, G = 3.999843853973347, Qs = 0.7071752369554196;
    let K = Math.tan((Math.PI * f0s) / fs);
    const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Qs + K * K;
    const shelf = {
      b0: (Vh + (Vb * K) / Qs + K * K) / a0,
      b1: (2 * (K * K - Vh)) / a0,
      b2: (Vh - (Vb * K) / Qs + K * K) / a0,
      a1: (2 * (K * K - 1)) / a0,
      a2: (1 - K / Qs + K * K) / a0,
    };
    const f0h = 38.13547087602444, Qh = 0.5003270373238773;
    K = Math.tan((Math.PI * f0h) / fs);
    a0 = 1 + K / Qh + K * K;
    const hp = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Qh + K * K) / a0 };
    return [shelf, hp];
  }

  // Kanalgewichte: L R C LFE Ls Rs (LFE zaehlt nicht, Surround +1,5 dB); Mono und Stereo gewichten 1
  const WEIGHTS = [1, 1, 1, 0, 1.41, 1.41];

  // channels: Array von Float32Array, from/to in Sekunden. Liefert { lufs, peak, short } (lufs null bei Stille)
  function* core(channels, sampleRate, from, to) {
    const n = channels.length ? channels[0].length : 0;
    const a = Math.max(0, Math.min(n, Math.floor((Number(from) || 0) * sampleRate)));
    const z = to > 0 ? Math.max(a, Math.min(n, Math.floor(to * sampleRate))) : n;
    const len = z - a;
    if (len <= 0) return { lufs: null, peak: null, short: true };
    const filters = kFilters(sampleRate);
    const used = Math.min(channels.length, 6);
    // Quadrat des K-gewichteten Signals, je Kanal gewichtet und summiert
    const power = new Float64Array(len);
    let peak = 0;
    for (let c = 0; c < used; c++) {
      const w = channels.length === 1 || channels.length === 2 ? 1 : WEIGHTS[c];
      const d = channels[c];
      for (let i = a; i < z; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; }
      if (!w) continue;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, v1 = 0, v2 = 0;
      const s = filters[0], h = filters[1];
      for (let i = 0; i < len; i++) {
        if ((i & 0x7ffff) === 0 && i) yield;
        const x = d[a + i];
        const y = s.b0 * x + s.b1 * x1 + s.b2 * x2 - s.a1 * y1 - s.a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        const o = h.b0 * y + h.b1 * u1 + h.b2 * u2 - h.a1 * v1 - h.a2 * v2;
        u2 = u1; u1 = y; v2 = v1; v1 = o;
        power[i] += w * o * o;
      }
    }
    const peakDb = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
    const toLufs = (ms) => -0.691 + 10 * Math.log10(ms);
    const block = Math.round(0.4 * sampleRate), hop = Math.round(0.1 * sampleRate);
    if (len < block) {
      let s = 0;
      for (let i = 0; i < len; i++) s += power[i];
      const ms = s / len;
      return { lufs: ms > 0 ? toLufs(ms) : null, peak: Number.isFinite(peakDb) ? peakDb : null, short: true };
    }
    // Summen ueber Bloecke per Prefix-Summe
    const pre = new Float64Array(len + 1);
    for (let i = 0; i < len; i++) pre[i + 1] = pre[i] + power[i];
    const blocks = [];
    for (let st = 0; st + block <= len; st += hop) blocks.push((pre[st + block] - pre[st]) / block);
    const abs = blocks.filter((m) => m > 0 && toLufs(m) > -70);
    if (!abs.length) return { lufs: null, peak: Number.isFinite(peakDb) ? peakDb : null, short: false };
    const mean = (arr) => arr.reduce((p, q) => p + q, 0) / arr.length;
    const rel = toLufs(mean(abs)) - 10;
    const gated = abs.filter((m) => toLufs(m) > rel);
    const use = gated.length ? gated : abs;
    return { lufs: toLufs(mean(use)), peak: Number.isFinite(peakDb) ? peakDb : null, short: false };
  }

  function measure(channels, sampleRate, from, to) {
    const it = core(channels, sampleRate, from, to);
    let r;
    do r = it.next(); while (!r.done);
    return r.value;
  }

  // Wie measure, gibt aber zwischendurch den Thread frei (laengere Dateien blockieren den Audio-Host nicht)
  function measureAsync(channels, sampleRate, from, to) {
    return new Promise((resolve, reject) => {
      const it = core(channels, sampleRate, from, to);
      const step = () => {
        try {
          const r = it.next();
          if (r.done) resolve(r.value);
          else setTimeout(step, 0);
        } catch (e) { reject(e); }
      };
      step();
    });
  }

  // Korrektur in dB, um `target` LUFS zu erreichen. Verstaerkung wird durch den Spitzenpegel begrenzt
  // (kein Uebersteuern); Absenken ist immer erlaubt. Liefert { db, limited }.
  function correction(lufs, peak, target) {
    if (!Number.isFinite(lufs) || !Number.isFinite(target)) return { db: 0, limited: false };
    let db = target - lufs;
    let limited = false;
    if (db > 0) {
      const room = Number.isFinite(peak) ? Math.max(0, -peak - 0.1) : 24;
      if (db > room) { db = room; limited = true; }
    }
    db = Math.max(-40, Math.min(24, db));
    return { db: Math.round(db * 100) / 100, limited };
  }

  const api = { measure, measureAsync, correction, kFilters };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Loudness = api;
})(typeof self !== 'undefined' ? self : this);
