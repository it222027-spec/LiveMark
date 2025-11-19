/* preload.js (contextIsolation: false 対応・完全版) */
const { ipcRenderer } = require('electron');

// contextBridge は使わず、直接 window オブジェクトに代入します
window.electronAPI = {
    // --- ファイル操作 ---
    getLibraryPath: () => ipcRenderer.invoke('get-library-path'),
    readDirectory: (path) => ipcRenderer.invoke('read-directory', path),
    readFile: (path) => ipcRenderer.invoke('read-file', path),
    saveFile: (path, content) => ipcRenderer.invoke('save-file', path, content),
    saveFileAs: (content) => ipcRenderer.invoke('save-file-as', content),
    createFile: (folder, name) => ipcRenderer.invoke('create-file', folder, name),
    createFolder: (folder, name) => ipcRenderer.invoke('create-folder', folder, name),
    fileRename: (oldPath, newPath) => ipcRenderer.invoke('file-rename', oldPath, newPath),
    
    // --- コード実行 ---
    runCode: (lang, code) => ipcRenderer.invoke('run-code', lang, code),

    // --- ウィンドウ・ダイアログ制御 ---
    focusWindow: () => ipcRenderer.invoke('window-focus'),
    
    // ★これが抜けていました！
    showConfirmDialog: (message) => ipcRenderer.invoke('show-confirm-dialog', message),

    // --- イベント受信 ---
    onRefreshFileTree: (callback) => ipcRenderer.on('refresh-file-tree', (_event, val) => callback(val)),
    onInitiateRename: (callback) => ipcRenderer.on('initiate-rename', (_event, val) => callback(val)),
    onFileDeleted: (callback) => ipcRenderer.on('file-deleted', (_event, val) => callback(val)),
    onExecuteSave: (callback) => ipcRenderer.on('execute-save', (_event, val) => callback(val)),
};

// 古いIPC通信用
window.ipcRenderer = {
    send: (channel, ...args) => ipcRenderer.send(channel, ...args),
    on: (channel, func) => {
        const subscription = (_event, ...args) => func(_event, ...args);
        ipcRenderer.on(channel, subscription);
    }
};