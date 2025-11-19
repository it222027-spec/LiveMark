/* renderer.js (安定版エディタ + ファイル管理機能統合) */

// CommonJS形式で統一（重要）
const { EditorState } = require("@codemirror/state");
const { EditorView, keymap, highlightActiveLine, lineNumbers } = require("@codemirror/view");
const { defaultKeymap, history, historyKeymap, undo, redo } = require("@codemirror/commands");
const { markdown, markdownLanguage } = require("@codemirror/lang-markdown");
const { syntaxHighlighting, defaultHighlightStyle, LanguageDescription } = require("@codemirror/language");

// 基本のJavaScriptだけ読み込む
const { javascript } = require("@codemirror/lang-javascript");

const { livePreviewPlugin } = require("./livePreviewPlugin.js");

// --- グローバル変数 ---
let globalEditorView = null;
let currentFilePath = null;
let currentExplorerPath = '';
let rootLibraryPath = '';
let sortAsc = true;
let saveStatusTimeout = null;
let fileTreeElement = null;

// --- 言語の遅延読み込み設定 (安定版) ---
const codeLanguages = (info) => {
    const lang = String(info).trim().toLowerCase();
    if (!lang) return null;
    try {
        let support = null;
        switch (lang) {
            case "js": case "javascript": case "ts": 
                support = javascript(); break;
            case "html": 
                support = require("@codemirror/lang-html").html(); break;
            case "css": 
                support = require("@codemirror/lang-css").css(); break;
            case "py": case "python":
                support = require("@codemirror/lang-python").python(); break;
            case "c": case "cpp": case "c++":
                support = require("@codemirror/lang-cpp").cpp(); break;
            case "json":
                support = require("@codemirror/lang-json").json(); break;
            case "java":
                support = require("@codemirror/lang-java").java(); break;
            default:
                return null;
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
    // IPCレンダラー (preload経由ではなく直接使う場合用、今回はpreload推奨だが互換性のため)
    // URL取得機能などは window.ipcRenderer を使用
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
                // preload経由で送信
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
    
    // URLタイトル受信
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


/* ---------------- ファイル管理ロジック (追加分) ---------------- */

// ファイルツリーの描画
async function renderFileTree(directoryPath) {
    if (!fileTreeElement) fileTreeElement = document.getElementById('file-tree');
    if (!fileTreeElement) return;

    const targetPath = directoryPath || rootLibraryPath;
    currentExplorerPath = targetPath;

    try {
        let files = await window.electronAPI.readDirectory(targetPath);
        fileTreeElement.innerHTML = '';

        // 親フォルダへ戻るボタン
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

        // ソート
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
                                document.getElementById("save-status").textContent = `Opened: ${file.name}`;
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
                // ファイルツリー更新（簡易的）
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

// 新規作成入力
function showCreationInput(type) {
    const li = document.createElement('li');
    li.style.paddingLeft = '8px';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.placeholder = type === 'file' ? "new.md" : "New Folder";
    
    input.onblur = async () => {
        let name = input.value;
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
    
    // ツールバー（Undo/Redo）
    document.getElementById("toolbar-undo")?.addEventListener('click', () => {
        undo(globalEditorView); globalEditorView.focus();
    });
    document.getElementById("toolbar-redo")?.addEventListener('click', () => {
        redo(globalEditorView); globalEditorView.focus();
    });

    // ライブラリパス取得と初期表示
    try {
        if (window.electronAPI) {
            rootLibraryPath = await window.electronAPI.getLibraryPath();
            currentExplorerPath = rootLibraryPath;
            renderFileTree(rootLibraryPath);
        }
    } catch (e) {
        console.error("Library path error:", e);
    }
});