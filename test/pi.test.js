'use strict';
const nodeTest = require('node:test');
const linux = process.platform !== 'win32';
// Der Ton-Teil fuer den Raspberry Pi laeuft nur unter Linux
const test = (name, fn) => nodeTest(name, { skip: !linux }, fn);
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Mixer, RATE, CHUNK } = require('../pi/mixer');
const devices = require('../pi/devices');
const sys = require('../pi/system');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-'));
nodeTest.after(() => fs.rmSync(dir, { recursive: true, force: true }));
// Rampe: jeder Frame hat einen eigenen Wert (links), rechts negativ
const val = (i) => (i % 30011) + 1;
function ramp(name, frames) {
  const a = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) { a[i * 2] = val(i); a[i * 2 + 1] = -val(i); }
  const f = path.join(dir, name);
  fs.writeFileSync(f, Buffer.from(a.buffer));
  return f;
}
// synchrones Lesen, damit der Test ohne Echtzeit laeuft
function rig(opts = {}) {
  const ev = [];
  const m = new Mixer({ send: (e) => ev.push(e), read: (fd, buf, pos, cb) => { fs.readSync(fd, buf, 0, buf.length, pos); cb(null); }, budget: 0, ...opts });
  return { m, ev, run: (n, bs = 480) => { const out = new Float32Array(n * 2); for (let i = 0; i < n; i += bs) { const b = new Float32Array(Math.min(bs, n - i) * 2); m.render(b); out.set(b, i * 2); } return out; } };
}
const btn = (o) => ({ id: 'a', file: 'A', gainDb: 0, fadeIn: 0, loop: false, inPoint: 0, outPoint: 0, loopRegion: false, loopStart: 0, loopEnd: 0, ...o });
const G = 2 / 32768;
const near = (x, y, m) => assert.ok(Math.abs(x - y) < 1e-4, `${m}: ${x} statt ${y}`);

test('Mischer: spielt samplegenau ueber Abschnittsgrenzen und meldet das Ende', () => {
  const n = CHUNK * 2 + 1000, { m, ev, run } = rig();
  m.command({ t: 'sync', master: 1, buttons: [btn()] });
  m.command({ t: 'file', file: 'A', path: ramp('a.pcm', n), frames: n });
  m.command({ t: 'play', id: 'a', seq: 1 });
  const o = run(n + 960);
  for (const i of [0, 1, 479, 480, CHUNK - 1, CHUNK, CHUNK * 2, n - 1]) { near(o[i * 2], Math.min(1, val(i) * G), 'L ' + i); near(o[i * 2 + 1], Math.max(-1, -val(i) * G), 'R ' + i); }
  assert.strictEqual(o[n * 2], 0);
  assert.deepStrictEqual(ev.filter((e) => e.t !== 'tick' && e.t !== 'level').map((e) => e.t), ['started', 'ended']);
  assert.strictEqual(m.starved, 0);
});

test('Mischer: Loop-Bereich nahtlos, Ausstieg laeuft weiter', () => {
  const n = RATE * 4, { m, run } = rig();
  m.command({ t: 'sync', master: 1, buttons: [btn({ inPoint: 0.5, loopRegion: true, loopStart: 1, loopEnd: 1.5 })] });
  m.command({ t: 'file', file: 'A', path: ramp('b.pcm', n), frames: n });
  m.command({ t: 'play', id: 'a', seq: 1 });
  const o = run(RATE * 1.25 + 480 * 5);
  const src = (i) => { let p = RATE * 0.5 + i; while (p >= RATE * 1.5) p -= RATE * 0.5; return p; };
  for (const i of [0, RATE - 1, RATE, RATE + 1, RATE * 1.25]) near(o[i * 2], Math.min(1, val(src(i)) * G), 'Frame ' + i);
  m.command({ t: 'exit', id: 'a' });
  const at = m.voices.get('a').pos, o2 = run(RATE);
  near(o2[(RATE - 1) * 2], Math.min(1, val(at + RATE - 1) * G), 'nach Ausstieg');
});

