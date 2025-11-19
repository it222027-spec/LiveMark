/* main.js (クラッシュ修正・net.fetch版) */

// !! 修正 !!
// 'undici' をやめ、'net' (Electronのfetch) と 'process' をインポート
const { app, BrowserWindow, ipcMain, net } = require('electron');
const path = require('path');
const process = require('process');

// !! 修正 !!
// エラーダイアログを無効化し、ターミナル(CMD)にログを出力
process.env.ELECTRON_DISABLE_DIALOGS = 'true';

app.disableHardwareAcceleration();

app.commandLine.appendSwitch('ignore-certificate-errors');
// (fetch = require('undici') は削除)

app.disableHardwareAcceleration();

function createWindow() {
    const win = new BrowserWindow({
        width: 800,
        height: 600,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
        }
    });

    win.loadFile('index.html');
    win.webContents.openDevTools();
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});

// --- 自動タイトル取得ロジック (net.fetch に修正) ---
ipcMain.on('fetch-url-title', async (event, url, from, to) => {
    try {
        // !! 修正 !!
        // 'fetch(url)' を 'net.fetch(url)' に変更
        const response = await net.fetch(url, {
            headers: { 'User-Agent': 'ElectronMarkdownEditor' }
        });
        
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const html = await response.text();
        const titleMatch = html.match(/<title>(.*?)<\/title>/i);
        const title = titleMatch ? titleMatch[1] : url; 

        event.reply('url-title-fetched', title, url, from, to);

    } catch (err) {
        console.error("タイトル取得エラー:", err.message);
        event.reply('url-title-fetched', url, url, from, to);
    }
});