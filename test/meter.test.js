'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { makeEngine, withButtons } = require('./helpers');
const { Mixer, RATE } = require('../pi/mixer');
const { createServer } = require('../src/server');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const db = (v) => 20 * Math.log10(v);

test('Engine: Pegel beider Quellen sammeln, in dB melden, Uebersteuerung nur ueber 0 dB', async () => {
  const { engine } = makeEngine();
  const got = [];
  engine.on('level', (l) => got.push(l));
  engine.onAudio({ t: 'level', list: [{ o: '', l: 0.5, r: 0 }] });
  assert.deepEqual(got[0], [['', -6, null, 0, 0]]);
  engine.onAudio({ t: 'level', list: [{ o: '', l: 1, r: 0.1 }] });
  engine.onAudio({ t: 'level', list: [{ o: '', l: 0.2, r: 1.2 }, { o: 'ASIO: X 1-2', l: NaN, r: -1 }] });
  await wait(80);
  assert.equal(got.length, 2);
  assert.deepEqual(got[1], [['', 0, 1.6, 0, 1], ['ASIO: X 1-2', null, null, 0, 0]]);
  engine.onAudio({ t: 'level', list: 'x' }); // Unsinn stoert nicht
  engine.onAudio({ t: 'level', list: [{ o: '', l: Math.pow(10, -0.1 / 20), r: 1.0001 }] });
  await wait(80);
  assert.deepEqual(got[2], [['', -0.1, 0, 0, 0]]);
});

test('Engine: Ausgaenge fuer die einzelnen Meter', () => {
  const { engine, loadAll } = makeEngine();
  withButtons(engine, loadAll, ['a', 'b', 'c']);
  assert.deepEqual(engine.snapshot().meterOutputs, ['']);
  engine.onAudio({ t: 'devices', labeled: true, list: [{ id: '1', label: 'HDMI' }, { id: '2', label: 'USB' }] });
  engine.onAudio({ t: 'asioDevices', list: [{ label: 'ASIO: F 1-2', driver: 'F', ch: 1, channels: 2 }] });
  const ids = Object.keys(engine.cfg.buttons);
  engine.updateButton(ids[0], { output: 'HDMI' });
  engine.updateButton(ids[1], { output: 'ASIO: F 1-2' });
  engine.updateButton(ids[2], { output: 'Weg' }); // fehlendes Geraet spielt ueber den Standardausgang
  assert.deepEqual(engine.snapshot().meterOutputs, ['', 'HDMI', 'ASIO: F 1-2']);
});

test('Server: Pegel kommen ueber den Ereignisstrom', async () => {
  const { engine } = makeEngine();
  const srv = createServer({ engine, appDir: path.join(__dirname, '..', 'app'), assetsDir: path.join(__dirname, '..', 'assets', 'branding'), legalDir: path.join(__dirname, '..'), version: '1', webPort: 0, tcpPort: 0, udpPort: 0, oscPort: 0, host: '127.0.0.1' });
  const info = await srv.start();
  let text = '';
  const req = http.get({ port: info.webPort, path: '/api/events' }, (res) => res.on('data', (d) => { text += d; }));
  req.on('error', () => {});
  await wait(150);
  engine.onAudio({ t: 'level', list: [{ o: '', l: 0.1, r: 0.01 }] });
  await wait(100);
  req.destroy();
  await srv.stop();
  assert.match(text, /event: level\ndata: \[\["",-20,-40,0,0\]\]\n\n/);
});

test('Pi-Mischer: Pegel nach dem Master, ohne Vorhoeren, Stille am Ende', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wvt-meter-'));
  const mk = (name, l, r, sec) => {
    const n = Math.round(sec * RATE), b = Buffer.alloc(n * 4);
    for (let i = 0; i < n; i++) { b.writeInt16LE(Math.round(l * 16384), i * 4); b.writeInt16LE(Math.round(r * 16384), i * 4 + 2); }
    fs.writeFileSync(path.join(dir, name), b);
    return { t: 'file', file: name, path: path.join(dir, name), frames: n };
  };
  const ev = [];
  const m = new Mixer({ send: (e) => ev.push(e) });
  const out = new Float32Array(960);
  const run = (ms) => { for (let i = 0; i < ms / 10; i++) m.render(out); };
  const levels = () => ev.filter((e) => e.t === 'level').map((e) => e.list[0]);
  m.command({ t: 'sync', master: 1, buttons: [{ id: 'a', file: 'a' }, { id: 'b', file: 'b' }] });
  m.command(mk('a', 0.5, 0.25, 0.5));
  m.command(mk('b', 0.8, 0.1, 0.5));
  await wait(50);
  run(200);
  assert.equal(levels().length, 0); // ohne Ton keine Meldungen
  m.command({ t: 'audition', file: 'b', from: 0, hi: 0 });
  await wait(20);
  run(200);
  assert.equal(levels().length, 0); // Vorhoeren zaehlt nicht
  m.command({ t: 'auditionStop' });
  m.command({ t: 'play', id: 'a', seq: 1 });
  await wait(20);
  run(200);
  let l = levels();
  assert.ok(l.length >= 3 && l.length <= 5, String(l.length));
  assert.ok(Math.abs(db(l[2].l) + 6.02) < 0.05 && Math.abs(db(l[2].r) + 12.04) < 0.05);
  m.command({ t: 'play', id: 'b', seq: 2 });
  await wait(20);
  run(100);
  l = levels();
  assert.ok(Math.abs(l[l.length - 1].l - 1.3) < 0.01, 'Summe ueber 0 dB vor der Begrenzung'); 
  assert.ok(out[0] <= 1);
  m.command({ t: 'master', v: 0.1 });
  run(150);
  l = levels();
  assert.ok(Math.abs(l[l.length - 1].l - 0.13) < 0.01);
  run(800);
  l = levels();
  assert.equal(l[l.length - 1].l, 0);
  const n = l.length;
  run(500);
  assert.equal(levels().length, n); // danach Ruhe
  m.files.forEach((f, k) => m.dropFile(k));
  fs.rmSync(dir, { recursive: true, force: true });
});
