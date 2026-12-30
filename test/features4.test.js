'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { Engine } = require('../src/engine');
const { createServer } = require('../src/server');
const cfgLib = require('../src/config');

function makeAsioEngine() {
  const host = [];
  const asio = [];
  const engine = new Engine({
    audio: { send: (m) => host.push(m) }, asio: { send: (m) => asio.push(m) },
    fileExists: () => true, saveDelay: 5, version: '9.9.9',
  });
  engine.onAudio({ t: 'ready' });
  engine.addButtons({ files: ['C:\\x\\A.wav', 'C:\\x\\B.wav'] });
  for (const b of Object.values(engine.cfg.buttons)) engine.onAudio({ t: 'loaded', id: b.id, file: b.file, ok: true, dur: 10 });
  return { engine, host, asio };
}

test('ASIO: Taste mit ASIO-Ausgang geht an den Kern, andere an den Windows-Host', () => {
  const { engine, host, asio } = makeAsioEngine();
  engine.onAudio({ t: 'asioDevices', list: [{ label: 'ASIO: RME 1-2' }, { label: 'ASIO: RME 3-4' }] });
  assert.deepStrictEqual(engine.snapshot().asioDevices.map((d) => d.label), ['ASIO: RME 1-2', 'ASIO: RME 3-4']);
  engine.updateButton('a', { output: 'ASIO: RME 3-4' });
  const sync = asio.filter((m) => m.t === 'sync').pop();
  assert.deepStrictEqual(sync.buttons.map((b) => b.id), ['a']); // nur ASIO-Tasten
  assert.strictEqual(sync.rate, 48000);
  engine.play('a'); engine.play('b');
  assert.ok(asio.some((m) => m.t === 'play' && m.id === 'a'));
  assert.ok(!host.some((m) => m.t === 'play' && m.id === 'a'));
  assert.ok(host.some((m) => m.t === 'play' && m.id === 'b'));
  engine.stop('a'); engine.exitLoop('a');
  assert.ok(asio.some((m) => m.t === 'stop' && m.id === 'a'));
  engine.panic();
  assert.ok(asio.some((m) => m.t === 'stopAll') && host.some((m) => m.t === 'stopAll')); // Panic wirkt auf beide
  engine.setMaster(50);
  assert.ok(asio.some((m) => m.t === 'master' && m.v === 0.5));
});

test('ASIO: unbekanntes Geraet faellt auf den Windows-Host zurueck und wird gemeldet', () => {
  const { engine, host, asio } = makeAsioEngine();
  engine.onAudio({ t: 'devices', list: [{ id: '1', label: 'Haupt' }], labeled: true });
  engine.updateButton('a', { output: 'ASIO: Weg 1-2' });
  engine.play('a');
  assert.ok(host.some((m) => m.t === 'play' && m.id === 'a'));
  assert.ok(!asio.some((m) => m.t === 'play'));
  assert.deepStrictEqual(engine.snapshot().missingOutputs, ['ASIO: Weg 1-2']);
});

test('ASIO: PCM-Dateien, Neustart des Kerns, Fehlermeldung, Ausfall', () => {
  const { engine, asio } = makeAsioEngine();
  engine.onAudio({ t: 'asioDevices', list: [{ label: 'ASIO: RME 1-2' }] });
  engine.updateButton('a', { output: 'ASIO: RME 1-2' });
  engine.onAudio({ t: 'pcm', file: 'C:\\x\\A.wav', path: 'C:\\tmp\\1.wav' });
  assert.deepStrictEqual(asio.filter((m) => m.t === 'pcm').pop(), { t: 'pcm', file: 'C:\\x\\A.wav', path: 'C:\\tmp\\1.wav' });
  asio.length = 0;
  engine.onAudio({ t: 'asioReady' });
  assert.ok(asio.some((m) => m.t === 'pcm')); // nach Neustart nachgereicht
  engine.onAudio({ t: 'asioStatus', driver: 'RME', ok: false, err: 'belegt' });
  assert.strictEqual(engine.snapshot().asioErrors.RME, 'belegt');
  engine.onAudio({ t: 'asioStatus', driver: 'RME', ok: true });
  assert.deepStrictEqual(engine.snapshot().asioErrors, {});
  engine.play('a');
  assert.ok(engine.snapshot().playing.some((p) => p.id === 'a'));
  engine.onAudio({ t: 'asioDown' });
  assert.ok(!engine.snapshot().playing.some((p) => p.id === 'a')); // Kern weg: Taste gilt als gestoppt
  assert.strictEqual(engine.snapshot().asioReady, false);
});

test('ASIO: Vorhoeren ueber ASIO wartet auf die PCM-Datei', () => {
  const { engine, host, asio } = makeAsioEngine();
  engine.onAudio({ t: 'asioDevices', list: [{ label: 'ASIO: RME 1-2' }] });
  engine.updateSettings({ previewOutput: 'ASIO: RME 1-2' });
  assert.ok(engine.audition('a', { from: 2 }).ok);
  assert.ok(host.some((m) => m.t === 'preparePcm'));
  assert.ok(!asio.some((m) => m.t === 'audition'));
  engine.onAudio({ t: 'pcm', file: 'C:\\x\\A.wav', path: 'C:\\tmp\\1.wav' });
  const a = asio.filter((m) => m.t === 'audition').pop();
  assert.strictEqual(a.output, 'ASIO: RME 1-2');
  assert.strictEqual(a.from, 2);
  // Standardausgang gepatcht, Standard ist ASIO
  engine.updateSettings({ previewOutput: '@main', defaultOutput: 'ASIO: RME 1-2' });
  asio.length = 0;
  engine.audition('a', {});
  assert.ok(asio.some((m) => m.t === 'audition'));
});

