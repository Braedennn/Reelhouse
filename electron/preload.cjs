const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reelhouseWindow', {
  minimize: () => ipcRenderer.send('reelhouse-window', 'minimize'),
  toggleMaximize: () => ipcRenderer.send('reelhouse-window', 'maximize'),
  close: () => ipcRenderer.send('reelhouse-window', 'close'),
  onState: (listener) => {
    const wrapped = (_event, state) => listener(state);
    ipcRenderer.on('reelhouse-window-state', wrapped);
    return () => ipcRenderer.removeListener('reelhouse-window-state', wrapped);
  },
});

function storageRequest(operation, key, value) {
  return ipcRenderer.sendSync('reelhouse-store', { operation, key, value });
}

contextBridge.exposeInMainWorld('reelhouseStore', {
  getItem: (key) => {
    const response = storageRequest('get', key);
    if (!response || response.ok !== true) return null;
    return typeof response.value === 'string' ? response.value : null;
  },
  setItem: (key, value) => {
    const response = storageRequest('set', key, value);
    return Boolean(response && response.ok === true && response.value === true);
  },
  migrate: (key, value) => {
    const response = storageRequest('migrate', key, value);
    return Boolean(response && response.ok === true && response.value === true);
  },
  removeItem: (key) => {
    const response = storageRequest('remove', key);
    return Boolean(response && response.ok === true && response.value === true);
  },
});
