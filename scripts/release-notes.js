'use strict';
// Schreibt nur den Abschnitt der aktuellen (oder angegebenen) Version aus CHANGELOG.md, fuer den Text des GitHub-Releases.
// Aufruf: node scripts/release-notes.js [version] > release-notes.md
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

function notes(text, version) {
  const parts = text.replace(/\r\n/g, '\n').split(/^## /m).slice(1);
  const hit = parts.find((p) => p.split(/\s/)[0] === version);
  return hit ? hit.slice(hit.indexOf('\n') + 1).trim() + '\n' : null;
}
module.exports = { notes };

if (require.main === module) {
  const v = process.argv[2] || require(path.join(root, 'package.json')).version;
  const out = notes(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), v);
  if (!out) {
    console.error(`Kein Abschnitt fuer ${v} in CHANGELOG.md`);
    process.exit(1);
  }
  process.stdout.write(out);
}