test('Einstellungen: ASIO-Rate und Web-Baenke werden geprueft', () => {
  const s = cfgLib.cleanSettings({ asioRate: 12345, webBanks: ['bank-1', '', 5] });
  assert.strictEqual(s.asioRate, 48000);
  assert.deepStrictEqual(s.webBanks, ['bank-1']);
  assert.strictEqual(cfgLib.cleanSettings({ asioRate: 96000 }).asioRate, 96000);
  const cfg = cfgLib.normalize({ settings: { webBanks: ['bank-1', 'gibtsnicht'] }, banks: [cfgLib.newBank('bank-1', 'A')] });
  assert.deepStrictEqual(cfg.settings.webBanks, ['bank-1']);
});

function req(method, url, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const r = http.request({ method, hostname: u.hostname, port: u.port, path: u.pathname, headers: body ? { 'Content-Type': 'application/json' } : {} }, (res) => {
      let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    r.on('error', reject);
    if (body) r.write(JSON.stringify(body));
    r.end();
  });
}

test('Web-Freigabe je Bank: Konfiguration, Befehle und Bank-Links', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wvtjp-b-'));
  const appDir = path.join(dir, 'app'); const assetsDir = path.join(dir, 'assets');
  fs.mkdirSync(appDir); fs.mkdirSync(assetsDir);
  for (const f of ['control.html', 'control.js', 'control.css', 'wvt-theme.css', 'i18n.js', 'qr.js']) fs.writeFileSync(path.join(appDir, f), `// ${f}`);
  fs.writeFileSync(path.join(assetsDir, 'logo.svg'), '<svg/>'); fs.writeFileSync(path.join(assetsDir, 'icon.png'), 'png');
  const { engine } = makeAsioEngine();
  engine.addBank();
  engine.addButtons({ bank: 1, files: ['C:\\x\\C.wav'] });
  let local = false;
  const srv = createServer({ engine, appDir, assetsDir, version: '9', webPort: 0, tcpPort: 0,
    udpPort: 0,
    oscPort: 0, host: '127.0.0.1', isLocal: () => local });
  const info = await srv.start();
  const base = `http://127.0.0.1:${info.webPort}`;
  try {
    // nichts eingeschraenkt: alles sichtbar
    let st = JSON.parse((await req('GET', base + '/api/state')).body);
    assert.strictEqual(st.config.banks.length, 2);
    assert.strictEqual(st.config.banks[1].n, 2);
    assert.strictEqual((await req('GET', base + '/bank/2')).status, 200);
    // nur Bank 2 freigeben
    local = true;
    await req('POST', base + '/api/config', { op: 'updateSettings', patch: { webBanks: ['bank-2'] } });
    local = false;
    st = JSON.parse((await req('GET', base + '/api/state')).body);
    assert.deepStrictEqual(st.config.banks.map((b) => b.id), ['bank-2']);
    assert.strictEqual(st.config.banks[0].n, 2); // Nummer der Bank bleibt fuer den Link erhalten
    assert.deepStrictEqual(Object.keys(st.config.buttons), ['c']);
    assert.strictEqual((await req('GET', base + '/bank/1')).status, 404);
    assert.strictEqual((await req('GET', base + '/bank/2')).status, 200);
    assert.strictEqual(JSON.parse((await req('POST', base + '/api/cmd', { line: 'PLAY a' })).body).reply, 'INVALID');
    assert.strictEqual(JSON.parse((await req('POST', base + '/api/cmd', { line: 'PLAY c' })).body).reply, 'OK');
    assert.strictEqual(JSON.parse((await req('POST', base + '/api/cmd', { line: 'PLAY 1/1/1' })).body).reply, 'INVALID');
    // lokal bleibt alles sichtbar, Freigabe nur lokal aenderbar
    local = true;
    st = JSON.parse((await req('GET', base + '/api/state')).body);
    assert.strictEqual(st.config.banks.length, 2);
    engine.updateSettings({ webEdit: true });
    local = false;
    const r = await req('POST', base + '/api/config', { op: 'updateSettings', patch: { webBanks: [] } });
    assert.strictEqual(r.status, 403);
  } finally {
    await srv.stop();
  }
});

test('ASIO: Protokoll auf Abruf (nur auf Anfrage, mit Kopfzeilen)', async () => {
  const { engine, asio } = makeAsioEngine();
  // ohne Kern: Hinweis statt Absturz
  assert.match(await engine.asioLog(50), /nicht aktiv/);
  engine.onAudio({ t: 'asioReady' });
  engine.onAudio({ t: 'asioDevices', list: [{ label: 'ASIO: Focusrite 1-2', driver: 'Focusrite', channels: 4 }] });
  const p = engine.asioLog(500);
  assert.ok(asio.some((m) => m.t === 'getLog'));
  engine.onAudio({ t: 'log', lines: ['22:00:00.000  Treiber laeuft', '22:00:01.000  erstes Signal'] });
  const txt = await p;
  assert.match(txt, /ASIO-Protokoll/);
  assert.match(txt, /Focusrite \(4 Kanaele\)/);
  assert.match(txt, /erstes Signal/);
  // keine Antwort: Zeitablauf
  assert.match(await engine.asioLog(30), /keine Antwort/);
});
