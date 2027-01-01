'use strict';
// Anzeige am HDMI-Monitor: Name, Adresse und ob der Ton bereit ist. Schreibt direkt auf die Textkonsole.
const fs = require('fs');

function text({ version, host, net, port, short, audio, pending }) {
  const L = ['', '  WACKER-VT JINGLE PLAYER', '  Version ' + version, ''];
  if (!net.length) L.push('  Kein Netzwerk. Bitte Netzwerkkabel oder WLAN pruefen.');
  else {
    L.push('  Im Browser oeffnen:', '');
    L.push(`     http://${host}.local${short ? '' : ':' + port}`);
    net.forEach((n) => L.push(`     http://${n.address}${short ? '' : ':' + port}   (${/^wl/.test(n.name) ? 'WLAN' : 'Kabel'})`));
  }
  if (pending) L.push('', '  NEUE ADRESSE: Im Browser oeffnen und "Adresse behalten" druecken,', '  sonst gilt nach 2 Minuten wieder die alte Adresse.');
  L.push('', audio.ok ? '  Ton: ' + (audio.current || 'bereit') : '  Ton: keine Soundkarte bereit', '');
  const map = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };
  return L.join('\r\n').replace(/[äöüÄÖÜß]/g, (c) => map[c]);
}
function start(tty, get) {
  const draw = () => {
    fs.open(tty, 'w', (err, fd) => {
      if (err) return;
      fs.write(fd, '\x1b[?25l\x1b[2J\x1b[H\x1b[1;37m' + text(get()) + '\x1b[0m', () => fs.close(fd, () => {}));
    });
  };
  let last = '';
  let n = 0;
  const t = setInterval(() => { const x = text(get()); if (x !== last || ++n % 15 === 0) { last = x; draw(); } }, 2000);
  return () => clearInterval(t);
}
module.exports = { start, text };
