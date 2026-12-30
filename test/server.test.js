'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { createServer } = require('../src/server');
const { makeEngine, withButtons } = require('./helpers');

const LOGO = '<svg><path id="schrift" fill="#254562" d="M0 0"/><path id="x" fill="#e78f0a"/></svg>';

async function boot(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wvtjp-srv-'));
  const appDir = path.join(dir, 'app');
  const assetsDir = path.join(dir, 'assets');
  fs.mkdirSync(appDir);
  fs.mkdirSync(assetsDir);
  for (const f of ['control.html', 'control.js', 'control.css', 'wvt-theme.css', 'i18n.js', 'geheim.txt']) {
    fs.writeFileSync(path.join(appDir, f), `// ${f}`);
  }
  fs.writeFileSync(path.join(assetsDir, 'logo.svg'), LOGO);
  fs.writeFileSync(path.join(assetsDir, 'icon.png'), 'png');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'nicht ausliefern');
  const h = makeEngine();
  withButtons(h.engine, h.loadAll, ['Gong']);
  let local = opts.local !== false;
  const srv = createServer({
    engine: h.engine,
    appDir,
    assetsDir,
    version: '9.9.9',
    updateFetch: opts.updateFetch,
    webPort: 0,
    tcpPort: 0,
    udpPort: 0,
    oscPort: 0,
    host: '127.0.0.1',
    isLocal: () => local,
  });
  const info = await srv.start();
  return { ...h, srv, info, setLocal: (v) => (local = v), base: `http://127.0.0.1:${info.webPort}` };
}

function request(method, url, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      { method, hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: body ? { 'Content-Type': 'application/json' } : {} },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
      }
    );
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function tcpSession(port) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      const lines = [];
      let waiter = null;
      let buf = '';
      sock.setEncoding('utf8');
      sock.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          lines.push(buf.slice(0, i));
          buf = buf.slice(i + 2);
          if (waiter) {
            const w = waiter;
            waiter = null;
            w();
          }
        }
      });
      const next = () =>
        new Promise((res) => {
          const check = () => (lines.length ? res(lines.shift()) : (waiter = check));
          check();
        });
      resolve({ sock, send: (l) => sock.write(`${l}\r\n`), next, lines });
    });
  });
}

test('Web: nur freigegebene Dateien, Weiterleitung, kein Ausbruch aus dem Ordner', async () => {
  const t = await boot();
  try {
    assert.strictEqual((await request('GET', `${t.base}/`)).status, 302);
    assert.strictEqual((await request('GET', `${t.base}/control`)).status, 200);
    const js = await request('GET', `${t.base}/static/control.js`);
    assert.strictEqual(js.status, 200);
    assert.match(js.headers['content-type'], /javascript/);
    assert.strictEqual((await request('GET', `${t.base}/static/wvt-theme.css`)).status, 200);
    assert.strictEqual((await request('GET', `${t.base}/assets/icon.png`)).status, 200);
    assert.strictEqual((await request('GET', `${t.base}/static/geheim.txt`)).status, 404, 'nicht in der Freigabeliste');
    assert.strictEqual((await request('GET', `${t.base}/static/../secret.txt`)).status, 404);
    assert.strictEqual((await request('GET', `${t.base}/static/%2e%2e/secret.txt`)).status, 404);
    assert.strictEqual((await request('GET', `${t.base}/package.json`)).status, 404);
    assert.strictEqual((await request('PUT', `${t.base}/api/cmd`, {})).status, 404);
  } finally {
    await t.srv.stop();
  }
});

test('Web: Dunkel-Logo ersetzt nur die Schriftfarbe', async () => {
  const t = await boot();
  try {
    const light = await request('GET', `${t.base}/assets/logo.svg`);
    assert.ok(light.body.includes('fill="#254562"'));
    const d = await request('GET', `${t.base}/assets/logo-dark.svg?c=weiss`);
    assert.ok(d.body.includes('id="schrift" fill="#ffffff"'));
    assert.ok(d.body.includes('fill="#e78f0a"'), 'Orange bleibt');
    const d2 = await request('GET', `${t.base}/assets/logo-dark.svg`);
    assert.ok(d2.body.includes('fill="#a9cdee"'), 'Standard hellblau');
    const d3 = await request('GET', `${t.base}/assets/logo-dark.svg?c=%22%3E`);
    assert.ok(d3.body.includes('fill="#a9cdee"'), 'unbekannter Wert -> Standard');
  } finally {
    await t.srv.stop();
  }
});

