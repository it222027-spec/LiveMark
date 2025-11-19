/* renderer.js (ファイル管理機能・完全版) */

const { EditorState } = require("@codemirror/state");
const { EditorView, keymap, highlightActiveLine, lineNumbers } = require("@codemirror/view");
const { defaultKeymap, history, historyKeymap, undo, redo } = require("@codemirror/commands");
const { markdown, markdownLanguage } = require("@codemirror/lang-markdown");
const { syntaxHighlighting, defaultHighlightStyle, LanguageDescription } = require("@codemirror/language");

const { javascript } = require("@codemirror/lang-javascript");
const { livePreviewPlugin } = require("./livePreviewPlugin.js");

// --- グローバル変数 ---
let globalEditorView = null;
let currentFilePath = null;
let currentExplorerPath = '';
let rootLibraryPath = '';
let sortAsc = true;
let fileTreeElement = null;

// --- 言語の遅延読み込み設定 ---
const codeLanguages = (info) => {
    const lang = String(info).trim().toLowerCase();
    if (!lang) return null;
    try {
        let support = null;
        switch (lang) {
            case "js": case "javascript": case "ts": case "typescript": case "jsx": case "tsx":
                support = javascript(); break;
            case "html": case "htm":
                support = require("@codemirror/lang-html").html(); break;
            case "css": case "scss": case "less":
                support = require("@codemirror/lang-css").css(); break;
            case "py": case "python":
                support = require("@codemirror/lang-python").python(); break;
            case "c": case "cpp": case "c++": case "h": case "hpp":
                support = require("@codemirror/lang-cpp").cpp(); break;
            case "json":
                support = require("@codemirror/lang-json").json(); break;
            case "java":
                support = require("@codemirror/lang-java").java(); break;
            case "rs": case "rust":
                support = require("@codemirror/lang-rust").rust(); break;
            case "php":
                support = require("@codemirror/lang-php").php(); break;
            case "go":
                support = require("@codemirror/lang-go").go(); break;
            case "md": case "markdown":
                support = require("@codemirror/lang-markdown").markdown(); break;
            default: return null;
        }
        if (support) {
            return LanguageDescription.of({ name: lang, support: support });
        }
        return null;
    } catch (e) {
        console.error(`言語パック読み込みエラー: ${lang}`, e);
        return null;
    }
};

// --- エディタの初期化 ---
const startDoc = `# ようこそ LiveMarkへ
左側のサイドバーからファイルを作成・選択してください。
`;

function initEditor() {
    const urlRegex = /^(https?:\/\/[^\s]+)$/i;

    const state = EditorState.create({
        doc: startDoc,
        extensions: [
            history(),
            keymap.of([...defaultKeymap, ...historyKeymap]),
            syntaxHighlighting(defaultHighlightStyle),
            markdown({
                base: markdownLanguage,
                codeLanguages: codeLanguages
            }),
            livePreviewPlugin,
            EditorView.lineWrapping,
            highlightActiveLine(),
            lineNumbers(),
            
            // URL自動リンク化
            EditorState.transactionFilter.of(tr => {
                if (!tr.isUserEvent("input") || !tr.docChanged) return tr;
                let changes = [];
                let fetchRequests = [];
                tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
                    const insertedText = inserted.toString().trim();
                    if (urlRegex.test(insertedText)) {
                        const url = insertedText;
                        const newText = `[${url}](${url})`;
                        changes.push({ from: fromA, to: toA, insert: newText });
                        fetchRequests.push({ url: url, from: fromA + 1, to: fromA + 1 + url.length });
                    }
                });
                if (changes.length === 0) return tr;
                for (const req of fetchRequests) {
                    if(window.ipcRenderer) window.ipcRenderer.send('fetch-url-title', req.url, req.from, req.to);
                }
                return { changes: changes, selection: tr.selection };
            })
        ],
    });

    globalEditorView = new EditorView({
        state: state,
        parent: document.getElementById("editor"),
    });
    
    if(window.ipcRenderer) {
        window.ipcRenderer.on('url-title-fetched', (event, title, url, from, to) => {
            if (globalEditorView) {
                const currentLinkText = globalEditorView.state.doc.sliceString(from, to);
                if (currentLinkText === url) {
                    globalEditorView.dispatch({ changes: { from: from, to: to, insert: title } });
                }
            }
        });
    }
}


