const { ipcRenderer } = require('electron');

window.electronAPI = {
    getLibraryPath: () => ipcRenderer.invoke('get-library-path'),
    readDirectory: (path) => ipcRenderer.invoke('read-directory', path),
    readFile: (path) => ipcRenderer.invoke('read-file', path),
    saveFile: (path, content) => ipcRenderer.invoke('save-file', path, content),
    saveFileAs: (content) => ipcRenderer.invoke('save-file-as', content),
    createFile: (folder, name) => ipcRenderer.invoke('create-file', folder, name),
    createFolder: (folder, name) => ipcRenderer.invoke('create-folder', folder, name),
    fileRename: (oldPath, newPath) => ipcRenderer.invoke('file-rename', oldPath, newPath),
    runCode: (lang, code) => ipcRenderer.invoke('run-code', lang, code),

    focusWindow: () => ipcRenderer.invoke('window-focus'),
    showConfirmDialog: (message) => ipcRenderer.invoke('show-confirm-dialog', message),

    onRefreshFileTree: (callback) => ipcRenderer.on('refresh-file-tree', (_event, val) => callback(val)),
    onInitiateRename: (callback) => ipcRenderer.on('initiate-rename', (_event, val) => callback(val)),
    onFileDeleted: (callback) => ipcRenderer.on('file-deleted', (_event, val) => callback(val)),
};

window.ipcRenderer = {
    send: (channel, ...args) => ipcRenderer.send(channel, ...args),
    on: (channel, func) => {
        const subscription = (_event, ...args) => func(_event, ...args);
        ipcRenderer.on(channel, subscription);
    }
};