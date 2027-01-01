'use strict';
// Wacker-VT Jingle Player – Electron-Hauptprozess.
const { app, BrowserWindow, ipcMain, dialog, Menu, session, shell } = require('electron');
const { spawn } = require('child_process');
const readline = require('readline');
const os = require('os');
const path = require('path');
const fs = require('fs');
const cfgLib = require('./src/config');
const archive = require('./src/archive');
const { Engine } = require('./src/engine');
const { createServer } = require('./src/server');
const pkg = require('./package.json');
const relinkLib = require('./src/relink');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let uiWin = null;
let audioWin = null;
let engine = null;
let server = null;
let asioProc = null;
let asioRestarts = 0;
let quitting = false;

const tmpDir = () => path.join(os.tmpdir(), 'wvt-jingle-player');

// ASIO-Kern (NAudio, .NET) als Kindprozess; fehlt er, laeuft der Player weiter nur ueber die Windows-Treiber
function corePath() {
  const cands = [
    path.join(process.resourcesPath || '', 'audio-core', 'WvtAudioCore.exe'),
    path.join(__dirname, 'audio-core', 'publish', 'WvtAudioCore.exe'),
  ];
  return cands.find((p) => fs.existsSync(p)) || null;
}

function startAsioCore() {
  const exe = corePath();
  if (!exe || process.platform !== 'win32') return;
  try {
    asioProc = spawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) {
    console.error('ASIO-Kern konnte nicht gestartet werden:', e);
    asioProc = null;
    return;
  }
  const proc = asioProc;
  readline.createInterface({ input: proc.stdout }).on('line', (line) => {
    try {
      if (engine) engine.onAudio(JSON.parse(line));
    } catch (e) {
      /* unlesbare Zeile ignorieren */
    }
  });
  proc.stderr.on('data', (d) => console.error('[asio]', String(d).trim()));
  proc.stdin.on('error', () => {});
  proc.on('exit', () => {
    if (asioProc === proc) asioProc = null;
    if (engine) engine.onAudio({ t: 'asioDown' });
    if (!quitting && asioRestarts < 3) {
      asioRestarts += 1;
      setTimeout(startAsioCore, 1500);
    }
  });
}

function stopAsioCore() {
  if (!asioProc) return;
  try {
    asioProc.stdin.write(JSON.stringify({ t: 'quit' }) + '\n');
  } catch (e) {
    /* schon beendet */
  }
  const p = asioProc;
  setTimeout(() => { try { p.kill(); } catch (e) { /* ok */ } }, 800);
}

process.on('exit', () => { try { if (asioProc) asioProc.kill(); } catch (e) { /* ok */ } });

const cfgFile = () => path.join(app.getPath('userData'), 'config.json');

function createAudioWindow() {
  audioWin = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-audio.js'),
      sandbox: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  audioWin.loadFile(path.join(__dirname, 'app', 'audio-host.html'));
  audioWin.webContents.on('render-process-gone', () => {
    // Audio-Host abgestuerzt: neu laden, die Engine synchronisiert nach 'ready' automatisch
    if (engine) engine.rt.audioReady = false;
    setTimeout(() => audioWin && !audioWin.isDestroyed() && audioWin.reload(), 500);
  });
}

// ---------- Ladefenster ----------
let splash = null;
let splashAt = 0;
function showSplash() {
  try {
    splash = new BrowserWindow({
      width: 440, height: 300, frame: false, resizable: false, movable: true, minimizable: false, maximizable: false,
      center: true, show: true, alwaysOnTop: true, skipTaskbar: false, backgroundColor: '#ffffff',
      icon: path.join(__dirname, 'assets', 'branding', 'icon.png'),
      webPreferences: { contextIsolation: true, sandbox: true },
    });
    splashAt = Date.now();
    // Version per Query-Parameter, damit sie ab dem ersten Bild im Text steht
    splash.loadFile(path.join(__dirname, 'app', 'splash.html'), { query: { v: pkg.version } }).catch(() => {});
  } catch (e) { splash = null; }
}
function splashStatus(text, isErr) {
  try {
    if (splash && !splash.isDestroyed()) splash.webContents.executeJavaScript(`setStatus(${JSON.stringify(text)}, ${isErr ? 'true' : 'false'})`).catch(() => {});
  } catch (e) { /* ok */ }
}
function closeSplash() {
  // mindestens kurz sichtbar lassen, damit es nicht aufblitzt
  const wait = Math.max(0, 700 - (Date.now() - splashAt));
  const w = splash;
  splash = null;
  setTimeout(() => { try { if (w && !w.isDestroyed()) w.destroy(); } catch (e) { /* ok */ } }, wait);
}

