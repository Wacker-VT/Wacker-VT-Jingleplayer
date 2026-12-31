'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeEngine, withButtons } = require('./helpers');

test('Tasten hinzufuegen: IDs, Plaetze, volle Bank', () => {
  const { engine, loadAll } = makeEngine();
  const r = withButtons(engine, loadAll, ['Gong', 'Gong', 'Süße Fanfare']);
  assert.deepStrictEqual(r.added, ['gong', 'gong-2', 'suesse-fanfare']);
  assert.deepStrictEqual(engine.cfg.banks[0].cells.slice(0, 3), ['gong', 'gong-2', 'suesse-fanfare']);
  assert.strictEqual(engine.cfg.buttons.gong.name, 'Gong');
  const small = makeEngine();
  small.engine.updateBank('bank-1', { cols: 1, rows: 1 });
  assert.strictEqual(small.engine.addButtons({ files: ['a.wav'] }).ok, true);
  const full = small.engine.addButtons({ files: ['b.wav', 'c.wav'] });
  assert.deepStrictEqual({ ok: full.ok, skipped: full.skipped, error: full.error }, { ok: false, skipped: 2, error: 'full' });
});

test('Dateien ab Index einfuegen und Luecken fuellen', () => {
  const { engine } = makeEngine();
  engine.addButtons({ index: 5, files: ['C:\\a.mp3', 'C:\\b.mp3'] });
  assert.strictEqual(engine.cfg.banks[0].cells[5], 'a');
  assert.strictEqual(engine.cfg.banks[0].cells[6], 'b');
});

test('PLAY sendet an den Audio-Host, STOPPED kommt vom Host', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['Gong']);
  const events = [];
  engine.on('event', (l) => events.push(l));
  assert.strictEqual(engine.play('gong'), 'OK');
  const m = sent.find((x) => x.t === 'play');
  assert.strictEqual(m.id, 'gong');
  assert.ok(engine.snapshot().playing.some((p) => p.id === 'gong'));
  engine.onAudio({ t: 'started', id: 'gong', seq: m.seq, dur: 10 });
  engine.onAudio({ t: 'tick', voices: [{ id: 'gong', seq: m.seq, pos: 2.5, dur: 10, fading: false }] });
  assert.strictEqual(engine.snapshot().playing[0].pos, 2.5);
  engine.onAudio({ t: 'ended', id: 'gong', seq: m.seq });
  assert.strictEqual(engine.snapshot().playing.length, 0);
  assert.deepStrictEqual(events, ['PLAYING gong', 'STOPPED gong']);
});

test('Unbekannte Taste, fehlende Datei -> INVALID', () => {
  const { engine, loadAll } = makeEngine({ fileExists: (f) => !f.includes('weg') });
  withButtons(engine, loadAll, ['Gong', 'weg']);
  assert.strictEqual(engine.play('nix'), 'INVALID');
  assert.strictEqual(engine.play('weg'), 'INVALID');
  assert.strictEqual(engine.snapshot().loaded.weg.err, 'missing');
  assert.strictEqual(engine.buttonsList().find((b) => b.id === 'weg').ok, false);
});

test('Erneutes Druecken: restart, toggle, ignore', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['R', 'T', 'I']);
  engine.updateButton('t', { retrigger: 'toggle' });
  engine.updateButton('i', { retrigger: 'ignore' });
  loadAll();
  engine.play('r');
  engine.play('r');
  assert.strictEqual(sent.filter((x) => x.t === 'play' && x.id === 'r').length, 2);
  const seqs = sent.filter((x) => x.t === 'play' && x.id === 'r').map((x) => x.seq);
  assert.ok(seqs[1] > seqs[0]);
  // spaetes "ended" der alten Stimme darf die neue nicht loeschen
  engine.onAudio({ t: 'ended', id: 'r', seq: seqs[0] });
  assert.ok(engine.snapshot().playing.some((p) => p.id === 'r'));
  engine.play('t');
  engine.play('t');
  assert.ok(sent.some((x) => x.t === 'stop' && x.id === 't' && x.fade === 1));
  engine.play('i');
  engine.play('i');
  assert.strictEqual(sent.filter((x) => x.t === 'play' && x.id === 'i').length, 1);
});

