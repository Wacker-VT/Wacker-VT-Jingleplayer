'use strict';
// Zustand des Raspberry Pi: Auslastung, Temperatur, Stromversorgung, Speicher, Netzwerk.
const fs = require('fs');
const os = require('os');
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

class System {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    this.last = cpuTimes(read('/proc/stat'));
    this.cpu = 0;
    this.thr = null;
    this.model = read('/proc/device-tree/model').replace(/\0/g, '');
    this.poll();
    this.timer = setInterval(() => this.poll(), 3000);
  }
  poll() {
    const c = cpuTimes(read('/proc/stat')), d = c.all - this.last.all;
    if (d > 0) this.cpu = Math.round(100 * (1 - (c.idle - this.last.idle) / d));
    this.last = c;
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
    return { model: this.model, host: os.hostname(), cpu: this.cpu, temp: t > 0 ? Math.round(t / 100) / 10 : null, mem: meminfo(read('/proc/meminfo')), disk, throttle: this.thr, net, wifi: wifi(read('/proc/net/wireless')), uptime: Math.round(os.uptime()), up: Math.round(process.uptime()) };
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
  if (s.disk && s.disk.free < 500e6) w.push('disk');
  if (s.mem.total && s.mem.free < 100e6) w.push('mem');
  return w;
}
module.exports = { System, throttle, meminfo, cpuTimes, wifi, warnings };