test('Mischer: Ganz-Loop, Einblenden, Ausblenden, Panic', () => {
  const n = RATE, { m, ev, run } = rig();
  m.command({ t: 'sync', master: 1, buttons: [btn({ loop: true, fadeIn: 0.5 })] });
  const c = new Int16Array(n * 2).fill(8192);
  fs.writeFileSync(path.join(dir, 'c.pcm'), Buffer.from(c.buffer));
  m.command({ t: 'file', file: 'A', path: path.join(dir, 'c.pcm'), frames: n });
  m.command({ t: 'play', id: 'a', seq: 1 });
  const o = run(RATE * 2.4);
  near(o[Math.round(RATE * 0.25) * 2], 0.25, 'halb eingeblendet');
  near(o[RATE * 2 * 2], 0.5, 'dritter Durchlauf');
  m.command({ t: 'stop', id: 'a', fade: 1 });
  const f = run(RATE * 1.1);
  near(f[RATE], 0.5 * Math.pow(10, -30 / 20), 'halb ausgeblendet = -30 dB');
  assert.ok(ev.some((e) => e.t === 'ended'));
  assert.strictEqual(f[f.length - 1], 0);
  m.command({ t: 'play', id: 'a', seq: 2 });
  run(RATE);
  m.command({ t: 'stopAll', fade: 0 });
  assert.strictEqual(m.voices.size, 0);
  const p = run(960);
  assert.ok(p.slice(960).every((v) => v === 0), 'nach einem Block still');
});

test('Mischer: Neustart meldet kein Ende, Master, Bus und Begrenzung', () => {
  const n = RATE * 5, { m, ev, run } = rig();
  const c = new Int16Array(n * 2).fill(8192);
  fs.writeFileSync(path.join(dir, 'd.pcm'), Buffer.from(c.buffer));
  m.command({ t: 'sync', master: 0.5, buttons: [btn(), btn({ id: 'pl:1', bus: 'music' }), btn({ id: 'x', gainDb: 12 })] });
  m.command({ t: 'file', file: 'A', path: path.join(dir, 'd.pcm'), frames: n });
  run(9600);
  m.command({ t: 'play', id: 'a', seq: 1 });
  run(960);
  m.command({ t: 'play', id: 'a', seq: 2 });
  assert.ok(!ev.some((e) => e.t === 'ended'));
  let o = run(4800);
  near(o[o.length - 2], 0.25, 'Master 50 %');
  m.command({ t: 'stopAll', fade: 0 });
  m.command({ t: 'play', id: 'pl:1', seq: 3 });
  m.command({ t: 'bus', gain: 0.5, ramp: 0.2 });
  o = run(9600);
  near(o[4800 * 2], 0.25 * 0.75, 'Bus halb');
  near(o[o.length - 2], 0.125, 'Bus Ziel');
  m.command({ t: 'master', v: 1 });
  m.command({ t: 'play', id: 'x', seq: 4 });
  o = run(9600);
  assert.strictEqual(o[o.length - 2], 1);
});

test('Mischer: Start wartet auf die Datei; Stopp vorher bricht ab; langsame Karte = Stille statt Absturz', () => {
  const { m, ev, run } = rig();
  m.command({ t: 'sync', master: 1, buttons: [btn()] });
  m.command({ t: 'play', id: 'a', seq: 1 });
  m.command({ t: 'stop', id: 'a', fade: 0 });
  assert.deepStrictEqual(ev.pop(), { t: 'ended', id: 'a', seq: 1 });
  m.command({ t: 'play', id: 'a', seq: 2 });
  m.command({ t: 'file', file: 'A', path: ramp('e.pcm', RATE * 9), frames: RATE * 9 });
  assert.strictEqual(ev.pop().t, 'started');
  m.read = () => {}; // Karte antwortet nicht mehr
  run(RATE * 8);
  assert.ok(m.starved > 0);
});

test('Mischer: lange Dateien bleiben nicht ganz im Speicher', () => {
  const n = RATE * 100, { m, run } = rig();
  m.command({ t: 'sync', master: 1, buttons: [btn()] });
  m.command({ t: 'file', file: 'A', path: ramp('f.pcm', n), frames: n });
  m.command({ t: 'play', id: 'a', seq: 1 });
  run(RATE * 60);
  assert.ok(m.memory() < 25 * CHUNK * 4, String(m.memory()));
  assert.strictEqual(m.starved, 0);
});

