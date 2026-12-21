'use strict';
// Gemeinsame Test-Hilfen: Engine mit simuliertem Audio-Host.
const { Engine } = require('../src/engine');

function makeEngine(opts = {}) {
  const sent = [];
  const audio = { send: (m) => sent.push(m) };
  const engine = new Engine({
    config: opts.config,
    audio,
    save: opts.save || (() => {}),
    fileExists: opts.fileExists || (() => true),
    fileStat: opts.fileStat || (() => ({ mtime: 1, size: 1 })),
    saveDelay: 5,
    version: '9.9.9',
  });
  // Audio-Host meldet bereit und kennt alle Dateien (je 10 s lang)
  engine.onAudio({ t: 'ready' });
  const loadAll = () => {
    for (const b of Object.values(engine.cfg.buttons)) {
      const known = engine.rt.loaded.get(b.id);
      if (known && known.ok === false) continue; // fehlende Dateien meldet der echte Audio-Host nie als geladen
      engine.onAudio({ t: 'loaded', id: b.id, file: b.file, ok: true, dur: 10 });
    }
  };
  return { engine, sent, loadAll, last: () => sent[sent.length - 1] };
}

function withButtons(engine, loadAll, names) {
  const r = engine.addButtons({ files: names.map((n) => `C:\\jingles\\${n}.wav`) });
  loadAll();
  return r;
}

module.exports = { makeEngine, withButtons };
