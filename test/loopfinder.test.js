'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { findLoops } = require('../app/loopfinder');

// Testmaterial: 3 s Intro (Rauschen), Loop-Teil 8 s (Bass+Beat) dreimal, 3 s Ausklang (Sinus), 22,05 kHz
function make() {
  const sr = 22050;
  const seg = (sec, fn) => Float32Array.from({ length: Math.floor(sec * sr) }, (_, i) => fn(i / sr));
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const intro = seg(3, (t) => 0.3 * rnd() * Math.min(1, t));
  const body = seg(8, (t) => {
    const beat = t % 0.5;
    const bar = Math.floor(t / 2) % 4;
    const bass = Math.sin(2 * Math.PI * [55, 65.4, 49, 73.4][bar] * t) * 0.4;
    const kick = Math.sin(2 * Math.PI * 60 * beat) * Math.exp(-beat * 18) * 0.5;
    const hat = (t % 0.25) < 0.02 ? 0.15 * rnd() : 0;
    return bass + kick + hat;
  });
  const outro = seg(3, (t) => 0.4 * Math.sin(2 * Math.PI * 440 * t) * Math.exp(-t));
  const parts = [intro, body, body, body, outro];
  const x = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { x.set(p, o); o += p.length; }
  return { x, sr };
}

test('Loop-Teil wird als Kandidat gefunden', async () => {
  const { x, sr } = make();
  const r = await findLoops(x, sr);
  assert.ok(r.cands.length >= 1, 'mindestens ein Kandidat');
  const best = r.cands[0];
  const len = best.end - best.start;
  // Laenge ein ganzzahliges Vielfaches von 8 s (+-0,15 s), Anfang im Loop-Bereich (3..27 s)
  const mult = len / 8;
  assert.ok(Math.abs(mult - Math.round(mult)) * 8 < 0.15 && Math.round(mult) >= 1, 'Laenge passt: ' + len);
  assert.ok(best.start >= 2.9 && best.end <= 27.1, `liegt im Loop-Teil: ${best.start}-${best.end}`);
  assert.ok(best.score > 0.7, 'hohe Aehnlichkeit: ' + best.score);
});

test('zu kurze Datei liefert keinen Kandidaten', async () => {
  const r = await findLoops(new Float32Array(22050 * 3), 22050);
  assert.strictEqual(r.cands.length, 0);
});
