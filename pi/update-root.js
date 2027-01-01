'use strict';
// Installiert ein Update. Laeuft mit Systemrechten (ueber pi/update.sh) und vertraut deshalb nur dem unterschriebenen Paket,
// nie dem Dienst, der es anstoesst.
//   pruef   prueft das hochgeladene Paket, gibt JSON aus
//   start   startet die Installation losgeloest vom Player
//   lauf    die Installation selbst: sichern, installieren, pruefen, notfalls zurueck
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { open } = require('./package-file');

const ZIEL = '/opt/wvt-jingle-player';
const DATEN = '/var/lib/wvt-jingle-player';
const PAKET = path.join(DATEN, 'tmp', 'update.zip');
const ARBEIT = '/var/lib/wvt-jingle-player-update';
const GEHEIM = path.join(ARBEIT, 'arbeit'); // nur root
const ALT = path.join(ARBEIT, 'alt');
const STATUS = path.join(ARBEIT, 'status.json');
const SYSTEM = ['/etc/systemd/system/wvt-jingle-player.service', '/etc/sudoers.d/wvt-jingle-player', '/etc/udev/rules.d/60-wvt-streamdeck.rules'];
const DIENST = 'wvt-jingle-player';
const KEY = fs.readFileSync(path.join(__dirname, 'update-key.pem'));

const run = (c, a, o = {}) => spawnSync(c, a, { encoding: 'utf8', maxBuffer: 2e7, ...o });
const version = (d) => JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).version;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function status(s) {
  fs.writeFileSync(STATUS + '.neu', JSON.stringify({ ...s, at: Date.now() }));
  fs.chmodSync(STATUS + '.neu', 0o644);
  fs.renameSync(STATUS + '.neu', STATUS);
}
function prepare() {
  fs.mkdirSync(ARBEIT, { recursive: true });
  fs.chmodSync(ARBEIT, 0o755);
  fs.mkdirSync(GEHEIM, { recursive: true });
  fs.chmodSync(GEHEIM, 0o700);
}
// Erst in den eigenen Ordner kopieren, dann pruefen: danach kann niemand mehr etwas austauschen
function take() {
  prepare();
  const fd = fs.openSync(PAKET, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW), own = path.join(GEHEIM, 'update.zip');
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > 200e6) throw new Error('format');
    fs.writeFileSync(own, fs.readFileSync(fd), { mode: 0o600 });
  } finally { fs.closeSync(fd); }
  return open(own, KEY);
}
const missing = (list) => list.filter((p) => !/^install ok installed/.test(run('dpkg-query', ['-W', '-f=${Status}', p]).stdout || ''));

function port() {
  try { return JSON.parse(fs.readFileSync(path.join(DATEN, 'config.json'), 'utf8')).settings.webPort || 61090; } catch (e) { return 61090; }
}
// Der neue Player muss antworten, die richtige Version melden und danach stabil weiterlaufen
async function healthy(want) {
  const get = async () => { try { const r = await fetch(`http://127.0.0.1:${port()}/api/pi`, { signal: AbortSignal.timeout(3000) }); return r.ok ? await r.json() : null; } catch (e) { return null; } };
  for (let i = 0; i < 40; i++) {
    const a = await get();
    if (a && a.version === want) {
      await sleep(8000);
      const b = await get();
      return !!b && b.version === want && b.up >= a.up + 5;
    }
    await sleep(1000);
  }
  return false;
}
function backup() {
  fs.rmSync(ALT, { recursive: true, force: true });
  fs.mkdirSync(path.join(ALT, 'system'), { recursive: true, mode: 0o700 });
  fs.cpSync(ZIEL, path.join(ALT, 'programm'), { recursive: true, preserveTimestamps: true });
  for (const f of SYSTEM) if (fs.existsSync(f)) fs.copyFileSync(f, path.join(ALT, 'system', path.basename(f)));
}
function restore() {
  run('systemctl', ['stop', DIENST]);
  const weg = ZIEL + '.weg';
  fs.rmSync(weg, { recursive: true, force: true });
  if (fs.existsSync(ZIEL)) fs.renameSync(ZIEL, weg);
  fs.cpSync(path.join(ALT, 'programm'), ZIEL, { recursive: true, preserveTimestamps: true });
  fs.rmSync(weg, { recursive: true, force: true });
  for (const f of SYSTEM) {
    const b = path.join(ALT, 'system', path.basename(f));
    if (fs.existsSync(b)) { fs.copyFileSync(b, f); fs.chmodSync(f, f.includes('sudoers') ? 0o440 : 0o644); }
  }
  run('systemctl', ['daemon-reload']);
  run('systemctl', ['restart', DIENST]);
}

async function install() {
  const from = version(ZIEL);
  let to = '', saved = false;
  try {
    const p = take();
    to = p.version;
    status({ state: 'running', from, to });
    const dir = path.join(GEHEIM, 'neu');
    fs.rmSync(dir, { recursive: true, force: true });
    for (const [n, d] of p.files) { const f = path.join(dir, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, d); }
    backup();
    saved = true;
    const r = run('bash', [path.join(dir, 'pi', 'install.sh')], { timeout: 900000 });
    console.log(r.stdout, r.stderr);
    if (r.status !== 0) throw new Error('install');
    if (!(await healthy(to))) throw new Error('start');
    status({ state: 'ok', from, to });
  } catch (e) {
    console.error('Update fehlgeschlagen:', e.message);
    if (saved) {
      restore();
      const back = await healthy(from);
      status({ state: back ? 'back' : 'broken', from, to, error: e.message });
    } else status({ state: 'failed', from, to, error: e.message });
  } finally {
    fs.rmSync(GEHEIM, { recursive: true, force: true });
    fs.rmSync(PAKET, { force: true });
  }
}

const job = process.argv[2];
if (process.getuid() !== 0) { console.error('nur mit Systemrechten'); process.exit(1); }
if (job === 'pruef') {
  try {
    const p = take();
    fs.rmSync(path.join(GEHEIM, 'update.zip'), { force: true });
    console.log(JSON.stringify({ ok: true, version: p.version, missing: missing(p.packages) }));
  } catch (e) { console.log(JSON.stringify({ ok: false, error: ['format', 'unsigned', 'signature', 'damaged'].includes(e.message) ? e.message : 'format' })); }
} else if (job === 'start') {
  prepare();
  status({ state: 'running', from: version(ZIEL), to: '' });
  const r = run('systemd-run', ['--quiet', '--collect', '--unit=wvt-jingle-player-update', path.join(__dirname, 'update.sh'), 'lauf']);
  if (r.status !== 0) { status({ state: 'failed', from: version(ZIEL), to: '', error: 'start' }); console.error(r.stderr); process.exit(1); }
} else if (job === 'lauf') install();
else { console.error('Aufruf?'); process.exit(2); }
