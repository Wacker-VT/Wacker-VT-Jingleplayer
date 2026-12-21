'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Engine } = require('../src/engine');
const protocol = require('../src/protocol');

function make() {
  const host = [];
  const engine = new Engine({ audio: { send: (m) => host.push(m) }, asio: { send() {} }, fileExists: () => true, saveDelay: 5, version: '9.9.9' });
  engine.onAudio({ t: 'ready' });
  engine.addPlaylist('Musik');
  engine.addTracks('musik', ['C:\\m\\eins.mp3', 'C:\\m\\zwei.mp3', 'C:\\m\\drei.mp3']);
  return { engine, host };
}
const loaded = (engine, id, dur = 100) => engine.onAudio({ t: 'loaded', id, file: 'x', ok: true, dur });
const ents = (host) => (host.filter((m) => m.t === 'sync').pop() || { buttons: [] }).buttons.filter((b) => b.id.startsWith('pl:'));
const idOf = (host, name) => ents(host).find((b) => b.file.endsWith(name));
const plays = (host) => host.filter((m) => m.t === 'play').map((m) => m.id);

test('Einzelmodus: Titel endet, Player haelt an, naechster Titel ist vorgemerkt', () => {
  const { engine, host } = make();
  engine.setPlayer({ mode: 'single', crossfade: 2, repeat: 'off' });
  assert.strictEqual(engine.cfg.player.mode, 'single');
  engine.plPlay();
  const a = idOf(host, 'eins.mp3'); loaded(engine, a.id);
  const b = idOf(host, 'zwei.mp3');
  assert.strictEqual(b.fadeIn, 0, 'vorgeladener Titel startet hart');
  loaded(engine, b.id);
  engine.onAudio({ t: 'ended', id: a.id, seq: 1 });
  const s = engine.snapshot().player;
  assert.strictEqual(s.state, 'stopped');
  assert.strictEqual(s.next, 2);
  assert.ok(!plays(host).includes(b.id), 'zweiter Titel startet nicht von selbst');
  // Play startet den vorgemerkten Titel
  assert.strictEqual(engine.plPlay(), 'OK');
  assert.ok(plays(host).includes(b.id), 'vorgeladener Titel wird direkt gespielt');
  const s2 = engine.snapshot().player;
  assert.strictEqual(s2.state, 'playing');
  assert.strictEqual(s2.index, 2);
  assert.strictEqual(s2.next, 0);
});

test('Einzelmodus: Play waehrend ein Titel laeuft beendet ihn und spielt den naechsten', () => {
  const { engine, host } = make();
  engine.setPlayer({ mode: 'single', crossfade: 1.5, repeat: 'off' });
  engine.plPlay();
  const a = idOf(host, 'eins.mp3'); loaded(engine, a.id);
  const b = idOf(host, 'zwei.mp3'); loaded(engine, b.id);
  assert.strictEqual(engine.plToggle(), 'OK'); // Toggle = Play, kein Pausieren
  assert.strictEqual(engine.snapshot().player.state, 'playing');
  assert.strictEqual(engine.snapshot().player.index, 2);
  assert.ok(plays(host).includes(b.id));
  const stop = host.filter((m) => m.t === 'stop' && m.id === a.id).pop();
  assert.ok(stop && stop.fade === 1.5, 'alter Titel blendet mit der Ueberblendzeit aus');
  assert.strictEqual(engine.cfg.player.mode, 'single');
});

test('Einzelmodus: nach dem letzten Titel richtet sich das Verhalten nach Wiederholen', () => {
  for (const [rep, expectNext] of [['off', 0], ['all', 1]]) {
    const { engine, host } = make();
    engine.setPlayer({ mode: 'single', repeat: rep, crossfade: 0 });
    engine.plPlay(2);
    const c = idOf(host, 'drei.mp3'); loaded(engine, c.id);
    engine.onAudio({ t: 'ended', id: c.id, seq: 1 });
    const s = engine.snapshot().player;
    assert.strictEqual(s.state, 'stopped');
    assert.strictEqual(s.next, expectNext, `repeat ${rep}`);
  }
});

test('Einzelmodus: Stopp loescht die Vormerkung, Moduswechsel und Listenaenderung ebenso', () => {
  const { engine, host } = make();
  engine.setPlayer({ mode: 'single', repeat: 'off', crossfade: 0 });
  engine.plPlay();
  const a = idOf(host, 'eins.mp3'); loaded(engine, a.id);
  engine.onAudio({ t: 'ended', id: a.id, seq: 1 });
  assert.strictEqual(engine.snapshot().player.next, 2);
  engine.addTracks('musik', ['C:\\m\\vier.mp3']);
  assert.strictEqual(engine.snapshot().player.next, 0, 'Listenaenderung setzt zurueck');
  engine.plPlay();
  const a2 = ents(host).find((b) => b.file.endsWith('eins.mp3')); loaded(engine, a2.id);
  engine.onAudio({ t: 'ended', id: a2.id, seq: 2 });
  assert.strictEqual(engine.snapshot().player.next, 2);
  engine.plStop();
  assert.strictEqual(engine.snapshot().player.next, 0);
});

test('Fortlaufend bleibt unveraendert: Play waehrend Wiedergabe tut nichts, Toggle pausiert', () => {
  const { engine, host } = make();
  engine.setPlayer({ mode: 'continuous', crossfade: 0 });
  engine.plPlay();
  loaded(engine, idOf(host, 'eins.mp3').id);
  assert.strictEqual(engine.plPlay(), 'OK');
  assert.strictEqual(engine.snapshot().player.index, 1);
  engine.plToggle();
  assert.strictEqual(engine.snapshot().player.state, 'paused');
});

test('TCP: PLAYLIST MODE', () => {
  const { engine } = make();
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST MODE SINGLE'), 'OK');
  assert.strictEqual(engine.cfg.player.mode, 'single');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST MODE TOGGLE'), 'OK');
  assert.strictEqual(engine.cfg.player.mode, 'continuous');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST MODE X'), 'ERROR');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST MODE'), 'ERROR');
});