test('Soundkarten: USB vor Klinke vor HDMI', () => {
  const p = path.join(dir, 'asound');
  fs.mkdirSync(p);
  fs.writeFileSync(path.join(p, 'cards'), ` 0 [Headphones     ]: bcm2835_headpho - bcm2835 Headphones
                      bcm2835 Headphones
 1 [vc4hdmi0       ]: vc4-hdmi - vc4-hdmi-0
                      vc4-hdmi-0
 2 [USB            ]: USB-Audio - Scarlett 2i4 USB
                      Focusrite Scarlett 2i4 USB at usb-0000:01:00.0-1.1, high speed
`);
  for (const i of [0, 1, 2]) fs.mkdirSync(path.join(p, 'card' + i, 'pcm0p'), { recursive: true });
  fs.writeFileSync(path.join(p, 'card2', 'usbid'), 'x');
  const l = devices.list(p);
  assert.deepStrictEqual(l.map((c) => c.kind), ['jack', 'hdmi', 'usb']);
  assert.strictEqual(l[2].label, 'USB: Scarlett 2i4 USB');
  assert.strictEqual(devices.best(l).id, 'USB');
  assert.strictEqual(devices.best(l.slice(0, 2)).id, 'Headphones');
  assert.strictEqual(devices.best([]), null);
});

test('System: Drosselung, Speicher, WLAN, Warnungen', () => {
  const t = sys.throttle('0x50005');
  assert.ok(t.undervolt && t.throttled && t.wasUndervolt && t.wasThrottled && !t.capped);
  assert.strictEqual(sys.throttle(undefined), null);
  assert.deepStrictEqual(sys.meminfo('MemTotal: 1000 kB\nMemFree: 1 kB\nMemAvailable:  500 kB'), { total: 1024000, free: 512000 });
  assert.deepStrictEqual(sys.wifi('Inter-| sta\n face | x\n wlan0: 0000   58.  -52.  -256        0'), { dev: 'wlan0', dbm: -52 });
  const s = { throttle: sys.throttle('0x50000'), temp: 60, disk: { free: 1e10 }, mem: { total: 2e9, free: 1e9 } };
  assert.deepStrictEqual(sys.warnings(s, { ok: true, lostUsb: '' }), []); // fruehere Unterspannung allein warnt nicht
  assert.deepStrictEqual(sys.warnings({ ...s, temp: 82 }, { ok: false, lostUsb: 'X' }), ['nosound', 'usblost', 'hot']);
});

test('Vorhoeren im Mischer: unabhaengig vom Master, Loop, Ende, Panic', () => {
  const n = RATE * 6, { m, ev, run } = rig();
  const c = new Int16Array(n * 2).fill(8192);
  fs.writeFileSync(path.join(dir, 'g.pcm'), Buffer.from(c.buffer));
  m.command({ t: 'sync', master: 0.5, buttons: [btn()] });
  m.command({ t: 'file', file: 'A', path: path.join(dir, 'g.pcm'), frames: n });
  run(4800);
  const pos = () => ev.filter((e) => e.t === 'auditionPos').pop();
  m.command({ t: 'audition', file: 'A', from: 1, hi: 3, gainDb: 0, loopStart: 0, loopEnd: 0 });
  let o = run(4800);
  near(o[o.length - 2], 0.5, 'Pegel ohne Master');
  assert.ok(pos().playing && Math.abs(pos().pos - 1.1) < 0.02);
  run(RATE * 2);
  assert.strictEqual(pos().playing, false);
  m.command({ t: 'audition', file: 'A', from: 1, hi: 5, loopStart: 2, loopEnd: 2.5 });
  run(RATE * 4);
  assert.ok(pos().playing && pos().pos >= 2 && pos().pos <= 2.5, String(pos().pos));
  m.command({ t: 'stopAll', fade: 0 });
  assert.strictEqual(pos().playing, false);
  run(480);
  o = run(480);
  assert.ok(o.every((v) => v === 0));
});

test('Engine: auf dem Pi startet eine nicht eingelesene Taste nicht, unter Windows wie bisher', () => {
  const { Engine } = require('../src/engine');
  for (const needLoaded of [true, false]) {
    const sent = [];
    const e = new Engine({ audio: { send: (x) => sent.push(x) }, save() {}, fileExists: () => true, fileStat: () => ({ mtime: 1, size: 1 }), saveDelay: 5, version: '1', needLoaded });
    e.onAudio({ t: 'ready' });
    e.addButtons({ files: ['/m/gong.wav'] });
    const id = Object.keys(e.cfg.buttons)[0];
    assert.strictEqual(e.play(id), needLoaded ? 'INVALID' : 'OK');
    e.panic();
    e.onAudio({ t: 'loaded', id, file: '/m/gong.wav', ok: true, dur: 3 });
    assert.strictEqual(e.play(id), 'OK');
    e.flush();
  }
});