test('STOP nutzt Fade-out der Taste, optional eigene Zeit, 0 = sofort', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  engine.updateButton('a', { fadeOut: 3 });
  engine.play('a');
  engine.stop('a');
  assert.deepStrictEqual(sent.filter((x) => x.t === 'stop').pop(), { t: 'stop', id: 'a', fade: 3 });
  assert.strictEqual(engine.snapshot().playing[0].fading, true);
  engine.stop('a', 0.5);
  assert.strictEqual(sent.filter((x) => x.t === 'stop').pop().fade, 0.5);
  engine.stop('a', 0);
  assert.strictEqual(engine.snapshot().playing[0].fading, false);
  assert.strictEqual(engine.stop('nix'), 'INVALID');
  assert.strictEqual(engine.stop('a'), 'OK');
});

test('Exklusiv-Gruppe blendet die andere Taste aus', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['Loop1', 'Loop2', 'Frei']);
  engine.updateButton('loop1', { group: 'hintergrund', stopOthers: 'group', fadeOut: 2 });
  engine.updateButton('loop2', { group: 'hintergrund', stopOthers: 'group' });
  loadAll();
  engine.play('loop1');
  engine.play('frei');
  engine.play('loop2');
  assert.ok(sent.some((x) => x.t === 'stop' && x.id === 'loop1' && x.fade === 2));
  assert.ok(!sent.some((x) => x.t === 'stop' && x.id === 'frei'));
});

test('PANIC und STOPALL', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B']);
  engine.play('a');
  engine.play('b');
  // STOPALL blendet nur die Jingle-Tasten aus (Standard: Ausblendzeit aus den Einstellungen)
  engine.stopAll();
  assert.ok(!sent.some((x) => x.t === 'stopAll'));
  assert.deepStrictEqual(sent.filter((x) => x.t === 'stop' && x.id === 'a').pop(), { t: 'stop', id: 'a', fade: 2 });
  assert.ok(engine.snapshot().playing.every((p) => p.fading));
  engine.stopAll(0.5);
  assert.strictEqual(sent.filter((x) => x.t === 'stop' && x.id === 'b').pop().fade, 0.5);
  // PANIC stoppt alles sofort
  const events = [];
  engine.on('event', (l) => events.push(l));
  engine.panic();
  assert.deepStrictEqual(sent.filter((x) => x.t === 'stopAll').pop(), { t: 'stopAll', fade: 0 });
  assert.strictEqual(engine.snapshot().playing.length, 0);
  assert.deepStrictEqual(events.sort(), ['STOPPED a', 'STOPPED b']);
});

test('MASTER und BANK', () => {
  const { engine, sent } = makeEngine();
  engine.setMaster(40);
  assert.deepStrictEqual(sent.pop(), { t: 'master', v: 0.4 });
  engine.setMaster(250);
  assert.strictEqual(engine.cfg.settings.master, 100);
  engine.addBank();
  engine.updateBank('bank-2', { name: 'Show' });
  assert.strictEqual(engine.setBank('2'), 'OK');
  assert.strictEqual(engine.rt.bank, 1);
  assert.strictEqual(engine.setBank('next'), 'OK');
  assert.strictEqual(engine.rt.bank, 0);
  assert.strictEqual(engine.setBank('show'), 'OK');
  assert.strictEqual(engine.rt.bank, 1);
  assert.strictEqual(engine.setBank('prev'), 'OK');
  assert.strictEqual(engine.setBank('7'), 'INVALID');
  assert.strictEqual(engine.setBank('gibtsnicht'), 'INVALID');
});

test('Taste bearbeiten: umbenennen der ID, Konflikte, Datei wechseln stoppt', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B']);
  assert.deepStrictEqual(engine.updateButton('a', { id: 'b' }), { ok: false, error: 'id-taken' });
  assert.deepStrictEqual(engine.updateButton('a', { id: ' ' }), { ok: false, error: 'id-empty' });
  engine.play('a');
  assert.deepStrictEqual(engine.updateButton('a', { id: 'neu' }), { ok: false, error: 'playing' });
  engine.updateButton('a', { file: 'C:\\neu.wav', gainDb: -6, color: 'red' });
  assert.ok(sent.some((x) => x.t === 'stop' && x.id === 'a' && x.fade === 0));
  assert.strictEqual(engine.snapshot().playing.length, 0);
  assert.strictEqual(engine.snapshot().loaded.a, undefined, 'neue Datei muss neu geladen werden');
  const r = engine.updateButton('a', { id: 'Der Neue' });
  assert.strictEqual(r.id, 'der-neue');
  assert.ok(engine.cfg.banks[0].cells.includes('der-neue'));
  assert.ok(!engine.cfg.buttons.a);
  assert.strictEqual(engine.cfg.buttons['der-neue'].gainDb, -6);
  assert.deepStrictEqual(engine.updateButton('nix', {}), { ok: false, error: 'unknown' });
});

