'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Engine } = require('../src/engine');
const protocol = require('../src/protocol');

function make() {
  const host = [];
  const asio = [];
  const engine = new Engine({
    audio: { send: (m) => host.push(m) }, asio: { send: (m) => asio.push(m) },
    fileExists: () => true, saveDelay: 5, version: '9.9.9',
  });
  engine.onAudio({ t: 'ready' });
  engine.addPlaylist('Musik');
  engine.addTracks('musik', ['C:\\m\\eins.mp3', 'C:\\m\\zwei.mp3', 'C:\\m\\drei.mp3']);
  return { engine, host, asio };
}
const last = (arr, f) => arr.filter(f).pop();
const loaded = (engine, id, dur = 100) => engine.onAudio({ t: 'loaded', id, file: 'x', ok: true, dur });
const entriesOf = (host) => (last(host, (m) => m.t === 'sync') || { buttons: [] }).buttons.filter((b) => b.id.startsWith('pl:'));

test('Playlist: Start wartet auf das Laden, Musik haengt am Bus', () => {
  const { engine, host } = make();
  engine.setPlayer({ crossfade: 0, shuffle: false });
  assert.strictEqual(engine.plPlay(), 'OK');
  const ents = entriesOf(host);
  assert.ok(ents.length >= 2 && ents.every((b) => b.bus === 'music')); // aktueller und naechster Titel
  assert.ok(!host.some((m) => m.t === 'play'));
  loaded(engine, 'pl:1');
  assert.ok(host.some((m) => m.t === 'play' && m.id === 'pl:1'));
  const snap = engine.snapshot().player;
  assert.strictEqual(snap.state, 'playing');
  assert.strictEqual(snap.index, 1);
  assert.strictEqual(snap.name, 'eins');
});

test('Playlist: Ende ohne Ueberblendung startet den naechsten Titel, Ende der Liste stoppt', () => {
  const { engine, host } = make();
  engine.setPlayer({ crossfade: 0, repeat: 'off' });
  engine.plPlay();
  loaded(engine, 'pl:1');
  const nxt = entriesOf(host).find((b) => b.id !== 'pl:1');
  loaded(engine, nxt.id);
  engine.onAudio({ t: 'ended', id: 'pl:1', seq: 1 });
  assert.ok(host.some((m) => m.t === 'play' && m.id === nxt.id));
  assert.strictEqual(engine.snapshot().player.index, 2);
  // dritten Titel durchspielen, danach Ende
  engine.plTrack(2);
  const cur3 = entriesOf(host).find((b) => b.file.endsWith('drei.mp3'));
  loaded(engine, cur3.id);
  engine.onAudio({ t: 'ended', id: cur3.id, seq: 99 });
  assert.strictEqual(engine.snapshot().player.state, 'stopped');
});

test('Playlist: Ueberblendung blendet den alten Titel aus und haelt ihn in der Synchronisation', () => {
  const { engine, host } = make();
  engine.setPlayer({ crossfade: 3, repeat: 'all' });
  engine.plPlay();
  loaded(engine, 'pl:1');
  const nx = entriesOf(host).find((b) => b.id !== 'pl:1');
  assert.strictEqual(nx.fadeIn, 3);
  loaded(engine, nx.id);
  engine.onAudio({ t: 'tick', voices: [{ id: 'pl:1', seq: 1, pos: 50, dur: 100 }] });
  assert.ok(!host.some((m) => m.t === 'play' && m.id === nx.id)); // noch nicht am Ueberblendpunkt
  engine.onAudio({ t: 'tick', voices: [{ id: 'pl:1', seq: 1, pos: 97.5, dur: 100 }] });
  assert.ok(host.some((m) => m.t === 'play' && m.id === nx.id));
  const st = last(host, (m) => m.t === 'stop' && m.id === 'pl:1');
  assert.ok(st && st.fade >= 3);
  assert.ok(entriesOf(host).some((b) => b.id === 'pl:1')); // fadet noch aus
  engine.onAudio({ t: 'ended', id: 'pl:1', seq: 1 });
  assert.ok(!entriesOf(host).some((b) => b.id === 'pl:1'));
});

test('Playlist: Pause merkt die Position, Weiter beginnt dort', () => {
  const { engine, host } = make();
  engine.setPlayer({ crossfade: 0 });
  engine.plPlay();
  loaded(engine, 'pl:1');
  engine.onAudio({ t: 'tick', voices: [{ id: 'pl:1', seq: 1, pos: 42, dur: 100 }] });
  engine.plPause();
  assert.strictEqual(engine.snapshot().player.state, 'paused');
  assert.ok(host.some((m) => m.t === 'stop' && m.id === 'pl:1' && m.fade > 0));
  engine.plPlay();
  const resumed = entriesOf(host).find((b) => b.inPoint === 42);
  assert.ok(resumed && resumed.file.endsWith('eins.mp3'));
});

test('Playlist: Panik und Alles-stoppen setzen den Zustand zurueck', () => {
  const { engine } = make();
  engine.plPlay();
  loaded(engine, 'pl:1');
  engine.panic();
  assert.strictEqual(engine.snapshot().player.state, 'stopped');
  engine.plPlay();
  engine.stopAll(); // Stop all jingles: Listen-Player laeuft weiter
  assert.notStrictEqual(engine.snapshot().player.state, 'stopped');
});

