/* renderer.js (バグ修正済み・完全版) */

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

// ★ここに追加: タイムアウト管理用変数
let saveStatusTimeout = null;

// --- 言語の遅延読み込み設定 ---
const codeLanguages = (info) => {
    const lang = String(info).trim().toLowerCase();
    if (!lang) return null;

    try {
        let support = null;
        switch (lang) {
            case "js": case "javascript":
            case "ts": case "typescript":
            case "jsx": case "tsx":
            case "node":
                support = javascript(); break;

            case "html": case "htm":
                support = require("@codemirror/lang-html").html(); break;

            case "css": case "scss": case "less":
                support = require("@codemirror/lang-css").css(); break;

            case "py": case "python":
                support = require("@codemirror/lang-python").python(); break;

            case "c": case "cpp": case "c++": case "h": case "hpp": case "cxx":
                support = require("@codemirror/lang-cpp").cpp(); break;

            case "java":
                support = require("@codemirror/lang-java").java(); break;

            case "json":
                support = require("@codemirror/lang-json").json(); break;

            case "rs": case "rust":
                support = require("@codemirror/lang-rust").rust(); break;

            case "php":
                support = require("@codemirror/lang-php").php(); break;

            case "go":
                support = require("@codemirror/lang-go").go(); break;

            case "sql": case "mysql": case "postgres":
                support = require("@codemirror/lang-sql").sql(); break;

            case "md": case "markdown":
                support = require("@codemirror/lang-markdown").markdown(); break;

            default:
                return null;
        }

        if (support) {
            return LanguageDescription.of({ name: lang, support: support });
        }
        return null;
    } catch (e) {
        console.error(`言語パック読み込みエラー (${lang}):`, e);
        return null;
    }
};

// --- エディタの初期化 ---
const startDoc = `# ようこそ LiveMarkへ
左側のサイドバーからファイルを作成・選択してください。

\`\`\`js
// テスト用コード
console.log("Hello");
\`\`\`
`;

