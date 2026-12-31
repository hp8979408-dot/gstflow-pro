'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gstCloudBridge', {
  getSnapshot: () => ipcRenderer.invoke('cloud:getSnapshot'),
  reportStatus: (status) => ipcRenderer.send('cloud:status', status),
  onCommand: (cmd) => ipcRenderer.invoke('cloud:command', cmd),
  closeAuthWindow: () => ipcRenderer.send('cloud:closeAuth'),
  onPushSnapshot: (cb) => ipcRenderer.on('cloud:pushSnapshot', (_e, snap) => cb(snap)),
  onPushActivity: (cb) => ipcRenderer.on('cloud:pushActivity', (_e, ev) => cb(ev)),
  onRequestSignOut: (cb) => ipcRenderer.on('cloud:requestSignOut', () => cb())
});
