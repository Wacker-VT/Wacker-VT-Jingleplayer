const test = require('node:test');
const assert = require('node:assert');
const { check, newer, parse } = require('../src/updatecheck');

test('Versionsvergleich', () => {
  assert.ok(newer(parse('v0.14.1'), parse('0.14.0')));
  assert.ok(newer(parse('1.0.0'), parse('0.99.9')));
  assert.ok(!newer(parse('0.14.0'), parse('0.14.0')));
  assert.strictEqual(parse('abc'), null);
});
test('neuere Version', async () => {
  const r = await check('0.14.0', async () => ({ tag_name: 'v0.15.0' }));
  assert.deepStrictEqual([r.ok, r.state, r.latest], [true, 'newer', '0.15.0']);
});
test('aktuell, keine Version, Netzfehler', async () => {
  assert.strictEqual((await check('0.14.0', async () => ({ tag_name: 'v0.14.0' }))).state, 'current');
  assert.strictEqual((await check('0.14.0', async () => ({ none: true }))).state, 'none');
  assert.strictEqual((await check('0.14.0', async () => { throw new Error('x'); })).ok, false);
});