test('Playlist: Zufall spielt alle Titel einmal, Lautstaerke geht an den Bus', () => {
  const { engine, host } = make();
  engine.setPlayer({ shuffle: true });
  engine.plPlay();
  const pl = engine.rt.pl;
  assert.deepStrictEqual([...pl.order].sort(), [0, 1, 2]);
  engine.setPlayerVolume(40);
  assert.strictEqual(last(host, (m) => m.t === 'bus').gain, 0.4);
});

test('Ducking: Taste mit Ducking senkt den Bus, danach faehrt er zurueck (Taste > Gruppe > global)', () => {
  const { engine, host } = make();
  engine.setPlayerVolume(100);
  engine.addButtons({ files: ['C:\\x\\A.wav', 'C:\\x\\B.wav'] });
  for (const b of Object.values(engine.cfg.buttons)) engine.onAudio({ t: 'loaded', id: b.id, file: b.file, ok: true, dur: 10 });
  engine.play('a');
  assert.strictEqual(last(host, (m) => m.t === 'bus').gain, 1); // global aus: keine Absenkung
  engine.stopNow('a');
  engine.updateButton('a', { duck: 'on' });
  engine.play('a');
  const down = last(host, (m) => m.t === 'bus');
  assert.ok(Math.abs(down.gain - Math.pow(10, -12 / 20)) < 0.001 && down.ramp === 0.3);
  engine.onAudio({ t: 'ended', id: 'a', seq: engine.rt.playing.get('a').seq });
  const up = last(host, (m) => m.t === 'bus');
  assert.strictEqual(up.gain, 1);
  assert.strictEqual(up.ramp, 1.5);
  // Gruppe schaltet ein, Taste erbt
  engine.updateButton('a', { duck: '', group: 'Ansagen' });
  engine.updateGroup('Ansagen', { duck: 'on' });
  engine.play('a');
  assert.ok(last(host, (m) => m.t === 'bus').gain < 1);
  engine.stopNow('a');
  // global an, Taste aus
  engine.updateGroup('Ansagen', { duck: '' });
  engine.updateSettings({ duckEnabled: true, duckDb: -20 });
  engine.play('b');
  assert.ok(Math.abs(last(host, (m) => m.t === 'bus').gain - 0.1) < 0.001);
  engine.stopNow('b');
  engine.updateButton('b', { duck: 'off' });
  engine.play('b');
  assert.strictEqual(last(host, (m) => m.t === 'bus').gain, 1);
});

test('Playlist-Ausgang ASIO: Musik geht an den Kern, Ausgaenge-in-Benutzung zeigt Taste und Musik', () => {
  const { engine, host, asio } = make();
  engine.onAudio({ t: 'asioDevices', list: [{ label: 'ASIO: RME 1-2', driver: 'RME', ch: 1, mono: false, channels: 8 }, { label: 'ASIO: RME 3', driver: 'RME', ch: 3, mono: true, channels: 8 }] });
  engine.setPlayer({ output: 'ASIO: RME 3' });
  engine.plPlay();
  assert.ok(asio.some((m) => m.t === 'sync' && m.buttons.some((b) => b.id === 'pl:1' && b.bus === 'music')));
  loaded(engine, 'pl:1');
  assert.ok(asio.some((m) => m.t === 'play' && m.id === 'pl:1'));
  assert.ok(!host.some((m) => m.t === 'play' && m.id === 'pl:1'));
  assert.ok(asio.some((m) => m.t === 'bus'));
  const outs = engine.snapshot().outputs;
  assert.deepStrictEqual(outs.map((o) => [o.label, o.music, o.isDefault]), [['ASIO: RME 3', true, false]]);
});

test('Protokoll: PLAYLIST-Befehle', () => {
  const { engine } = make();
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST VOLUME 55'), 'OK');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST VOLUME'), 'PLAYLIST VOLUME 55');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST REPEAT one'), 'OK');
  assert.strictEqual(engine.cfg.player.repeat, 'one');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST SHUFFLE toggle'), 'OK');
  assert.strictEqual(engine.cfg.player.shuffle, true);
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST SELECT 1'), 'OK');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST PLAY 2'), 'OK');
  assert.strictEqual(engine.snapshot().player.index, 2);
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST PAUSE'), 'OK');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST STOP'), 'OK');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST TRACK 9'), 'INVALID');
  assert.strictEqual(protocol.exec(engine, 'PLAYLIST BOGUS'), 'ERROR');
  assert.ok(protocol.exec(engine, 'PLAYLISTS').startsWith('PLAYLISTS {'));
});

test('Playlist bearbeiten: verschieben, entfernen, Listen verwalten', () => {
  const { engine } = make();
  assert.ok(engine.moveTrack('musik', 0, 2).ok);
  assert.deepStrictEqual(engine.cfg.playlists[0].tracks.map((t) => t.name), ['zwei', 'drei', 'eins']);
  assert.ok(engine.removeTrack('musik', 1).ok);
  assert.strictEqual(engine.cfg.playlists[0].tracks.length, 2);
  const r = engine.addPlaylist('Pause');
  assert.ok(r.ok && engine.cfg.playlists.length === 2);
  assert.ok(engine.renamePlaylist(r.id, 'Pausenmusik').ok);
  assert.ok(engine.deletePlaylist(r.id).ok);
  assert.strictEqual(engine.cfg.playlists.length, 1);
});
