'use strict';
// Bruecke zwischen Audio-Host-Fenster und Hauptprozess.
const { contextBridge, ipcRenderer } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TMP = path.join(os.tmpdir(), 'wvt-jingle-player');

contextBridge.exposeInMainWorld('wvtAudio', {
  onCmd: (cb) => ipcRenderer.on('audio:cmd', (_e, msg) => cb(msg)),
  send: (evt) => ipcRenderer.send('audio:evt', evt),
  // PCM-Datei fuer den ASIO-Kern in den Temp-Ordner schreiben, gibt den Pfad zurueck
  writeTemp: (key, ab) =>
    new Promise((resolve, reject) => {
      try { fs.mkdirSync(TMP, { recursive: true }); } catch (e) {}
      const p = path.join(TMP, crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 16) + '.wav');
      fs.writeFile(p, Buffer.from(ab), (err) => (err ? reject(new Error(err.code || 'write')) : resolve(p)));
    }),
  readFile: (p) =>
    new Promise((resolve, reject) => {
      fs.readFile(p, (err, buf) => {
        if (err) return reject(new Error(err.code || 'read'));
        // eigene Kopie, damit decodeAudioData den Puffer uebernehmen darf
        resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      });
    }),
});
