'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cfg = require('../src/config');

test('slugify: Umlaute, Sonderzeichen, leer', () => {
  assert.strictEqual(cfg.slugify('Gong Süß!'), 'gong-suess');
  assert.strictEqual(cfg.slugify('  Öl & Ärger  '), 'oel-aerger');
  assert.strictEqual(cfg.slugify('???'), 'taste');
  assert.ok(cfg.slugify('a'.repeat(100)).length <= 40);
});

test('uniqueId zaehlt hoch', () => {
  assert.strictEqual(cfg.uniqueId('gong', new Set(['gong', 'gong-2'])), 'gong-3');
});

test('defaultConfig ist gueltig und normalize ist stabil', () => {
  const d = cfg.defaultConfig();
  assert.deepStrictEqual(cfg.normalize(d), d);
  assert.strictEqual(d.banks[0].cells.length, 24);
});

test('normalize repariert kaputte Daten', () => {
  const n = cfg.normalize({
    settings: { tcpPort: 'x', webPort: 70000, panicFade: -5, master: 500 },
    buttons: {
      'Gong Eins': { name: 'Gong', file: 'a.wav', gainDb: 99, fadeOut: 'x', color: 'pink', retrigger: 'foo' },
      b2: null,
    },
    banks: [{ id: 'x', cols: 100, rows: 0, cells: ['Gong Eins', 'Gong Eins', 'gibt-es-nicht'] }],
  });
  assert.strictEqual(n.settings.tcpPort, 61012);
  assert.strictEqual(n.settings.webPort, 61090);
  assert.strictEqual(n.settings.panicFade, 0);
  assert.strictEqual(n.settings.master, 100);
  const b = n.buttons['gong-eins'];
  assert.ok(b, 'ID wurde bereinigt');
  assert.strictEqual(b.gainDb, 12);
  assert.strictEqual(b.fadeOut, 1);
  assert.strictEqual(b.color, 'navy');
  assert.strictEqual(b.retrigger, 'restart');
  assert.strictEqual(n.banks[0].cols, 12);
  assert.strictEqual(n.banks[0].rows, 1);
  assert.strictEqual(n.banks[0].cells.length, 12);
  assert.strictEqual(n.banks[0].cells.filter((c) => c === 'gong-eins').length, 1, 'jede Taste nur einmal');
  assert.ok(n.buttons.b2, 'Taste ohne Daten bleibt mit Vorgaben erhalten');
});

test('normalize: Taste ohne Platz kommt in freie Zelle', () => {
  const n = cfg.normalize({ buttons: { a: { file: 'a.wav' } }, banks: [{ cols: 2, rows: 1, cells: [] }] });
  assert.strictEqual(n.banks[0].cells[0], 'a');
});

test('load/save: Rundlauf und defekte Datei', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wvtjp-'));
  const file = path.join(dir, 'sub', 'c.json');
  assert.deepStrictEqual(cfg.load(file), cfg.defaultConfig());
  const c = cfg.defaultConfig();
  c.buttons.a = cfg.cleanButton({ name: 'A', file: 'x.wav' }, 'a');
  c.banks[0].cells[3] = 'a';
  cfg.save(file, c);
  assert.deepStrictEqual(cfg.load(file), c);
  fs.writeFileSync(file, '{kaputt');
  assert.deepStrictEqual(cfg.load(file), cfg.defaultConfig());
  assert.ok(fs.readdirSync(path.dirname(file)).some((f) => f.includes('defekt')), 'Sicherung der defekten Datei');
});

test('resolveRef: ID und Bank/Zeile/Spalte', () => {
  const c = cfg.defaultConfig();
  c.buttons.gong = cfg.cleanButton({ file: 'g.wav' }, 'gong');
  c.banks[0].cells[4] = 'gong'; // 6 Spalten: Zeile 1, Spalte 5
  assert.strictEqual(cfg.resolveRef(c, 'gong'), 'gong');
  assert.strictEqual(cfg.resolveRef(c, 'GONG'), 'gong');
  assert.strictEqual(cfg.resolveRef(c, '1/1/5'), 'gong');
  assert.strictEqual(cfg.resolveRef(c, '1/1/6'), null, 'leer');
  assert.strictEqual(cfg.resolveRef(c, '1/1/7'), null, 'Spalte zu gross');
  assert.strictEqual(cfg.resolveRef(c, '1/5/1'), null, 'leer');
  assert.strictEqual(cfg.resolveRef(c, '1/0/1'), null);
  assert.strictEqual(cfg.resolveRef(c, '2/1/1'), null, 'Bank fehlt');
  assert.strictEqual(cfg.resolveRef(c, '1/5'), null, 'altes Format entfaellt');
  c.banks[0].cells[7] = 'gong'; // Zeile 2, Spalte 2
  assert.strictEqual(cfg.resolveRef(c, '1/2/2'), 'gong');
  assert.strictEqual(cfg.resolveRef(c, 'nix'), null);
  assert.deepStrictEqual(cfg.findCell(c, 'gong'), { bank: 0, index: 4 });
});
