'use strict';
const test = require('node:test');
const assert = require('node:assert');
const cfgLib = require('../src/config');
const protocol = require('../src/protocol');
const { makeEngine, withButtons } = require('./helpers');

test('Konfiguration: neue Felder, Pruefung und Uebernahme alter Gruppen', () => {
  const b = cfgLib.cleanButton({ inPoint: -3, outPoint: 'x', loopRegion: true, loopStart: 1.23456, loopEnd: 4, group: 'musik' }, 'a');
  assert.strictEqual(b.inPoint, 0);
  assert.strictEqual(b.outPoint, 0);
  assert.strictEqual(b.loopStart, 1.235);
  assert.strictEqual(b.stopOthers, 'group'); // alte Konfiguration: Gruppe wirkte exklusiv
  assert.strictEqual(cfgLib.cleanButton({}, 'a').stopOthers, 'off');
  assert.strictEqual(cfgLib.cleanButton({ stopOthers: 'bank' }, 'a').stopOthers, 'bank');
  assert.strictEqual(cfgLib.cleanButton({ stopOthers: 'quatsch' }, 'a').stopOthers, 'off');
});

test('Andere Tasten stoppen: Bank und alle', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B', 'C']);
  engine.addBank();
  engine.addButtons({ bank: 1, files: ['C:\\x.wav'] });
  loadAll();
  engine.updateButton('a', { stopOthers: 'bank' });
  engine.updateButton('x', { stopOthers: 'all' });
  loadAll();
  engine.play('b'); engine.play('c'); engine.play('x');
  const stopped = () => sent.filter((m) => m.t === 'stop').map((m) => m.id);
  assert.deepStrictEqual(stopped().sort(), ['b', 'c']); // x (alle) blendet die Tasten aus Bank 1 aus
  sent.length = 0;
  engine.play('x');
  engine.play('a'); // Bank 1: stoppt nur b und c, nicht x aus Bank 2
  assert.ok(!stopped().includes('x'));
});

test('Loop-Bereich: erneutes Druecken laeuft aus dem Loop, EXIT per Protokoll', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['Bett']);
  engine.updateButton('bett', { inPoint: 1, outPoint: 9, loopRegion: true, loopStart: 3, loopEnd: 6 });
  loadAll();
  const sync = sent.filter((m) => m.t === 'sync').pop();
  const bt = sync.buttons.find((x) => x.id === 'bett');
  assert.deepStrictEqual([bt.inPoint, bt.outPoint, bt.loopRegion, bt.loopStart, bt.loopEnd], [1, 9, true, 3, 6]);
  engine.play('bett');
  const seq = sent.find((m) => m.t === 'play').seq;
  engine.onAudio({ t: 'tick', voices: [{ id: 'bett', seq, pos: 4, dur: 8, fading: false, looping: true }] });
  assert.strictEqual(engine.snapshot().playing[0].looping, true);
  assert.strictEqual(engine.play('bett'), 'OK'); // zweiter Druck = Ausstieg, kein Neustart
  assert.strictEqual(sent.filter((m) => m.t === 'play').length, 1);
  assert.ok(sent.some((m) => m.t === 'exit' && m.id === 'bett'));
  assert.strictEqual(engine.snapshot().playing[0].looping, false);
  engine.onAudio({ t: 'tick', voices: [{ id: 'bett', seq, pos: 6, dur: 8, fading: false, looping: false }] });
  // danach gilt wieder das normale Verhalten (Neustart)
  engine.play('bett');
  assert.strictEqual(sent.filter((m) => m.t === 'play').length, 2);
  assert.strictEqual(protocol.exec(engine, 'EXIT bett'), 'OK');
  assert.strictEqual(protocol.exec(engine, 'EXIT'), 'ERROR');
  assert.strictEqual(protocol.exec(engine, 'EXIT nix'), 'INVALID');
});

test('Loop-Vorschlag und Wellenform laufen ueber den Audio-Host', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['Musik']);
  assert.strictEqual(engine.analyzeLoop('musik').ok, true);
  assert.ok(sent.some((m) => m.t === 'analyze' && m.id === 'musik'));
  assert.strictEqual(engine.snapshot().analysis.musik.status, 'running');
  const file = engine.cfg.buttons.musik.file;
  engine.onAudio({ t: 'analysis', id: 'musik', file, ok: true, cands: [{ start: 3, end: 11, score: 0.9 }] });
  assert.deepStrictEqual(engine.snapshot().analysis.musik.cands, [{ start: 3, end: 11, score: 0.9 }]);
  engine.onAudio({ t: 'loaded', id: 'musik', file, ok: true, dur: 10, peaks: [0, 1, -1, 0] });
  assert.deepStrictEqual(engine.peaks('musik'), { dur: 10, peaks: [0, 1, -1, 0] });
  engine.updateButton('musik', { file: 'C:\\andere.wav' });
  assert.strictEqual(engine.peaks('musik'), null);
  assert.strictEqual(engine.snapshot().analysis.musik, undefined);
  assert.strictEqual(engine.analyzeLoop('gibtsnicht').ok, false);
  assert.strictEqual(engine.audition('musik', { loopStart: 2, loopEnd: 5 }).error, 'no-preview-output');
  engine.updateSettings({ previewOutput: '@main' });
  assert.strictEqual(engine.audition('musik', { from: 1, loopStart: 2, loopEnd: 5 }).ok, true);
  assert.deepStrictEqual(sent.filter((m) => m.t === 'audition').pop().loopEnd, 5);
  engine.auditionStop();
  assert.strictEqual(sent.pop().t, 'auditionStop');
});
