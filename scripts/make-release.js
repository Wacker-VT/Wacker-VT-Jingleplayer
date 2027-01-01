// Legt den Ordner "release" an: EXE und Handbuch mit Versionsnummer im Namen (_vX.Y.Z aus package.json) + SHA256SUMS.txt.
// SHA256SUMS.txt behaelt ihren festen Namen (die Webseite verlinkt sie direkt).
// Voraussetzung: dist\WVT-Jingle-Player-portable_vX.Y.Z.exe (npm run dist) und das Handbuch-PDF
// (Pfad als Argument oder docs\WVT-Jingle-Player-Handbuch.pdf, dort ohne Versionsnummer).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const rel = path.join(root, 'release');
const exeName = `WVT-Jingle-Player-portable_v${version}.exe`;
const pdfName = `WVT-Jingle-Player-Handbuch_v${version}.pdf`;
const exe = path.join(root, 'dist', exeName);
const pdf = process.argv[2] || path.join(root, 'docs', 'WVT-Jingle-Player-Handbuch.pdf');
function fail(m) { console.error('FEHLER: ' + m); process.exit(1); }
if (!fs.existsSync(exe)) fail('EXE fehlt: ' + exe + ' (zuerst npm run dist)');
if (!fs.existsSync(pdf)) fail('Handbuch fehlt: ' + pdf);
fs.rmSync(rel, { recursive: true, force: true });
fs.mkdirSync(rel);
fs.copyFileSync(exe, path.join(rel, exeName));
fs.copyFileSync(pdf, path.join(rel, pdfName));
// Paket fuer den Raspberry Pi: baut ein eigener Job, liegt dann in dist/
const piName = `wvt-jingle-player-pi_v${version}.zip`;
const hasPi = fs.existsSync(path.join(root, 'dist', piName));
if (hasPi) fs.copyFileSync(path.join(root, 'dist', piName), path.join(rel, piName));
else console.log('Hinweis: ohne Raspberry-Pi-Paket (' + piName + ' fehlt in dist/)');
const sum = (n) => crypto.createHash('sha256').update(fs.readFileSync(path.join(rel, n))).digest('hex') + '  ' + n + '\n';
fs.writeFileSync(path.join(rel, 'SHA256SUMS.txt'), sum(exeName) + sum(pdfName) + (hasPi ? sum(piName) : ''));
console.log('release/ fertig: ' + fs.readdirSync(rel).join(', '));
