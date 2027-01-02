'use strict';
// Web- und TCP-Server. Web: Oberflaeche (/control), JSON-Schnittstelle (/api/...) und
// Live-Meldungen (Server-Sent Events). TCP: Textbefehle nach protocol.js.
// Ausgeliefert wird nur, was in FILES steht (Freigabeliste), sonst 404.

const http = require('http');
const net = require('net');
const dgram = require('dgram');
const os = require('os');
const fs = require('fs');
const path = require('path');
const mediaLib = require('./media');
const protocol = require('./protocol');
const updatecheck = require('./updatecheck');
const osc = require('./osc');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '': 'text/plain; charset=utf-8',
};

const DARK_LOGO_COLORS = { hellblau: '#a9cdee', weiss: '#ffffff' };

function isLoopback(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  return out;
}

function createServer({ engine, appDir, assetsDir, legalDir, updateFetch, version, isLocal, webPort, tcpPort, udpPort, oscPort, host, extra } = {}) {
  const localCheck = isLocal || ((req) => isLoopback(req.socket.remoteAddress));
  const FILES = {
    '/control': path.join(appDir, 'control.html'),
    '/static/control.js': path.join(appDir, 'control.js'),
    '/static/control.css': path.join(appDir, 'control.css'),
    '/static/wvt-theme.css': path.join(appDir, 'wvt-theme.css'),
    '/static/i18n.js': path.join(appDir, 'i18n.js'),
    '/static/volume.js': path.join(appDir, 'volume.js'),
    '/static/meter.js': path.join(appDir, 'meter.js'),
    '/static/qr.js': path.join(appDir, 'qr.js'),
    '/assets/logo.svg': path.join(assetsDir, 'logo.svg'),
    '/assets/icon.png': path.join(assetsDir, 'icon.png'),
    '/assets/asio-compatible-logo.png': path.join(assetsDir, '..', 'asio-compatible-logo.png'),
    '/static/legal.js': path.join(appDir, 'legal.js'),
    '/legal/THIRD-PARTY-LICENSES.txt': path.join(legalDir || path.join(appDir, '..'), 'THIRD-PARTY-LICENSES.txt'),
    '/legal/LICENSE.txt': path.join(legalDir || path.join(appDir, '..'), 'LICENSE'),
  };

  // extra (nur Raspberry-Pi-Fassung): zusaetzliche Adressen { info(), filter(body), handle(req, res, url, hilfen) }
  if (extra) FILES['/static/pi.js'] = path.join(appDir, 'pi.js');

  const info = { webPort: null, tcpPort: null, udpPort: null, oscPort: null, tcpError: '', udpError: '', oscError: '', webFallback: false };
  const sse = new Set();
  const tcpClients = new Set();
  let httpServer = null;
  let tcpServer = null;
  let udpSock = null;
  let oscSock = null;

  // Web-Clients (nicht lokal) sehen nur den Dateinamen statt des vollen Pfads
  // Freigegebene Baenke fuer Web-Clients: null = alle (lokal oder nichts eingeschraenkt)
  function allowedBanks(local) {
    if (local) return null;
    const wb = engine.cfg.settings.webBanks;
    return wb && wb.length ? new Set(wb) : null;
  }
  function allowedButtons(local) {
    const al = allowedBanks(local);
    if (!al) return null;
    const ids = new Set();
    for (const bank of engine.cfg.banks) if (al.has(bank.id)) for (const id of bank.cells) if (id) ids.add(id);
    return ids;
  }
  function publicConfig(local) {
    if (local) return engine.cfg;
    const cfg = JSON.parse(JSON.stringify(engine.cfg));
    for (const b of Object.values(cfg.buttons)) b.file = String(b.file).split(/[\\/]/).pop();
    for (const pl of cfg.playlists) for (const t of pl.tracks) t.file = String(t.file).split(/[\\/]/).pop();
    cfg.banks.forEach((b, i) => { b.n = i + 1; });
    cfg.settings.mediaDir = ''; // Ordnerpfad des Rechners nicht an Netzwerk-Clients melden
    const al = allowedBanks(local);
    if (al) {
      cfg.banks = cfg.banks.filter((b) => al.has(b.id));
      const ids = allowedButtons(local);
      for (const id of Object.keys(cfg.buttons)) if (!ids.has(id)) delete cfg.buttons[id];
    }
    return cfg;
  }
  function publicSnapshot(local) {
    const snap = engine.snapshot();
    const ids = allowedButtons(local);
    if (ids) snap.playing = snap.playing.filter((p) => ids.has(p.id));
    return snap;
  }
  // Textbefehle von Web-Clients: nur Tasten in freigegebenen Baenken
  function cmdAllowed(local, line) {
    const ids = allowedButtons(local);
    if (!ids) return true;
    const tok = protocol.tokenize(line);
    const verb = (tok[0] || '').toUpperCase();
    if (['PLAY', 'STOP', 'TOGGLE', 'FADEOUT', 'EXIT'].includes(verb)) {
      const id = require('./config').resolveRef(engine.cfg, tok[1]);
      return !id || ids.has(id);
    }
    return true;
  }

  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 1e6) {
          reject(new Error('too-large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
        } catch (e) {
          reject(new Error('bad-json'));
        }
      });
      req.on('error', reject);
    });
  }

  function serveFile(res, file) {
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }

  function serveDarkLogo(res, color) {
    fs.readFile(FILES['/assets/logo.svg'], 'utf8', (err, svg) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const c = DARK_LOGO_COLORS[color] || DARK_LOGO_COLORS.hellblau;
      const out = svg.replace(/(id="schrift"\s+fill=")#[0-9a-fA-F]{3,8}(")/, `$1${c}$2`);
      res.writeHead(200, { 'Content-Type': MIME['.svg'], 'Cache-Control': 'no-cache' });
      res.end(out);
    });
  }

  // Aenderungen an Tasten und Einstellungen. Gibt {status, body} zurueck.
  function applyConfigOp(req, body) {
    const local = localCheck(req);
    if (extra) extra.filter(body);
    if (!local && !engine.cfg.settings.webEdit) return { status: 403, body: { ok: false, error: 'forbidden' } };
    switch (body.op) {
      case 'addButtons':
        if (!local && Array.isArray(body.files) && body.files.length) return { status: 403, body: { ok: false, error: 'local-only' } };
        return { status: 200, body: engine.addButtons({ bank: body.bank, index: body.index, files: pickFiles(local, body, 'Jingles'), normalize: body.normalize }) };
      case 'updateButton': {
        const patch = body.patch || {};
        if (!local && 'file' in patch) return { status: 403, body: { ok: false, error: 'local-only' } };
        // Von aussen nur eine hochgeladene Datei im Medienordner als neue Datei der Taste
        if ('mediaFile' in patch) {
          const f = engine.mediaPaths([patch.mediaFile])[0];
          delete patch.mediaFile;
          if (f) patch.file = f;
        }
        return { status: 200, body: engine.updateButton(body.id, patch) };
      }
      case 'updateButtons':
        return { status: 200, body: engine.updateButtons(body.ids, body.patch || {}) };
      case 'undoButtons':
        return { status: 200, body: engine.undoButtons(body.token) };
      case 'deleteButtons':
        return { status: 200, body: engine.deleteButtons(body.ids) };
      case 'deleteButton':
        return { status: 200, body: engine.deleteButton(body.id) };
      case 'moveButton':
        return { status: 200, body: engine.moveButton({ from: body.from, to: body.to }) };
      case 'updateBank':
        return { status: 200, body: engine.updateBank(body.id, body.patch || {}) };
      case 'addBank':
        return { status: 200, body: engine.addBank() };
      case 'deleteBank':
        return { status: 200, body: engine.deleteBank(body.id) };
      case 'addGroup':
        return { status: 200, body: engine.addGroup(body.name) };
      case 'renameGroup':
        return { status: 200, body: engine.renameGroup(body.name, body.to) };
      case 'deleteGroup':
        return { status: 200, body: engine.deleteGroup(body.name) };
      case 'updateGroup':
        return { status: 200, body: engine.updateGroup(body.name, body.patch || {}) };
      case 'addPlaylist':
        return { status: 200, body: engine.addPlaylist(body.name) };
      case 'renamePlaylist':
        return { status: 200, body: engine.renamePlaylist(body.id, body.name) };
      case 'deletePlaylist':
        return { status: 200, body: engine.deletePlaylist(body.id) };
      case 'addTracks':
        if (!local && Array.isArray(body.files) && body.files.length) return { status: 403, body: { ok: false, error: 'local-only' } };
        return { status: 200, body: engine.addTracks(body.id, pickFiles(local, body, 'Playlist'), body.index) };
      case 'removeTrack':
        return { status: 200, body: engine.removeTrack(body.id, body.index) };
      case 'moveTrack':
        return { status: 200, body: engine.moveTrack(body.id, body.from, body.to) };
      case 'setPlayer': {
        const patch = body.patch || {};
        if (!local && 'output' in patch) return { status: 403, body: { ok: false, error: 'local-only' } };
        return { status: 200, body: engine.setPlayer(patch) };
      }
      case 'resetAll':
        if (!local) return { status: 403, body: { ok: false, error: 'local-only' } };
        return { status: 200, body: engine.resetAll() };
      case 'analyzeLoop':
        return { status: 200, body: engine.analyzeLoop(body.id, { from: body.from, to: body.to }) };
      case 'measureLoud':
        return { status: 200, body: engine.measureLoud(body.id) };
      case 'normalizeButton':
        return { status: 200, body: engine.normalizeButton(body.id) };
      case 'normalizeAll':
        return { status: 200, body: engine.normalizeAll({ onlyUnset: body.onlyUnset === true }) };
      case 'audition':
        return { status: 200, body: engine.audition(body.id, body.params || {}) };
      case 'auditionStop':
        return { status: 200, body: engine.auditionStop() };
      case 'updateSettings': {
        const patch = body.patch || {};
        if (!local && ['tcpPort', 'udpPort', 'oscPort', 'webPort', 'webRemote', 'webEdit', 'webBanks', 'asioRate', 'mediaDir', 'copyToMedia'].some((k) => k in patch)) {
          return { status: 403, body: { ok: false, error: 'local-only' } };
        }
        return { status: 200, body: engine.updateSettings(patch) };
      }
      default:
        return { status: 400, body: { ok: false, error: 'op' } };
    }
  }

  // Dateien zum Hinzufuegen: lokal volle Pfade (bei Bedarf in den Medienordner kopiert), von ueberall Namen im Medienordner
  // Beim Kopieren in den Medienordner: Jingles und Playlist-Titel in getrennte Unterordner
  function pickFiles(local, body, defSub = '') {
    let files = [];
    if (local && Array.isArray(body.files)) files = engine.ingest(body.files, typeof body.sub === 'string' ? body.sub : defSub).files;
    if (Array.isArray(body.mediaFiles)) files = files.concat(engine.mediaPaths(body.mediaFiles));
    return files;
  }

  // Medienordner: Auflisten, Ordner anlegen, umbenennen, loeschen. Nur lokal oder mit freigegebenem Web-Bearbeiten.
  function mediaAllowed(req) {
    return localCheck(req) || engine.cfg.settings.webEdit;
  }
  function applyMediaOp(local, body) {
    const dir = typeof body.dir === 'string' ? body.dir : '';
    const rel = (name) => (dir ? dir + '/' : '') + String(name == null ? '' : name);
    switch (body.op) {
      case 'mkdir':
        return engine.mediaMkdir(dir, body.name);
      case 'rename':
        return engine.mediaRename(rel(body.name), body.newName);
      case 'delete':
        return engine.mediaDelete(rel(body.name), body.force === true);
      case 'plan':
        return local ? engine.mediaPlan() : { ok: false, error: 'local-only' };
      case 'consolidate': {
        if (!local) return { ok: false, error: 'local-only' };
        const r = engine.mediaConsolidateStart();
        return { ok: r.ok, error: r.error, total: r.total };
      }
      case 'consolidateStatus':
        return local ? engine.mediaConsolidateStatus() : { ok: false, error: 'local-only' };
      case 'consolidateCancel':
        return local ? engine.mediaConsolidateCancel() : { ok: false, error: 'local-only' };
      case 'import': {
        // Nur am Player-Rechner: vorhandene Dateien in diesen Ordner kopieren
        if (!local) return { ok: false, error: 'local-only' };
        const files = Array.isArray(body.files) ? body.files.filter((f) => typeof f === 'string' && mediaLib.isAudio(f)) : [];
        let copied = 0;
        for (const f of files) {
          try {
            const r = mediaLib.copyIn(engine.mediaRoot(), dir, f);
            if (r.ok && !r.reused) copied++;
          } catch (e) { /* naechste Datei */ }
        }
        return { ok: true, copied };
      }
      default:
        return { ok: false, error: 'op' };
    }
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (extra && (await extra.handle(req, res, url, { sendJson, readBody }))) return undefined;
      if (req.method === 'GET') {
        if (p === '/') {
          res.writeHead(302, { Location: '/control' });
          return res.end();
        }
        if (FILES[p]) return serveFile(res, FILES[p]);
        if (/^\/playlist\/?$/.test(p)) return serveFile(res, FILES['/control']);
        const bm = /^\/bank\/?(\d+)$/.exec(p);
        if (bm) {
          // eigener Link je Bank: /bank/1 zeigt nur diese Bank
          const bank = engine.cfg.banks[Number(bm[1]) - 1];
          const al = allowedBanks(localCheck(req));
          if (!bank || (al && !al.has(bank.id))) {
            res.writeHead(404);
            return res.end('Not found');
          }
          return serveFile(res, FILES['/control']);
        }
        if (p === '/assets/logo-dark.svg') return serveDarkLogo(res, url.searchParams.get('c'));
        if (p === '/api/changelog') {
          let text = '';
          try { text = fs.readFileSync(path.join(appDir, '..', 'CHANGELOG.md'), 'utf8'); } catch (e) { /* keine Datei */ }
          return sendJson(res, text ? 200 : 404, { text });
        }
        if (p === '/api/media') {
          if (!mediaAllowed(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
          if (url.searchParams.get('stats') === '1') return sendJson(res, 200, { ok: true, ...mediaLib.stats(engine.mediaRoot()) });
          const r = engine.mediaList(url.searchParams.get('dir') || '');
          if (r.ok && !localCheck(req)) delete r.root;
          return sendJson(res, r.ok ? 200 : 400, r);
        }
        if (p === '/api/peaks') {
          const pk = engine.peaks(url.searchParams.get('id') || '');
          return sendJson(res, pk ? 200 : 404, pk || { error: 'none' });
        }
        if (p === '/api/state') {
          const local = localCheck(req);
          return sendJson(res, 200, {
            version,
            protocol: protocol.PROTOCOL,
            local,
            config: publicConfig(local),
            runtime: publicSnapshot(local),
            info: { ...info, addresses: lanAddresses(), ...(extra ? extra.info() : {}) },
          });
        }
        if (p === '/api/events') {
          const local = localCheck(req);
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          });
          res.write('retry: 2000\n\n');
          const client = { res, local };
          sse.add(client);
          req.on('close', () => sse.delete(client));
          res.write(`event: config\ndata: ${JSON.stringify(publicConfig(local))}\n\n`);
          res.write(`event: state\ndata: ${JSON.stringify(publicSnapshot(local))}\n\n`);
          return undefined;
        }
      } else if (req.method === 'POST') {
        if (p === '/api/cmd') {
          const body = await readBody(req);
          if (typeof body.line !== 'string') return sendJson(res, 400, { error: 'line' });
          if (!cmdAllowed(localCheck(req), body.line)) return sendJson(res, 200, { reply: 'INVALID' });
          return sendJson(res, 200, { reply: protocol.exec(engine, body.line) });
        }
        if (p === '/api/asiolog') {
          if (!localCheck(req)) return sendJson(res, 403, { error: 'local only' });
          return sendJson(res, 200, { text: await engine.asioLog() });
        }
        if (p === '/api/checkupdate') {
          if (!localCheck(req)) return sendJson(res, 403, { error: 'local only' });
          return sendJson(res, 200, await updatecheck.check(version, updateFetch));
        }
        if (p === '/api/upload') {
          // Rohdaten der Datei im Body; Name und Unterordner in der Adresse
          if (!mediaAllowed(req)) {
            req.resume();
            return sendJson(res, 403, { ok: false, error: 'forbidden' });
          }
          const r = await mediaLib.saveStream(engine.mediaRoot(), url.searchParams.get('dir') || '', url.searchParams.get('name') || '', req, {
            overwrite: url.searchParams.get('overwrite') === '1',
          });
          if (!r.ok) req.resume();
          return sendJson(res, r.ok ? 200 : r.error === 'too-large' ? 413 : 400, r.ok ? { ok: true, name: r.name, path: r.path, size: r.size } : { ok: false, error: r.error });
        }
        if (p === '/api/media') {
          if (!mediaAllowed(req)) return sendJson(res, 403, { ok: false, error: 'forbidden' });
          const body = await readBody(req);
          const r = applyMediaOp(localCheck(req), body);
          return sendJson(res, r.ok ? 200 : 400, r);
        }
        if (p === '/api/config') {
          const body = await readBody(req);
          const r = applyConfigOp(req, body);
          return sendJson(res, r.status, r.body);
        }
      }
      res.writeHead(404);
      return res.end('Not found');
    } catch (e) {
      return sendJson(res, e.message === 'too-large' ? 413 : 400, { error: e.message });
    }
  }

  // ---- Live-Meldungen an Web-Clients ----
  function sendAll(event, makeData) {
    for (const c of sse) {
      try {
        c.res.write(`event: ${event}\ndata: ${JSON.stringify(makeData(c))}\n\n`);
      } catch (e) {
        sse.delete(c);
      }
    }
  }
  let lastState = 0;
  let stateTimer = null;
  function flushState() {
    stateTimer = null;
    lastState = Date.now();
    if (sse.size) sendAll('state', (c) => publicSnapshot(c.local));
  }
  const onState = () => {
    const wait = 90 - (Date.now() - lastState);
    if (wait <= 0) flushState();
    else if (!stateTimer) stateTimer = setTimeout(flushState, wait);
  };
  // Pegelmeter: bei langsamer Verbindung lieber auslassen als hinterherhinken
  const onLevel = (list) => {
    if (!sse.size) return;
    const text = `event: level\ndata: ${JSON.stringify(list)}\n\n`;
    for (const c of sse) {
      if (c.res.writableLength > 16384) continue;
      try { c.res.write(text); } catch (e) { sse.delete(c); }
    }
  };
  const onConfig = () => sendAll('config', (c) => publicConfig(c.local));
  // Ereigniszeilen kommen nach der Antwort auf den ausloesenden Befehl (deshalb setImmediate)
  const onEvent = (line) => {
    setImmediate(() => {
      for (const s of tcpClients) if (s.updates && !s.destroyed) s.write(`EVENT ${line}\r\n`);
    });
  };
  const heartbeat = setInterval(() => {
    for (const c of sse) {
      try {
        c.res.write(': hb\n\n');
      } catch (e) {
        sse.delete(c);
      }
    }
  }, 15000);
  if (heartbeat.unref) heartbeat.unref();

  // ---- TCP ----
  function onTcpConnection(sock) {
    sock.setEncoding('utf8');
    sock.updates = false;
    tcpClients.add(sock);
    let buf = '';
    sock.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > 65536) {
        buf = '';
        sock.write('ERROR\r\n');
        return;
      }
      let i;
      while ((i = buf.search(/\r?\n/)) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(buf[i] === '\r' ? i + 2 : i + 1);
        if (!line) continue;
        sock.write(`${protocol.exec(engine, line, { setUpdates: (on) => (sock.updates = on) })}\r\n`);
      }
    });
    sock.on('close', () => tcpClients.delete(sock));
    sock.on('error', () => tcpClients.delete(sock));
  }

  function listen(server, p, h) {
    return new Promise((resolve, reject) => {
      const onError = (e) => reject(e);
      server.once('error', onError);
      server.listen(p, h, () => {
        server.removeListener('error', onError);
        resolve(server.address().port);
      });
    });
  }

  function bindUdp(handler, p, h) {
    return new Promise((resolve) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: false });
      sock.once('error', (e) => {
        try {
          sock.close();
        } catch (x) {
          /* ok */
        }
        resolve({ sock: null, error: e.code || String(e.message) });
      });
      sock.on('message', (msg, rinfo) => {
        try {
          handler(msg, rinfo);
        } catch (e) {
          /* ungueltige Datagramme werden ignoriert */
        }
      });
      sock.bind(p, h, () => resolve({ sock, port: sock.address().port }));
    });
  }

  // UDP: Textbefehle wie TCP, eine Zeile pro Zeile des Datagramms, ohne Antwort
  function onUdp(msg) {
    if (msg.length > 8192) return;
    for (const line of msg.toString('utf8').split(/\r?\n/)) {
      const l = line.trim();
      if (l) protocol.exec(engine, l, {});
    }
  }

  // OSC: Nachrichten und Bundles -> Textbefehle
  function onOsc(msg) {
    if (msg.length > 8192) return;
    for (const m of osc.parse(msg)) {
      const line = osc.toLine(m);
      if (line) protocol.exec(engine, line, {});
    }
  }

  async function start() {
    const s = engine.cfg.settings;
    const wantWeb = webPort != null ? webPort : s.webPort;
    const wantTcp = tcpPort != null ? tcpPort : s.tcpPort;
    const bind = host || (s.webRemote ? '0.0.0.0' : '127.0.0.1');

    httpServer = http.createServer((req, res) => {
      handle(req, res);
    });
    httpServer.requestTimeout = 0; // grosse Uploads ueber WLAN duerfen laenger dauern
    try {
      info.webPort = await listen(httpServer, wantWeb, bind);
    } catch (e) {
      if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e;
      info.webPort = await listen(httpServer, 0, bind);
      info.webFallback = true;
    }

    tcpServer = net.createServer(onTcpConnection);
    try {
      info.tcpPort = await listen(tcpServer, wantTcp, bind);
    } catch (e) {
      info.tcpError = e.code || String(e.message);
      tcpServer = null;
    }

    const wantUdp = udpPort != null ? udpPort : s.udpPort;
    const wantOsc = oscPort != null ? oscPort : s.oscPort;
    const u = await bindUdp(onUdp, wantUdp, bind);
    udpSock = u.sock;
    info.udpPort = u.port || null;
    info.udpError = u.error || '';
    const o = await bindUdp(onOsc, wantOsc, bind);
    oscSock = o.sock;
    info.oscPort = o.port || null;
    info.oscError = o.error || '';

    engine.on('state', onState);
    engine.on('config', onConfig);
    engine.on('event', onEvent);
    engine.on('level', onLevel);
    return info;
  }

  function stop() {
    engine.removeListener('state', onState);
    engine.removeListener('config', onConfig);
    engine.removeListener('event', onEvent);
    engine.removeListener('level', onLevel);
    clearInterval(heartbeat);
    if (stateTimer) clearTimeout(stateTimer);
    for (const c of sse) {
      try {
        c.res.end();
      } catch (e) {
        /* schon geschlossen */
      }
    }
    sse.clear();
    for (const s of tcpClients) s.destroy();
    tcpClients.clear();
    if (httpServer && httpServer.closeAllConnections) httpServer.closeAllConnections();
    return Promise.all(
      [httpServer, tcpServer, udpSock, oscSock].filter(Boolean).map((srv) => new Promise((resolve) => srv.close(() => resolve())))
    );
  }

  return { start, stop, info: () => ({ ...info }) };
}

module.exports = { createServer, lanAddresses };
