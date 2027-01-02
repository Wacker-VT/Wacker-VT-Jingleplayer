'use strict';
const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/loudness');
const cfgLib = require('../src/config');
const protocol = require('../src/protocol');
const { makeEngine, withButtons } = require('./helpers');

function sine(sr, sec, amp, f = 1000, ch = 2) {
  const n = Math.round(sr * sec);
  const out = [];
  for (let c = 0; c < ch; c++) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = amp * Math.sin((2 * Math.PI * f * i) / sr);
    out.push(a);
  }
  return out;
}

test('Lautheit: Sinus 1 kHz, Stereo, Amplitude 0,1 (= -20,0 LUFS, K-Filter +0,7 dB bei 1 kHz) bei verschiedenen Abtastraten', () => {
  for (const sr of [44100, 48000, 96000]) {
    const r = L.measure(sine(sr, 3, 0.1), sr, 0, 0);
    assert.ok(Math.abs(r.lufs - -20.0) < 0.15, `${sr}: ${r.lufs}`);
    assert.ok(Math.abs(r.peak - -20) < 0.05, `${sr}: ${r.peak}`);
    assert.strictEqual(r.short, false);
  }
});

test('Lautheit: Pegel verdoppelt = +6 dB, Mono = halbe Energie von Stereo', () => {
  const a = L.measure(sine(48000, 2, 0.05), 48000, 0, 0).lufs;
  const b = L.measure(sine(48000, 2, 0.1), 48000, 0, 0).lufs;
  assert.ok(Math.abs(b - a - 6.02) < 0.05);
  const m = L.measure(sine(48000, 2, 0.1, 1000, 1), 48000, 0, 0).lufs;
  assert.ok(Math.abs(b - m - 3.01) < 0.05);
});

test('Lautheit: Stille und Pausen (Gating), Bereich, kurze Clips', () => {
  assert.strictEqual(L.measure([new Float32Array(48000), new Float32Array(48000)], 48000, 0, 0).lufs, null);
  // 2 s Ton, 2 s Stille: Pausen zaehlen nicht (Gating), Wert wie beim reinen Ton
  const tone = sine(48000, 2, 0.1);
  const mix = tone.map((a) => { const o = new Float32Array(48000 * 4); o.set(a); return o; });
  const g = L.measure(mix, 48000, 0, 0).lufs, t0 = L.measure(tone, 48000, 0, 0).lufs;
  assert.ok(Math.abs(g - t0) < 0.5, `${g} ${t0}`);
  // Bereich nur die Stille: keine Lautheit
  assert.strictEqual(L.measure(mix, 48000, 2.2, 3.9).lufs, null);
  // Kurzer Clip: ungegatet, als kurz markiert
  const s = L.measure(sine(44100, 0.3, 0.1), 44100, 0, 0);
  assert.strictEqual(s.short, true);
  assert.ok(Math.abs(s.lufs - -20.0) < 0.5);
});

test('Lautheit: Korrektur zum Ziel, Begrenzung durch den Spitzenpegel', () => {
  assert.deepStrictEqual(L.correction(-30, -10, -23), { db: 7, limited: false });
  assert.deepStrictEqual(L.correction(-16, -3, -23), { db: -7, limited: false }); // Absenken immer erlaubt
  const c = L.correction(-40, -6, -23); // +17 dB gewuenscht, aber nur 5,9 dB Luft bis 0 dBFS
  assert.strictEqual(c.limited, true);
  assert.ok(Math.abs(c.db - 5.9) < 0.01);
  assert.deepStrictEqual(L.correction(null, null, -23), { db: 0, limited: false });
});

test('Konfiguration: Lautheit-Cache je Taste und Einstellungen', () => {
  assert.strictEqual(cfgLib.cleanButton({}, 'a').loud, null);
  assert.strictEqual(cfgLib.cleanButton({ loud: 'quatsch' }, 'a').loud, null);
  const l = cfgLib.cleanButton({ loud: { lufs: -20.123, peak: -3, file: 'C:\\a.wav', mtime: 1700000000000, size: 1234, from: 1, to: 2, auto: 3.5 } }, 'a').loud;
  assert.deepStrictEqual(l, { lufs: -20.12, peak: -3, short: false, file: 'C:\\a.wav', mtime: 1700000000000, size: 1234, from: 1, to: 2, auto: 3.5 });
  assert.strictEqual(cfgLib.cleanButton({ loud: { lufs: null, peak: null, file: 'x' } }, 'a').loud.lufs, null); // Stille: gueltig
  assert.strictEqual(cfgLib.cleanButton({ loud: { file: 'x' } }, 'a').loud, null); // ohne Messwert ungueltig
  const s = cfgLib.cleanSettings({});
  assert.strictEqual(s.normalize, false);
  assert.strictEqual(s.normalizeTarget, -23);
  assert.strictEqual(s.normalizeAsk, true);
  assert.strictEqual(cfgLib.cleanSettings({ normalizeTarget: 5 }).normalizeTarget, -6);
});