/* ---------------- ファイル管理ロジック ---------------- */

// ファイルツリーの描画
async function renderFileTree(directoryPath) {
    if (!fileTreeElement) fileTreeElement = document.getElementById('file-tree');
    if (!fileTreeElement) return;

    const targetPath = directoryPath || rootLibraryPath;
    currentExplorerPath = targetPath;

    try {
        let files = await window.electronAPI.readDirectory(targetPath);
        fileTreeElement.innerHTML = '';

        if (targetPath !== rootLibraryPath && targetPath.startsWith(rootLibraryPath)) {
            const separator = targetPath.includes('\\') ? '\\' : '/';
            let parentDir = targetPath.substring(0, targetPath.lastIndexOf(separator));
            if (parentDir.length >= rootLibraryPath.length) {
                const li = document.createElement('li');
                li.innerHTML = `<span class="li-icon">↩️</span> ..`;
                li.classList.add('folder', 'parent-folder');
                li.onclick = () => renderFileTree(parentDir);
                fileTreeElement.appendChild(li);
            }
        }

        files.sort((a, b) => {
            if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
            return sortAsc ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
        });

        if (files.length === 0) {
            const li = document.createElement('li');
            li.textContent = '(空)';
            li.style.color = '#888';
            fileTreeElement.appendChild(li);
        } else {
            files.forEach(file => {
                const li = document.createElement('li');
                li.innerHTML = `<span class="li-icon">${file.isDirectory ? '📁' : '📄'}</span> ${file.name}`;
                li.title = file.path;

                // 右クリックイベント
                li.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    window.electronAPI.showFileContextMenu(file.path, file.isDirectory);
                });

                if (file.isDirectory) {
                    li.classList.add('folder');
                    li.onclick = (e) => {
                        if (e.target.tagName === 'INPUT') return;
                        e.stopPropagation();
                        renderFileTree(file.path);
                    };
                } else {
                    li.classList.add('file');
                    li.onclick = async (e) => {
                        if (e.target.tagName === 'INPUT') return;
                        e.stopPropagation();
                        try {
                            const result = await window.electronAPI.readFile(file.path);
                            if (result) {
                                currentFilePath = result.path;
                                if (globalEditorView) {
                                    globalEditorView.dispatch({
                                        changes: { from: 0, to: globalEditorView.state.doc.length, insert: result.content }
                                    });
                                }
                                showSaveStatus(`Opened: ${pathBasename(file.path)}`, 'info');
                            }
                        } catch (e) {
                            console.error(e);
                        }
                    };
                }
                fileTreeElement.appendChild(li);
            });
        }
    } catch (error) {
        console.error("File tree render error:", error);
    }
}

// 保存機能
async function saveCurrentFile(isSaveAs = false) {
    if (!globalEditorView) return;
    const content = globalEditorView.state.doc.toString();

    try {
        if (currentFilePath && !isSaveAs) {
            await window.electronAPI.saveFile(currentFilePath, content);
            showSaveStatus('Saved!', 'success');
        } else {
            const newPath = await window.electronAPI.saveFileAs(content);
            if (newPath) {
                currentFilePath = newPath;
                showSaveStatus(`Saved as: ${pathBasename(newPath)}`, 'success');
                renderFileTree(currentExplorerPath);
            }
        }
    } catch (e) {
        showSaveStatus(`Error: ${e.message}`, 'error');
    }
}

function pathBasename(path) {
    return path.split(/[\\/]/).pop();
}

function showSaveStatus(msg, type) {
    const el = document.getElementById('save-status');
    if (el) {
        el.textContent = msg;
        el.className = `save-status-visible ${type}`;
        setTimeout(() => el.className = 'save-status-hidden', 2000);
    }
}