test('Web: /api/state und /api/cmd', async () => {
  const t = await boot();
  try {
    const st = JSON.parse((await request('GET', `${t.base}/api/state`)).body);
    assert.strictEqual(st.version, '9.9.9');
    assert.strictEqual(st.local, true);
    assert.ok(st.config.buttons.gong);
    assert.ok(Array.isArray(st.runtime.playing));
    assert.strictEqual(st.info.tcpPort, t.info.tcpPort);
    let r = JSON.parse((await request('POST', `${t.base}/api/cmd`, { line: 'PLAY gong' })).body);
    assert.strictEqual(r.reply, 'OK');
    assert.ok(t.sent.some((x) => x.t === 'play'));
    r = JSON.parse((await request('POST', `${t.base}/api/cmd`, { line: 'PLAY nix' })).body);
    assert.strictEqual(r.reply, 'INVALID');
    assert.strictEqual((await request('POST', `${t.base}/api/cmd`, { nix: 1 })).status, 400);
    assert.strictEqual((await request('POST', `${t.base}/api/cmd`, '{kaputt')).status, 400);
  } finally {
    await t.srv.stop();
  }
});

test('Web: Konfiguration aendern, Rechte fuer Netzwerk-Clients', async () => {
  const t = await boot();
  try {
    const post = (b) => request('POST', `${t.base}/api/config`, b);
    let r = await post({ op: 'updateButton', id: 'gong', patch: { name: 'Neu', gainDb: -3 } });
    assert.strictEqual(JSON.parse(r.body).ok, true);
    assert.strictEqual(t.engine.cfg.buttons.gong.name, 'Neu');
    r = await post({ op: 'addBank' });
    assert.strictEqual(JSON.parse(r.body).id, 'bank-2');
    assert.strictEqual((await post({ op: 'quatsch' })).status, 400);

    t.setLocal(false); // Tablet im Netzwerk, Bearbeiten aus
    assert.strictEqual((await post({ op: 'updateButton', id: 'gong', patch: { name: 'X' } })).status, 403);
    assert.strictEqual(t.engine.cfg.buttons.gong.name, 'Neu');
    const st = JSON.parse((await request('GET', `${t.base}/api/state`)).body);
    assert.strictEqual(st.local, false);
    assert.strictEqual(st.config.buttons.gong.file, 'Gong.wav', 'nur der Dateiname fuer Netzwerk-Clients');
    assert.strictEqual((await request('POST', `${t.base}/api/cmd`, { line: 'PLAY gong' })).status, 200, 'Abspielen bleibt erlaubt');

    t.setLocal(true);
    await post({ op: 'updateSettings', patch: { webEdit: true } });
    t.setLocal(false);
    assert.strictEqual((await post({ op: 'updateButton', id: 'gong', patch: { name: 'Tablet' } })).status, 200);
    assert.strictEqual((await post({ op: 'updateButton', id: 'gong', patch: { file: 'C:\\x.wav' } })).status, 403, 'Dateien nur lokal');
    assert.strictEqual((await post({ op: 'addButtons', files: ['C:\\x.wav'] })).status, 403);
    assert.strictEqual((await post({ op: 'updateSettings', patch: { webPort: 1234 } })).status, 403);
    assert.strictEqual((await post({ op: 'updateSettings', patch: { panicFade: 3 } })).status, 200);
  } finally {
    await t.srv.stop();
  }
});

