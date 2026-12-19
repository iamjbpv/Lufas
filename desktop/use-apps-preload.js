// For the border and the bar around an app that Lufas uses: what to show, and the buttons that the user presses.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lufasApps', {
  onState: tell => { ipcRenderer.on('apps:state', (event, state) => tell(state)); },
  answer: what => ipcRenderer.send('apps:answer', what),
});
