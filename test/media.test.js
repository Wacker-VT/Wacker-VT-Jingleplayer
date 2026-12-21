'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { Readable } = require('stream');
const media = require('../src/media');
const cfgLib = require('../src/config');
const { createServer } = require('../src/server');
const { Engine } = require('../src/engine');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wvtjp-media-'));
const wr = (p, n = 10) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(n, 1)); };

test('Pfade bleiben im Medienordner', () => {
  const root = tmp();
  assert.strictEqual(media.resolveIn(root, '../x'), null);
  assert.strictEqual(media.resolveIn(root, 'a/../../x'), null);
  assert.strictEqual(media.resolveIn(root, 'a/b'), path.join(root, 'a', 'b'));
  assert.strictEqual(media.resolveIn(root, ''), root);
  assert.strictEqual(media.safeName('..\\..\\evil.wav'), 'evil.wav');
  assert.strictEqual(media.safeName('a:b*c?.wav'), 'a_b_c_.wav');
  assert.strictEqual(media.relativeTo(root, path.join(root, 'a', 'g.wav')), 'a/g.wav');
  assert.strictEqual(media.relativeTo(root, path.join(os.tmpdir(), 'andere.wav')), null);
});

test('Auflisten, Ordner anlegen, umbenennen, loeschen', () => {
  const root = tmp();
  wr(path.join(root, 'Gong.wav'));
  wr(path.join(root, 'Musik', 'a.mp3'));
  fs.writeFileSync(path.join(root, 'notiz.txt'), 'x');
  fs.writeFileSync(path.join(root, 'halb.wav.part'), 'x');
  const l = media.list(root, '');
  assert.deepStrictEqual(l.entries.map((e) => e.name), ['Musik', 'Gong.wav']); // Ordner zuerst, nur Audio
  assert.ok(media.mkdir(root, '', 'Neu').ok);
  assert.strictEqual(media.mkdir(root, '', 'Neu').error, 'exists');
  assert.strictEqual(media.mkdir(root, '', '..').ok, false);
  assert.strictEqual(media.rename(root, 'Gong.wav', 'Gong2.txt').error, 'ext');
  assert.ok(media.rename(root, 'Gong.wav', 'Gong2.wav').ok);
  assert.ok(fs.existsSync(path.join(root, 'Gong2.wav')));
  assert.strictEqual(media.remove(root, '../x').ok, false);
  assert.strictEqual(media.remove(root, '').ok, false);
  assert.ok(media.remove(root, 'Musik').ok);
  assert.ok(!fs.existsSync(path.join(root, 'Musik')));
});

test('Hochladen: gleicher Name bekommt eine Nummer, falsche Endung wird abgelehnt', async () => {
  const root = tmp();
  const up = (name, data, opts) => media.saveStream(root, 'Sub', name, Readable.from([Buffer.from(data)]), opts);
  const a = await up('Gong.wav', 'abc');
  assert.ok(a.ok);
  assert.strictEqual(a.path, 'Sub/Gong.wav');
  const b = await up('Gong.wav', 'abcd');
  assert.strictEqual(b.name, 'Gong (2).wav');
  const c = await up('Gong.wav', 'xy', { overwrite: true });
  assert.strictEqual(c.name, 'Gong.wav');
  assert.strictEqual(fs.statSync(path.join(root, 'Sub', 'Gong.wav')).size, 2);
  assert.strictEqual((await up('virus.exe', 'x')).error, 'ext');
  assert.strictEqual((await up('leer.wav', '')).error, 'empty');
  assert.strictEqual((await up('gross.wav', '0123456789', { maxBytes: 5 })).error, 'too-large');
  assert.ok(!fs.readdirSync(path.join(root, 'Sub')).some((n) => n.endsWith('.part')));
  assert.strictEqual((await media.saveStream(root, '../raus', 'a.wav', Readable.from([Buffer.from('x')]))).error, 'name');
});