test('Veraltete loaded-Meldung (alte Datei) wird ignoriert', () => {
  const { engine } = makeEngine();
  engine.addButtons({ files: ['C:\\a.wav'] });
  engine.updateButton('a', { file: 'C:\\b.wav' });
  engine.onAudio({ t: 'loaded', id: 'a', file: 'C:\\a.wav', ok: true, dur: 3 });
  assert.strictEqual(engine.snapshot().loaded.a, undefined);
  engine.onAudio({ t: 'loaded', id: 'a', file: 'C:\\b.wav', ok: false, err: 'decode' });
  assert.strictEqual(engine.snapshot().loaded.a.ok, false);
});

test('Taste loeschen stoppt und raeumt auf', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  engine.play('a');
  assert.deepStrictEqual(engine.deleteButton('a'), { ok: true });
  assert.strictEqual(engine.snapshot().playing.length, 0);
  assert.ok(engine.cfg.banks[0].cells.every((c) => c === null));
  assert.strictEqual(engine.deleteButton('a').ok, false);
});

test('Tasten verschieben/tauschen, auch zwischen Baenken', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B']);
  engine.addBank();
  engine.moveButton({ from: { bank: 0, index: 0 }, to: { bank: 0, index: 1 } });
  assert.deepStrictEqual(engine.cfg.banks[0].cells.slice(0, 2), ['b', 'a']);
  engine.moveButton({ from: { bank: 0, index: 0 }, to: { bank: 1, index: 3 } });
  assert.strictEqual(engine.cfg.banks[1].cells[3], 'b');
  assert.strictEqual(engine.cfg.banks[0].cells[0], null);
  assert.strictEqual(engine.moveButton({ from: { bank: 0, index: 99 }, to: { bank: 0, index: 0 } }).ok, false);
});

test('Bank-Raster aendern: Inhalt bleibt an Zeile/Spalte, belegte Zellen schuetzen', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  engine.moveButton({ from: { bank: 0, index: 0 }, to: { bank: 0, index: 7 } }); // Zeile 2, Spalte 2 (6 Spalten)
  assert.strictEqual(engine.updateBank('bank-1', { cols: 8 }).ok, true);
  assert.strictEqual(engine.cfg.banks[0].cells.length, 32);
  assert.strictEqual(engine.cfg.banks[0].cells[8 + 1], 'a');
  assert.deepStrictEqual(engine.updateBank('bank-1', { cols: 1 }), { ok: false, error: 'occupied' });
  assert.strictEqual(engine.cfg.banks[0].cols, 8, 'bei Fehler nichts veraendert');
  assert.strictEqual(engine.updateBank('bank-1', { cols: 99 }).ok, true);
  assert.strictEqual(engine.cfg.banks[0].cols, 12);
});

test('Bank loeschen: letzte bleibt, Tasten verschwinden', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  assert.deepStrictEqual(engine.deleteBank('bank-1'), { ok: false, error: 'last' });
  const b2 = engine.addBank().id;
  engine.setBank('2');
  assert.strictEqual(engine.deleteBank('bank-1').ok, true);
  assert.strictEqual(engine.cfg.banks.length, 1);
  assert.strictEqual(engine.cfg.banks[0].id, b2);
  assert.strictEqual(engine.rt.bank, 0);
  assert.ok(!engine.cfg.buttons.a);
});

test('Einstellungen: Pruefung und Neustart-Hinweis, master bleibt', () => {
  const { engine } = makeEngine();
  engine.setMaster(30);
  let r = engine.updateSettings({ panicFade: 5, master: 99 });
  assert.deepStrictEqual(r, { ok: true, restart: false });
  assert.strictEqual(engine.cfg.settings.panicFade, 5);
  assert.strictEqual(engine.cfg.settings.master, 30);
  r = engine.updateSettings({ webPort: 8080, webEdit: true });
  assert.strictEqual(r.restart, true);
  assert.strictEqual(engine.cfg.settings.webEdit, true);
  engine.updateSettings({ tcpPort: 'abc' });
  assert.strictEqual(engine.cfg.settings.tcpPort, 61012);
});

