// The only things the page of Lufas may ask this window: where to show the real browser, and for a picture of it.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lufasWindow', {
  hasBrowser: () => ipcRenderer.invoke('browser:ready'),
  place: where => ipcRenderer.send('browser:place', where),
  picture: id => ipcRenderer.invoke('browser:picture', id),
  onUser: tell => { ipcRenderer.on('browser:user', () => tell()); },
});