function createUiWindow(port) {
  uiWin = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 520,
    minHeight: 420,
    title: 'Wacker-VT Jingle Player',
    icon: path.join(__dirname, 'assets', 'branding', 'icon.png'),
    backgroundColor: '#eef2f6',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false,
    },
  });
  Menu.setApplicationMenu(null);
  // Das Hauptfenster erscheint erst, wenn die Oberflaeche geladen ist; dann verschwindet das Ladefenster
  let shown = false;
  const reveal = () => { if (shown || !uiWin || uiWin.isDestroyed()) return; shown = true; uiWin.show(); closeSplash(); };
  uiWin.once('ready-to-show', reveal);
  setTimeout(reveal, 20000); // Notausgang, falls das Laden haengt
  // Links in der Oberflaeche oeffnen im Standardbrowser, nicht im Programmfenster
  uiWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  uiWin.loadURL(`http://127.0.0.1:${port}/control`);
  uiWin.webContents.on('did-fail-load', () => setTimeout(() => uiWin && !uiWin.isDestroyed() && uiWin.loadURL(`http://127.0.0.1:${port}/control`), 1500));
  // Schliessen: bei laufendem Ton nachfragen
  let askOpen = false;
  uiWin.on('close', (e) => {
    if (quitting) return;
    const n = engine ? engine.rt.playing.size : 0;
    const aud = engine && engine.rt.audition && engine.rt.audition.playing ? 1 : 0;
    const pls = engine && engine.rt.pl && engine.rt.pl.state === 'playing' ? 1 : 0;
    if (n + aud + pls === 0) return;
    e.preventDefault();
    if (askOpen) return;
    askOpen = true;
    dialog.showMessageBox(uiWin, {
      type: 'warning',
      title: 'Wacker-VT Jingle Player',
      message: 'Es läuft noch Ton.',
      detail: n + pls > 0
        ? [n === 1 ? 'Ein Button spielt gerade.' : n > 1 ? n + ' Buttons spielen gerade.' : '', pls ? 'Die Playlist läuft.' : ''].filter(Boolean).join(' ') + ' Beim Beenden wird alles sofort gestoppt.'
        : 'Das Vorhören läuft noch. Beim Beenden wird es gestoppt.',
      buttons: ['Beenden', 'Abbrechen'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }).then((r) => {
      askOpen = false;
      if (r.response === 0) { quitting = true; app.quit(); }
    }).catch(() => { askOpen = false; });
  });
  uiWin.on('closed', () => {
    uiWin = null;
    // Das unsichtbare Audio-Fenster haelt sonst den Prozess am Leben
    quitting = true;
    app.quit();
  });
}