function initEditor() {
    const urlRegex = /^(https?:\/\/[^\s]+)$/i;

    const state = EditorState.create({
        doc: startDoc,
        extensions: [
            history(),
            // キーマップ設定 (Ctrl+S 対応)
            keymap.of([
                ...defaultKeymap,
                ...historyKeymap,
                {
                    key: "Mod-s",
                    run: () => {
                        saveCurrentFile(false);
                        return true;
                    }
                }
            ]),
            syntaxHighlighting(defaultHighlightStyle),
            markdown({
                base: markdownLanguage,
                codeLanguages: codeLanguages
            }),
            livePreviewPlugin,
            EditorView.lineWrapping,
            highlightActiveLine(),
            lineNumbers(),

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
                    if (window.ipcRenderer) window.ipcRenderer.send('fetch-url-title', req.url, req.from, req.to);
                }
                return { changes: changes, selection: tr.selection };
            })
        ],
    });

    globalEditorView = new EditorView({
        state: state,
        parent: document.getElementById("editor"),
    });

    if (window.ipcRenderer) {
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

async function renderFileTree(directoryPath) {
    if (!fileTreeElement) fileTreeElement = document.getElementById('file-tree');
    if (!fileTreeElement) return;

    const targetPath = directoryPath || rootLibraryPath;
    currentExplorerPath = targetPath;

    const setupDropZone = (li, targetFolderPath) => {
        li.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            li.classList.add('drag-over');
        });

        li.addEventListener('dragleave', () => {
            li.classList.remove('drag-over');
        });

        li.addEventListener('drop', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            li.classList.remove('drag-over');

            const sourcePath = e.dataTransfer.getData('text/plain');
            if (!sourcePath || sourcePath === targetFolderPath) return;

            const separator = targetFolderPath.includes('\\') ? '\\' : '/';
            const fileName = sourcePath.split(/[\\/]/).pop();
            const newPath = targetFolderPath + separator + fileName;

            if (sourcePath === newPath) return;

            setTimeout(async () => {
                const targetFolderName = targetFolderPath.split(/[\\/]/).pop() || targetFolderPath;

                const userConfirmed = await window.electronAPI.showConfirmDialog(
                    `"${fileName}" を "${targetFolderName}" へ移動しますか？`
                );

                if (userConfirmed) {
                    try {
                        const result = await window.electronAPI.fileRename(sourcePath, newPath);
                        if (result.success) {
                            if (currentFilePath) {
                                const normCurrent = currentFilePath.replace(/\\/g, '/').toLowerCase();
                                const normSource = sourcePath.replace(/\\/g, '/').toLowerCase();
                                if (normCurrent === normSource) {
                                    currentFilePath = newPath;
                                }
                            }

                            showSaveStatus('Moved!', 'success');
                            await renderFileTree(currentExplorerPath);

                            await window.electronAPI.focusWindow();

                            if (document.activeElement) document.activeElement.blur();
                            window.focus();

                            if (globalEditorView) {
                                setTimeout(() => {
                                    globalEditorView.dispatch({
                                        selection: globalEditorView.state.selection,
                                        scrollIntoView: true
                                    });
                                    globalEditorView.contentDOM.focus();
                                    globalEditorView.focus();
                                }, 100);
                            }

                        } else {
                            alert(`移動失敗: ${result.error}`);
                        }
                    } catch (err) {
                        console.error(err);
                    }
                }
            }, 200);
        });
    };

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
                setupDropZone(li, parentDir);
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
                li.setAttribute('draggable', 'true');

                li.addEventListener('dragstart', (e) => {
                    e.stopPropagation();
                    e.dataTransfer.setData('text/plain', file.path);
                    e.dataTransfer.effectAllowed = 'move';
                    li.style.opacity = '0.5';
                });
                li.addEventListener('dragend', () => { li.style.opacity = '1'; });

                if (file.isDirectory) {
                    li.classList.add('folder');
                    li.onclick = (e) => {
                        if (e.target.tagName === 'INPUT') return;
                        e.stopPropagation();
                        renderFileTree(file.path);
                    };
                    setupDropZone(li, file.path);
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
                                    window.electronAPI.focusWindow();
                                    setTimeout(() => globalEditorView.focus(), 10);
                                }
                                showSaveStatus(`Opened: ${pathBasename(file.path)}`, 'info');
                            }
                        } catch (e) {
                            console.error(e);
                        }
                    };
                }

                li.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    window.electronAPI.showFileContextMenu(file.path, file.isDirectory);
                });

                fileTreeElement.appendChild(li);
            });
        }
    } catch (error) {
        console.error("File tree render error:", error);
    }
}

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
    if (!path) return "";
    return path.split(/[\\/]/).pop();
}

function showSaveStatus(msg, type) {
    const el = document.getElementById('save-status');
    if (el) {
        el.textContent = msg;
        el.className = `save-status-visible ${type}`;

        if (saveStatusTimeout) clearTimeout(saveStatusTimeout);
        saveStatusTimeout = setTimeout(() => {
            el.className = 'save-status-hidden';
        }, 2000);
    }
}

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

