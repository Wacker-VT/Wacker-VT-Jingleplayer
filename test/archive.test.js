'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const archive = require('../src/archive');
const cfgLib = require('../src/config');
const { Engine } = require('../src/engine');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wvtjp-')); }

function sample(dir) {
  const a = path.join(dir, 'Jingle Ä.wav');
  const b = path.join(dir, 'song.mp3');
  fs.writeFileSync(a, Buffer.alloc(3000000, 7));
  fs.writeFileSync(b, Buffer.from('abcdefghij'.repeat(1000)));
  const cfg = cfgLib.defaultConfig();
  cfg.buttons.j1 = cfgLib.cleanButton({ id: 'j1', file: a, name: 'Jingle' });
  cfg.banks[0].cells[0] = 'j1';
  cfg.playlists = [{ id: 'liste', name: 'Liste', tracks: [{ file: b, name: 'song' }, { file: path.join(dir, 'fehlt.mp3'), name: 'fehlt' }] }];
  cfg.player.list = 'liste';
  return { cfg, a, b };
}

test('Export und Import mit Audio', () => {
  const d = tmp();
  const { cfg, a, b } = sample(d);
  const out = path.join(d, 'x.wvtjp');
  const r = archive.exportArchive(cfg, out, { withAudio: true, version: '0.5.0' });
  assert.equal(r.files, 2);
  assert.equal(r.missing.length, 1);
  const names = archive.listZip(out).map((e) => e.name);
  assert.deepEqual(names.slice(0, 2), ['manifest.json', 'config.json']);
  assert.equal(names.length, 4);
  const dest = path.join(d, 'entpackt');
  const imp = archive.importArchive(out, dest);
  assert.equal(imp.audioFiles, 3 - 1); // zwei eingepackte (fehlende Datei bleibt Originalpfad)
  const btn = imp.config.buttons.j1;
  assert.ok(path.isAbsolute(btn.file) && btn.file.startsWith(dest));
  assert.ok(fs.readFileSync(btn.file).equals(fs.readFileSync(a)));
  assert.ok(fs.readFileSync(imp.config.playlists[0].tracks[0].file).equals(fs.readFileSync(b)));
  assert.equal(imp.config.playlists[0].tracks[1].file, path.join(d, 'fehlt.mp3'));
  fs.rmSync(d, { recursive: true, force: true });
});

test('Export ohne Audio behaelt die Pfade', () => {
  const d = tmp();
  const { cfg, a } = sample(d);
  const out = path.join(d, 'y.wvtjp');
  const r = archive.exportArchive(cfg, out, { withAudio: false });
  assert.equal(r.files, 0);
  const imp = archive.importArchive(out, path.join(d, 'e'));
  assert.equal(imp.config.buttons.j1.file, a);
  fs.rmSync(d, { recursive: true, force: true });
});

test('Fremde oder kaputte Dateien werden abgelehnt', () => {
  const d = tmp();
  const f = path.join(d, 'k.wvtjp');
  fs.writeFileSync(f, 'kein zip');
  assert.throws(() => archive.importArchive(f, path.join(d, 'e')), /not-a-zip/);
  archive.writeZip(f, [{ name: 'config.json', data: Buffer.from('{}') }]);
  assert.throws(() => archive.importArchive(f, path.join(d, 'e')), /not-wvtjp/);
  archive.writeZip(f, [{ name: 'manifest.json', data: Buffer.from('{"format":"anderes"}') }, { name: 'config.json', data: Buffer.from('{}') }]);
  assert.throws(() => archive.importArchive(f, path.join(d, 'e')), /not-wvtjp/);
  fs.rmSync(d, { recursive: true, force: true });
});

test('Pfade im Archiv koennen nicht ausbrechen', () => {
  const d = tmp();
  const f = path.join(d, 'p.wvtjp');
  const cfg = { buttons: { a: { id: 'a', file: 'audio/../../boese.wav', name: 'a' } }, banks: [], playlists: [] };
  archive.writeZip(f, [
    { name: 'manifest.json', data: Buffer.from('{"format":"wvtjp","formatVersion":1}') },
    { name: 'config.json', data: Buffer.from(JSON.stringify(cfg)) },
    { name: 'audio/../../boese.wav', data: Buffer.from('x') },
  ]);
  const dest = path.join(d, 'e');
  const imp = archive.importArchive(f, dest);
  assert.ok(imp.config.buttons.a.file.startsWith(dest));
  assert.ok(!fs.existsSync(path.join(d, 'boese.wav')));
  fs.rmSync(d, { recursive: true, force: true });
});

test('Engine.replaceConfig ersetzt alles und stoppt den Ton', () => {
  const d = tmp();
  const sent = [];
  const e = new Engine({ config: cfgLib.defaultConfig(), audio: { send: (m) => sent.push(m) }, saveDelay: 5 });
  const { cfg } = sample(d);
  const r = e.replaceConfig(cfg);
  assert.equal(r.ok, true);
  assert.ok(e.cfg.buttons.j1);
  assert.equal(e.cfg.playlists[0].id, 'liste');
  assert.ok(sent.some((m) => m.t === 'stopAll'));
  e.flush();
  fs.rmSync(d, { recursive: true, force: true });
});
