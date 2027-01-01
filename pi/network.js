'use strict';
// IP-Einstellungen: lesen mit nmcli, aendern ueber pi/netz.sh (Systemrechte, mit Rueckfall).
const { execFile } = require('child_process');
const path = require('path');

const SH = path.join(__dirname, 'netz.sh');
const run = (cmd, args, timeout = 15000) => new Promise((r) => execFile(cmd, args, { timeout }, (e, so, se) => r({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(so || ''), err: String(se || '') })));
const root = (...a) => run('sudo', ['-n', SH, ...a], 120000);

const num = (ip) => { const p = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || '').trim()); if (!p || p.slice(1).some((x) => x > 255 || (x.length > 1 && x[0] === '0'))) return null; return p.slice(1).reduce((a, x) => a * 256 + Number(x), 0); };
// Subnetzmaske als 255.255.255.0 oder 24
function prefix(v) {
  const s = String(v || '').trim().replace(/^\//, '');
  if (/^\d{1,2}$/.test(s)) return s >= 8 && s <= 30 ? Number(s) : null;
  const n = num(s);
  if (n == null) return null;
  const b = n.toString(2).padStart(32, '0'), l = b.indexOf('0');
  return /^1+0+$/.test(b) && l >= 8 && l <= 30 ? l : null;
}
const maskOf = (l) => [0, 1, 2, 3].map((i) => 256 - 2 ** (8 - Math.max(0, Math.min(8, l - i * 8)))).join('.');
// Prueft die Eingaben; gibt { ok, args, ip } oder { ok: false, error } zurueck
function check(b) {
  if (!/^[a-z][a-z0-9]{1,14}$/.test(String(b.dev || ''))) return { ok: false, error: 'dev' };
  if (b.method === 'auto') return { ok: true, args: [b.dev, 'auto'], ip: '' };
  if (b.method !== 'manual') return { ok: false, error: 'method' };
  const ip = num(b.ip), l = prefix(b.mask);
  if (ip == null) return { ok: false, error: 'ip' };
  if (l == null) return { ok: false, error: 'mask' };
  const size = 2 ** (32 - l), net = Math.floor(ip / size) * size, last = net + size - 1, first = Math.floor(ip / 2 ** 24);
  if (ip === net || ip === last || first === 0 || first === 127 || first >= 224) return { ok: false, error: 'ip' };
  const gwS = String(b.gw || '').trim(), g = num(gwS);
  if (gwS && (g == null || g === ip || g <= net || g >= last)) return { ok: false, error: 'gw' };
  const dns = String(b.dns || '').split(/[\s,;]+/).filter(Boolean);
  if (dns.length > 3 || dns.some((d) => num(d) == null)) return { ok: false, error: 'dns' };
  return { ok: true, args: [b.dev, 'manual', `${String(b.ip).trim()}/${l}`, gwS || '-', dns.join(',') || '-'], ip: String(b.ip).trim() };
}

class Network {
  constructor({ log }) { this.log = log; this.pending = null; this.busy = false; this.failed = ''; this.sync(); }
  // Offene Aenderung nach einem Neustart des Players wieder aufnehmen (nach einem Neustart des Pi: zuruecknehmen)
  async sync() {
    const r = await root('offen'), [s, dev] = r.out.trim().split(' ');
    if (Number(s) > 0) this.pending = { dev, ip: '', until: Date.now() + s * 1000 };
  }
  state() {
    if (this.pending && Date.now() > this.pending.until + 2000) { this.log('Neue Adresse nicht bestaetigt, alte Werte wiederhergestellt'); this.pending = null; this.failed = 'timeout'; }
    return { busy: this.busy, failed: this.failed, pending: this.pending ? { dev: this.pending.dev, ip: this.pending.ip, left: Math.max(0, Math.round((this.pending.until - Date.now()) / 1000)) } : null };
  }
  async list() {
    const r = await run('nmcli', ['-t', '-e', 'no', '-f', 'DEVICE,TYPE,STATE', 'device']);
    if (r.code !== 0) return { ok: false, error: 'nm' };
    const list = [], clean = (s) => (s || '').split(/[|,]/).map((x) => x.trim()).filter((x) => num(x) != null);
    for (const line of r.out.split('\n')) {
      const [dev, type, state] = line.split(':');
      if ((type !== 'ethernet' && type !== 'wifi') || !/^connected/.test(state || '')) continue;
      const get = async (f) => (await run('nmcli', ['-e', 'no', '-g', f, 'device', 'show', dev])).out.trim().replace(/\n/g, '|');
      const con = (await get('GENERAL.CON-UUID')).split('|')[0];
      if (!con) continue;
      const method = (await run('nmcli', ['-e', 'no', '-g', 'ipv4.method', 'connection', 'show', con])).out.trim();
      const [ip, len] = (await get('IP4.ADDRESS')).split('|')[0].trim().split('/');
      list.push({ dev, type, method: method === 'manual' ? 'manual' : 'auto', ip: ip || '', mask: len ? maskOf(Number(len)) : '255.255.255.0', gw: clean(await get('IP4.GATEWAY'))[0] || '', dns: clean(await get('IP4.DNS')).slice(0, 3).join(', ') });
    }
    return { ok: true, list };
  }
  // Prueft und startet; umgestellt wird erst nach der Antwort an den Browser
  async set(body) {
    if (this.busy || this.state().pending) return { ok: false, error: 'busy' };
    const c = check(body);
    if (!c.ok) return c;
    this.busy = true;
    this.failed = '';
    if (c.ip && (await root('frei', body.dev, c.ip)).code === 3) { this.busy = false; return { ok: false, error: 'taken' }; }
    setTimeout(async () => {
      this.log('Netzwerk umstellen: ' + c.args.join(' '));
      const r = await root('set', ...c.args);
      if (r.code === 0) this.pending = { dev: body.dev, ip: c.ip, until: Date.now() + 120000 };
      else { this.failed = 'apply'; this.log(`Netzwerk nicht umgestellt (${r.code}): ${r.err.trim()}`); }
      this.busy = false;
    }, 700);
    return { ok: true, ip: c.ip };
  }
  async keep() {
    const r = await root('behalten');
    if (r.code === 0) { this.pending = null; this.log('Neue Adresse bestaetigt'); }
    return { ok: r.code === 0 };
  }
  revert() {
    this.pending = null;
    setTimeout(() => root('zurueck'), 500);
    return { ok: true };
  }
}
module.exports = { Network, check, prefix, maskOf, num };
