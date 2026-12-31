'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { notes } = require('../scripts/release-notes');

test('Release-Text enthaelt nur den Abschnitt der Version', () => {
  const t = '# A\r\n\r\n## 1.2.0 – heute\r\n- neu\r\n\r\n## 1.1.0 – gestern\r\n- alt\r\n';
  assert.strictEqual(notes(t, '1.2.0'), '- neu\n');
  assert.strictEqual(notes(t, '1.1.0'), '- alt\n');
  assert.strictEqual(notes(t, '1.2'), null);
});
test('CHANGELOG hat einen Abschnitt fuer die aktuelle Version', () => {
  const root = path.join(__dirname, '..');
  assert.ok(notes(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), require('../package.json').version));
});