// --- Markdown編集用ヘルパー関数 ---
function toggleLinePrefix(view, prefix) {
    if (!view) return;
    const { state, dispatch } = view;
    const { from } = state.selection.main;
    const line = state.doc.lineAt(from);
    const match = line.text.match(/^\s*(#+\s*)/);

    if (match && match[1].trim() === prefix.trim()) {
        dispatch({ changes: { from: line.from, to: line.from + match[0].length, insert: "" } });
    } else {
        const insertText = prefix.endsWith(' ') ? prefix : prefix + ' ';
        if (match) {
            dispatch({ changes: { from: line.from, to: line.from + match[0].length, insert: insertText } });
        } else {
            dispatch({ changes: { from: line.from, to: line.from, insert: insertText } });
        }
    }
    view.focus();
}

function toggleMark(view, mark) {
    if (!view) return;
    const { state, dispatch } = view;
    const { from, to } = state.selection.main;
    const selectedText = state.sliceDoc(from, to);

    const extendedFrom = from - mark.length;
    const extendedTo = to + mark.length;

    if (extendedFrom >= 0 && extendedTo <= state.doc.length) {
        const surroundingText = state.sliceDoc(extendedFrom, extendedTo);
        if (surroundingText.startsWith(mark) && surroundingText.endsWith(mark)) {
            dispatch({ changes: { from: extendedFrom, to: extendedTo, insert: selectedText } });
            view.focus();
            return;
        }
    }
    dispatch({ changes: { from: from, to: to, insert: `${mark}${selectedText}${mark}` } });
    view.focus();
}

// --- リスト操作用ヘルパー関数 ---

// リストの切り替え (番号付き <-> 箇条書き <-> なし)
function toggleList(view, type) {
    if (!view) return;
    const { state, dispatch } = view;
    const { from, to } = state.selection.main;
    const startLine = state.doc.lineAt(from);
    const endLine = state.doc.lineAt(to);
    let changes = [];

    for (let i = startLine.number; i <= endLine.number; i++) {
        const line = state.doc.line(i);
        const text = line.text;
        // 既存のリスト記法を検出
        const bulletMatch = text.match(/^(\s*)([-*+] )\s*/); // "- " など
        const orderedMatch = text.match(/^(\s*)(\d+\. )\s*/); // "1. " など

        if (type === 'ul') { // 箇条書きにしたい
            if (bulletMatch) {
                // 既に箇条書きなら解除
                changes.push({ from: line.from + bulletMatch[1].length, to: line.from + bulletMatch[0].length, insert: "" });
            } else if (orderedMatch) {
                // 番号付きなら箇条書きに置換
                changes.push({ from: line.from + orderedMatch[1].length, to: line.from + orderedMatch[0].length, insert: "- " });
            } else {
                // 新規追加
                changes.push({ from: line.from, insert: "- " });
            }
        } else if (type === 'ol') { // 番号付きにしたい
            if (orderedMatch) {
                // 既に番号付きなら解除
                changes.push({ from: line.from + orderedMatch[1].length, to: line.from + orderedMatch[0].length, insert: "" });
            } else if (bulletMatch) {
                // 箇条書きなら番号付きに置換
                changes.push({ from: line.from + bulletMatch[1].length, to: line.from + bulletMatch[0].length, insert: "1. " });
            } else {
                // 新規追加
                changes.push({ from: line.from, insert: "1. " });
            }
        }
    }
    dispatch({ changes });
    view.focus();
}

// インデントの増減
function modifyIndent(view, direction) {
    if (!view) return;
    const { state, dispatch } = view;
    const { from, to } = state.selection.main;
    const startLine = state.doc.lineAt(from);
    const endLine = state.doc.lineAt(to);
    let changes = [];

    for (let i = startLine.number; i <= endLine.number; i++) {
        const line = state.doc.line(i);
        const text = line.text;

        if (direction === 'increase') {
            // インデント追加 (スペース2つ)
            changes.push({ from: line.from, insert: "  " });
        } else {
            // インデント削除
            if (text.startsWith("  ")) {
                changes.push({ from: line.from, to: line.from + 2, insert: "" });
            } else if (text.startsWith("\t")) {
                changes.push({ from: line.from, to: line.from + 1, insert: "" });
            } else if (text.startsWith(" ")) {
                changes.push({ from: line.from, to: line.from + 1, insert: "" });
            }
        }
    }
    dispatch({ changes });
    view.focus();
}

function insertLink(view) {
    if (!view) return;
    const { state, dispatch } = view;
    const { from, to } = state.selection.main;
    const selectedText = state.sliceDoc(from, to);
    const text = selectedText || "link";
    dispatch({
        changes: { from: from, to: to, insert: `[${text}](url)` },
        selection: { anchor: from + text.length + 3, head: from + text.length + 6 }
    });
    view.focus();
}


// --- 初期化イベント ---
document.addEventListener('DOMContentLoaded', async () => {
    initEditor();

    const sidebar = document.getElementById('sidebar');
    const toggleBtn = document.getElementById('sidebar-toggle-btn');
    if (toggleBtn && sidebar) {
        toggleBtn.textContent = '❮';
        toggleBtn.onclick = () => {
            sidebar.classList.toggle('sidebar-hidden');
            toggleBtn.textContent = sidebar.classList.contains('sidebar-hidden') ? '❯' : '❮';
        };
    }

    // 右サイドバー制御
    const rightSidebar = document.getElementById('right-sidebar');
    const rightToggleBtn = document.getElementById('right-sidebar-toggle-btn');

    if (rightToggleBtn && rightSidebar) {
        rightToggleBtn.onclick = () => {
            rightSidebar.classList.toggle('sidebar-hidden');
            // ボタンの色を変えて状態をわかりやすくする（オプション）
            if (rightSidebar.classList.contains('sidebar-hidden')) {
                rightToggleBtn.style.backgroundColor = '';
                rightToggleBtn.style.color = '';
            } else {
                rightToggleBtn.style.backgroundColor = '#e0e0e0';
                rightToggleBtn.style.color = '#000';
            }
        };
    }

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

    document.getElementById("toolbar-h2")?.addEventListener('click', () => toggleLinePrefix(globalEditorView, "## "));
    document.getElementById("toolbar-h3")?.addEventListener('click', () => toggleLinePrefix(globalEditorView, "### "));
    document.getElementById("toolbar-h4")?.addEventListener('click', () => toggleLinePrefix(globalEditorView, "#### "));
    document.getElementById("toolbar-h5")?.addEventListener('click', () => toggleLinePrefix(globalEditorView, "##### "));
    document.getElementById("toolbar-h6")?.addEventListener('click', () => toggleLinePrefix(globalEditorView, "###### "));
    document.getElementById("toolbar-bold")?.addEventListener('click', () => toggleMark(globalEditorView, "**"));
    document.getElementById("toolbar-italic")?.addEventListener('click', () => toggleMark(globalEditorView, "*"));
    document.getElementById("toolbar-strike")?.addEventListener('click', () => toggleMark(globalEditorView, "~~"));
    document.getElementById("toolbar-link")?.addEventListener('click', () => insertLink(globalEditorView));
    document.getElementById("toolbar-code")?.addEventListener('click', () => toggleMark(globalEditorView, "`"));

    document.getElementById("toolbar-ol")?.addEventListener('click', () => toggleList(globalEditorView, 'ol'));
    document.getElementById("toolbar-ul")?.addEventListener('click', () => toggleList(globalEditorView, 'ul'));
    document.getElementById("toolbar-indent-inc")?.addEventListener('click', () => modifyIndent(globalEditorView, 'increase'));
    document.getElementById("toolbar-indent-dec")?.addEventListener('click', () => modifyIndent(globalEditorView, 'decrease'));
    window.electronAPI.onRefreshFileTree(() => {
        renderFileTree(currentExplorerPath);
    });

    window.electronAPI.onInitiateRename((filePath) => {
        enableRename(filePath);
    });

    window.electronAPI.onFileDeleted((deletedPath) => {
        renderFileTree(currentExplorerPath);

        if (!currentFilePath || !deletedPath) return;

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

    try {
        rootLibraryPath = await window.electronAPI.getLibraryPath();
        currentExplorerPath = rootLibraryPath;
        renderFileTree(rootLibraryPath);
    } catch (e) {
        console.error("Library path error:", e);
    }
});