test('IP-Einstellungen: Pruefung der Eingaben', () => {
  const { check, prefix, maskOf } = require('../pi/network');
  const o = { dev: 'eth0', method: 'manual', ip: '192.168.1.50', mask: '255.255.255.0', gw: '192.168.1.1', dns: '192.168.1.1, 9.9.9.9' };
  assert.deepStrictEqual(check(o), { ok: true, args: ['eth0', 'manual', '192.168.1.50/24', '192.168.1.1', '192.168.1.1,9.9.9.9'], ip: '192.168.1.50' });
  assert.deepStrictEqual(check({ ...o, gw: '', dns: '' }).args.slice(3), ['-', '-']);
  assert.deepStrictEqual(check({ dev: 'wlan0', method: 'auto' }).args, ['wlan0', 'auto']);
  for (const [k, v, e] of [['ip', '192.168.1.0', 'ip'], ['ip', '192.168.1.255', 'ip'], ['ip', '192.168.1.300', 'ip'], ['ip', '127.0.0.1', 'ip'], ['ip', '1.2.3', 'ip'], ['mask', '255.0.255.0', 'mask'], ['gw', '192.168.2.1', 'gw'], ['gw', '192.168.1.50', 'gw'], ['dns', 'x', 'dns'], ['dev', 'eth0;id', 'dev']]) assert.strictEqual(check({ ...o, [k]: v }).error, e, k + ' ' + v);
  assert.strictEqual(prefix('255.255.240.0'), 20);
  assert.strictEqual(maskOf(20), '255.255.240.0');
});

test('Stream Deck: Belegung, Blaettern, Panic aus, Umbruch', () => {
  const V = require('../pi/deck-view');
  const ids = Array.from({ length: 30 }, (_, i) => 'b' + i), buttons = {}, loaded = {};
  ids.forEach((i) => { buttons[i] = { name: i, color: 'red', loop: false }; loaded[i] = { ok: true, dur: 65 }; });
  const st = { banks: [{ name: 'A', ids }, { name: 'B', ids: ['b0'] }], buttons, loaded, playing: { b1: { pos: 5, dur: 65 } }, master: -2, volume: null, plState: 'stopped' };
  let L = V.layout(st, { bank: 0, page: 0 }, 32, true);
  assert.deepStrictEqual([L[27].id, L[28].kind, L[29].extra, L[30].kind, L[31].kind], ['b27', 'nav', '1/2', 'stop', 'panic']);
  assert.strictEqual(L[1].time, '-1:00');
  assert.strictEqual(V.layout(st, { bank: 0, page: 0 }, 32, false)[31].id, 'b28');
  L = V.layout(st, { bank: 0, page: 0 }, 15, true);
  assert.deepStrictEqual([L[11].id, L[12].kind, L[13].kind, L[14].kind], ['b11', 'nav', 'stop', 'panic']);
  assert.strictEqual(V.layout(st, { bank: 0, page: 0 }, 8, true)[7].kind, 'panic');
  assert.deepStrictEqual(V.step(st, { bank: 0, page: 1 }, 32, true, 1), { bank: 1, page: 0 });
  assert.deepStrictEqual(V.step(st, { bank: 0, page: 0 }, 32, true, -1), { bank: 1, page: 0 });
  assert.deepStrictEqual(V.step(st, { bank: 1, page: 0 }, 32, true, -1), { bank: 0, page: 1 });
  delete loaded.b2; loaded.b3 = { ok: false };
  L = V.layout(st, { bank: 0, page: 0 }, 32, true);
  assert.deepStrictEqual([L[2].state, L[3].state], ['loading', 'missing']);
  assert.strictEqual(V.layout({ ...st, banks: [] }, { bank: 3, page: 2 }, 32, true)[0], null);
  assert.strictEqual(V.clean('Hymne 🇩🇪 Ä'), 'Hymne Ä');
  const w = V.wrap('Einlaufmusik', [13], 78, 40).lines;
  assert.ok(w[0].endsWith('-') && w[1].length >= 3, w.join('|'));
  for (const n of [72, 96, 120]) for (const d of L) assert.strictEqual(V.drawKey(d, n).length, n * n * 3);
  assert.strictEqual(V.drawStrip(V.strip(st, { bank: 0, page: 0 }, true), 800, 100).length, 240000);
});

