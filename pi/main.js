'use strict';
// Wacker-VT Jingle Player auf dem Raspberry Pi: derselbe Player wie unter Windows, aber ohne Fenster.
// Bedient wird alles im Browser; den Ton macht pi/audio.js.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { execFile } = require('child_process');
const { Worker } = require('worker_threads');
const cfgLib = require('../src/config');
const relinkLib = require('../src/relink');
const { Engine } = require('../src/engine');
const { createServer } = require('../src/server');
const { PiAudio } = require('./audio');
const { System, warnings } = require('./system');
const { Network } = require('./network');
const { Updater } = require('./updater');
const { DeckHost } = require('./deck-host');
const protocol = require('../src/protocol');
const screen = require('./screen');
const pkg = require('../package.json');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.WVT_DATA || '/var/lib/wvt-jingle-player';
const MEDIA = path.join(DATA, 'Medien');
const TMP = path.join(DATA, 'tmp');
const CFG = path.join(DATA, 'config.json');
const PICFG = path.join(DATA, 'pi.json');
const EXT = '.wvtjp';

const log = (...a) => console.log(...a);

function piConfig() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(PICFG, 'utf8')) || {}; } catch (e) { /* Standard */ }
  return { output: typeof c.output === 'string' ? c.output : 'auto', buffer: ['fast', 'normal', 'safe'].includes(c.buffer) ? c.buffer : 'normal', preview: typeof c.preview === 'string' ? c.preview : 'browser', deckPanic: c.deckPanic !== false, deckBright: c.deckBright >= 5 && c.deckBright <= 100 ? Math.round(c.deckBright) : 70 };
}
function savePi(c) {
  fs.writeFileSync(PICFG + '.neu', JSON.stringify(c));
  fs.renameSync(PICFG + '.neu', PICFG);
}

function archiveJob(data) {
  return new Promise((ok, no) => {
    const w = new Worker(path.join(__dirname, 'archive-worker.js'), { workerData: data });
    w.once('message', ok);
    w.once('error', no);
    w.once('exit', (c) => no(new Error('exit ' + c)));
  });
}

// Fremde Webseiten duerfen den Player nicht ueber den Browser eines Besuchers bedienen
function foreign(req) {
  const o = req.headers.origin;
  if (!o || req.method === 'GET') return false;
  try { return new URL(o).host !== req.headers.host; } catch (e) { return true; }
}

