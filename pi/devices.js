'use strict';
// Soundkarten des Raspberry Pi aus /proc/asound lesen und verstaendlich benennen.
const fs = require('fs');
const path = require('path');

function list(proc = '/proc/asound') {
  let txt = '';
  try { txt = fs.readFileSync(path.join(proc, 'cards'), 'utf8'); } catch (e) { return []; }
  const out = [];
  const re = /^\s*(\d+)\s+\[(\S+)\s*\]:\s*(.*?)\s+-\s+(.*)$/gm;
  let m;
  while ((m = re.exec(txt))) {
    const dir = path.join(proc, 'card' + m[1]);
    let play = false, usb = false;
    try { const n = fs.readdirSync(dir); play = n.some((x) => /^pcm\d+p$/.test(x)); usb = n.includes('usbid'); } catch (e) { continue; }
    if (!play) continue;
    const id = m[2];
    const hdmi = /^vc4hdmi(\d*)/.exec(id);
    const kind = usb ? 'usb' : hdmi ? 'hdmi' : /^headphones$/i.test(id) ? 'jack' : 'other';
    const label = kind === 'usb' ? 'USB: ' + m[4].trim() : hdmi ? 'HDMI ' + (Number(hdmi[1] || 0) + 1) : kind === 'jack' ? 'Klinke (Kopfhörerbuchse)' : m[4].trim();
    const names = hdmi ? [`default:CARD=${id}`, `sysdefault:CARD=${id}`, `plughw:CARD=${id},DEV=0`] : [`hw:CARD=${id},DEV=0`, `plughw:CARD=${id},DEV=0`, `sysdefault:CARD=${id}`];
    out.push({ id, card: Number(m[1]), kind, label, names });
  }
  return out;
}
// Automatik: USB vor Klinke vor allem anderen, HDMI zuletzt
const ORDER = { usb: 0, jack: 1, other: 2, hdmi: 3 };
function best(cards) {
  return [...cards].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.card - b.card)[0] || null;
}
// Tonformat, das gerade an die Karte geht: { rate, bits } oder null. Bei USB nennt stream0 die echte Wortbreite (24 Bit in 32).
function format(card, proc = '/proc/asound') {
  const dir = path.join(proc, 'card' + card), read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } };
  let subs = [];
  try { subs = fs.readdirSync(dir).filter((x) => /^pcm\d+p$/.test(x)).sort(); } catch (e) { return null; }
  for (const d of subs) {
    const t = read(path.join(dir, d, 'sub0', 'hw_params')), rate = Number((/^rate:\s*(\d+)/m.exec(t) || [])[1] || 0), f = (/^format:\s*(\S+)/m.exec(t) || [])[1] || '';
    if (!rate) continue;
    let bits = Number((/^[SU](\d+)/.exec(f) || [])[1] || 0);
    if (bits === 32) {
      const play = read(path.join(dir, 'stream0')).split(/^Capture:/m)[0];
      for (const a of play.split(/^\s*Interface \d+$/m)) if (new RegExp('Format:\\s*' + f + '\\b').test(a)) { const b = Number((/Bits:\s*(\d+)/.exec(a) || [])[1] || 0); if (b) { bits = b; break; } }
    }
    return { rate, bits };
  }
  return null;
}
module.exports = { list, best, format };
