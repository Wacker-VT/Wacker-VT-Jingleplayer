'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { createServer } = require('../src/server');
const { makeEngine, withButtons } = require('./helpers');

test('resetAll: zurueck auf Auslieferungszustand, Wiedergabe gestoppt', () => {
  const h = makeEngine();
  withButtons(h.engine, h.loadAll, ['Gong', 'Fanfare']);
  h.engine.addBank();
  h.engine.updateSettings({ tcpPort: 62000, panicFade: 7, duckEnabled: true });
  h.engine.addPlaylist('Hintergrund');
  h.engine.play('gong');
  const r = h.engine.resetAll();
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.restart, true, 'Port weicht ab: Neustart noetig');
  assert.strictEqual(h.engine.cfg.banks.length, 1);
  assert.strictEqual(h.engine.cfg.banks[0].cells.filter(Boolean).length, 0);
  assert.deepStrictEqual(h.engine.cfg.buttons, {});
  assert.strictEqual(h.engine.cfg.settings.tcpPort, 61012);
  assert.strictEqual(h.engine.cfg.settings.panicFade, 2);
  assert.strictEqual(h.engine.cfg.settings.duckEnabled, false);
  assert.deepStrictEqual(h.engine.cfg.playlists.map((l) => l.name).filter((n) => n === 'Hintergrund'), []);
  assert.strictEqual(h.engine.snapshot().playing.length, 0);
  assert.strictEqual(h.engine.resetAll().restart, false, 'zweiter Reset: keine Portaenderung');
});

function post(url, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

test('resetAll per Web nur lokal', async () => {
  const h = makeEngine();
  withButtons(h.engine, h.loadAll, ['Gong']);
  h.engine.updateSettings({ webEdit: true }); // selbst mit Web-Bearbeitung nicht erlaubt
  let local = false;
  const srv = createServer({ engine: h.engine, appDir: __dirname, assetsDir: __dirname, version: '9', webPort: 0, tcpPort: 0, udpPort: 0, oscPort: 0, host: '127.0.0.1', isLocal: () => local });
  const info = await srv.start();
  try {
    const base = `http://127.0.0.1:${info.webPort}/api/config`;
    assert.strictEqual((await post(base, { op: 'resetAll' })).status, 403);
    assert.strictEqual(Object.keys(h.engine.cfg.buttons).length, 1, 'unveraendert');
    local = true;
    assert.strictEqual((await post(base, { op: 'resetAll' })).status, 200);
    assert.strictEqual(Object.keys(h.engine.cfg.buttons).length, 0);
  } finally {
    await srv.stop();
  }
});
