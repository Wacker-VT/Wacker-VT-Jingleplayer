'use strict';
// Zustand des Raspberry Pi: Auslastung, Temperatur, Stromversorgung, Speicher, Netzwerk.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { return ''; } };

// Bits aus "vcgencmd get_throttled": jetzt (0-3) und seit dem Einschalten (16-19)
function throttle(v) {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n)) return null;
  const b = (i) => (n & (1 << i)) !== 0;
  return { undervolt: b(0), capped: b(1), throttled: b(2), hot: b(3), wasUndervolt: b(16), wasCapped: b(17), wasThrottled: b(18), wasHot: b(19) };
}
function meminfo(txt) {
  const g = (k) => Number((new RegExp('^' + k + ':\\s+(\\d+)', 'm').exec(txt) || [])[1] || 0) * 1024;
  return { total: g('MemTotal'), free: g('MemAvailable') };
}
function cpuTimes(txt) {
  const f = (/^cpu\s+(.+)$/m.exec(txt) || ['', ''])[1].split(/\s+/).map(Number);
  return { idle: (f[3] || 0) + (f[4] || 0), all: f.slice(0, 8).reduce((a, x) => a + (x || 0), 0) };
}
function wifi(txt) {
  const m = /^\s*(\w+):\s+\S+\s+(-?[\d.]+)\s+(-?[\d.]+)/m.exec(txt);
  return m ? { dev: m[1], dbm: Math.round(Number(m[3])) } : null;
}

// Geraet, auf dem ein Pfad liegt, z. B. { part: 'mmcblk0p2', disk: 'mmcblk0' }
function diskOf(p) {
  try {
    const d = fs.statSync(p).dev, maj = Math.floor(d / 256) & 0xfff, min = (d & 0xff) | ((d >> 12) & 0xfff00);
    const part = path.basename(fs.readlinkSync(`/sys/dev/block/${maj}:${min}`));
    return { part, disk: part.replace(/^(mmcblk\d+|nvme\d+n\d+)p\d+$/, '$1').replace(/^(sd[a-z]+)\d+$/, '$1') };
  } catch (e) { return null; }
}
// Fehler der Speicherkarte: 'ro' = nur noch lesbar, 'io' = Lese- oder Schreibfehler, '' = nichts bekannt
function diskFault(disk, { mounts = '', kernel = '', ext4 = '' }) {
  if (!disk) return '';
  for (const l of mounts.split('\n')) {
    const [dev, dir, type, opt] = l.split(' ');
    if (dir === '/' && /^ext4|^f2fs|^btrfs/.test(type || '') && /^ro(,|$)/.test(opt || '') && (dev === '/dev/root' || dev.includes(disk.disk))) return 'ro';
  }
  if (Number(ext4) > 0) return 'io';
  const d = disk.disk.replace(/[^\w]/g, '');
  const bad = new RegExp(`(I/O error,? .*dev ${d}|${d}\\w*: .*(error|timed out)|EXT4-fs error \\(device ${d})`, 'i');
  return kernel.split('\n').some((l) => bad.test(l) && !/DISCARD|recovered/i.test(l)) ? 'io' : '';
}
function osName(release, rpi, debian, arch) {
  const g = (k) => ((new RegExp('^' + k + '="?([^"\\n]*)', 'm').exec(release) || [])[1] || '');
  const bits = arch === 'arm64' || arch === 'x64' ? 64 : 32, v = /^\d/.test(debian) ? debian : g('VERSION_ID'), c = g('VERSION_CODENAME');
  return { name: rpi ? 'Raspberry Pi OS' : g('NAME') || 'Linux', version: [v, c && `(${c})`].filter(Boolean).join(' '), bits };
}
// Verlauf: je Abschnitt Durchschnitt und Hoechstwert
class History {
  constructor(step = 15, keep = 20) { this.step = step; this.keep = keep; this.list = []; this.cur = null; }
  add(cpu, mem) {
    const c = (this.cur = this.cur || { n: 0, c: 0, cm: 0, m: 0, mm: 0 });
    c.n++; c.c += cpu; c.m += mem; c.cm = Math.max(c.cm, cpu); c.mm = Math.max(c.mm, mem);
    if (c.n >= this.step) { this.list.push(c); this.cur = null; if (this.list.length > this.keep) this.list.shift(); }
  }
  get() {
    const all = this.cur ? [...this.list, this.cur].slice(-this.keep) : this.list, n = all.reduce((a, x) => a + x.n, 0) || 1, r = Math.round;
    const one = (s, m) => ({ avg: r(all.reduce((a, x) => a + x[s], 0) / n), max: r(Math.max(0, ...all.map((x) => x[m]))), points: all.map((x) => [r(x[s] / x.n), r(x[m])]) });
    return { keep: this.keep, cpu: one('c', 'cm'), mem: one('m', 'mm') };
  }
}

