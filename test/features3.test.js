'use strict';
const test = require('node:test');
const assert = require('node:assert');
const cfgLib = require('../src/config');
const { makeEngine, withButtons } = require('./helpers');

test('Gruppen: Liste, Uebernahme aus Tasten, Gross-/Kleinschreibung', () => {
  const cfg = cfgLib.normalize({
    buttons: { a: { group: 'Musik' }, b: { group: 'musik' }, c: { group: 'Jingle' } },
    groups: [{ name: 'Musik', output: 'Kopfhoerer' }, { name: 'Leer' }],
  });
  assert.deepStrictEqual(cfg.groups.map((g) => g.name), ['Musik', 'Leer', 'Jingle']);
  assert.strictEqual(cfg.buttons.b.group, 'Musik');
  assert.strictEqual(cfg.groups[0].output, 'Kopfhoerer');
  assert.strictEqual(cfgLib.cleanSettings({ previewOutput: '@main' }).previewOutput, '@main');
});

test('Gruppen: anlegen, umbenennen aktualisiert Tasten, loeschen', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B', 'C']);
  assert.strictEqual(engine.updateButton('a', { group: 'Musk' }).ok, true); // Tippfehler, legt Gruppe an
  engine.updateButton('b', { group: 'musk' }); // andere Schreibweise = dieselbe Gruppe
  assert.strictEqual(engine.cfg.buttons.b.group, 'Musk');
  assert.deepStrictEqual(engine.cfg.groups.map((g) => g.name), ['Musk']);
  assert.strictEqual(engine.renameGroup('Musk', 'Musik').ok, true);
  assert.strictEqual(engine.cfg.buttons.a.group, 'Musik');
  assert.strictEqual(engine.cfg.buttons.b.group, 'Musik');
  assert.strictEqual(engine.addGroup('Effekte').ok, true);
  assert.strictEqual(engine.renameGroup('Effekte', 'MUSIK').error, 'taken');
  assert.strictEqual(engine.renameGroup('Musik', '').error, 'empty');
  assert.strictEqual(engine.deleteGroup('Musik').ok, true);
  assert.strictEqual(engine.cfg.buttons.a.group, '');
  assert.deepStrictEqual(engine.cfg.groups.map((g) => g.name), ['Effekte']);
});

test('Ausgaenge: Taste vor Gruppe vor Standard, Geraeteliste, fehlende Ausgaenge', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A', 'B', 'C']);
  engine.updateSettings({ defaultOutput: 'Haupt' });
  engine.updateButton('b', { group: 'Fx' });
  engine.updateGroup('Fx', { output: 'Buehne' });
  engine.updateButton('c', { group: 'Fx', output: 'Kopfhoerer' });
  const sync = sent.filter((m) => m.t === 'sync').pop();
  const out = Object.fromEntries(sync.buttons.map((x) => [x.id, x.output]));
  assert.deepStrictEqual(out, { a: 'Haupt', b: 'Buehne', c: 'Kopfhoerer' });
  assert.strictEqual(sync.defaultOutput, 'Haupt');
  assert.deepStrictEqual(engine.snapshot().missingOutputs, []); // Liste noch unbekannt
  engine.onAudio({ t: 'devices', list: [{ id: '1', label: 'Haupt' }, { id: '2', label: 'Buehne' }], labeled: true });
  assert.deepStrictEqual(engine.snapshot().devices, ['Haupt', 'Buehne']);
  assert.deepStrictEqual(engine.snapshot().missingOutputs, ['Kopfhoerer']);
  engine.updateSettings({ previewOutput: 'Weg' });
  assert.deepStrictEqual(engine.snapshot().missingOutputs.sort(), ['Kopfhoerer', 'Weg']);
});

test('Vorhoeren: braucht Vorhoer-Ausgang, Position und Ende kommen vom Host', () => {
  const { engine, sent, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['A']);
  assert.strictEqual(engine.audition('a', { from: 2 }).error, 'no-preview-output');
  engine.updateSettings({ previewOutput: 'Kopfhoerer' });
  assert.strictEqual(engine.audition('a', { from: 2, hi: 9 }).ok, true);
  const m = sent.filter((x) => x.t === 'audition').pop();
  assert.strictEqual(m.from, 2);
  assert.strictEqual(m.hi, 9);
  assert.strictEqual(m.loopEnd, 0); // ohne Loop-Bereich
  assert.strictEqual(sent.filter((x) => x.t === 'sync').pop().previewOutput, 'Kopfhoerer');
  engine.onAudio({ t: 'auditionPos', pos: 3.5, dur: 12, playing: true });
  assert.strictEqual(engine.snapshot().audition.pos, 3.5);
  engine.onAudio({ t: 'auditionPos', pos: 9, dur: 12, playing: false });
  assert.strictEqual(engine.snapshot().audition.playing, false);
});