test('System: Verlauf bildet Durchschnitt und Hoechstwert je Abschnitt', { skip: !linux }, () => {
  const h = new sys.History(3, 2);
  for (const v of [90, 90, 90, 10, 20, 60, 0, 0, 30, 40]) h.add(v, 50);
  const r = h.get();
  assert.deepStrictEqual(r.cpu.points, [[10, 30], [40, 40]]); // nur die letzten zwei, der laufende zaehlt mit
  assert.strictEqual(r.cpu.max, 40);
  assert.strictEqual(r.cpu.avg, 18);
  assert.deepStrictEqual(r.mem.points[0], [50, 50]);
  assert.deepStrictEqual(new sys.History().get().cpu, { avg: 0, max: 0, points: [] });
});

test('System: Fehler der Speicherkarte', { skip: !linux }, () => {
  const d = { part: 'mmcblk0p2', disk: 'mmcblk0' }, ok = '/dev/mmcblk0p2 / ext4 rw,noatime 0 0\n/dev/mmcblk0p1 /boot/firmware vfat ro 0 0';
  const f = (o) => sys.diskFault(d, { mounts: ok, ...o });
  assert.strictEqual(f({}), '');
  assert.strictEqual(f({ kernel: 'mmc1: error -110 whilst initialising SDIO card\nbrcmfmac: error' }), ''); // WLAN-Baustein
  assert.strictEqual(f({ kernel: 'I/O error, dev mmcblk0, sector 123 op 0x3:(DISCARD) flags 0x800' }), '');
  assert.strictEqual(f({ kernel: 'I/O error, dev sda, sector 0 op 0x0:(READ)' }), '');
  assert.strictEqual(f({ kernel: 'I/O error, dev mmcblk0, sector 123 op 0x0:(READ) flags 0x80700' }), 'io');
  assert.strictEqual(f({ kernel: 'EXT4-fs error (device mmcblk0p2): ext4_find_entry:1683: inode #2' }), 'io');
  assert.strictEqual(f({ ext4: '3' }), 'io');
  assert.strictEqual(f({ ext4: '0' }), '');
  assert.strictEqual(f({ mounts: '/dev/mmcblk0p2 / ext4 ro,noatime 0 0' }), 'ro');
  assert.strictEqual(f({ mounts: 'overlay / overlay ro 0 0' }), '');
  const s = { mem: { total: 2e9, free: 1e9 }, temp: 50 }, a = { ok: true, lostUsb: '' };
  assert.deepStrictEqual(sys.warnings({ ...s, sd: 'io' }, a), ['sd']);
  assert.deepStrictEqual(sys.warnings({ ...s, sd: 'ro' }, a), ['sdro']);
});

test('System: Betriebssystem und Tonformat', { skip: !linux }, () => {
  const rel = 'NAME="Debian GNU/Linux"\nVERSION_ID="12"\nVERSION_CODENAME=bookworm\n';
  assert.deepStrictEqual(sys.osName(rel, true, '12.8', 'arm64'), { name: 'Raspberry Pi OS', version: '12.8 (bookworm)', bits: 64 });
  assert.deepStrictEqual(sys.osName(rel, false, 'trixie/sid', 'arm'), { name: 'Debian GNU/Linux', version: '12 (bookworm)', bits: 32 });
  const fs = require('fs'), os = require('os'), path = require('path'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wvt-'));
  const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  put('card1/pcm0p/sub0/hw_params', 'access: RW_INTERLEAVED\nformat: S32_LE\nchannels: 2\nrate: 48000 (48000/1)\n');
  put('card1/stream0', 'Focusrite\n\nPlayback:\n  Status: Running\n  Interface 1\n    Altset 1\n    Format: S32_LE\n    Channels: 4\n    Bits: 24\n\nCapture:\n  Interface 2\n    Format: S32_LE\n    Bits: 16\n');
  put('card0/pcm0p/sub0/hw_params', 'format: S16_LE\nrate: 48000 (48000/1)\n');
  put('card2/pcm0p/sub0/hw_params', 'closed\n');
  const d = require('../pi/devices');
  assert.deepStrictEqual(d.format(1, dir), { rate: 48000, bits: 24 });
  assert.deepStrictEqual(d.format(0, dir), { rate: 48000, bits: 16 });
  assert.strictEqual(d.format(2, dir), null);
  assert.strictEqual(d.format(7, dir), null);
  fs.rmSync(dir, { recursive: true });
});