class System {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    this.last = cpuTimes(read('/proc/stat'));
    this.cpu = 0;
    this.thr = null;
    this.model = read('/proc/device-tree/model').replace(/\0/g, '');
    this.os = osName(read('/etc/os-release'), fs.existsSync('/etc/rpi-issue'), read('/etc/debian_version'), process.arch);
    this.hist = new History();
    this.recent = [];
    this.links = {};
    this.disk = diskOf(dataDir);
    this.sd = '';
    this.n = 0;
    this.poll();
    this.checkDisk();
    this.timer = setInterval(() => this.tick(), 1000);
  }
  tick() {
    const c = cpuTimes(read('/proc/stat')), d = c.all - this.last.all;
    if (d > 0) {
      const v = Math.max(0, Math.min(100, 100 * (1 - (c.idle - this.last.idle) / d))), m = meminfo(read('/proc/meminfo'));
      this.hist.add(v, m.total ? 100 * (1 - m.free / m.total) : 0);
      this.recent = [...this.recent, v].slice(-3);
      this.cpu = Math.round(this.recent.reduce((a, x) => a + x, 0) / this.recent.length);
    }
    this.last = c;
    this.n++;
    if (this.n % 3 === 0) this.poll();
    if (this.n % 60 === 0) this.checkDisk();
  }
  // Datenverkehr, Geschwindigkeit und MAC-Adresse je Anschluss
  pollLinks() {
    const now = Date.now(), next = {};
    for (const name of Object.keys(os.networkInterfaces())) {
      const p = `/sys/class/net/${name}/`, rx = Number(read(p + 'statistics/rx_bytes')), tx = Number(read(p + 'statistics/tx_bytes')), speed = Number(read(p + 'speed')), o = this.links[name];
      const dt = o ? (now - o.at) / 1000 : 0, rate = (a, b) => (dt > 0 && a >= b ? Math.round((8 * (a - b)) / dt) : 0);
      next[name] = { at: now, rx, tx, mac: read(p + 'address'), speed: speed > 0 ? speed : 0, down: o ? rate(rx, o.rx) : 0, up: o ? rate(tx, o.tx) : 0 };
    }
    this.links = next;
  }
  checkDisk() {
    if (!this.disk) return;
    const o = { mounts: read('/proc/mounts'), ext4: read(`/sys/fs/ext4/${this.disk.part}/errors_count`) };
    execFile('journalctl', ['-k', '-b', '-p', 'warning', '-n', '2000', '--no-pager', '-o', 'cat'], { timeout: 20000, maxBuffer: 4e6 }, (e, so) => { this.sd = diskFault(this.disk, { ...o, kernel: String(so || '') }); });
  }
  poll() {
    this.pollLinks();
    const sys = read('/sys/devices/platform/soc/soc:firmware/get_throttled');
    if (sys) { this.thr = throttle('0x' + sys.replace(/^0x/, '')); return; }
    if (this.noVc) return;
    execFile('vcgencmd', ['get_throttled'], { timeout: 2000 }, (err, so) => {
      if (err) { if (err.code === 'ENOENT') this.noVc = true; return; }
      this.thr = throttle((/=(0x[0-9a-f]+)/i.exec(so) || [])[1]);
    });
  }
  status() {
    const t = Number(read('/sys/class/thermal/thermal_zone0/temp'));
    let disk = null;
    try { const s = fs.statfsSync(this.dataDir); disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch (e) { /* unbekannt */ }
    const net = [];
    for (const [name, list] of Object.entries(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) net.push({ name, address: i.address });
    const links = {};
    for (const [k, l] of Object.entries(this.links)) if (net.some((x) => x.name === k)) links[k] = { mac: l.mac, speed: l.speed, down: l.down, up: l.up };
    return { os: this.os, hist: this.hist.get(), sd: this.sd, links, model: this.model, host: os.hostname(), cpu: this.cpu, temp: t > 0 ? Math.round(t / 100) / 10 : null, mem: meminfo(read('/proc/meminfo')), disk, throttle: this.thr, net, wifi: wifi(read('/proc/net/wireless')), uptime: Math.round(os.uptime()), up: Math.round(process.uptime()) };
  }
  stop() { clearInterval(this.timer); }
}

// Was in der Kopfzeile gewarnt wird: nur Dinge, bei denen jemand handeln muss
function warnings(s, a) {
  const w = [];
  if (!a.ok) w.push('nosound');
  if (a.lostUsb) w.push('usblost');
  if (s.throttle && s.throttle.undervolt) w.push('undervolt');
  if ((s.throttle && (s.throttle.hot || s.throttle.throttled)) || s.temp >= 80) w.push('hot');
  if (s.sd) w.push(s.sd === 'ro' ? 'sdro' : 'sd');
  if (s.disk && s.disk.free < 500e6) w.push('disk');
  if (s.mem.total && s.mem.free < 100e6) w.push('mem');
  return w;
}
module.exports = { System, History, diskFault, osName, throttle, meminfo, cpuTimes, wifi, warnings };
