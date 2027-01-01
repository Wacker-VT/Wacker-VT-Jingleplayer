// Lautstaerke in dB. Gespeichert wird weiter der Pegel in Prozent (100 = 0 dB), damit alte Konfigurationen gleich klingen.
// Die Reglerstellung folgt dem Mischpult: obere Haelfte 0 bis -20 dB, darunter immer schneller leiser, ganz unten stumm.
(function (root) {
  'use strict';
  const MIN = -60;
  const CURVE = [[0, MIN], [0.05, MIN], [0.25, -40], [0.5, -20], [1, 0]]; // Stellung -> dB

  const r1 = (v) => Math.round(v * 10) / 10;
  // Prozent <-> dB; -Infinity = stumm
  function pctToDb(p) { return p > 0 ? Math.max(MIN, Math.min(0, r1(20 * Math.log10(p / 100)))) : -Infinity; }
  function dbToPct(db) { return !(db >= MIN - 0.05) ? 0 : Math.round(1e6 * Math.pow(10, Math.min(0, db) / 20)) / 1e4; }
  function posToDb(x) {
    if (!(x >= 0.025)) return -Infinity;
    for (let i = 2; i < CURVE.length; i++) {
      const [x1, d1] = CURVE[i];
      if (x <= x1) { const [x0, d0] = CURVE[i - 1]; return Math.round(2 * (d0 + (d1 - d0) * Math.max(0, (x - x0) / (x1 - x0)))) / 2; } // Schritte von 0,5 dB
    }
    return 0;
  }
  function dbToPos(db) {
    if (!(db >= MIN)) return 0;
    for (let i = 2; i < CURVE.length; i++) {
      const [x1, d1] = CURVE[i];
      if (db <= d1) { const [x0, d0] = CURVE[i - 1]; return x0 + (x1 - x0) * (db - d0) / (d1 - d0); }
    }
    return 1;
  }
  // Um d dB aendern; unter -60 dB folgt stumm, aus stumm heraus geht es bei -60 dB weiter
  function step(db, d) {
    if (!(db >= MIN)) return d > 0 ? MIN : -Infinity;
    const v = r1(db + d);
    return v < MIN ? -Infinity : Math.min(0, v);
  }
  function fmt(db, lang) {
    if (!(db >= MIN)) return '−∞ dB';
    const s = Math.abs(db).toFixed(1);
    return (db < 0 ? '−' : '') + (lang === 'en' ? s : s.replace('.', ',')) + ' dB';
  }
  // fuer JSON: Zahl in dB, null = stumm
  function jsonDb(p) { return p > 0 ? pctToDb(p) : null; }
  // Wert in einem Textbefehl: -12dB, "-12,5 dB", -inf
  function wire(db) { return db >= MIN ? db + 'dB' : '-inf'; }
  function parse(words) {
    const s = words.join('').toLowerCase();
    if (/^-(inf|∞)(db)?$/.test(s)) return -Infinity;
    const m = /^([+-]?\d+(?:[.,]\d+)?)db$/.exec(s);
    return m ? Number(m[1].replace(',', '.')) : NaN;
  }
  const api = { MIN, pctToDb, dbToPct, posToDb, dbToPos, step, fmt, jsonDb, wire, parse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Volume = api;
})(typeof self !== 'undefined' ? self : this);