test('Kopieren: gleiche Datei wird wiederverwendet, sonst nummeriert', () => {
  const root = tmp();
  const src = path.join(tmp(), 'Gong.wav');
  wr(src, 10);
  const r1 = media.copyIn(root, '', src);
  assert.ok(r1.ok && !r1.reused);
  const r2 = media.copyIn(root, '', src);
  assert.ok(r2.reused);
  assert.strictEqual(r2.abs, r1.abs);
  const src2 = path.join(tmp(), 'Gong.wav');
  wr(src2, 20);
  const r3 = media.copyIn(root, '', src2);
  assert.strictEqual(path.basename(r3.abs), 'Gong (2).wav');
});

test('Konfiguration: Dateien im Medienordner werden relativ gespeichert und wieder aufgeloest', () => {
  const root = tmp();
  const cfgFile = path.join(tmp(), 'config.json');
  const cfg = cfgLib.defaultConfig();
  const inside = path.join(root, 'Sub', 'Gong.wav');
  const outside = path.join(os.tmpdir(), 'fremd.wav');
  cfg.buttons.gong = cfgLib.cleanButton({ name: 'Gong', file: inside, loud: { lufs: -20, peak: -1, file: inside, mtime: 1, size: 1, from: 0, to: 0, auto: null } }, 'gong');
  cfg.buttons.fremd = cfgLib.cleanButton({ name: 'Fremd', file: outside }, 'fremd');
  cfg.banks[0].cells[0] = 'gong';
  cfg.banks[0].cells[1] = 'fremd';
  cfgLib.save(cfgFile, cfg, root);
  const raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  assert.strictEqual(raw.buttons.gong.file, 'media:Sub/Gong.wav');
  assert.strictEqual(raw.buttons.gong.loud.file, 'media:Sub/Gong.wav');
  assert.strictEqual(raw.buttons.fremd.file, outside);
  assert.strictEqual(cfg.buttons.gong.file, inside, 'Speicher bleibt unveraendert');
  // Umzug: anderer Standardordner, gleiche Konfiguration
  const root2 = tmp();
  const back = cfgLib.load(cfgFile, root2);
  assert.strictEqual(back.buttons.gong.file, path.join(root2, 'Sub', 'Gong.wav'));
  assert.strictEqual(back.buttons.gong.loud.file, back.buttons.gong.file);
  assert.strictEqual(back.buttons.fremd.file, outside);
});

function mk(root, extra = {}) {
  const sent = [];
  const engine = new Engine({ config: extra.config, audio: { send: (m) => sent.push(m) }, save: () => {}, fileExists: (f) => fs.existsSync(f), mediaDefault: root, saveDelay: 5, version: 't' });
  engine.onAudio({ t: 'ready' });
  return { engine, sent };
}

test('Engine: Kopieren ist Opt-in', () => {
  const root = tmp();
  const src = path.join(tmp(), 'Gong.wav');
  wr(src);
  const { engine } = mk(root);
  assert.strictEqual(engine.cfg.settings.copyToMedia, false);
  assert.deepStrictEqual(engine.ingest([src]).files, [src]);
  engine.updateSettings({ copyToMedia: true });
  const r = engine.ingest([src], 'Jingles');
  assert.strictEqual(r.copied, 1);
  assert.strictEqual(r.files[0], path.join(root, 'Jingles', 'Gong.wav'));
  engine.updateSettings({ mediaDir: 'relativ/nein' });
  assert.strictEqual(engine.cfg.settings.mediaDir, '', 'nur absolute Pfade');
});

