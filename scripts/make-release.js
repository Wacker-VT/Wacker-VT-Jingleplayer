// Legt den Ordner "release" an: feste Dateinamen ohne Versionsnummer + Pruefsumme.
// Voraussetzung: dist\WVT-Jingle-Player-portable.exe (npm run dist) und das Handbuch-PDF (Pfad als Argument oder Handbuch\WVT-Jingle-Player-Handbuch.pdf).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..');
const rel = path.join(root, 'release');
const exe = path.join(root, 'dist', 'WVT-Jingle-Player-portable.exe');
const pdf = process.argv[2] || path.join(root, 'docs', 'WVT-Jingle-Player-Handbuch.pdf');
function fail(m) { console.error('FEHLER: ' + m); process.exit(1); }
if (!fs.existsSync(exe)) fail('EXE fehlt: ' + exe + ' (zuerst npm run dist)');
if (!fs.existsSync(pdf)) fail('Handbuch fehlt: ' + pdf);
fs.rmSync(rel, { recursive: true, force: true });
fs.mkdirSync(rel);
fs.copyFileSync(exe, path.join(rel, 'WVT-Jingle-Player-portable.exe'));
fs.copyFileSync(pdf, path.join(rel, 'WVT-Jingle-Player-Handbuch.pdf'));
const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(rel, 'WVT-Jingle-Player-portable.exe'))).digest('hex');
fs.writeFileSync(path.join(rel, 'SHA256SUMS.txt'), hash + '  WVT-Jingle-Player-portable.exe\n');
console.log('release/ fertig: ' + fs.readdirSync(rel).join(', '));
