'use strict';
// Erzeugt pi/THIRD-PARTY-PI.txt: Lizenztexte der Bausteine, die nur die Raspberry-Pi-Fassung enthaelt.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..'), nm = path.join(root, 'pi', 'vendor', 'node_modules');
const out = ['THIRD-PARTY-LICENSES (Raspberry Pi)', 'Wacker-VT Jingle Player', '', 'Zusaetzliche Bausteine der Raspberry-Pi-Fassung. / Additional components of the Raspberry Pi edition.', '',
  'Elgato und Stream Deck sind Marken von Corsair bzw. deren Inhabern. Dieser Player ist kein Produkt von Elgato oder Corsair.',
  'Elgato and Stream Deck are trademarks of Corsair or their respective owners. This player is not a product of Elgato or Corsair.', ''];
const add = (t, l, x) => out.push('='.repeat(78), t, 'Lizenz / License: ' + l, '='.repeat(78), x.trim(), '');
const rd = (f) => fs.readFileSync(f, 'utf8');
const dirs = fs.readdirSync(nm).flatMap((d) => (d[0] === '@' ? fs.readdirSync(path.join(nm, d)).map((x) => d + '/' + x) : [d]));
for (const d of dirs) {
  const p = JSON.parse(rd(path.join(nm, d, 'package.json'))), f = fs.readdirSync(path.join(nm, d)).find((n) => /^licen[sc]e/i.test(n));
  add(`${p.name} ${p.version}`, p.license, rd(path.join(nm, d, f)));
}
add('HIDAPI (in node-hid)', 'GPL-3.0 / BSD / HIDAPI, hier GPL-3.0 (Datei LICENSE)', rd(path.join(nm, 'node-hid', 'hidapi', 'LICENSE.txt')));
add('jpeg-js, Decoder (Copyright 2011 notmasteryet)', 'Apache-2.0', rd('/usr/share/common-licenses/Apache-2.0'));
add('Schrift Inter (als Bilddaten in pi/deck-font.json)', 'SIL Open Font License 1.1', rd('/usr/share/doc/fonts-inter/copyright'));
fs.writeFileSync(path.join(root, 'pi', 'THIRD-PARTY-PI.txt'), out.join('\n'));
