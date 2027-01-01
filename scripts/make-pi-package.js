'use strict';
// Baut das unterschriebene Pi-Paket. Aufruf: WVT_PI_KEY=<geheimer Schluessel.pem> node scripts/make-pi-package.js <Zielordner>
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { open } = require('../pi/package-file');

const root = path.join(__dirname, '..'), pkg = require('../package.json'), outDir = process.argv[2] || '.';
const key = crypto.createPrivateKey(fs.readFileSync(process.env.WVT_PI_KEY));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-paket-')), dir = path.join(tmp, 'wvt-jingle-player-pi');
fs.mkdirSync(dir);
for (const n of ['app', 'src', 'pi', 'assets', 'package.json', 'CHANGELOG.md', 'LICENSE', 'NOTICE.md', 'THIRD-PARTY-LICENSES.txt']) fs.cpSync(path.join(root, n), path.join(dir, n), { recursive: true });
fs.rmSync(path.join(dir, 'pi', 'alsa-out'), { force: true });
fs.copyFileSync(path.join(root, 'docs', 'RASPBERRY-PI.md'), path.join(dir, 'ANLEITUNG.md'));
const files = {};
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f); else files[path.relative(dir, f).split(path.sep).join('/')] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  }
})(dir);
const packages = /^PAKETE="(.+)"$/m.exec(fs.readFileSync(path.join(root, 'pi', 'install.sh'), 'utf8'))[1].split(' ');
const man = Buffer.from(JSON.stringify({ product: 'wvt-jingle-player-pi', version: pkg.version, packages, files }, null, 1));
fs.writeFileSync(path.join(dir, 'UPDATE.json'), man);
fs.writeFileSync(path.join(dir, 'UPDATE.sig'), crypto.sign(null, man, key).toString('base64') + '\n');
const zip = path.resolve(outDir, `wvt-jingle-player-pi_v${pkg.version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr', zip, 'wvt-jingle-player-pi'], { cwd: tmp });
const p = open(zip, fs.readFileSync(path.join(root, 'pi', 'update-key.pem'))); // passt der Schluessel zum Player?
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${zip}: Version ${p.version}, ${p.files.size} Dateien, Unterschrift gueltig`);