function lastSync(sent) {
  const syncs = sent.filter((m) => m.t === 'sync' && m.buttons);
  return syncs[syncs.length - 1];
}
const loudMsg = (engine, id, lufs, peak) => engine.onAudio({ t: 'loudness', id, file: engine.cfg.buttons[id].file, from: engine.cfg.buttons[id].inPoint, to: engine.cfg.buttons[id].outPoint, lufs, peak, short: false });

test('Engine: Angleichen traegt den Wert in gainDb ein, kein getrennter Offset', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B']);
  loudMsg(engine, 'a', -31, -12); loudMsg(engine, 'b', -16, -3);
  assert.strictEqual(engine.cfg.buttons.a.gainDb, 0); // Messen allein aendert nichts
  assert.strictEqual(lastSync(sent).buttons.find((x) => x.id === 'a').gainDb, 0);
  assert.deepStrictEqual(engine.normalizeButton('a'), { ok: true, applied: true });
  assert.strictEqual(engine.cfg.buttons.a.gainDb, 8);
  assert.strictEqual(engine.cfg.buttons.a.loud.auto, 8);
  assert.strictEqual(lastSync(sent).buttons.find((x) => x.id === 'a').gainDb, 8); // der Host bekommt genau diesen Wert
  engine.normalizeButton('b');
  assert.strictEqual(engine.cfg.buttons.b.gainDb, -7);
  engine.updateSettings({ normalizeTarget: -18 }); // aendert nichts von selbst
  assert.strictEqual(engine.cfg.buttons.b.gainDb, -7);
  engine.normalizeButton('b');
  assert.strictEqual(engine.cfg.buttons.b.gainDb, -2);
});

test('Engine: Anheben wird vom Spitzenpegel begrenzt und auf den Bereich des Feldes', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  loudMsg(engine, 'a', -40, -6);
  engine.normalizeButton('a');
  assert.strictEqual(engine.cfg.buttons.a.gainDb, 5.9);
  assert.strictEqual(engine.snapshot().loudness.a.limited, true);
  loudMsg(engine, 'a', -3, -0.1);
  engine.normalizeButton('a');
  assert.strictEqual(engine.cfg.buttons.a.gainDb, -20);
});

test('Engine: Angleichen vor der Messung wartet auf das Ergebnis', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  assert.deepStrictEqual(engine.normalizeButton('a'), { ok: true, applied: false });
  assert.deepStrictEqual(sent[sent.length - 1], { t: 'measure', id: 'a' });
  assert.strictEqual(engine.cfg.buttons.a.gainDb, 0);
  loudMsg(engine, 'a', -28, -10);
  assert.strictEqual(engine.cfg.buttons.a.gainDb, 5);
});

test('Engine: neue Tasten werden je nach Wahl beim Hinzufuegen angeglichen', () => {
  const { engine, loadAll } = makeEngine();
  const r = engine.addButtons({ files: ['C:\\x.wav', 'C:\\y.wav'], normalize: 'on' });
  loadAll();
  loudMsg(engine, r.added[0], -33, -15);
  assert.strictEqual(engine.cfg.buttons[r.added[0]].gainDb, 10);
  const r2 = engine.addButtons({ files: ['C:\\z.wav'], normalize: 'off' });
  loadAll();
  loudMsg(engine, r2.added[0], -33, -15);
  assert.strictEqual(engine.cfg.buttons[r2.added[0]].gainDb, 0);
  engine.updateSettings({ normalize: true });
  const r3 = engine.addButtons({ files: ['C:\\q.wav'] }); // leer = wie global
  loadAll();
  loudMsg(engine, r3.added[0], -33, -15);
  assert.strictEqual(engine.cfg.buttons[r3.added[0]].gainDb, 10);
});

