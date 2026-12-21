'use strict';
const test = require('node:test');
const assert = require('node:assert');
const dgram = require('dgram');
const osc = require('../src/osc');
const { createServer } = require('../src/server');
const { makeEngine, withButtons } = require('./helpers');

function pad(buf) {
  const n = (4 - (buf.length % 4)) % 4;
  return Buffer.concat([buf, Buffer.alloc(n)]);
}
const str = (s) => pad(Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]));
function msg(address, args = []) {
  let tags = ',';
  const parts = [];
  for (const a of args) {
    if (typeof a === 'string') {
      tags += 's';
      parts.push(str(a));
    } else if (a && a.f !== undefined) {
      tags += 'f';
      const b = Buffer.alloc(4);
      b.writeFloatBE(a.f);
      parts.push(b);
    } else {
      tags += 'i';
      const b = Buffer.alloc(4);
      b.writeInt32BE(a);
      parts.push(b);
    }
  }
  return Buffer.concat([str(address), str(tags), ...parts]);
}

test('osc.parse: Nachricht mit Argumenten und Bundle', () => {
  const m = osc.parse(msg('/stop/gong', [{ f: 1.5 }, 'x', 7]));
  assert.strictEqual(m[0].address, '/stop/gong');
  assert.deepStrictEqual(m[0].args.map((a) => a.v), [1.5, 'x', 7]);
  const inner = msg('/panic');
  const len = Buffer.alloc(4);
  len.writeInt32BE(inner.length);
  const bundle = Buffer.concat([str('#bundle'), Buffer.alloc(8), len, inner]);
  assert.strictEqual(osc.parse(bundle)[0].address, '/panic');
  assert.throws(() => osc.parse(Buffer.from('xyz')));
  assert.throws(() => osc.parse(Buffer.from('abcd\0\0\0\0')));
});

test('osc.toLine: Adresse -> Textbefehl', () => {
  const L = (a, args) => osc.toLine({ address: a, args: (args || []).map((v) => (typeof v === 'number' ? { t: 'f', v } : { t: 's', v })) });
  assert.strictEqual(L('/play/gong'), 'PLAY gong');
  assert.strictEqual(L('/play/1/2/3'), 'PLAY 1/2/3');
  assert.strictEqual(L('/play', ['1/2/3']), 'PLAY 1/2/3');
  assert.strictEqual(L('/stop/gong', [1.5]), 'STOP gong 1.5');
  assert.strictEqual(L('/panic'), 'PANIC');
  assert.strictEqual(L('/bank/2'), 'BANK 2');
  assert.strictEqual(L('/playlist/repeat/all'), 'PLAYLIST repeat all');
  assert.strictEqual(L('/playlist/play', [3]), 'PLAYLIST play 3');
  assert.strictEqual(L('/play'), null);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function send(port, buf) {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    s.send(buf, port, '127.0.0.1', () => {
      s.close();
      resolve();
    });
  });
}

test('UDP und OSC loesen Tasten per ID und Bank/Zeile/Spalte aus', async () => {
  const h = makeEngine();
  withButtons(h.engine, h.loadAll, ['Gong', 'Fanfare']);
  const srv = createServer({
    engine: h.engine, appDir: __dirname, assetsDir: __dirname, version: '9', webPort: 0, tcpPort: 0, udpPort: 0, oscPort: 0, host: '127.0.0.1', isLocal: () => true,
  });
  const info = await srv.start();
  try {
    assert.ok(info.udpPort && info.oscPort);
    const plays = () => h.sent.filter((x) => x.t === 'play').map((x) => x.id);
    await send(info.udpPort, Buffer.from('PLAY gong\r\nPLAY 1/1/2\n'));
    await send(info.oscPort, msg('/stopall'));
    await wait(80);
    assert.deepStrictEqual(plays(), ['gong', 'fanfare']);
    h.sent.length = 0;
    await send(info.oscPort, msg('/play/1/1/2'));
    await send(info.oscPort, msg('/play', ['gong']));
    await send(info.oscPort, Buffer.from('muell')); // ungueltig, darf nichts kaputt machen
    await send(info.udpPort, Buffer.from('PLAY 1/2\n')); // altes Format: ignoriert
    await wait(80);
    assert.deepStrictEqual(plays(), ['fanfare', 'gong']);
    const btn = h.engine.buttonsList().find((b) => b.id === 'fanfare');
    assert.strictEqual(btn.addr, '1/1/2');
    assert.strictEqual(btn.row, 1);
    assert.strictEqual(btn.col, 2);
  } finally {
    await srv.stop();
  }
});