test('Engine: Umbenennen und Loeschen fuehren Tasten und Playlists nach', () => {
  const root = tmp();
  wr(path.join(root, 'A', 'Gong.wav'));
  wr(path.join(root, 'A', 'Musik.mp3'));
  const { engine } = mk(root);
  const files = engine.mediaPaths(['A/Gong.wav', '../x.wav', 'A/fehlt.wav']);
  assert.deepStrictEqual(files, [path.join(root, 'A', 'Gong.wav')]);
  const id = engine.addButtons({ files }).added[0];
  const pl = engine.cfg.playlists[0] || (engine.addPlaylist('P'), engine.cfg.playlists[0]);
  engine.addTracks(pl.id, [path.join(root, 'A', 'Musik.mp3')]);
  assert.strictEqual(engine.mediaList('A').entries.find((e) => e.name === 'Gong.wav').used, 1);
  assert.ok(engine.mediaRename('A/Gong.wav', 'Bong.wav').ok);
  assert.strictEqual(engine.cfg.buttons[id].file, path.join(root, 'A', 'Bong.wav'));
  assert.ok(engine.mediaRename('A', 'B').ok);
  assert.strictEqual(engine.cfg.buttons[id].file, path.join(root, 'B', 'Bong.wav'));
  assert.strictEqual(engine.cfg.playlists[0].tracks[0].file, path.join(root, 'B', 'Musik.mp3'));
  assert.strictEqual(engine.mediaDelete('B/Bong.wav').error, 'in-use');
  assert.ok(fs.existsSync(path.join(root, 'B', 'Bong.wav')));
  assert.ok(engine.mediaDelete('B/Bong.wav', true).ok);
  assert.ok(!fs.existsSync(path.join(root, 'B', 'Bong.wav')));
});

function req(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const r = http.request({ method, hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: { ...(data ? { 'Content-Length': data.length } : {}), ...headers } }, (res) => {
      const ch = [];
      res.on('data', (c) => ch.push(c));
      res.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(ch).toString()); } catch (e) { /* ok */ } resolve({ status: res.statusCode, json: j }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

test('Server: Upload, Liste und Verwaltung; Fremde brauchen freigegebenes Web-Bearbeiten', async () => {
  const root = tmp();
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'app')); fs.mkdirSync(path.join(dir, 'assets'));
  const { engine } = mk(root);
  let local = false;
  const srv = createServer({ engine, appDir: path.join(dir, 'app'), assetsDir: path.join(dir, 'assets'), version: 't', webPort: 0, tcpPort: 0, udpPort: 0, oscPort: 0, host: '127.0.0.1', isLocal: () => local });
  const info = await srv.start();
  const base = `http://127.0.0.1:${info.webPort}`;
  try {
    const audio = Buffer.alloc(2000, 7);
    assert.strictEqual((await req('POST', `${base}/api/upload?name=Gong.wav`, audio)).status, 403, 'ohne Freigabe verboten');
    assert.strictEqual((await req('GET', `${base}/api/media`)).status, 403);
    engine.updateSettings({ webEdit: true });
    const up = await req('POST', `${base}/api/upload?dir=Sub&name=Gong.wav`, audio);
    assert.strictEqual(up.status, 200);
    assert.strictEqual(up.json.path, 'Sub/Gong.wav');
    assert.strictEqual((await req('POST', `${base}/api/upload?dir=..&name=a.wav`, audio)).status, 400);
    assert.strictEqual((await req('POST', `${base}/api/upload?name=a.exe`, audio)).status, 400);
    const ls = await req('GET', `${base}/api/media?dir=Sub`);
    assert.deepStrictEqual(ls.json.entries.map((e) => e.name), ['Gong.wav']);
    assert.strictEqual(ls.json.root, undefined, 'Fremde sehen den Ordnerpfad nicht');
    // Taste aus dem Upload anlegen (von ausserhalb nur ueber Namen im Medienordner)
    const add = await req('POST', `${base}/api/config`, { op: 'addButtons', mediaFiles: ['Sub/Gong.wav'] });
    assert.strictEqual(add.json.ok, true);
    assert.strictEqual((await req('POST', `${base}/api/config`, { op: 'addButtons', files: ['C:\\geheim\\x.wav'] })).status, 403, 'volle Pfade nur lokal');
    assert.strictEqual(Object.values(engine.cfg.buttons)[0].file, path.join(root, 'Sub', 'Gong.wav'));
    assert.strictEqual(Object.keys(engine.cfg.buttons).length, 1);
    assert.strictEqual((await req('POST', `${base}/api/media`, { op: 'delete', dir: 'Sub', name: 'Gong.wav' })).status, 400, 'in Benutzung');
    // Datei einer Taste per Upload ersetzen (von aussen nur ueber den Medienordner)
    await req('POST', `${base}/api/upload?name=Neu.wav`, audio);
    const bid = Object.keys(engine.cfg.buttons)[0];
    assert.strictEqual((await req('POST', `${base}/api/config`, { op: 'updateButton', id: bid, patch: { file: 'C:\\x.wav' } })).status, 403);
    assert.strictEqual((await req('POST', `${base}/api/config`, { op: 'updateButton', id: bid, patch: { mediaFile: 'Neu.wav' } })).status, 200);
    assert.strictEqual(engine.cfg.buttons[bid].file, path.join(root, 'Neu.wav'));
    assert.strictEqual((await req('POST', `${base}/api/config`, { op: 'updateButton', id: bid, patch: { mediaFile: '../x.wav' } })).status, 200);
    assert.strictEqual(engine.cfg.buttons[bid].file, path.join(root, 'Neu.wav'), 'Ausbruch aendert nichts');
    await req('POST', `${base}/api/config`, { op: 'updateButton', id: bid, patch: { mediaFile: 'Sub/Gong.wav' } });
    const rn = await req('POST', `${base}/api/media`, { op: 'rename', dir: 'Sub', name: 'Gong.wav', newName: 'Bong.wav' });
    assert.strictEqual(rn.status, 200);
    assert.strictEqual(Object.values(engine.cfg.buttons)[0].file, path.join(root, 'Sub', 'Bong.wav'));
    assert.strictEqual((await req('POST', `${base}/api/config`, { op: 'updateSettings', patch: { mediaDir: '/tmp/x' } })).status, 403, 'Ordner nur lokal aenderbar');
    local = true;
    assert.strictEqual((await req('GET', `${base}/api/media`)).json.root, root);
  } finally {
    await srv.stop();
  }
});

