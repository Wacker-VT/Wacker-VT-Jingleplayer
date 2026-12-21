'use strict';
const test = require('node:test');
const assert = require('node:assert');
const protocol = require('../src/protocol');
const { makeEngine, withButtons } = require('./helpers');

function setup() {
  const h = makeEngine();
  withButtons(h.engine, h.loadAll, ['Gong', 'Fanfare']);
  return h;
}
const run = (engine, line, ctx) => protocol.exec(engine, line, ctx);

test('tokenize: Anfuehrungszeichen und Leerzeichen', () => {
  assert.deepStrictEqual(protocol.tokenize('BANK "Show 1"'), ['BANK', 'Show 1']);
  assert.deepStrictEqual(protocol.tokenize('  PLAY   gong '), ['PLAY', 'gong']);
  assert.deepStrictEqual(protocol.tokenize('A "x \\" y"'), ['A', 'x " y']);
  assert.deepStrictEqual(protocol.tokenize(''), []);
});

test('PLAY / STOP / TOGGLE / FADEOUT', () => {
  const { engine, sent } = setup();
  assert.strictEqual(run(engine, 'play gong'), 'OK');
  assert.ok(sent.some((x) => x.t === 'play' && x.id === 'gong'));
  assert.strictEqual(run(engine, 'PLAY 1/1/2'), 'OK', 'Bank/Zeile/Spalte');
  assert.strictEqual(run(engine, 'PLAY 1/2'), 'INVALID', 'altes Format');
  assert.strictEqual(run(engine, 'PLAY nix'), 'INVALID');
  assert.strictEqual(run(engine, 'PLAY'), 'ERROR');
  assert.strictEqual(run(engine, 'PLAY a b'), 'ERROR');
  assert.strictEqual(run(engine, 'STOP gong 2,5'), 'OK');
  assert.strictEqual(sent.filter((x) => x.t === 'stop').pop().fade, 2.5);
  assert.strictEqual(run(engine, 'STOP gong abc'), 'ERROR');
  assert.strictEqual(run(engine, 'FADEOUT gong 1'), 'OK');
  assert.strictEqual(run(engine, 'TOGGLE fanfare'), 'OK');
  assert.strictEqual(run(engine, 'TOGGLE nix'), 'INVALID');
});

test('PANIC, STOPALL, MASTER, BANK', () => {
  const { engine, sent } = setup();
  assert.strictEqual(run(engine, 'PANIC'), 'OK');
  assert.strictEqual(sent.filter((x) => x.t === 'stopAll').pop().fade, 0);
  assert.strictEqual(run(engine, 'PANIC 1'), 'ERROR');
  assert.strictEqual(run(engine, 'STOPALL'), 'OK');
  assert.strictEqual(run(engine, 'STOPALL 1.5'), 'OK');
  assert.strictEqual(run(engine, 'STOPALL 1 2'), 'ERROR');
  assert.strictEqual(run(engine, 'STOPALL x'), 'ERROR');
  assert.strictEqual(run(engine, 'MASTER 55'), 'OK');
  assert.strictEqual(run(engine, 'MASTER'), 'MASTER 55');
  assert.strictEqual(run(engine, 'MASTER laut'), 'ERROR');
  engine.addBank();
  engine.updateBank('bank-2', { name: 'Show Zwei' });
  assert.strictEqual(run(engine, 'BANK "Show Zwei"'), 'OK');
  assert.strictEqual(run(engine, 'BANK Show Zwei'), 'OK');
  assert.strictEqual(run(engine, 'BANK 9'), 'INVALID');
  assert.strictEqual(run(engine, 'BANK'), 'ERROR');
});

test('BUTTONS und STATE liefern reines ASCII-JSON', () => {
  const { engine } = makeEngine();
  engine.addButtons({ files: ['C:\\Süße Fanfare.wav'] });
  engine.updateButton('suesse-fanfare', { name: 'Süße Fanfare' });
  const line = run(engine, 'BUTTONS');
  assert.ok(line.startsWith('BUTTONS '));
  assert.ok(/^[\x20-\x7e]+$/.test(line), 'nur ASCII');
  const list = JSON.parse(line.slice(8));
  assert.strictEqual(list[0].name, 'Süße Fanfare');
  assert.strictEqual(list[0].bank, 1);
  assert.strictEqual(list[0].row, 1);
  assert.strictEqual(list[0].col, 1);
  assert.strictEqual(list[0].addr, '1/1/1');
  const st = JSON.parse(run(engine, 'STATE').slice(6));
  assert.strictEqual(st.master, 100);
  assert.deepStrictEqual(st.banks, [{ id: 'bank-1', name: 'Bank 1' }]);
});

test('UPDATES nur mit Verbindung, VERSION, Unbekanntes', () => {
  const { engine } = setup();
  assert.strictEqual(run(engine, 'UPDATES ON'), 'INVALID', 'ohne Verbindung (Web)');
  let on = null;
  assert.strictEqual(run(engine, 'UPDATES on', { setUpdates: (v) => (on = v) }), 'OK');
  assert.strictEqual(on, true);
  assert.strictEqual(run(engine, 'UPDATES maybe', { setUpdates: () => {} }), 'ERROR');
  assert.strictEqual(run(engine, 'version'), 'VERSION WVT-JINGLE 9.9.9 PROTOCOL 1');
  assert.strictEqual(run(engine, 'FOO'), 'ERROR');
  assert.strictEqual(run(engine, '   '), 'ERROR');
});
