'use strict';
// Bruecke fuer das sichtbare Fenster (nur am Player-Rechner vorhanden).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('wvt', {
  local: true,
  pickDir: (start) => ipcRenderer.invoke('wvt:pickDir', start),
  mediaDefault: () => ipcRenderer.invoke('wvt:mediaDefault'),
  openPath: () => ipcRenderer.invoke('wvt:openMedia'),
  pickFiles: (multi = true) => ipcRenderer.invoke('wvt:pickFiles', multi),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch (e) {
      return '';
    }
  },
  exportConfig: (withAudio) => ipcRenderer.invoke('wvt:exportConfig', withAudio),
  importConfig: () => ipcRenderer.invoke('wvt:importConfig'),
  relink: () => ipcRenderer.invoke('wvt:relink'),
  restart: () => ipcRenderer.send('wvt:restart'),
});