test('Web: Live-Meldungen (SSE) fuer Zustand und Konfiguration', async () => {
  const t = await boot();
  try {
    const events = [];
    const u = new URL(`${t.base}/api/events`);
    const req = http.get({ hostname: u.hostname, port: u.port, path: u.pathname }, (res) => {
      assert.match(res.headers['content-type'], /event-stream/);
      res.setEncoding('utf8');
      res.on('data', (d) => events.push(d));
    });
    await new Promise((r) => setTimeout(r, 100));
    const all = () => events.join('');
    assert.ok(all().includes('event: config'));
    assert.ok(all().includes('event: state'));
    t.engine.play('gong');
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(all().includes('"playing":[{"id":"gong"'), 'Zustand kommt an');
    t.engine.setMaster(10);
    t.engine.addBank();
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(all().includes('"name":"Bank 2"'), 'Konfiguration kommt an');
    req.destroy();
  } finally {
    await t.srv.stop();
  }
});

test('TCP: Befehle, Antworten, Ereigniszeilen, mehrere Befehle in einem Paket', async () => {
  const t = await boot();
  try {
    const c = await tcpSession(t.info.tcpPort);
    c.send('VERSION');
    assert.match(await c.next(), /^VERSION WVT-JINGLE 9\.9\.9 PROTOCOL 1$/);
    c.send('PLAY gong');
    assert.strictEqual(await c.next(), 'OK');
    c.send('PLAY nix');
    assert.strictEqual(await c.next(), 'INVALID');
    c.send('BUTTONS');
    const b = await c.next();
    assert.ok(b.startsWith('BUTTONS ['));
    c.sock.write('MASTER 20\r\nMASTER\r\nUNSINN\r\n');
    assert.strictEqual(await c.next(), 'OK');
    assert.strictEqual(await c.next(), 'MASTER 20');
    assert.strictEqual(await c.next(), 'ERROR');
    c.send('UPDATES ON');
    assert.strictEqual(await c.next(), 'OK');
    t.engine.onAudio({ t: 'ended', id: 'gong', seq: t.engine.rt.playing.get('gong').seq });
    assert.strictEqual(await c.next(), 'EVENT STOPPED gong');
    c.send('BANK 1');
    assert.strictEqual(await c.next(), 'OK');
    assert.strictEqual(await c.next(), 'EVENT BANK 1');
    c.send('UPDATES OFF');
    assert.strictEqual(await c.next(), 'OK');
    t.engine.setMaster(5);
    c.send('MASTER');
    assert.strictEqual(await c.next(), 'MASTER 5', 'keine Ereigniszeilen mehr');
    c.sock.destroy();
  } finally {
    await t.srv.stop();
  }
});

test('Belegter Port: Web weicht aus, TCP meldet den Fehler', async () => {
  const blocker = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => blocker.once('listening', r));
  const busy = blocker.address().port;
  const h = makeEngine();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wvtjp-srv-'));
  const srv = createServer({ engine: h.engine, appDir: dir, assetsDir: dir, version: '1', webPort: busy, tcpPort: busy, host: '127.0.0.1' });
  try {
    const info = await srv.start();
    assert.strictEqual(info.webFallback, true);
    assert.notStrictEqual(info.webPort, busy);
    assert.strictEqual(info.tcpError, 'EADDRINUSE');
    assert.strictEqual(info.tcpPort, null);
  } finally {
    await srv.stop();
    blocker.close();
  }
});

test('Web: Update-Pruefung nur lokal und nur auf Anfrage', async () => {
  const t = await boot({ updateFetch: async () => ({ tag_name: 'v10.0.0' }) });
  try {
    const r = JSON.parse((await request('POST', `${t.base}/api/checkupdate`, {})).body);
    assert.deepStrictEqual([r.ok, r.state, r.latest, r.current], [true, 'newer', '10.0.0', '9.9.9']);
    t.setLocal(false);
    assert.strictEqual((await request('POST', `${t.base}/api/checkupdate`, {})).status, 403);
  } finally {
    await t.srv.stop();
  }
});

test('Web: ASIO-Protokoll nur lokal', async () => {
  const t = await boot({});
  try {
    const r = JSON.parse((await request('POST', `${t.base}/api/asiolog`, {})).body);
    assert.strictEqual(typeof r.text, 'string');
    t.setLocal(false);
    assert.strictEqual((await request('POST', `${t.base}/api/asiolog`, {})).status, 403);
  } finally {
    await t.srv.stop();
  }
});
