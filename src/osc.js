'use strict';
// OSC-Eingang (UDP). Parser fuer Nachrichten und Bundles sowie Abbildung auf die Textbefehle.
//
// Adresse = Befehl, weitere Pfadteile und Argumente werden zu Befehlsworten:
//   /play/gong            -> PLAY gong
//   /play/1/2/3           -> PLAY 1/2/3        (Bank 1, Zeile 2, Spalte 3)
//   /stop/gong 1.5        -> STOP gong 1.5
//   /play  "1/2/3"        -> PLAY 1/2/3        (Taste auch als Argument)
//   /panic, /panic 2      -> PANIC [sek]
//   /master 80            -> MASTER 80
//   /bank/2, /bank 2      -> BANK 2
//   /playlist/play 3      -> PLAYLIST PLAY 3
//   /playlist/repeat/all  -> PLAYLIST REPEAT ALL

const BUTTON_CMDS = new Set(['PLAY', 'STOP', 'TOGGLE', 'FADEOUT', 'EXIT']);

function padLen(n) {
  return (n + 3) & ~3;
}

function readString(buf, off) {
  let end = off;
  while (end < buf.length && buf[end] !== 0) end++;
  if (end >= buf.length) throw new Error('osc string');
  return { v: buf.toString('utf8', off, end), next: off + padLen(end - off + 1) };
}

// -> [{address, args:[...]}]
function parse(buf) {
  const out = [];
  const walk = (b) => {
    if (b.length < 4) throw new Error('osc short');
    const a = readString(b, 0);
    if (a.v === '#bundle') {
      let off = 16; // Name + Zeitmarke
      if (b.length < off) throw new Error('osc bundle');
      while (off + 4 <= b.length) {
        const len = b.readInt32BE(off);
        off += 4;
        if (len < 0 || off + len > b.length) throw new Error('osc bundle size');
        walk(b.subarray(off, off + len));
        off += len;
      }
      return;
    }
    if (!a.v.startsWith('/')) throw new Error('osc address');
    let off = a.next;
    let tags = ',';
    if (off < b.length) {
      const t = readString(b, off);
      tags = t.v;
      off = t.next;
    }
    const args = [];
    for (const c of tags.slice(1)) {
      switch (c) {
        case 'i': args.push({ t: 'i', v: b.readInt32BE(off) }); off += 4; break;
        case 'f': args.push({ t: 'f', v: b.readFloatBE(off) }); off += 4; break;
        case 'h': args.push({ t: 'i', v: Number(b.readBigInt64BE(off)) }); off += 8; break;
        case 'd': args.push({ t: 'f', v: b.readDoubleBE(off) }); off += 8; break;
        case 's':
        case 'S': {
          const s = readString(b, off);
          args.push({ t: 's', v: s.v });
          off = s.next;
          break;
        }
        case 'T': args.push({ t: 'b', v: true }); break;
        case 'F': args.push({ t: 'b', v: false }); break;
        case 'N': case 'I': break;
        default: throw new Error('osc tag');
      }
    }
    out.push({ address: a.v, args });
  };
  walk(buf);
  return out;
}

function quote(w) {
  return /\s|"/.test(w) ? `"${w.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : w;
}

function argWord(a) {
  if (a.t === 'f') return String(Math.round(a.v * 1000) / 1000);
  if (a.t === 'b') return a.v ? 'ON' : 'OFF';
  return quote(String(a.v));
}

// Eine OSC-Nachricht -> Textbefehl (oder null)
function toLine(msg) {
  const seg = msg.address.split('/').filter(Boolean);
  if (!seg.length) return null;
  const cmd = seg[0].toUpperCase();
  const words = [];
  if (BUTTON_CMDS.has(cmd)) {
    let ref = seg.slice(1).join('/');
    let rest = msg.args;
    if (!ref) {
      if (!rest.length) return null;
      ref = rest[0].t === 'i' ? String(rest[0].v) : String(rest[0].v);
      rest = rest.slice(1);
    }
    words.push(cmd, quote(ref), ...rest.map(argWord));
  } else {
    words.push(cmd, ...seg.slice(1).map(quote), ...msg.args.map(argWord));
  }
  return words.join(' ');
}

module.exports = { parse, toLine };