test('Speichern: gebuendelt nach Aenderungen, flush sofort', async () => {
  let saves = 0;
  const { engine } = makeEngine({ save: () => saves++ });
  engine.addBank();
  engine.addBank();
  engine.addBank();
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(saves, 1);
  engine.addBank();
  engine.flush();
  assert.strictEqual(saves, 2);
});

test('Sync an den Audio-Host: nur vorhandene Dateien, Master dabei', () => {
  const { engine, sent } = makeEngine({ fileExists: (f) => !f.includes('weg') });
  engine.addButtons({ files: ['C:\\ok.wav', 'C:\\weg.wav'] });
  const sync = sent.filter((x) => x.t === 'sync').pop();
  assert.deepStrictEqual(sync.buttons.map((b) => b.id), ['ok']);
  assert.strictEqual(sync.master, 1);
});

// ---------- 0.15.0 ----------
test('Mehrfachauswahl: gemeinsam aendern in einem Schritt, Rueckgaengig, Entfernen', () => {
  const { Engine } = require('../src/engine');
  const sent = [];
  let cfgEvents = 0;
  const e = new Engine({ audio: { send: (m) => sent.push(m) }, asio: { send() {} }, fileExists: () => true, saveDelay: 1e6, version: '9.9.9' });
  e.onAudio({ t: 'ready' });
  e.addButtons({ files: ['A', 'B', 'C'].map((n) => `C:\\${n}.wav`) });
  e.updateButton('a', { gainDb: -3, color: 'red' });
  e.updateButton('b', { gainDb: 11 });
  e.on('config', () => cfgEvents++);
  const before = JSON.parse(JSON.stringify(e.cfg.buttons));
  const r = e.updateButtons(['a', 'b', 'gibtsnicht', '__proto__', 'a'], { gainRel: 3, fadeOut: 2.5, group: 'Neu', name: 'boese', file: 'x', inPoint: 5 });
  assert.deepStrictEqual([r.ok, r.n, r.limited], [true, 2, 1]);
  assert.strictEqual(cfgEvents, 1); // eine Aenderung, nicht eine je Taste
  assert.deepStrictEqual([e.cfg.buttons.a.gainDb, e.cfg.buttons.b.gainDb], [0, 12]);
  assert.deepStrictEqual([e.cfg.buttons.a.fadeOut, e.cfg.buttons.a.group, e.cfg.buttons.a.color], [2.5, 'Neu', 'red']);
  assert.deepStrictEqual([e.cfg.buttons.a.name, e.cfg.buttons.a.file, e.cfg.buttons.a.inPoint], [before.a.name, before.a.file, 0]);
  assert.deepStrictEqual(e.cfg.buttons.c, before.c);
  assert.ok(e.cfg.groups.some((g) => g.name === 'Neu'));
  e.updateButton('b', { fadeOut: 9 }); // danach einzeln geaendert: bleibt
  assert.strictEqual(e.undoButtons('falsch').ok, false);
  assert.strictEqual(e.undoButtons(r.undo).ok, true);
  assert.deepStrictEqual(e.cfg.buttons.a, before.a);
  assert.deepStrictEqual([e.cfg.buttons.b.gainDb, e.cfg.buttons.b.fadeOut, e.cfg.buttons.b.group], [11, 9, '']);
  assert.strictEqual(e.undoButtons(r.undo).ok, false);
  assert.strictEqual(e.updateButtons(['a'], { name: 'x' }).error, 'none');
  assert.strictEqual(e.updateButtons('a', { color: 'red' }).ok, false);
  assert.strictEqual(e.deleteButtons(['a', 'c', 'nix']).n, 2);
  assert.deepStrictEqual(Object.keys(e.cfg.buttons), ['b']);
  assert.deepStrictEqual(e.cfg.banks[0].cells.filter(Boolean), ['b']);
});

