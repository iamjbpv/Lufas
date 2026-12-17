// The only things the page of Lufas may ask this window: where to show the real browser, a picture of it, and
// to install a new version of Lufas.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lufasWindow', {
  hasBrowser: () => ipcRenderer.invoke('browser:ready'),
  place: where => ipcRenderer.send('browser:place', where),
  picture: id => ipcRenderer.invoke('browser:picture', id),
  onUser: tell => { ipcRenderer.on('browser:user', () => tell()); },
  newVersion: () => ipcRenderer.invoke('update:ready'),
  onNewVersion: tell => { ipcRenderer.on('update:ready', (event, version) => tell(version)); },
  installUpdate: () => ipcRenderer.send('update:install'),
});
