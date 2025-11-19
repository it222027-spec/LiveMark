/* main.js (require対応版) */

// 1. Menu を追加でインポートします
const { app, BrowserWindow, ipcMain, dialog, shell, net, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const process = require('process');

process.env.ELECTRON_DISABLE_DIALOGS = 'true';

let mainWindow;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        webPreferences: {
            // ★ここを変更: requireを使えるようにする設定
            nodeIntegration: true,
            contextIsolation: false,
            preload: path.join(__dirname, 'preload.js')
        }
    });

    mainWindow.loadFile('index.html');
    mainWindow.webContents.openDevTools();
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

ipcMain.on('show-file-context-menu', (event, filePath, isDirectory) => {
    const template = [
        {
            label: '名前変更 (Rename)',
            click: () => {
                // レンダラーに「名前変更モードにして」と合図を送る
                event.sender.send('initiate-rename', filePath);
            }
        },
        { type: 'separator' },
        {
            label: '削除 (Delete)',
            click: async () => {
                const { response } = await dialog.showMessageBox(mainWindow, {
                    type: 'warning',
                    buttons: ['キャンセル', '削除'],
                    defaultId: 0,
                    title: '削除の確認',
                    message: `"${path.basename(filePath)}" を削除しますか？`,
                    detail: 'この操作は取り消せません。'
                });

                if (response === 1) {
                    try {
                        if (isDirectory) {
                            fs.rmSync(filePath, { recursive: true, force: true });
                        } else {
                            fs.unlinkSync(filePath);
                        }

                        // ★デバッグログ追加
                        console.log("✅ [Main] ファイル削除成功:", filePath);
                        console.log("🚀 [Main] レンダラーへ通知を送ります...");

                        event.sender.send('file-deleted', filePath);

                    } catch (err) {
                        console.error("❌ [Main] 削除エラー:", err); // エラーログも追加
                        dialog.showErrorBox('削除エラー', err.message);
                    }
                }
            }
        }
    ];
    const menu = Menu.buildFromTemplate(template);
    menu.popup(BrowserWindow.fromWebContents(event.sender));
});

// 1. ライブラリパス取得
ipcMain.handle('get-library-path', async () => {
    const docPath = app.getPath('documents');
    const libraryPath = path.join(docPath, 'LiveMarkLibrary');
    if (!fs.existsSync(libraryPath)) {
        fs.mkdirSync(libraryPath, { recursive: true });
    }
    return libraryPath;
});

// 2. フォルダ読み込み
ipcMain.handle('read-directory', async (event, dirPath) => {
    try {
        const dirents = fs.readdirSync(dirPath, { withFileTypes: true });
        const files = dirents.map(dirent => ({
            name: dirent.name,
            isDirectory: dirent.isDirectory(),
            path: path.join(dirPath, dirent.name)
        }));
        return files;
    } catch (error) {
        console.error("ディレクトリ読み込みエラー:", error);
        return [];
    }
});

// 3. ファイル読み込み
ipcMain.handle('read-file', async (event, filePath) => {
    try {
        const content = fs.readFileSync(filePath, 'utf-8');
        return { path: filePath, content: content };
    } catch (error) {
        console.error("ファイル読み込みエラー:", error);
        return null;
    }
});

// 4. 保存
ipcMain.handle('save-file', async (event, filePath, content) => {
    try {
        fs.writeFileSync(filePath, content, 'utf-8');
        return true;
    } catch (error) {
        console.error("保存エラー:", error);
        return false;
    }
});

// 5. 名前を付けて保存
ipcMain.handle('save-file-as', async (event, content) => {
    const { filePath } = await dialog.showSaveDialog(mainWindow, {
        filters: [{ name: 'Markdown', extensions: ['md', 'txt'] }]
    });
    if (filePath) {
        fs.writeFileSync(filePath, content, 'utf-8');
        return filePath;
    }
    return null;
});

// 6. 作成
ipcMain.handle('create-file', async (event, folderPath, fileName) => {
    const filePath = path.join(folderPath, fileName);
    if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, '', 'utf-8');
        return true;
    }
    throw new Error("File already exists");
});

ipcMain.handle('create-folder', async (event, folderPath, folderName) => {
    const newPath = path.join(folderPath, folderName);
    if (!fs.existsSync(newPath)) {
        fs.mkdirSync(newPath);
        return true;
    }
    throw new Error("Folder already exists");
});

// 7. リネーム
ipcMain.handle('file-rename', async (event, oldPath, newPath) => {
    try {
        fs.renameSync(oldPath, newPath);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// 8. コード実行
const { exec } = require('child_process');
ipcMain.handle('run-code', async (event, language, code) => {
    return new Promise((resolve) => {
        let command;
        let fileExt;

        if (language === 'javascript' || language === 'js') {
            command = 'node';
            fileExt = 'js';
        } else if (language === 'python' || language === 'py') {
            command = 'python';
            fileExt = 'py';
        } else {
            return resolve({ exitCode: 1, output: "実行未対応の言語です" });
        }

        const tempPath = path.join(app.getPath('temp'), `temp_code.${fileExt}`);
        fs.writeFileSync(tempPath, code);

        exec(`${command} "${tempPath}"`, (error, stdout, stderr) => {
            fs.unlink(tempPath, () => { });
            if (error) {
                resolve({ exitCode: 1, output: stderr || error.message });
            } else {
                resolve({ exitCode: 0, output: stdout });
            }
        });
    });
});

// 9. URLタイトル取得
ipcMain.on('fetch-url-title', async (event, url, from, to) => {
    try {
        const response = await net.fetch(url, { headers: { 'User-Agent': 'ElectronEditor' } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const html = await response.text();
        const titleMatch = html.match(/<title>(.*?)<\/title>/i);
        const title = titleMatch ? titleMatch[1] : url;
        event.reply('url-title-fetched', title, url, from, to);
    } catch (err) {
        event.reply('url-title-fetched', url, url, from, to);
    }
});

// 10. ウィンドウを強制フォーカス
ipcMain.handle('window-focus', () => {
    if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus(); // これでOSレベルでアクティブにする
    }
});

// 11. ネイティブの確認ダイアログを表示 (confirmの代わり)
ipcMain.handle('show-confirm-dialog', async (event, message) => {
    const result = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['OK', 'キャンセル'],
        defaultId: 0,
        cancelId: 1,
        title: '確認',
        message: message,
        detail: 'この操作は取り消せません。'
    });
    return result.response === 0; // OKならtrueを返す
});