// 新規作成
function showCreationInput(type) {
    const li = document.createElement('li');
    li.style.paddingLeft = '8px';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.placeholder = type === 'file' ? "new.md" : "New Folder";
    
    input.onblur = async () => {
        let name = input.value.trim();
        if (name) {
            try {
                if (type === 'file') {
                    if (!name.endsWith('.md')) name += '.md';
                    await window.electronAPI.createFile(currentExplorerPath, name);
                } else {
                    await window.electronAPI.createFolder(currentExplorerPath, name);
                }
                renderFileTree(currentExplorerPath);
            } catch (e) {
                alert(e.message);
            }
        }
        li.remove();
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    li.appendChild(input);
    fileTreeElement.prepend(li);
    input.focus();
}

// リネーム (名前変更)
function enableRename(filePath) {
    const li = Array.from(document.querySelectorAll('#file-tree li')).find(el => el.title === filePath);
    if (!li) return;

    const originalHTML = li.innerHTML;
    const originalName = pathBasename(filePath);
    
    li.innerHTML = '';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = originalName;
    input.className = 'rename-input';
    
    const saveRename = async () => {
        const newName = input.value.trim();
        if (newName && newName !== originalName) {
            const separator = filePath.includes('\\') ? '\\' : '/';
            const dirPath = filePath.substring(0, filePath.lastIndexOf(separator));
            const newPath = dirPath + separator + newName;
            
            try {
                const result = await window.electronAPI.fileRename(filePath, newPath);
                if (result.success) {
                    if (currentFilePath === filePath) currentFilePath = newPath;
                    renderFileTree(currentExplorerPath);
                    return;
                } else {
                    alert(`リネーム失敗: ${result.error}`);
                }
            } catch (e) { console.error(e); }
        }
        li.innerHTML = originalHTML;
    };

    input.onblur = saveRename;
    input.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); li.innerHTML = originalHTML; }
    };

    li.appendChild(input);
    input.focus();
    input.select();
}

// --- 初期化イベント ---
document.addEventListener('DOMContentLoaded', async () => {
    initEditor();
    
    // サイドバー制御
    const sidebar = document.getElementById('sidebar');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');
    if (toggleBtn && sidebar) {
        toggleBtn.textContent = '❮';
        toggleBtn.onclick = () => {
            sidebar.classList.toggle('sidebar-hidden');
            toggleBtn.textContent = sidebar.classList.contains('sidebar-hidden') ? '❯' : '❮';
        };
    }

    // ボタンイベント
    document.getElementById('btn-new-file')?.addEventListener('click', () => showCreationInput('file'));
    document.getElementById('btn-new-folder')?.addEventListener('click', () => showCreationInput('folder'));
    document.getElementById('btn-save-file')?.addEventListener('click', () => saveCurrentFile(false));
    document.getElementById('btn-sort-files')?.addEventListener('click', () => {
        sortAsc = !sortAsc;
        renderFileTree(currentExplorerPath);
    });
    
    document.getElementById("toolbar-undo")?.addEventListener('click', () => {
        undo(globalEditorView); globalEditorView.focus();
    });
    document.getElementById("toolbar-redo")?.addEventListener('click', () => {
        redo(globalEditorView); globalEditorView.focus();
    });

    // --- メインプロセスからのイベント ---
    window.electronAPI.onRefreshFileTree(() => {
        renderFileTree(currentExplorerPath);
    });
    
    window.electronAPI.onInitiateRename((filePath) => {
        enableRename(filePath);
    });

    // ファイル削除通知 -> エディタリセット処理
    window.electronAPI.onFileDeleted((deletedPath) => {
        renderFileTree(currentExplorerPath);

        if (!currentFilePath || !deletedPath) return;

        // パス正規化比較（Windowsバグ対策）
        const normalizedCurrent = currentFilePath.replace(/\\/g, '/').toLowerCase();
        const normalizedDeleted = deletedPath.replace(/\\/g, '/').toLowerCase();

        if (normalizedCurrent === normalizedDeleted) {
            if (globalEditorView) {
                globalEditorView.dispatch({
                    changes: { from: 0, to: globalEditorView.state.doc.length, insert: startDoc }
                });
            }
            currentFilePath = null;
            showSaveStatus('File deleted', 'info');
        }
    });

    // ライブラリパス取得
    try {
        rootLibraryPath = await window.electronAPI.getLibraryPath();
        currentExplorerPath = rootLibraryPath;
        renderFileTree(rootLibraryPath);
    } catch (e) {
        console.error("Library path error:", e);
    }
});