test('Mehrfachauswahl: Lautheit angleichen, auch zurueck', () => {
  const { Engine } = require('../src/engine');
  const e = new Engine({ audio: { send() {} }, asio: { send() {} }, fileExists: () => true, fileStat: () => ({ mtime: 1, size: 1 }), saveDelay: 1e6, version: '9.9.9' });
  e.onAudio({ t: 'ready' });
  e.addButtons({ files: ['C:\\A.wav', 'C:\\B.wav'] });
  for (const b of Object.values(e.cfg.buttons)) e.onAudio({ t: 'loaded', id: b.id, file: b.file, ok: true, dur: 10 });
  const loud = (id, lufs) => e.onAudio({ t: 'loudness', id, file: e.cfg.buttons[id].file, from: 0, to: 0, lufs, peak: -20, short: false });
  loud('a', -33);
  const r = e.updateButtons(['a', 'b'], { normalize: true });
  assert.deepStrictEqual([r.ok, r.pending, e.cfg.buttons.a.gainDb], [true, 1, 10]);
  loud('b', -27); // Messung kommt spaeter
  assert.strictEqual(e.cfg.buttons.b.gainDb, 4);
  e.undoButtons(r.undo);
  assert.deepStrictEqual([e.cfg.buttons.a.gainDb, e.cfg.buttons.b.gainDb], [0, 0]);
});

test('Stopp geht nach einem Ausgangswechsel an den Kern, der die Taste spielt', () => {
  const { Engine } = require('../src/engine');
  const win = [], asio = [];
  const e = new Engine({ audio: { send: (m) => win.push(m) }, asio: { send: (m) => asio.push(m) }, fileExists: () => true, saveDelay: 1e6, version: '9.9.9' });
  e.onAudio({ t: 'ready' });
  e.addButtons({ files: ['C:\\A.wav'] });
  e.onAudio({ t: 'asioDevices', list: [{ label: 'ASIO: X 1-2' }] });
  e.play('a');
  e.updateButtons(['a'], { output: 'ASIO: X 1-2' });
  e.stop('a');
  assert.ok(win.some((m) => m.t === 'stop' && m.id === 'a'));
  assert.ok(!asio.some((m) => m.t === 'stop'));
});

test('Playlist-Lautstaerke: kurze Rampe, kein Neuaufbau der Oberflaeche', () => {
  const { Engine } = require('../src/engine');
  const sent = [];
  const e = new Engine({ audio: { send: (m) => sent.push(m) }, asio: { send() {} }, fileExists: () => true, saveDelay: 1e6, version: '9.9.9' });
  let cfgEvents = 0;
  e.on('config', () => cfgEvents++);
  assert.strictEqual(e.setPlayerVolume(40), 'OK');
  const bus = sent.filter((m) => m.t === 'bus').pop();
  assert.deepStrictEqual([bus.gain, bus.ramp], [0.4, 0.05]);
  assert.strictEqual(cfgEvents, 0);
  assert.strictEqual(e.snapshot().player.volume, 40);
});

test('Loop-Suche: Bereich wird mitgegeben, alte Ergebnisse zaehlen nicht', () => {
  const { Engine } = require('../src/engine');
  const sent = [];
  const e = new Engine({ audio: { send: (m) => sent.push(m) }, asio: { send() {} }, fileExists: () => true, saveDelay: 1e6, version: '9.9.9' });
  e.onAudio({ t: 'ready' });
  e.addButtons({ files: ['C:\\A.wav'] });
  const file = e.cfg.buttons.a.file;
  e.onAudio({ t: 'loaded', id: 'a', file, ok: true, dur: 60 });
  e.updateButton('a', { inPoint: 2, outPoint: 30 });
  e.analyzeLoop('a');
  const m1 = sent.filter((m) => m.t === 'analyze').pop();
  assert.deepStrictEqual([m1.from, m1.to], [2, 30]);
  e.analyzeLoop('a', { from: 5, to: 20 }); // noch nicht gespeicherte Werte aus dem Editor
  const m2 = sent.filter((m) => m.t === 'analyze').pop();
  assert.deepStrictEqual([m2.from, m2.to], [5, 20]);
  e.onAudio({ t: 'analysis', id: 'a', file, seq: m1.seq, ok: true, cands: [{ start: 3, end: 9, score: 1 }] });
  assert.strictEqual(e.snapshot().analysis.a.status, 'running');
  e.onAudio({ t: 'analysis', id: 'a', file, seq: m2.seq, ok: true, cands: [{ start: 6, end: 9, score: 1 }] });
  assert.deepStrictEqual([e.snapshot().analysis.a.from, e.snapshot().analysis.a.cands.length], [5, 1]);
});