async function main() {
  for (const d of [DATA, MEDIA]) fs.mkdirSync(d, { recursive: true });
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP);
  const pi = piConfig();
  let audio = null;
  const early = [];
  const engine = new Engine({
    config: cfgLib.load(CFG, MEDIA),
    mediaDefault: MEDIA,
    save: (c) => cfgLib.save(CFG, c, MEDIA),
    audio: { send: (m) => (audio ? audio.send(m) : early.push(m)) },
    asio: { send() {} },
    fileExists: (f) => fs.existsSync(f),
    version: pkg.version,
    needLoaded: true,
  });
  engine.on('error-log', (e) => log('Speichern fehlgeschlagen:', e));
  const tracks = () => engine.cfg.playlists.flatMap((p) => p.tracks.map((t) => t.file));
  audio = new PiAudio({ cacheDir: path.join(DATA, 'Cache'), settings: pi, extraFiles: tracks, sim: process.env.WVT_SIM || '', helper: process.env.WVT_HELPER || path.join(__dirname, 'alsa-out'), log, onEvent: (e) => engine.onAudio(e) });
  early.forEach((m) => audio.send(m));
  engine.onAudio({ t: 'ready' });
  engine.on('config', () => audio.poke());
  const system = new System({ dataDir: DATA });
  const network = new Network({ log });
  const deck = new DeckHost({ engine, log, opt: { panic: pi.deckPanic, brightness: pi.deckBright }, exec: (line) => protocol.exec(engine, line) });
  const updater = new Updater({ tmp: TMP, version: pkg.version, log, playing: () => engine.rt.playing.size > 0 || engine.rt.pl.state === 'playing' });
  let busy = false;
  let short = false;

  const status = () => {
    const s = system.status(), a = audio.status();
    return { ...s, version: pkg.version, audio: a, warnings: warnings(s, a), netChange: network.state(), update: updater.status(), deck: { list: deck.decks, panic: pi.deckPanic, bright: pi.deckBright } };
  };
  async function quit(code) {
    try { engine.flush(); } catch (e) { log(e); }
    await Promise.race([Promise.all([audio.stop(), deck.stop()]), new Promise((r) => setTimeout(r, 800))]);
    process.exit(code);
  }
  function download(res, file, name, done) {
    const st = fs.statSync(file);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': st.size, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    const s = fs.createReadStream(file);
    s.pipe(res);
    res.on('close', () => { s.destroy(); if (done) done(); });
  }

  const extra = {
    info: () => ({ pi: true }),
    // Dateien kommen nur ueber den Medienordner; der Zugang im Netz bleibt immer offen, sonst sperrt man sich aus
    filter(body) {
      // Wohin vorgehoert wird, entscheidet pi.json; die Engine braucht nur irgendeine Angabe
      if (body.op === 'audition' && !engine.cfg.settings.previewOutput) engine.cfg.settings.previewOutput = '@main';
      if (body.op === 'resetAll') { pi.preview = 'browser'; savePi(pi); audio.setOutput({ preview: 'browser' }); }
      delete body.files;
      if (body.patch && typeof body.patch === 'object') for (const k of ['file', 'mediaDir', 'copyToMedia', 'webRemote', 'webEdit', 'webBanks', 'asioRate']) delete body.patch[k];
    },
    async handle(req, res, url, { sendJson, readBody }) {
      const p = url.pathname;
      if (foreign(req)) { req.resume(); sendJson(res, 403, { ok: false, error: 'origin' }); return true; }
      if (!p.startsWith('/api/pi')) return false;
      const key = req.method + ' ' + p;
      if (key === 'GET /api/pi') { sendJson(res, 200, status()); return true; }
      if (key === 'GET /api/pi/net') { sendJson(res, 200, await network.list()); return true; }
      if (key === 'GET /api/pi/licenses') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); fs.createReadStream(path.join(__dirname, 'THIRD-PARTY-PI.txt')).pipe(res); return true; }
      if (key === 'GET /api/pi/pcm') {
        const b = engine.cfg.buttons[url.searchParams.get('id') || ''];
        const i = b && audio.pcm(b.file);
        const from = Math.max(0, parseInt(url.searchParams.get('from'), 10) || 0), n = Math.min(48000 * 20, parseInt(url.searchParams.get('n'), 10) || 0);
        if (!i || n < 1 || from >= i.frames) { sendJson(res, 404, { ok: false, error: 'none' }); return true; }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(i.path, { start: from * 4, end: Math.min(i.frames, from + n) * 4 - 1 }).on('error', () => res.destroy()).pipe(res);
        return true;
      }
      if (key === 'GET /api/pi/log') {
        const j = await new Promise((r) => execFile('journalctl', ['-u', 'wvt-jingle-player', '-u', 'wvt-jingle-player-update', '-n', '1000', '--no-pager', '-o', 'short-iso'], { maxBuffer: 5e6 }, (e, so) => r(e ? 'Kein Zugriff auf das Systemprotokoll: ' + e.message : so)));
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="WVT-Jingle-Player-Pi-Protokoll.txt"', 'Cache-Control': 'no-store' });
        res.end(`${new Date().toISOString()}\n${JSON.stringify(status(), null, 2)}\n\n${j}`);
        return true;
      }
      if (key === 'GET /api/pi/backup') {
        if (busy) { sendJson(res, 409, { ok: false, error: 'busy' }); return true; }
        busy = true;
        const f = path.join(TMP, 'export' + EXT);
        try {
          engine.flush();
          const cfg = JSON.parse(JSON.stringify(engine.cfg));
          await archiveJob({ job: 'export', cfg, file: f, opts: { withAudio: url.searchParams.get('audio') !== '0', version: pkg.version } });
          download(res, f, `Jingle-Player-${new Date().toISOString().slice(0, 10)}${EXT}`, () => fs.rm(f, { force: true }, () => {}));
        } catch (e) {
          fs.rmSync(f, { force: true });
          sendJson(res, 500, { ok: false, error: String(e.message) });
        } finally { busy = false; }
        return true;
      }
      if (key === 'POST /api/pi/restore') {
        if (busy) { req.resume(); sendJson(res, 409, { ok: false, error: 'busy' }); return true; }
        busy = true;
        const f = path.join(TMP, 'import' + EXT);
        try {
          await new Promise((ok, no) => { const o = fs.createWriteStream(f); req.on('aborted', () => { o.destroy(); no(new Error('aborted')); }); o.on('error', no); o.on('finish', ok); req.pipe(o); });
          const name = String(url.searchParams.get('name') || 'Sicherung').replace(/\.wvtjp$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, '_').replace(/^[ .]+/, '').slice(0, 60) || 'Sicherung';
          let dest = path.join(MEDIA, name);
          for (let i = 2; fs.existsSync(dest); i++) dest = path.join(MEDIA, `${name} (${i})`);
          const imp = await archiveJob({ job: 'import', file: f, dest });
          if (!imp.audioFiles) fs.rmSync(dest, { recursive: true, force: true });
          const old = engine.cfg.settings, st = (imp.config.settings = imp.config.settings || {});
          for (const k of ['tcpPort', 'udpPort', 'oscPort', 'webPort', 'webRemote']) st[k] = old[k]; // Adresse des Pi bleibt gleich
          st.mediaDir = '';
          audio.forget();
          engine.replaceConfig(imp.config);
          engine.flush();
          sendJson(res, 200, { ok: true, files: imp.audioFiles, missing: engine.missingFiles().length });
        } catch (e) {
          log('Sicherung laden:', e.message);
          if (!res.writableEnded) sendJson(res, 400, { ok: false, error: /too-new/.test(e.message) ? 'too-new' : /wvtjp|zip/.test(e.message) ? 'format' : e.message });
        } finally {
          busy = false;
          fs.rm(f, { force: true }, () => {});
        }
        return true;
      }
      if (key === 'POST /api/pi/update') { sendJson(res, 200, await updater.upload(req)); return true; }
      if (req.method !== 'POST') return false;
      const body = await readBody(req);
      if (p === '/api/pi/output') {
        const patch = {};
        if (typeof body.output === 'string' && body.output.length < 40) patch.output = body.output;
        if (['fast', 'normal', 'safe'].includes(body.buffer)) patch.buffer = body.buffer;
        if (typeof body.preview === 'string' && body.preview.length < 40) patch.preview = body.preview;
        Object.assign(pi, patch);
        savePi(pi);
        audio.setOutput(patch);
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (p === '/api/pi/deck') {
        if (typeof body.panic === 'boolean') pi.deckPanic = body.panic;
        if (body.bright >= 5 && body.bright <= 100) pi.deckBright = Math.round(body.bright);
        savePi(pi);
        deck.setOpt({ panic: pi.deckPanic, brightness: pi.deckBright });
        sendJson(res, 200, { ok: true });
        return true;
      }
      if (p === '/api/pi/update/search') { sendJson(res, 200, await updater.search()); return true; }
      if (p === '/api/pi/update/fetch') { sendJson(res, 200, await updater.download()); return true; }
      if (p === '/api/pi/update/install') { sendJson(res, 200, await updater.install()); return true; }
      if (p === '/api/pi/net') { sendJson(res, 200, await network.set(body)); return true; }
      if (p === '/api/pi/net/keep') { sendJson(res, 200, await network.keep()); return true; }
      if (p === '/api/pi/net/revert') { sendJson(res, 200, network.revert()); return true; }
      if (p === '/api/pi/tone') { audio.testTone(); sendJson(res, 200, { ok: true }); return true; }
      if (p === '/api/pi/relink') {
        const miss = engine.missingFiles();
        if (!miss.length) { sendJson(res, 200, { ok: true, total: 0, found: 0, ambiguous: 0, notFound: 0 }); return true; }
        const r = await relinkLib.relink(engine.cfg, MEDIA, { exists: (f) => engine.fileExists(f) });
        engine.relinkFiles(r.map);
        sendJson(res, 200, { ok: true, total: r.total, found: r.found, ambiguous: r.ambiguous.length, notFound: r.notFound.length });
        return true;
      }
      if (p === '/api/pi/action') {
        const cmd = { restart: null, reboot: 'reboot', poweroff: 'poweroff' };
        if (!(body.action in cmd)) { sendJson(res, 400, { ok: false, error: 'action' }); return true; }
        log('Ueber die Weboberflaeche ausgeloest: ' + body.action);
        engine.flush();
        if (!cmd[body.action]) { sendJson(res, 200, { ok: true }); setTimeout(() => quit(0), 200); return true; }
        const err = await new Promise((r) => execFile('sudo', ['-n', '/usr/bin/systemctl', cmd[body.action]], (e) => r(e)));
        if (err) log(err.message);
        sendJson(res, err ? 500 : 200, { ok: !err, error: err ? 'rights' : undefined });
        return true;
      }
      return false;
    },
  };

  const server = createServer({
    engine, appDir: path.join(ROOT, 'app'), assetsDir: path.join(ROOT, 'assets', 'branding'), legalDir: ROOT,
    version: pkg.version, isLocal: () => true, host: '0.0.0.0', extra, webPort: process.env.WVT_PORT ? Number(process.env.WVT_PORT) : undefined,
  });
  const info = await server.start();
  log(`Wacker-VT Jingle Player ${pkg.version} laeuft auf Port ${info.webPort}`);
  if (info.tcpError) log('TCP-Port belegt: ' + info.tcpError);
  // Kurze Adresse ohne Portnummer
  const redirect = http.createServer((req, res) => {
    const h = String(req.headers.host || '').replace(/:\d+$/, '');
    if (!/^[\w.-]+$/.test(h)) { res.writeHead(400); res.end(); return; }
    res.writeHead(302, { Location: `http://${h}:${info.webPort}${/^\/[\w/-]*$/.test(req.url) ? req.url : '/'}` });
    res.end();
  });
  redirect.on('error', () => { short = false; });
  if (process.env.WVT_SHORT !== '0') redirect.listen(80, '0.0.0.0', () => { short = true; });
  if (process.env.WVT_TTY) {
    screen.start(process.env.WVT_TTY, () => { const s = system.status(); return { version: pkg.version, host: s.host, net: s.net, port: info.webPort, short, audio: audio.status(), pending: network.state().pending }; });
  }
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => quit(0));
}

process.on('uncaughtException', (e) => { console.error('Fehler:', e); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error('Fehler:', e); });
main().catch((e) => { console.error('Start fehlgeschlagen:', e); process.exit(1); });
