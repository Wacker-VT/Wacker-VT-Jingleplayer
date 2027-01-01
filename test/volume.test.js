'use strict';
const test = require('node:test');
const assert = require('node:assert');
const V = require('../app/volume');
const protocol = require('../src/protocol');
const cfgLib = require('../src/config');
const { makeEngine } = require('./helpers');

test('dB: Umrechnung, Reglerkurve, Schritte, Anzeige', () => {
  assert.strictEqual(V.pctToDb(100), 0);
  assert.strictEqual(V.pctToDb(80), -1.9);
  assert.strictEqual(V.pctToDb(0), -Infinity);
  assert.strictEqual(V.dbToPct(-Infinity), 0);
  for (let d = 0; d >= -60; d -= 0.1) { const x = Math.round(d * 10) / 10; assert.ok(Math.abs(V.pctToDb(V.dbToPct(x)) - x) < 0.01, String(x)); }
  for (let d = 0; d >= -60; d -= 0.5) assert.ok(Math.abs(V.posToDb(Math.round(V.dbToPos(d) * 1000) / 1000) - d) < 0.01, 'Stellung ' + d);
  assert.deepStrictEqual([V.posToDb(1), V.posToDb(0.5), V.posToDb(0.25), V.posToDb(0.05), V.posToDb(0)], [0, -20, -40, -60, -Infinity]);
  assert.deepStrictEqual([V.step(0, 1), V.step(-3, 1), V.step(-60, -1), V.step(-Infinity, 1), V.step(-Infinity, -1)], [0, -2, -Infinity, -60, -Infinity]);
  assert.deepStrictEqual([V.fmt(0), V.fmt(-1.9), V.fmt(-12, 'en'), V.fmt(-Infinity)], ['0,0 dB', '−1,9 dB', '−12.0 dB', '−∞ dB']);
});

test('dB-Befehle fuer Master und Playlist, Prozent wie bisher', () => {
  const { engine, sent } = makeEngine();
  const run = (l) => protocol.exec(engine, l);
  assert.strictEqual(run('MASTER -12dB'), 'OK');
  assert.strictEqual(run('MASTER DB'), 'MASTER -12dB');
  assert.ok(Math.abs(sent.filter((m) => m.t === 'master').pop().v - 0.2512) < 1e-4);
  assert.strictEqual(run('MASTER'), 'MASTER 25');
  assert.strictEqual(engine.snapshot().masterDb, -12);
  assert.strictEqual(run('MASTER STEP -3dB'), 'OK');
  assert.strictEqual(run('MASTER STEP +1'), 'OK');
  assert.strictEqual(run('MASTER DB'), 'MASTER -14dB');
  assert.strictEqual(run('MASTER -12,5 dB'), 'OK');
  assert.strictEqual(run('MASTER DB'), 'MASTER -12.5dB');
  assert.strictEqual(run('MASTER -inf'), 'OK');
  assert.strictEqual(engine.snapshot().masterDb, null);
  assert.strictEqual(run('MASTER'), 'MASTER 0');
  assert.strictEqual(run('MASTER DB'), 'MASTER -inf');
  assert.strictEqual(run('MASTER +6dB'), 'OK');
  assert.strictEqual(run('MASTER DB'), 'MASTER 0dB');
  assert.strictEqual(run('MASTER -60dB'), 'OK');
  assert.strictEqual(run('MASTER'), 'MASTER 1');
  assert.strictEqual(run('MASTER 80'), 'OK');
  assert.strictEqual(run('MASTER DB'), 'MASTER -1.9dB');
  for (const bad of ['MASTER laut', 'MASTER -3', 'MASTER STEP', 'MASTER STEP x', 'PLAYLIST VOLUME -3', 'PLAYLIST VOLUME xdB']) assert.strictEqual(run(bad), 'ERROR', bad);
  assert.strictEqual(run('PLAYLIST VOLUME -20dB'), 'OK');
  assert.strictEqual(run('PLAYLIST VOLUME DB'), 'PLAYLIST VOLUME -20dB');
  assert.strictEqual(run('PLAYLIST VOLUME STEP 5dB'), 'OK');
  assert.strictEqual(engine.playerSnapshot().volumeDb, -15);
  const c = cfgLib.normalize(JSON.parse(JSON.stringify(engine.cfg)));
  assert.strictEqual(V.pctToDb(c.player.volume), -15); // bleibt nach Speichern und Laden genau
  engine.flush();
});