// ---------- Konfigurationsarchiv (.wvtjp) ----------
function archiveFilter() { return [{ name: 'Wacker-VT Jingle Player', extensions: ['wvtjp'] }]; }
function archiveError(e) {
  const m = String((e && e.message) || e);
  if (/not-wvtjp|not-a-zip|bad-zip/.test(m)) return 'Das ist keine gültige Jingle-Player-Konfiguration (.wvtjp).';
  if (/too-new/.test(m)) return 'Die Datei stammt aus einer neueren Version des Jingle Players.';
  if (/zip-too-large/.test(m)) return 'Das Archiv würde größer als 4 GB. Bitte ohne Audiodateien speichern.';
  return m;
}
async function exportArchiveDialog(withAudio) {
  const stamp = new Date().toISOString().slice(0, 10);
  const r = await dialog.showSaveDialog(uiWin, { title: 'Konfiguration speichern', defaultPath: `Jingle-Player-${stamp}${archive.EXT}`, filters: archiveFilter() });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  engine.flush();
  try {
    const res = archive.exportArchive(engine.cfg, r.filePath, { withAudio: withAudio !== false, version: pkg.version, exists: (f) => fs.existsSync(f) });
    return { ok: true, file: r.filePath, files: res.files, missing: res.missing.length, bytes: res.bytes };
  } catch (e) {
    return { ok: false, error: archiveError(e) };
  }
}
// Kleine Merkdatei fuer Fensterzustand (zuletzt gewaehlte Ordner)
function uiStateFile() { return path.join(app.getPath('userData'), 'ui-state.json'); }
function uiState() { try { return JSON.parse(fs.readFileSync(uiStateFile(), 'utf8')) || {}; } catch (e) { return {}; } }
// Standard-Medienordner: im Dokumente-Ordner, nicht im Programmordner
function mediaDefault() {
  try { return path.join(app.getPath('documents'), 'WVT Jingle Player', 'Medien'); } catch (e) { return path.join(app.getPath('userData'), 'Medien'); }
}
function saveUiState(patch) { try { fs.writeFileSync(uiStateFile(), JSON.stringify({ ...uiState(), ...patch })); } catch (e) { /* ok */ } }