test('Engine: Start/Ende aendern rechnet neu, aber nicht nach Handkorrektur', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B']);
  loudMsg(engine, 'a', -31, -12); loudMsg(engine, 'b', -31, -12);
  engine.normalizeButton('a'); engine.normalizeButton('b');
  engine.updateButton('b', { gainDb: 6 }); // von Hand angepasst
  engine.updateButton('a', { inPoint: 1 });
  engine.updateButton('b', { inPoint: 1 });
  loudMsg(engine, 'a', -25, -10);
  loudMsg(engine, 'b', -25, -10);
  assert.strictEqual(engine.cfg.buttons.a.gainDb, 2); // neu berechnet
  assert.strictEqual(engine.cfg.buttons.b.gainDb, 6); // Handwert bleibt
});

test('Engine: alle angleichen, optional nur Tasten ohne Wert', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B', 'C']);
  loudMsg(engine, 'a', -31, -12); loudMsg(engine, 'b', -31, -12); loudMsg(engine, 'c', -31, -12);
  engine.updateButton('b', { gainDb: -3 });
  assert.deepStrictEqual(engine.normalizeAll({ onlyUnset: true }), { ok: true, applied: 2, pending: 0, skipped: 1, ids: ['a', 'c'] });
  assert.strictEqual(engine.cfg.buttons.b.gainDb, -3);
  assert.deepStrictEqual(engine.normalizeAll({}), { ok: true, applied: 3, pending: 0, skipped: 0, ids: ['a', 'b', 'c'] });
  assert.strictEqual(engine.cfg.buttons.b.gainDb, 8);
});

test('Engine: gespeicherte Messung wird beim Start uebernommen, sonst gemessen', () => {
  const stat = { mtime: 111, size: 222 };
  const { engine, sent, loadAll } = makeEngine({ fileStat: () => stat });
  withButtons(engine, loadAll, ['A']);
  assert.strictEqual(lastSync(sent).buttons[0].measure, true);
  loudMsg(engine, 'a', -20, -5);
  assert.strictEqual(engine.cfg.buttons.a.loud.mtime, 111);
  const cfg = JSON.parse(JSON.stringify(engine.cfg));
  // neuer Start mit gleicher Datei: keine Messung noetig
  const e2 = makeEngine({ config: cfg, fileStat: () => stat });
  assert.strictEqual(lastSync(e2.sent).buttons[0].measure, false);
  assert.strictEqual(e2.engine.snapshot().loudness.a.lufs, -20);
  // Datei geaendert: neu messen
  const e3 = makeEngine({ config: cfg, fileStat: () => ({ mtime: 999, size: 222 }) });
  assert.strictEqual(lastSync(e3.sent).buttons[0].measure, true);
  assert.strictEqual(e3.engine.snapshot().loudness.a, undefined);
});

test('Engine: veraltete Messungen werden ignoriert, Fortschritt und BUTTONS zeigen den Stand', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B']);
  assert.deepStrictEqual(engine.snapshot().measuring, { done: 0, total: 2, ids: ['a', 'b'] });
  const file = engine.cfg.buttons.a.file;
  engine.onAudio({ t: 'loudness', id: 'a', file: 'anders.wav', from: 0, to: 0, lufs: -10, peak: -1 });
  engine.onAudio({ t: 'loudness', id: 'a', file, from: 1, to: 0, lufs: -10, peak: -1 }); // anderer Bereich
  assert.strictEqual(engine.rt.loud.has('a'), false);
  loudMsg(engine, 'a', -25.26, -9.04);
  assert.deepStrictEqual(engine.snapshot().measuring, { done: 1, total: 2, ids: ['b'] });
  assert.strictEqual(engine.buttonsList()[0].lufs, -25.3);
  loudMsg(engine, 'b', -20, -5);
  assert.deepStrictEqual(engine.snapshot().measuring, { done: 0, total: 0, ids: [] });
  const snap = engine.snapshot().loudness.a;
  assert.deepStrictEqual(snap, { lufs: -25.3, peak: -9, short: false, auto: null, propose: 2.26, limited: false });
  engine.updateButton('a', { file: 'C:\\neu.wav' });
  assert.strictEqual(engine.rt.loud.has('a'), false);
  assert.strictEqual(engine.cfg.buttons.a.loud, null);
  engine.onAudio({ t: 'loaded', id: 'a', file: 'C:\\neu.wav', ok: true, dur: 5 });
  assert.deepStrictEqual(engine.measureLoud('a'), { ok: true });
  assert.deepStrictEqual(engine.measureLoud('gibtsnicht'), { ok: false, error: 'file' });
});

test('Protokoll: BUTTONS meldet lufs', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  const rows = JSON.parse(protocol.exec(engine, 'BUTTONS').replace(/^BUTTONS /, ''));
  assert.strictEqual(rows[0].normalize, undefined);
  assert.strictEqual(rows[0].lufs, null);
});
