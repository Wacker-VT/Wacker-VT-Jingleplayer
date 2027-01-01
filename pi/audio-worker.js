'use strict';
// Eigener Thread fuer den Ton: Mischer und Ausgabe-Helfer. Uploads, Weboberflaeche und Einlesen koennen ihn nicht aufhalten.
const { parentPort, workerData } = require('worker_threads');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const { Mixer, RATE } = require('./mixer');

try { os.setPriority(0, -15); } catch (e) { /* ohne Berechtigung normal */ }

const PERIOD = 480; // 10 ms
const post = (m) => parentPort.postMessage(m);
const mixer = new Mixer({ send: (e) => post({ evt: e }), budget: workerData.budget });
const block = new Float32Array(PERIOD * 2);
const bytes = () => { mixer.render(block); return Buffer.from(new Uint8Array(block.buffer).slice()); };

let out = null; // { proc, gen }
let gen = 0;
let xruns = 0;
let target = null; // { names, buffer, label, id }
let retry = null;
let clock = null;
let sim = null;

// Ohne Soundkarte laeuft die Zeit trotzdem weiter (Stimmen enden, Anzeigen stimmen)
function startClock() {
  if (clock) return;
  let t0 = process.hrtime.bigint(), done = 0;
  clock = setInterval(() => {
    const want = Number((process.hrtime.bigint() - t0) / 10000000n);
    if (want - done > 100) { t0 = process.hrtime.bigint(); done = 0; return; }
    while (done < want) { done++; const b = bytes(); if (sim) fs.writeSync(sim, b); }
  }, 5);
}
function stopClock() { clearInterval(clock); clock = null; }

function closeOut() {
  gen++;
  clearTimeout(retry);
  if (out) { try { out.stdin.destroy(); } catch (e) { /* ok */ } const p = out; setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) { /* ok */ } }, 300); }
  out = null;
}

function openOut() {
  closeOut();
  if (!target || !target.names.length) { startClock(); post({ out: { ok: false, err: 'nocard', target: target && target.id } }); return; }
  const g = gen, tg = target;
  const p = spawn(workerData.helper, [String(RATE), String(PERIOD), String(tg.buffer), ...tg.names], { stdio: ['pipe', 'pipe', 'pipe'] });
  out = p;
  let err = '', open = false, line = '';
  p.stdin.on('error', () => {});
  p.stdout.on('data', (d) => {
    if (g !== gen) return;
    for (let i = 0; i < d.length; i++) p.stdin.write(bytes());
  });
  p.stderr.on('data', (d) => {
    line += d;
    let i;
    while ((i = line.indexOf('\n')) >= 0) {
      const l = line.slice(0, i);
      line = line.slice(i + 1);
      if (l.startsWith('OPEN ')) { open = true; const k = l.split(' '); stopClock(); post({ out: { ok: true, target: tg.id, dev: k[1], ms: Math.round((Number(k[3]) / RATE) * 1000) } }); } else if (l.startsWith('XRUN ')) xruns++;
      else if (l.startsWith('ERR ')) err = l.slice(4);
    }
  });
  const end = () => {
    if (g !== gen) return;
    out = null;
    startClock();
    post({ out: { ok: false, err: err || (open ? 'lost' : 'start'), target: tg.id } });
    retry = setTimeout(() => { if (g === gen) openOut(); }, 2000);
  };
  p.on('error', (e) => { err = e.code || 'start'; end(); });
  p.on('exit', end);
}

parentPort.on('message', (m) => {
  if (m.t === 'output') { target = m.target; openOut(); return; }
  if (m.t === 'stats') { post({ stats: { xruns, starved: mixer.starved, ram: mixer.memory(), voices: mixer.voices.size } }); return; }
  if (m.t === 'quit') { closeOut(); setTimeout(() => process.exit(0), 50); return; }
  mixer.command(m);
});

if (workerData.sim) sim = fs.openSync(workerData.sim, 'w');
startClock();
post({ up: true });