async function importArchiveDialog(file) {
  let f = file;
  if (!f) {
    const r = await dialog.showOpenDialog(uiWin, { title: 'Konfiguration laden', properties: ['openFile'], filters: archiveFilter().concat([{ name: 'Alle Dateien', extensions: ['*'] }]) });
    if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
    f = r.filePaths[0];
  }
  const ask = await dialog.showMessageBox(uiWin, {
    type: 'warning',
    buttons: ['Laden und ersetzen', 'Abbrechen'],
    defaultId: 1,
    cancelId: 1,
    title: 'Konfiguration laden',
    message: 'Alle Buttons, Bänke, Playlists und Einstellungen werden durch den Inhalt der Datei ersetzt.',
    detail: `${path.basename(f)}\n\nLaufender Ton wird gestoppt. Die aktuelle Konfiguration geht verloren, wenn Sie sie nicht vorher gespeichert haben.`,
  });
  if (ask.response !== 0) return { ok: false, canceled: true };
  try {
    let dest = path.join(app.getPath('userData'), 'Archive', `${path.basename(f, path.extname(f)).replace(/[^\w.-]+/g, '_').slice(0, 40)}-${Date.now()}`);
    let onExists = 'replace';
    let peek = { audio: [] };
    try { peek = archive.peekArchive(f); } catch (e) { /* Fehler meldet importArchive */ }
    if (peek.audio.length) {
      // Eingepackte Audiodateien: Zielordner selbst waehlen
      const last = uiState().importDir || app.getPath('documents');
      const pick = await dialog.showOpenDialog(uiWin, {
        title: `Wohin sollen die ${peek.audio.length} Audiodateien?`,
        buttonLabel: 'Ordner wählen',
        defaultPath: last,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (pick.canceled || !pick.filePaths.length) return { ok: false, canceled: true };
      const base = pick.filePaths[0];
      saveUiState({ importDir: base });
      const sub = await dialog.showMessageBox(uiWin, {
        type: 'question',
        buttons: ['Unterordner anlegen', 'Direkt in diesen Ordner', 'Abbrechen'],
        defaultId: 0,
        cancelId: 2,
        title: 'Audiodateien ablegen',
        message: 'Soll ein eigener Unterordner angelegt werden?',
        detail: `${base}\n\nUnterordner: „${path.basename(f, path.extname(f))}“. So vermischen sich die Dateien nicht mit anderen im Zielordner.`,
      });
      if (sub.response === 2) return { ok: false, canceled: true };
      dest = sub.response === 0 ? path.join(base, path.basename(f, path.extname(f)).replace(/[<>:"/\\|?*]+/g, '_').trim() || 'Jingles') : base;
      fs.mkdirSync(dest, { recursive: true });
      const have = peek.audio.filter((n) => fs.existsSync(path.join(dest, n)));
      if (have.length) {
        const ex = await dialog.showMessageBox(uiWin, {
          type: 'warning',
          buttons: ['Ersetzen', 'Vorhandene behalten', 'Abbrechen'],
          defaultId: 1,
          cancelId: 2,
          title: 'Dateien existieren schon',
          message: `${have.length} Dateien gibt es im Zielordner schon.`,
          detail: `${dest}\n\nErsetzen überschreibt sie mit den Dateien aus der Sicherung. „Vorhandene behalten“ lässt sie unverändert.`,
        });
        if (ex.response === 2) return { ok: false, canceled: true };
        onExists = ex.response === 0 ? 'replace' : 'skip';
      }
    }
    const imp = archive.importArchive(f, dest, { onExists });
    if (!imp.audioFiles) { try { fs.rmSync(dest, { recursive: true, force: true }); } catch (e) { /* ok */ } }
    const res = engine.replaceConfig(imp.config);
    engine.flush();
    return { ok: true, restart: res.restart, files: imp.audioFiles, missing: engine.missingFiles().length };
  } catch (e) {
    return { ok: false, error: archiveError(e) };
  }
}
function archiveArg(argv) {
  return (argv || []).find((a) => typeof a === 'string' && a.toLowerCase().endsWith(archive.EXT) && fs.existsSync(a));
}
function reportImport(r) {
  if (!r || r.canceled) return;
  if (r.ok) {
    if (r.restart && uiWin) {
      dialog.showMessageBoxSync(uiWin, { type: 'info', message: 'Konfiguration geladen.', detail: 'Ports oder Netzfreigabe haben sich geändert. Das Programm startet neu.' });
      app.relaunch();
      app.exit(0);
    }
  } else if (uiWin) dialog.showErrorBox('Konfiguration laden', r.error || 'Unbekannter Fehler');
}

async function start() {
  showSplash();
  splashStatus('Konfiguration wird geladen …');
  // Der unsichtbare Audio-Host braucht die Medien-Erlaubnis, damit Windows die Namen der Ausgabegeraete herausgibt
  const isAudioHost = (wc) => audioWin && !audioWin.isDestroyed() && wc && wc.id === audioWin.webContents.id;
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && isAudioHost(wc)));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && isAudioHost(wc));
  const file = cfgFile();
  engine = new Engine({
    config: cfgLib.load(file, mediaDefault()),
    mediaDefault: mediaDefault(),
    save: (cfg) => cfgLib.save(file, cfg, mediaDefault()),
    audio: {
      send: (msg) => {
        if (audioWin && !audioWin.isDestroyed()) audioWin.webContents.send('audio:cmd', msg);
      },
    },
    asio: {
      send: (msg) => {
        if (asioProc && asioProc.stdin.writable) asioProc.stdin.write(JSON.stringify(msg) + '\n');
      },
    },
    fileExists: (f) => fs.existsSync(f),
    version: pkg.version,
  });
  engine.on('error-log', (e) => console.error('Speichern fehlgeschlagen:', e));

  ipcMain.on('audio:evt', (_e, evt) => engine.onAudio(evt));
  ipcMain.handle('wvt:pickFiles', async (_e, multi) => {
    const r = await dialog.showOpenDialog(uiWin, {
      title: 'Audiodateien wählen',
      properties: multi === false ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: [
        { name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'aac', 'opus'] },
        { name: 'Alle Dateien', extensions: ['*'] },
      ],
    });
    return r.canceled ? [] : r.filePaths;
  });
  ipcMain.handle('wvt:pickDir', async (_e, start) => {
    const r = await dialog.showOpenDialog(uiWin, { title: 'Medienordner wählen', defaultPath: start || mediaDefault(), properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? '' : r.filePaths[0];
  });
  ipcMain.handle('wvt:mediaDefault', () => mediaDefault());
  // Medienordner im Dateibrowser oeffnen (nur den Ordner des Players)
  ipcMain.handle('wvt:openMedia', async () => {
    const dir = engine ? engine.mediaRoot() : mediaDefault();
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* ok */ }
    return shell.openPath(dir);
  });
  // Fehlende Dateien: Ordner waehlen, dort samt Unterordnern nach den Dateinamen suchen
  let relinkBusy = false;
  ipcMain.handle('wvt:relink', async () => {
    if (relinkBusy) return { ok: false, error: 'busy' };
    const miss = engine.missingFiles();
    if (!miss.length) return { ok: true, total: 0, found: 0, ambiguous: 0, notFound: 0 };
    const pick = await dialog.showOpenDialog(uiWin, {
      title: `Ordner mit den fehlenden Dateien wählen (${miss.length} fehlen)`,
      buttonLabel: 'In diesem Ordner suchen',
      defaultPath: uiState().relinkDir || app.getPath('documents'),
      properties: ['openDirectory'],
    });
    if (pick.canceled || !pick.filePaths.length) return { ok: false, canceled: true };
    saveUiState({ relinkDir: pick.filePaths[0] });
    relinkBusy = true;
    try {
      const r = await relinkLib.relink(engine.cfg, pick.filePaths[0], { exists: (f) => engine.fileExists(f) });
      engine.relinkFiles(r.map);
      return { ok: true, total: r.total, found: r.found, ambiguous: r.ambiguous.length, notFound: r.notFound.length };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      relinkBusy = false;
    }
  });
  ipcMain.handle('wvt:exportConfig', (_e, withAudio) => exportArchiveDialog(withAudio));
  ipcMain.handle('wvt:importConfig', async () => {
    const r = await importArchiveDialog();
    if (r.ok && r.restart) { setTimeout(() => { app.relaunch(); app.exit(0); }, 600); }
    return r;
  });
  ipcMain.on('wvt:restart', () => {
    app.relaunch();
    app.exit(0);
  });

  try { fs.rmSync(tmpDir(), { recursive: true, force: true }); } catch (e) { /* ok */ }
  splashStatus('Audio-Kern wird gestartet …');
  createAudioWindow();
  startAsioCore();
  server = createServer({
    engine,
    appDir: path.join(__dirname, 'app'),
    assetsDir: path.join(__dirname, 'assets', 'branding'),
    legalDir: __dirname,
    version: pkg.version,
  });
  splashStatus('Server wird gestartet …');
  const info = await server.start();
  splashStatus('Oberfläche wird geladen …');
  createUiWindow(info.webPort);
  const af = archiveArg(process.argv);
  if (af) uiWin.webContents.once('did-finish-load', () => importArchiveDialog(af).then(reportImport));
}

app.on('second-instance', (_e, argv) => {
  const af = archiveArg(argv);
  if (af && engine && uiWin) importArchiveDialog(af).then(reportImport);
  if (uiWin) {
    if (uiWin.isMinimized()) uiWin.restore();
    uiWin.focus();
  }
});

app.whenReady().then(start).catch((e) => {
  closeSplash();
  dialog.showErrorBox('Wacker-VT Jingle Player', String((e && e.stack) || e));
  app.quit();
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  // Sicherheitsnetz: Prozess wirklich beenden (Server, Kern, Audio-Host)
  setTimeout(() => process.exit(0), 1500).unref();
});
app.on('before-quit', () => {
  quitting = true;
  stopAsioCore();
  try { if (server && server.stop) server.stop(); } catch (e) { /* ok */ }
  try { if (audioWin && !audioWin.isDestroyed()) audioWin.destroy(); } catch (e) { /* ok */ }
  try { fs.rmSync(tmpDir(), { recursive: true, force: true }); } catch (e) { /* ok */ }
  if (engine) engine.flush();
});
