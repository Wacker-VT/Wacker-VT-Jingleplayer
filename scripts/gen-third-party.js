// Erzeugt THIRD-PARTY-LICENSES.txt aus den tatsaechlich installierten Paketen.
// Aufruf (nach npm install und dotnet restore): npm run licenses
const fs = require('fs');
const path = require('path');
const os = require('os');
const root = path.join(__dirname, '..');
const out = [];
const LIC = /^(licen[sc]e|copying|notice)(\.(md|txt))?$/i;

function section(name, version, license, text) {
  out.push('='.repeat(78), `${name} ${version || ''}`.trim(), `Lizenz / License: ${license || 'siehe unten / see below'}`, '='.repeat(78), (text || '(kein Lizenztext im Paket gefunden / no license text found in package)').trim(), '');
}
function readLic(dir) {
  try { const f = fs.readdirSync(dir).find((n) => LIC.test(n)); if (f) return fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { /* weiter */ }
  return '';
}

out.push('THIRD-PARTY-LICENSES', 'Wacker-VT Jingle Player', '',
  'Dieser Player steht unter der GPLv3 (Datei LICENSE). Er enthaelt bzw. nutzt die folgenden Bausteine Dritter.',
  'This player is licensed under the GPLv3 (file LICENSE). It contains or uses the following third-party components.', '',
  'ASIO is a registered trademark of Steinberg Media Technologies GmbH.', '');

// Electron und Chromium (liegt dem Electron-Paket und der fertigen EXE bei)
const el = path.join(root, 'node_modules', 'electron');
if (fs.existsSync(el)) {
  let v = ''; try { v = require(path.join(el, 'package.json')).version; } catch (e) { /* */ }
  section('Electron', v, 'MIT', readLic(el));
  const chromium = path.join(el, 'dist', 'LICENSES.chromium.html');
  if (fs.existsSync(chromium)) out.push('Chromium und enthaltene Komponenten (u. a. FFmpeg, V8): vollstaendige Lizenzliste liegt der EXE als LICENSES.chromium.html bei; Electron wird ohne proprietaere Codecs ausgeliefert.', 'Chromium and its components (incl. FFmpeg, V8): the full license list ships with the EXE as LICENSES.chromium.html.', '');
}
// Laufzeit-Abhaengigkeiten (falls vorhanden)
try {
  const pkg = require(path.join(root, 'package.json'));
  for (const d of Object.keys(pkg.dependencies || {})) {
    const dir = path.join(root, 'node_modules', d);
    let p = {}; try { p = require(path.join(dir, 'package.json')); } catch (e) { /* */ }
    section(d, p.version, p.license, readLic(dir));
  }
} catch (e) { /* */ }
// NAudio (NuGet-Cache) und .NET
const nug = process.env.NUGET_PACKAGES || path.join(os.homedir(), '.nuget', 'packages');
try {
  for (const n of fs.readdirSync(nug).filter((x) => /^naudio/.test(x))) {
    const vers = fs.readdirSync(path.join(nug, n));
    for (const v of vers) section(n, v, 'MIT', readLic(path.join(nug, n, v)) || (fs.existsSync(path.join(nug, n, v, 'license.txt')) ? fs.readFileSync(path.join(nug, n, v, 'license.txt'), 'utf8') : ''));
  }
} catch (e) { out.push('Hinweis: NuGet-Cache nicht gefunden, NAudio-Lizenz bitte aus dem NuGet-Paket ergaenzen.', ''); }
out.push('='.repeat(78), '.NET Runtime (im ASIO-Kern enthalten) / .NET runtime (included in the ASIO core)', 'Lizenz / License: MIT, Copyright (c) .NET Foundation and Contributors', 'https://github.com/dotnet/runtime/blob/main/LICENSE.TXT', '='.repeat(78), '');
fs.writeFileSync(path.join(root, 'THIRD-PARTY-LICENSES.txt'), out.join('\n'));
console.log('THIRD-PARTY-LICENSES.txt geschrieben (' + out.length + ' Zeilen).');
