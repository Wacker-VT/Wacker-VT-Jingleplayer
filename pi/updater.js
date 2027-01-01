'use strict';
// Update ueber den Browser: nimmt die ZIP-Datei an und stoesst die Installation an (pi/update-root.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { compare } = require('./package-file');

const REPO = 'Wacker-VT/Wacker-VT-Jingleplayer';
const API = process.env.WVT_UPDATE_API || `https://api.github.com/repos/${REPO}/releases/latest`;
const DOWNLOAD = process.env.WVT_UPDATE_DOWNLOAD || `https://github.com/${REPO}/releases/download/`;
const STATUS = '/var/lib/wvt-jingle-player-update/status.json';
const root = (job, timeout) => new Promise((r) => execFile('sudo', ['-n', path.join(__dirname, 'update.sh'), job], { timeout }, (e, so, se) => r({ ok: !e, out: String(so || ''), err: String(se || (e && e.message) || '') })));

class Updater {
  constructor({ tmp, version, log, playing }) { Object.assign(this, { file: path.join(tmp, 'update.zip'), version, log, playing, checked: null, busy: false }); }
  status() {
    try { const s = JSON.parse(fs.readFileSync(STATUS, 'utf8')); if (s.state === 'running' && (Date.now() - s.at > 20 * 60000 || s.at < Date.now() - os.uptime() * 1000 - 5000)) s.state = 'failed'; return s; } catch (e) { return null; }
  }
  async upload(req) {
    if (this.busy || (this.status() || {}).state === 'running') { req.resume(); return { ok: false, error: 'busy' }; }
    this.busy = true;
    this.checked = null;
    try {
      let size = 0;
      await new Promise((ok, no) => {
        const o = fs.createWriteStream(this.file, { mode: 0o600 });
        req.on('data', (d) => { size += d.length; if (size > 200e6) { o.destroy(); req.destroy(); no(new Error('format')); } });
        req.on('aborted', () => { o.destroy(); no(new Error('aborted')); });
        o.on('error', no);
        o.on('finish', ok);
        req.pipe(o);
      });
      return await this.inspect();
    } catch (e) {
      fs.rmSync(this.file, { force: true });
      return { ok: false, error: e.message };
    } finally { this.busy = false; }
  }
  // Geladenes Paket mit Systemrechten pruefen lassen (Unterschrift, Pruefsummen)
  async inspect() {
    const r = await root('pruef', 60000);
    let j = null;
    try { j = JSON.parse(r.out); } catch (e) { this.log('Update pruefen: ' + r.err); }
    if (!j || !j.ok) { fs.rmSync(this.file, { force: true }); return { ok: false, error: j ? j.error : 'rights' }; }
    this.checked = j.version;
    const c = compare(j.version, this.version);
    return { ok: true, version: j.version, current: this.version, direction: c > 0 ? 'newer' : c < 0 ? 'older' : 'same', packages: j.missing };
  }
  // Nur auf Knopfdruck: neueste veroeffentlichte Version bei GitHub nachsehen
  async search() {
    this.found = null;
    try {
      const r = await fetch(API, { headers: { 'User-Agent': 'wvt-jingle-player', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) });
      if (r.status === 404) return { ok: true, state: 'current', current: this.version };
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rel = await r.json(), latest = String(rel.tag_name || '').replace(/^v/, '');
      if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(latest)) throw new Error('version');
      if (compare(latest, this.version) <= 0) return { ok: true, state: 'current', current: this.version };
      const a = (rel.assets || []).find((x) => x.name === `wvt-jingle-player-pi_v${latest}.zip` && String(x.browser_download_url).startsWith(DOWNLOAD));
      if (!a) return { ok: true, state: 'nopi', latest, current: this.version };
      this.found = a.browser_download_url;
      return { ok: true, state: 'newer', latest, current: this.version };
    } catch (e) { this.log('Update suchen: ' + e.message); return { ok: false, error: 'network' }; }
  }
  async download() {
    if (!this.found) return { ok: false, error: 'none' };
    if (this.busy || (this.status() || {}).state === 'running') return { ok: false, error: 'busy' };
    this.busy = true;
    this.checked = null;
    try {
      const r = await fetch(this.found, { signal: AbortSignal.timeout(300000) });
      if (!r.ok || Number(r.headers.get('content-length')) > 200e6) throw new Error('HTTP ' + r.status);
      fs.writeFileSync(this.file, Buffer.from(await r.arrayBuffer()), { mode: 0o600 });
      return await this.inspect();
    } catch (e) {
      this.log('Update laden: ' + e.message);
      fs.rmSync(this.file, { force: true });
      return { ok: false, error: 'network' };
    } finally { this.busy = false; }
  }
  async install() {
    if (!this.checked || !fs.existsSync(this.file)) return { ok: false, error: 'none' };
    if (this.playing()) return { ok: false, error: 'playing' };
    this.log(`Update von ${this.version} auf ${this.checked} gestartet`);
    const r = await root('start', 20000);
    if (!r.ok) { this.log('Update: ' + r.err); return { ok: false, error: 'rights' }; }
    return { ok: true };
  }
}
module.exports = { Updater };
