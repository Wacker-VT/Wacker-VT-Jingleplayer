'use strict';
// Audio-Host: spielt die Dateien ueber Web Audio (Windows-Standardausgang).
// Laeuft unsichtbar. Befehle kommen von der Engine, Ereignisse gehen zurueck.
(function () {
  const api = window.wvtAudio;
  // Je Ausgabegeraet ein eigener AudioContext (sinkId). Schluessel = Geraetename, '' = Windows-Standard.
  const entries = new Map(); // Name -> { ctx, master }
  let devices = []; // [{ id, label }]
  let labeled = false;
  let masterV = 1;
  let busG = 1; // Musik-Bus (Playlist): Lautstaerke mal Ducking
  let defaultOutput = '';
  let previewOutput = '';

  const cfg = new Map(); // id -> Einstellungen der Taste
  const buffers = new Map(); // Datei -> Promise<AudioBuffer>
  const voices = new Map(); // id -> Voice
  let tickTimer = null;
  let aud = null; // Vorhoeren

  const send = (e) => api.send(e);

  const isAsio = (l) => /^ASIO: /.test(l || '');

  function entryFor(label) {
    label = label || '';
    if (isAsio(label)) label = ''; // ASIO spielt der Kern, hier nur Windows-Geraete
    if (entries.has(label)) return entries.get(label);
    let ctx;
    if (!label) {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    } else {
      const d = devices.find((x) => x.label === label);
      if (!d) return entryFor(''); // Geraet fehlt: Standardausgang (die Oberflaeche warnt)
      try {
        ctx = new AudioContext({ latencyHint: 'interactive', sinkId: d.id });
      } catch (e) {
        return entryFor('');
      }
    }
    const master = ctx.createGain();
    master.gain.value = masterV;
    master.connect(ctx.destination);
    const bus = ctx.createGain();
    bus.gain.value = busG;
    bus.connect(master);
    const e = { ctx, master, bus, label, meter: makeMeter(ctx, master) };
    entries.set(label, e);
    return e;
  }
  const mainCtx = () => entryFor('').ctx;

  // ---------- Pegelmeter ----------
  // Misst je Ausgang hinter dem Master, vor der Begrenzung des Treibers. Vorhoeren laeuft am Master vorbei und zaehlt nicht mit.
  // Der Messpuffer ist viel laenger als der Takt, damit auch bei ausgelastetem Programm keine Spitze verloren geht.
  const METER_LEN = 16384;
  const METER_MS = 50;
  const meterBuf = new Float32Array(METER_LEN);
  let meterTimer = null;
  function makeMeter(ctx, master) {
    const input = ctx.createGain();
    input.channelCount = 2;
    input.channelCountMode = 'explicit';
    master.connect(input);
    const split = ctx.createChannelSplitter(2);
    input.connect(split);
    const an = [0, 1].map((c) => {
      const a = ctx.createAnalyser();
      a.fftSize = METER_LEN;
      split.connect(a, c);
      return a;
    });
    return { an, t: 0, on: false };
  }
  function meterPeak(a, n) {
    a.getFloatTimeDomainData(meterBuf);
    let p = 0;
    for (let i = METER_LEN - n; i < METER_LEN; i++) { const v = Math.abs(meterBuf[i]); if (v > p) p = v; }
    return p;
  }
  function ensureMeter() {
    if (meterTimer) return;
    meterTimer = setInterval(() => {
      const busy = new Set();
      voices.forEach((v) => busy.add(v.entry));
      const list = [];
      entries.forEach((e) => {
        const m = e.meter, now = e.ctx.currentTime;
        if (!busy.has(e) && !m.on) return;
        if (!m.on) { m.on = true; m.t = now; }
        const n = Math.min(METER_LEN, Math.ceil((now - m.t) * e.ctx.sampleRate) + 256);
        m.t = now;
        const l = meterPeak(m.an[0], n), r = meterPeak(m.an[1], n);
        if (!busy.has(e) && l < 1e-4 && r < 1e-4) m.on = false; // ausgeklungen: einmal Stille melden
        list.push({ o: e.label, l, r });
      });
      if (list.length) send({ t: 'level', list });
      else { clearInterval(meterTimer); meterTimer = null; }
    }, METER_MS);
  }

  async function listDevices() {
    const get = async () => {
      const all = await navigator.mediaDevices.enumerateDevices();
      return all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
    };
    let list = [];
    try {
      list = await get();
      if (list.length && list.some((d) => !d.label)) {
        // Ohne Medien-Erlaubnis liefert Chromium keine Namen: einmal kurz das Mikrofon oeffnen
        try {
          const st = await navigator.mediaDevices.getUserMedia({ audio: true });
          st.getTracks().forEach((t) => t.stop());
          list = await get();
        } catch (e) {}
      }
    } catch (e) {}
    devices = list.filter((d) => d.label).map((d) => ({ id: d.deviceId, label: d.label }));
    labeled = list.length === 0 || devices.length === list.length;
    // Kontexte verschwundener Geraete verwerfen
    for (const [label, e] of [...entries]) {
      if (label && !devices.some((d) => d.label === label)) {
        for (const [id, v] of [...voices]) if (v.entry === e) killVoice(id, true);
        entries.delete(label);
        try { e.ctx.close(); } catch (err) {}
      }
    }
    send({ t: 'devices', list: devices, labeled });
  }

  const dbToGain = (db) => Math.pow(10, db / 20);

  function loadBuffer(file) {
    if (!buffers.has(file)) {
      buffers.set(file, api.readFile(file).then((ab) => mainCtx().decodeAudioData(ab)));
      buffers.get(file).catch(() => buffers.delete(file));
    }
    return buffers.get(file);
  }

  // Kurvenverlauf fuer die Wellenform (je Bin Minimum und Maximum)
  function peaksOf(buf, bins = 600) {
    const n = buf.length, ch = buf.numberOfChannels;
    const out = new Array(bins * 2);
    const per = n / bins;
    const data = [];
    for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
    for (let b = 0; b < bins; b++) {
      const a = Math.floor(b * per), z = Math.max(a + 1, Math.floor((b + 1) * per));
      let mn = 0, mx = 0;
      const step = Math.max(1, Math.floor((z - a) / 64));
      for (let c = 0; c < ch; c++) {
        for (let i = a; i < z; i += step) {
          const v = data[c][i];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
      }
      out[b * 2] = Math.round(mn * 1000) / 1000;
      out[b * 2 + 1] = Math.round(mx * 1000) / 1000;
    }
    return out;
  }

  // 32-bit-Float-WAV (Stereo) fuer den ASIO-Kern schreiben
  const pcmDone = new Map(); // Datei -> Promise<Pfad>
  function wavBytes(buf) {
    const n = buf.length, ch = 2, sr = buf.sampleRate;
    const dataLen = n * ch * 4;
    const ab = new ArrayBuffer(44 + dataLen);
    const dv = new DataView(ab);
    const str = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + dataLen, true); str(8, 'WAVE'); str(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 3, true); dv.setUint16(22, ch, true); dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * ch * 4, true); dv.setUint16(32, ch * 4, true); dv.setUint16(34, 32, true);
    str(36, 'data'); dv.setUint32(40, dataLen, true);
    const l = buf.getChannelData(0), r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l;
    const f = new Float32Array(ab, 44, n * ch);
    for (let i = 0; i < n; i++) { f[i * 2] = l[i]; f[i * 2 + 1] = r[i]; }
    return ab;
  }
  function ensurePcm(file) {
    if (!api.writeTemp) return Promise.reject(new Error('nopcm'));
    if (!pcmDone.has(file)) {
      pcmDone.set(file, loadBuffer(file).then((buf) => api.writeTemp(file, wavBytes(buf))).then((p) => {
        send({ t: 'pcm', file, path: p });
        return p;
      }));
      pcmDone.get(file).catch(() => pcmDone.delete(file));
    }
    return pcmDone.get(file);
  }

  function preload(id) {
    const c = cfg.get(id);
    if (!c) return;
    loadBuffer(c.file).then(
      (buf) => {
        const done = () => {
          send({ t: 'loaded', id, file: c.file, ok: true, dur: buf.duration, peaks: peaksOf(buf) });
          if (c.measure) measureLoud(id);
        };
        if (isAsio(c.output)) ensurePcm(c.file).then(done, done); // PCM vor 'geladen' bereitstellen
        else done();
      },
      (err) => send({ t: 'loaded', id, file: c.file, ok: false, dur: 0, err: err && err.message ? err.message : 'decode' })
    );
  }

  // Lautheit der Taste (im Bereich Start..Ende) messen und melden
  const loudSeq = new Map();
  function measureLoud(id) {
    const c = cfg.get(id);
    if (!c || !window.Loudness || String(id).startsWith('pl:')) return;
    const file = c.file, from = c.inPoint || 0, to = c.outPoint || 0;
    const seq = (loudSeq.get(id) || 0) + 1;
    loudSeq.set(id, seq);
    loadBuffer(file).then((buf) => {
      const ch = [];
      for (let k = 0; k < buf.numberOfChannels; k++) ch.push(buf.getChannelData(k));
      return window.Loudness.measureAsync(ch, buf.sampleRate, from, to);
    }).then((r) => {
      if (loudSeq.get(id) !== seq) return; // neuere Messung folgt
      send({ t: 'loudness', id, file, from, to, lufs: r.lufs, peak: r.peak, short: r.short });
    }).catch(() => {});
  }

  // Bereiche gegen die Dateilaenge pruefen
  function ranges(c, dur) {
    const inP = Math.min(Math.max(0, c.inPoint || 0), Math.max(0, dur - 0.01));
    const outP = c.outPoint > inP + 0.01 ? Math.min(c.outPoint, dur) : dur;
    const region = !!c.loopRegion && c.loopStart >= inP && c.loopEnd <= outP + 1e-6 && c.loopEnd - c.loopStart >= 0.05;
    return { inP, outP, region, ls: c.loopStart || 0, le: Math.min(c.loopEnd || 0, outP) };
  }

  function voicePos(v, now) {
    const el = Math.max(0, now - v.t0);
    if (v.region) {
      if (v.looping) {
        const pre = v.ls - v.inP, L = v.le - v.ls;
        return el < pre ? v.inP + el : v.ls + ((el - pre) % L);
      }
      return Math.min(v.outP, v.exitPos + (now - v.exitT));
    }
    if (v.loop) return v.inP + (el % (v.outP - v.inP));
    return Math.min(v.outP, v.inP + el);
  }

  function ensureTick() {
    if (tickTimer || !voices.size) return;
    tickTimer = setInterval(() => {
      if (!voices.size) {
        clearInterval(tickTimer);
        tickTimer = null;
        return;
      }
      const out = [];
      voices.forEach((v, id) => {
        const now = v.entry.ctx.currentTime;
        out.push({ id, seq: v.seq, pos: Math.max(0, voicePos(v, now) - v.inP), dur: v.outP - v.inP, fading: v.fading, looping: v.region && v.looping });
      });
      send({ t: 'tick', voices: out });
    }, 100);
  }

  function stopSrc(v, at) {
    // Stopp nie spaeter ansetzen als schon geplant
    const when = v.stopAt == null ? at : Math.min(v.stopAt, at);
    v.stopAt = when;
    try { v.src.stop(when); } catch (e) {}
  }

  async function play(id, seq) {
    const c = cfg.get(id);
    if (!c) return send({ t: 'error', id, seq, err: 'unknown' });
    let buf;
    try {
      buf = await loadBuffer(c.file);
    } catch (e) {
      return send({ t: 'error', id, seq, err: 'decode' });
    }
    const entry = entryFor(c.output);
    const ctx = entry.ctx;
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});
    killVoice(id, false);
    const r = ranges(c, buf.duration);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (r.region) {
      src.loop = true; src.loopStart = r.ls; src.loopEnd = r.le;
    } else if (c.loop) {
      src.loop = true; src.loopStart = r.inP; src.loopEnd = r.outP;
    }
    const g = ctx.createGain();
    const target = dbToGain(c.gainDb || 0);
    const now = ctx.currentTime;
    if (c.fadeIn > 0) {
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(target, now + c.fadeIn);
    } else {
      g.gain.setValueAtTime(target, now);
    }
    src.connect(g);
    g.connect(c.bus ? entry.bus : entry.master);
    const v = { id, seq, entry, src, g, t0: now, inP: r.inP, outP: r.outP, region: r.region, ls: r.ls, le: r.le, looping: r.region, loop: !!c.loop, fading: false, stopAt: null, exitPos: 0, exitT: 0 };
    voices.set(id, v);
    src.onended = () => {
      if (voices.get(id) === v) {
        voices.delete(id);
        send({ t: 'ended', id, seq });
      }
      try { g.disconnect(); } catch (e) {}
    };
    src.start(now, r.inP);
    if (!r.region && !c.loop) stopSrc(v, now + (r.outP - r.inP));
    send({ t: 'started', id, seq, dur: r.outP - r.inP });
    ensureTick();
    ensureMeter();
  }

  // Aus dem Loop-Bereich herauslaufen: danach bis zum Out-Punkt (bzw. Ende) weiterspielen
  function exitLoop(id) {
    const v = voices.get(id);
    if (!v || !v.region || !v.looping) return;
    const now = v.entry.ctx.currentTime;
    v.exitPos = voicePos(v, now);
    v.exitT = now;
    v.looping = false;
    v.src.loop = false;
    stopSrc(v, now + Math.max(0, v.outP - v.exitPos) + 0.02);
  }

  function killVoice(id, report) {
    const v = voices.get(id);
    if (!v) return;
    voices.delete(id);
    v.src.onended = null;
    try { v.src.stop(); } catch (e) {}
    try { v.g.disconnect(); } catch (e) {}
    if (report) send({ t: 'ended', id, seq: v.seq });
  }

  // Weicher Fade: Pegel faellt in dB mit Cosinus-Verlauf (leiser Anfang, kein Sprung)
  function fadeCurve(v0, n) {
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = i / (n - 1);
      const sm = (1 - Math.cos(Math.PI * s)) / 2;
      c[i] = v0 * Math.pow(10, (-60 * sm) / 20);
    }
    c[n - 1] = 0;
    return c;
  }

  function stop(id, fade) {
    const v = voices.get(id);
    if (!v) return;
    if (!(fade > 0)) return killVoice(id, true);
    if (v.fading) return;
    const now = v.entry.ctx.currentTime;
    v.fading = true;
    const gp = v.g.gain;
    let v0;
    if (gp.cancelAndHoldAtTime) {
      gp.cancelAndHoldAtTime(now);
      v0 = gp.value;
    } else {
      v0 = gp.value;
      gp.cancelScheduledValues(now);
      gp.setValueAtTime(v0, now);
    }
    gp.setValueAtTime(v0, now);
    gp.setValueCurveAtTime(fadeCurve(Math.max(v0, 1e-6), Math.max(64, Math.min(2048, Math.round(fade * 100)))), now, fade);
    stopSrc(v, now + fade + 0.03);
  }

  // ---------- Loop-Vorschlag ----------
  // Sucht nur zwischen from und to (Sekunden, to 0 = Dateiende)
  async function analyze(id, file, from, to, seq) {
    try {
      const buf = await loadBuffer(file);
      const ch = buf.numberOfChannels, n = buf.length;
      const f = Math.max(1, Math.floor(buf.sampleRate / 22050));
      const a0 = Math.min(n, Math.max(0, Math.round((from || 0) * buf.sampleRate)));
      const a1 = to > 0 ? Math.min(n, Math.round(to * buf.sampleRate)) : n;
      const m = Math.max(0, Math.floor((a1 - a0) / f));
      const x = new Float32Array(m);
      for (let c = 0; c < ch; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < m; i++) {
          let s = 0;
          for (let k = 0; k < f; k++) s += d[a0 + i * f + k];
          x[i] += s / f / ch;
        }
      }
      const r = await window.LoopFinder.findLoops(x, buf.sampleRate / f);
      const t0 = a0 / buf.sampleRate, t1 = a1 / buf.sampleRate;
      const abs = (v) => Math.min(t1, Math.max(t0, Math.round((v + t0) * 1000) / 1000));
      const cands = r.cands.filter((c) => c.score >= 0.5).map((c) => ({ start: abs(c.start), end: abs(c.end), score: c.score }));
      send({ t: 'analysis', id, file, seq, ok: true, cands, info: r.info });
    } catch (e) {
      send({ t: 'analysis', id, file, seq, ok: false, err: e && e.message ? e.message : 'analysis' });
    }
  }

  // ---------- Vorhoeren (eigener Ausgang, ohne Master und Panik) ----------
  function previewEntry() {
    if (!previewOutput) return null;
    return previewOutput === '@main' ? entryFor('') : entryFor(previewOutput);
  }

  function audPos(a) {
    const el = Math.max(0, a.entry.ctx.currentTime - a.t0);
    const raw = a.from + el;
    if (a.looping && raw >= a.le) return a.ls + ((raw - a.ls) % (a.le - a.ls));
    return Math.min(raw, a.hi);
  }

  function auditionStop(fast, silent) {
    const a = aud;
    if (!a) return;
    aud = null;
    clearInterval(a.timer);
    try { a.src.onended = null; } catch (e) {}
    const now = a.entry.ctx.currentTime;
    if (fast) {
      // kurzer Fade gegen Knacken beim Springen
      try { a.g.gain.cancelScheduledValues(now); a.g.gain.setValueAtTime(a.g.gain.value, now); a.g.gain.linearRampToValueAtTime(0, now + 0.01); } catch (e) {}
      try { a.src.stop(now + 0.012); } catch (e) {}
      setTimeout(() => { try { a.g.disconnect(); } catch (e) {} }, 60);
    } else {
      try { a.src.stop(); } catch (e) {}
      try { a.g.disconnect(); } catch (e) {}
    }
    if (!silent) send({ t: 'auditionPos', pos: audPos(a), dur: a.buf.duration, playing: false });
  }

  async function audition(m) {
    auditionStop(true, true); // Ersetzen beim Springen: kein 'beendet' melden
    const entry = previewEntry();
    if (!entry) return;
    let buf;
    try { buf = await loadBuffer(m.file); } catch (e) { return; }
    const ctx = entry.ctx;
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});
    auditionStop(true, true); // ein zweiter Aufruf waehrend des Ladens
    const dur = buf.duration;
    const hi = m.hi > 0.01 ? Math.min(m.hi, dur) : dur;
    const from = Math.max(0, Math.min(m.from || 0, Math.max(0, hi - 0.01)));
    const ls = Math.max(0, m.loopStart || 0);
    const le = Math.min(m.loopEnd || 0, dur);
    const looping = le - ls >= 0.05 && from < le;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (looping) { src.loop = true; src.loopStart = ls; src.loopEnd = le; }
    const g = ctx.createGain();
    const now = ctx.currentTime;
    const target = dbToGain(m.gainDb || 0);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(target, now + 0.01);
    src.connect(g);
    g.connect(ctx.destination); // Vorhoeren geht nie ueber den Master-Regler
    src.start(now, from);
    if (!looping) { try { src.stop(now + (hi - from)); } catch (e) {} }
    const a = { entry, src, g, buf, from, hi, ls, le, looping, t0: now, timer: null };
    aud = a;
    a.timer = setInterval(() => {
      if (aud !== a) return;
      send({ t: 'auditionPos', pos: audPos(a), dur, playing: true });
    }, 60);
    src.onended = () => {
      if (aud === a) {
        aud = null;
        clearInterval(a.timer);
        try { g.disconnect(); } catch (e) {}
        send({ t: 'auditionPos', pos: hi, dur, playing: false });
      }
    };
    send({ t: 'auditionPos', pos: from, dur, playing: true });
  }

  api.onCmd((m) => {
    switch (m.t) {
      case 'sync': {
        const next = new Map();
        (m.buttons || []).forEach((b) => next.set(b.id, b));
        const changed = [];
        const remeasure = [];
        next.forEach((b, id) => {
          const old = cfg.get(id);
          if (!old || old.file !== b.file || (isAsio(b.output) && !isAsio(old.output))) changed.push(id);
          else if (b.measure && ((old.inPoint || 0) !== (b.inPoint || 0) || (old.outPoint || 0) !== (b.outPoint || 0))) remeasure.push(id);
        });
        cfg.clear();
        next.forEach((b, id) => cfg.set(id, b));
        for (const id of [...voices.keys()]) if (!cfg.has(id)) killVoice(id, true);
        changed.forEach(preload);
        remeasure.forEach(measureLoud);
        const used = new Set([...cfg.values()].map((b) => b.file));
        for (const f of [...pcmDone.keys()]) if (!used.has(f)) pcmDone.delete(f);
        for (const f of [...buffers.keys()]) if (!used.has(f)) buffers.delete(f);
        masterV = Number.isFinite(m.master) ? m.master : 1;
        entries.forEach((e) => e.master.gain.setTargetAtTime(masterV, e.ctx.currentTime, 0.01));
        defaultOutput = m.defaultOutput || '';
        previewOutput = m.previewOutput || '';
        // Ausgaenge vorbereiten, damit der erste Tastendruck ohne Verzoegerung klingt
        new Set([...cfg.values()].map((b) => b.output || '').concat([''], previewOutput && previewOutput !== '@main' ? [previewOutput] : [])).forEach((o) => {
          const e = entryFor(o);
          if (e.ctx.state !== 'running') e.ctx.resume().catch(() => {});
        });
        break;
      }
      case 'play': play(m.id, m.seq); break;
      case 'stop': stop(m.id, m.fade); break;
      case 'exit': exitLoop(m.id); break;
      case 'stopAll': if (previewOutput === '@main') auditionStop(true); [...voices.keys()].forEach((id) => stop(id, m.fade)); break;
      case 'master':
        masterV = m.v;
        entries.forEach((e) => e.master.gain.setTargetAtTime(m.v, e.ctx.currentTime, 0.01));
        break;
      case 'bus': {
        busG = Number.isFinite(m.gain) ? m.gain : 1;
        const ramp = Math.max(0, Number(m.ramp) || 0);
        entries.forEach((e) => {
          const gp = e.bus.gain, now = e.ctx.currentTime;
          const cur = gp.value;
          gp.cancelScheduledValues(now);
          gp.setValueAtTime(cur, now);
          if (ramp > 0.001) gp.linearRampToValueAtTime(busG, now + ramp);
          else gp.setValueAtTime(busG, now);
        });
        break;
      }
      case 'analyze': analyze(m.id, m.file, m.from, m.to, m.seq); break;
      case 'measure': measureLoud(m.id); break;
      case 'audition': audition(m); break;
      case 'preparePcm': ensurePcm(m.file).catch(() => {}); break;
      case 'auditionStop': auditionStop(true); break;
      default: break;
    }
  });

  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => listDevices());
  }
  listDevices().then(() => {
    entryFor('').ctx.resume().catch(() => {});
    send({ t: 'ready' });
  });
})();