test('Server: lokaler Import kopiert Dateien in den Ordner, von aussen nicht erlaubt', async () => {
  const root = tmp();
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'app')); fs.mkdirSync(path.join(dir, 'assets'));
  const src = path.join(tmp(), 'Gong.wav');
  wr(src, 30);
  const { engine } = mk(root);
  engine.updateSettings({ webEdit: true });
  let local = false;
  const srv = createServer({ engine, appDir: path.join(dir, 'app'), assetsDir: path.join(dir, 'assets'), version: 't', webPort: 0, tcpPort: 0, udpPort: 0, oscPort: 0, host: '127.0.0.1', isLocal: () => local });
  const info = await srv.start();
  const base = `http://127.0.0.1:${info.webPort}`;
  try {
    assert.strictEqual((await req('POST', `${base}/api/media`, { op: 'import', dir: 'Neu', files: [src] })).status, 400);
    local = true;
    const r = await req('POST', `${base}/api/media`, { op: 'import', dir: 'Neu', files: [src, 'C:\\x\\text.txt'] });
    assert.strictEqual(r.json.copied, 1);
    assert.ok(fs.existsSync(path.join(root, 'Neu', 'Gong.wav')));
    assert.ok(fs.existsSync(src), 'Original bleibt');
  } finally {
    await srv.stop();
  }
});

