/* preload.js */
const { ipcRenderer } = require('electron');

window.electronAPI = {
    // ... (既存の関数はそのまま) ...
    getLibraryPath: () => ipcRenderer.invoke('get-library-path'),
    readDirectory: (path) => ipcRenderer.invoke('read-directory', path),
    readFile: (path) => ipcRenderer.invoke('read-file', path),
    saveFile: (path, content) => ipcRenderer.invoke('save-file', path, content),
    saveFileAs: (content) => ipcRenderer.invoke('save-file-as', content),
    createFile: (folder, name) => ipcRenderer.invoke('create-file', folder, name),
    createFolder: (folder, name) => ipcRenderer.invoke('create-folder', folder, name),
    fileRename: (oldPath, newPath) => ipcRenderer.invoke('file-rename', oldPath, newPath),
    runCode: (lang, code) => ipcRenderer.invoke('run-code', lang, code),

    // ★追加: コンテキストメニュー呼び出し
    showFileContextMenu: (path, isDir) => ipcRenderer.send('show-file-context-menu', path, isDir),
    onFileDeleted: (callback) => ipcRenderer.on('file-deleted', (_event, filePath) => callback(filePath)),
    // (以下、既存のイベントリスナー)
    onRefreshFileTree: (callback) => ipcRenderer.on('refresh-file-tree', (_event, val) => callback(val)),

    // イベント受信
    onRefreshFileTree: (callback) => ipcRenderer.on('refresh-file-tree', (_event, val) => callback(val)),
    onInitiateRename: (callback) => ipcRenderer.on('initiate-rename', (_event, val) => callback(val)),
    onExecuteSave: (callback) => ipcRenderer.on('execute-save', (_event, val) => callback(val)),
};

// 古いIPC通信用 (renderer.js で window.ipcRenderer を使う場合)
window.ipcRenderer = {
    send: (channel, ...args) => ipcRenderer.send(channel, ...args),
    on: (channel, func) => {
        const subscription = (_event, ...args) => func(_event, ...args);
        ipcRenderer.on(channel, subscription);
    }
};