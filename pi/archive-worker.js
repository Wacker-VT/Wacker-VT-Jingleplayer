'use strict';
// Sicherungen packen und entpacken im eigenen Thread, damit Tasten und Panic waehrenddessen sofort reagieren.
const { parentPort, workerData } = require('worker_threads');
const archive = require('../src/archive');

const { job, cfg, file, dest, opts } = workerData;
const r = job === 'export' ? archive.exportArchive(cfg, file, opts) : archive.importArchive(file, dest, { onExists: 'replace' });
parentPort.postMessage(r);