test('Engine: genutzte Dateien von aussen in den Medienordner kopieren (Originale bleiben)', async () => {
  const root = tmp();
  const usb = tmp();
  wr(path.join(usb, 'Gong.wav'), 40);
  wr(path.join(usb, 'Musik.mp3'), 60);
  wr(path.join(root, 'schon.wav'), 5);
  const { engine } = mk(root);
  const ids = engine.addButtons({ files: [path.join(usb, 'Gong.wav'), path.join(root, 'schon.wav'), path.join(usb, 'fehlt.wav')] }).added;
  engine.cfg.buttons[ids[0]].loud = { lufs: -20, peak: -1, file: path.join(usb, 'Gong.wav'), mtime: 1, size: 40, from: 0, to: 0, auto: null };
  const pl = engine.cfg.playlists[0] || (engine.addPlaylist('P'), engine.cfg.playlists[0]);
  engine.addTracks(pl.id, [path.join(usb, 'Musik.mp3')]);
  const old = new Date(2020, 1, 1);
  fs.utimesSync(path.join(usb, 'Gong.wav'), old, old);
  const plan = engine.mediaPlan();
  assert.strictEqual(plan.count, 2);
  assert.strictEqual(plan.bytes, 100);
  assert.strictEqual(plan.missing, 1);
  const job = engine.mediaConsolidateStart();
  assert.strictEqual(engine.mediaConsolidateStart().error, 'busy');
  const r = await job.promise;
  assert.strictEqual(r.copied, 2);
  assert.strictEqual(engine.cfg.buttons[ids[0]].file, path.join(root, 'Jingles', 'Gong.wav'));
  assert.strictEqual(engine.cfg.buttons[ids[0]].loud.file, path.join(root, 'Jingles', 'Gong.wav'), 'Messwert bleibt gueltig');
  assert.strictEqual(fs.statSync(path.join(root, 'Jingles', 'Gong.wav')).mtimeMs, old.getTime(), 'Aenderungsdatum bleibt');
  assert.strictEqual(engine.cfg.playlists[0].tracks[0].file, path.join(root, 'Playlist', 'Musik.mp3'), 'Playlist-Titel in eigenem Unterordner');
  assert.ok(fs.existsSync(path.join(usb, 'Gong.wav')), 'Kopieren behaelt Originale');
  // zweiter Durchlauf mit Verschieben: nichts mehr ausserhalb ausser der fehlenden Datei
  assert.strictEqual(engine.mediaPlan().count, 0);
  // Originale bleiben immer erhalten
  const usb2 = tmp();
  wr(path.join(usb2, 'Neu.wav'), 10);
  engine.addButtons({ files: [path.join(usb2, 'Neu.wav')] });
  assert.strictEqual((await engine.mediaConsolidateStart().promise).copied, 1);
  assert.ok(fs.existsSync(path.join(usb2, 'Neu.wav')));
  assert.ok(fs.existsSync(path.join(root, 'Jingles', 'Neu.wav')));
  assert.deepStrictEqual(media.stats(root), { size: 40 + 60 + 5 + 10, count: 4 });
});

test('Engine: Kopieren laesst sich abbrechen, fertige Dateien bleiben umgestellt, Reste werden entfernt', async () => {
  const root = tmp();
  const usb = tmp();
  wr(path.join(usb, 'a.wav'), 5);
  wr(path.join(usb, 'b.wav'), 8 * 1024 * 1024);
  const { engine } = mk(root);
  const ids = engine.addButtons({ files: [path.join(usb, 'a.wav'), path.join(usb, 'b.wav')] }).added;
  const job = engine.mediaConsolidateStart();
  // sofort abbrechen: der laufende Kopiervorgang bricht ab
  setImmediate(() => engine.mediaConsolidateCancel());
  const r = await job.promise;
  assert.strictEqual(r.cancelled, true);
  assert.ok(!fs.readdirSync(root).some((n) => n.endsWith('.part')), 'keine Reste');
  assert.ok(fs.existsSync(path.join(usb, 'b.wav')), 'Original bleibt');
  const st = engine.mediaConsolidateStatus();
  assert.strictEqual(st.running, false);
  assert.strictEqual(st.finished, true);
  for (const id of ids) {
    const f = engine.cfg.buttons[id].file;
    assert.ok(fs.existsSync(f), 'jede Taste zeigt auf eine vorhandene Datei');
  }
});
