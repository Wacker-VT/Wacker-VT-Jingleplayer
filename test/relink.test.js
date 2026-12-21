'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const relink = require('../src/relink');
const archive = require('../src/archive');
const { makeEngine, withButtons } = require('./helpers');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wvt-rl-')); }
function touch(f) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); }

test('Relink: fehlende Dateien aus Tasten und Playlist, jede nur einmal', () => {
  const cfg = { buttons: { a: { file: 'C:\\x\\a.wav' }, b: { file: 'C:\\x\\a.wav' }, c: { file: 'C:\\x\\c.wav' } }, playlists: [{ tracks: [{ file: 'C:\\y\\t.mp3' }, { file: 'C:\\x\\c.wav' }] }] };
  const exists = (f) => f === 'C:\\x\\c.wav';
  assert.deepStrictEqual(relink.missingFiles(cfg, exists), ['C:\\x\\a.wav', 'C:\\y\\t.mp3']);
});

test('Relink: Suche in Unterordnern, Gleichstand wird nach Pfadaehnlichkeit entschieden', async () => {
  const root = tmp();
  touch(path.join(root, 'Show', 'Jingles', 'Gong.wav'));
  touch(path.join(root, 'Show', 'Musik', 'Lied.mp3'));
  touch(path.join(root, 'Alt', 'Gong.wav'));
  touch(path.join(root, 'Show', 'Doppel', 'A', 'x.wav'));
  touch(path.join(root, 'Show', 'Doppel', 'B', 'x.wav'));
  touch(path.join(root, 'Show', 'Notiz.txt'));
  const cfg = {
    buttons: {
      g: { file: 'D:\\Daten\\Jingles\\gong.WAV' }, // Name gleich, Ordner Jingles passt
      l: { file: 'D:\\Daten\\Lied.mp3' }, // eindeutig
      x: { file: 'D:\\Daten\\A\\x.wav' }, // Ordner A passt
      y: { file: 'D:\\Daten\\x.wav' }, // Gleichstand A/B
      n: { file: 'D:\\Daten\\gibts-nicht.wav' },
    },
    playlists: [],
  };
  const r = await relink.relink(cfg, root, { exists: () => false });
  assert.strictEqual(r.total, 5);
  assert.strictEqual(r.map['D:\\Daten\\Jingles\\gong.WAV'], path.join(root, 'Show', 'Jingles', 'Gong.wav'));
  assert.strictEqual(r.map['D:\\Daten\\Lied.mp3'], path.join(root, 'Show', 'Musik', 'Lied.mp3'));
  assert.strictEqual(r.map['D:\\Daten\\A\\x.wav'], path.join(root, 'Show', 'Doppel', 'A', 'x.wav'));
  assert.deepStrictEqual(r.ambiguous, ['D:\\Daten\\x.wav']);
  assert.deepStrictEqual(r.notFound, ['D:\\Daten\\gibts-nicht.wav']);
  assert.strictEqual(r.found, 3);
  fs.rmSync(root, { recursive: true, force: true });
});

test('Engine: relinkFiles ersetzt Pfade in Tasten und Playlist', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  const old = engine.cfg.buttons.a.file;
  const r = engine.relinkFiles({ [old]: 'E:\\neu\\A.wav' });
  assert.deepStrictEqual(r, { ok: true, changed: 1 });
  assert.strictEqual(engine.cfg.buttons.a.file, 'E:\\neu\\A.wav');
  assert.strictEqual(engine.cfg.buttons.a.loud, null);
  assert.deepStrictEqual(engine.relinkFiles({}), { ok: true, changed: 0 });
});

test('Engine: Zaehler fehlender Dateien im Zustand', () => {
  const { engine } = makeEngine({ fileExists: (f) => !/B\.wav$/.test(f) });
  engine.addButtons({ files: ['C:\\j\\A.wav', 'C:\\j\\B.wav'] });
  assert.strictEqual(engine.snapshot().missingCount, 1);
  assert.deepStrictEqual(engine.missingFiles(), ['C:\\j\\B.wav']);
});

test('Archiv: Kurzblick und vorhandene Dateien behalten', () => {
  const dir = tmp();
  const a = path.join(dir, 'a.wav'); fs.writeFileSync(a, 'AAAA');
  const cfg = { buttons: { a: { id: 'a', name: 'A', file: a } }, banks: [{ id: 'b', name: 'B', cols: 2, rows: 1, cells: ['a', ''] }] };
  const out = path.join(dir, 'x.wvtjp');
  archive.exportArchive(cfg, out, { withAudio: true });
  const pk = archive.peekArchive(out);
  assert.strictEqual(pk.audio.length, 1);
  const dest = path.join(dir, 'ziel');
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(dest, pk.audio[0]), 'ALT');
  const keep = archive.importArchive(out, dest, { onExists: 'skip' });
  assert.strictEqual(fs.readFileSync(path.join(dest, pk.audio[0]), 'utf8'), 'ALT');
  assert.strictEqual(keep.config.buttons.a.file, path.join(dest, pk.audio[0]));
  archive.importArchive(out, dest, { onExists: 'replace' });
  assert.strictEqual(fs.readFileSync(path.join(dest, pk.audio[0]), 'utf8'), 'AAAA');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Engine: fehlende Playlist-Titel werden mitgezaehlt und markiert', () => {
  const { engine } = makeEngine({ fileExists: (f) => !/Weg\.mp3$/.test(f) });
  engine.addButtons({ files: ['C:\\j\\A.wav'] });
  engine.addPlaylist('P');
  const pl = engine.cfg.playlists[engine.cfg.playlists.length - 1];
  engine.addTracks(pl.id, ['C:\\m\\Da.mp3', 'C:\\m\\Weg.mp3']);
  const s = engine.snapshot();
  assert.strictEqual(s.missingCount, 1);
  assert.deepStrictEqual(s.missingTracks[pl.id], [2]);
});
