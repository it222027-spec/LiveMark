const { EditorState } = require("@codemirror/state");
const { EditorView, keymap, highlightActiveLine, lineNumbers } = require("@codemirror/view");
const { defaultKeymap, history, historyKeymap, undo, redo } = require("@codemirror/commands");
const { markdown, markdownLanguage } = require("@codemirror/lang-markdown");
const { syntaxHighlighting, defaultHighlightStyle, LanguageDescription } = require("@codemirror/language");
const { javascript } = require("@codemirror/lang-javascript");
const { livePreviewPlugin } = require("./livePreviewPlugin.js");

let globalEditorView = null;
let currentFilePath = null;
let currentExplorerPath = '';
let rootLibraryPath = '';
let sortAsc = true;
let fileTreeElement = null;

const codeLanguages = (info) => {
    const lang = String(info).trim().toLowerCase();
    if (!lang) return null;
    try {
        let support = null;
        switch (lang) {
            case "js": case "javascript": case "ts": case "typescript": support = javascript(); break;
            case "html": support = require("@codemirror/lang-html").html(); break;
            case "css": support = require("@codemirror/lang-css").css(); break;
            case "py": case "python": support = require("@codemirror/lang-python").python(); break;
            case "c": case "cpp": case "c++": support = require("@codemirror/lang-cpp").cpp(); break;
            case "json": support = require("@codemirror/lang-json").json(); break;
            case "java": support = require("@codemirror/lang-java").java(); break;
            case "md": case "markdown": support = require("@codemirror/lang-markdown").markdown(); break;
        }
        if (support) return LanguageDescription.of({ name: lang, support: support });
        return null;
    } catch (e) { return null; }
};

const startDoc = `# ようこそ LiveMarkへ\n左側のサイドバーからファイルを作成・選択してください。`;

function initEditor() {
    const urlRegex = /^(https?:\/\/[^\s]+)$/i;
    const state = EditorState.create({
        doc: startDoc,
        extensions: [
            history(),
            keymap.of([...defaultKeymap, ...historyKeymap, {
                key: "Mod-s", run: () => { saveCurrentFile(false); return true; }
            }]),
            syntaxHighlighting(defaultHighlightStyle),
            markdown({ base: markdownLanguage, codeLanguages: codeLanguages }),
            livePreviewPlugin,
            EditorView.lineWrapping, highlightActiveLine(), lineNumbers(),
            EditorState.transactionFilter.of(tr => {
                if (!tr.isUserEvent("input") || !tr.docChanged) return tr;
                let changes = []; let fetchRequests = [];
                tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
                    const text = inserted.toString().trim();
                    if (urlRegex.test(text)) {
                        changes.push({ from: fromA, to: toA, insert: `[${text}](${text})` });
                        fetchRequests.push({ url: text, from: fromA + 1, to: fromA + 1 + text.length });
                    }
                });
                if (changes.length === 0) return tr;
                for (const req of fetchRequests) if (window.ipcRenderer) window.ipcRenderer.send('fetch-url-title', req.url, req.from, req.to);
                return { changes: changes, selection: tr.selection };
            })
        ],
    });
    globalEditorView = new EditorView({ state: state, parent: document.getElementById("editor") });
    if (window.ipcRenderer) {
        window.ipcRenderer.on('url-title-fetched', (event, title, url, from, to) => {
            if (globalEditorView && globalEditorView.state.doc.sliceString(from, to) === url) {
                globalEditorView.dispatch({ changes: { from: from, to: to, insert: title } });
            }
        });
    }
}

async function renderFileTree(directoryPath) {
    if (!fileTreeElement) fileTreeElement = document.getElementById('file-tree');
    if (!fileTreeElement) return;
    const targetPath = directoryPath || rootLibraryPath;
    currentExplorerPath = targetPath;

    const setupDropZone = (li, targetFolderPath) => {
        li.addEventListener('dragover', (e) => { e.preventDefault(); li.classList.add('drag-over'); e.dataTransfer.dropEffect = 'move'; });
        li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
        li.addEventListener('drop', async (e) => {
            e.preventDefault(); li.classList.remove('drag-over');
            const sourcePath = e.dataTransfer.getData('text/plain');
            if (!sourcePath || sourcePath === targetFolderPath) return;
            const fileName = sourcePath.split(/[\\/]/).pop();
            const newPath = targetFolderPath + (targetFolderPath.includes('\\') ? '\\' : '/') + fileName;
            if (sourcePath === newPath) return;

            setTimeout(async () => {
                if (await window.electronAPI.showConfirmDialog(`"${fileName}" を移動しますか？`)) {
                    try {
                        const result = await window.electronAPI.fileRename(sourcePath, newPath);
                        if (result.success) {
                            if (currentFilePath && currentFilePath.replace(/\\/g, '/').toLowerCase() === sourcePath.replace(/\\/g, '/').toLowerCase()) {
                                currentFilePath = newPath;
                            }
                            renderFileTree(currentExplorerPath);
                            await window.electronAPI.focusWindow();
                            if (document.activeElement) document.activeElement.blur();
                            window.focus();
                            setTimeout(() => {
                                if (globalEditorView) {
                                    globalEditorView.dispatch({ selection: globalEditorView.state.selection, scrollIntoView: true });
                                    globalEditorView.contentDOM.focus(); globalEditorView.focus();
                                }
                            }, 100);
                        } else alert(`移動失敗: ${result.error}`);
                    } catch (e) { console.error(e); }
                }
            }, 200);
        });
    };

    try {
        let files = await window.electronAPI.readDirectory(targetPath);
        fileTreeElement.innerHTML = '';
        if (targetPath !== rootLibraryPath && targetPath.startsWith(rootLibraryPath)) {
            const parentDir = targetPath.substring(0, targetPath.lastIndexOf(targetPath.includes('\\') ? '\\' : '/'));
            if (parentDir.length >= rootLibraryPath.length) {
                const li = document.createElement('li'); li.innerHTML = `<span class="li-icon">↩️</span> ..`;
                li.classList.add('folder', 'parent-folder'); li.onclick = () => renderFileTree(parentDir);
                setupDropZone(li, parentDir); fileTreeElement.appendChild(li);
            }
        }
        files.sort((a, b) => (a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : sortAsc ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name)));
        files.forEach(file => {
            const li = document.createElement('li');
            li.innerHTML = `<span class="li-icon">${file.isDirectory ? '📁' : '📄'}</span> ${file.name}`;
            li.title = file.path; li.setAttribute('draggable', 'true');
            li.addEventListener('dragstart', (e) => { e.stopPropagation(); e.dataTransfer.setData('text/plain', file.path); li.style.opacity = '0.5'; });
            li.addEventListener('dragend', () => { li.style.opacity = '1'; });
            if (file.isDirectory) {
                li.classList.add('folder');
                li.onclick = (e) => { if (e.target.tagName !== 'INPUT') { e.stopPropagation(); renderFileTree(file.path); } };
                setupDropZone(li, file.path);
            } else {
                li.classList.add('file');
                li.onclick = async (e) => {
                    if (e.target.tagName !== 'INPUT') {
                        e.stopPropagation();
                        const res = await window.electronAPI.readFile(file.path);
                        if (res) {
                            currentFilePath = res.path;
                            globalEditorView.dispatch({ changes: { from: 0, to: globalEditorView.state.doc.length, insert: res.content } });
                            window.electronAPI.focusWindow();
                            setTimeout(() => globalEditorView.focus(), 10);
                        }
                    }
                };
            }
            li.addEventListener('contextmenu', (e) => { e.preventDefault(); window.electronAPI.showFileContextMenu(file.path, file.isDirectory); });
            fileTreeElement.appendChild(li);
        });
    } catch (error) { console.error(error); }
}

async function saveCurrentFile(isSaveAs) {
    if (!globalEditorView) return;
    const content = globalEditorView.state.doc.toString();
    if (currentFilePath && !isSaveAs) await window.electronAPI.saveFile(currentFilePath, content);
    else {
        const path = await window.electronAPI.saveFileAs(content);
        if (path) { currentFilePath = path; renderFileTree(currentExplorerPath); }
    }
}

function showCreationInput(type) {
    const li = document.createElement('li'); li.style.paddingLeft = '8px';
    const input = document.createElement('input'); input.className = 'rename-input';
    input.onblur = async () => {
        if (input.value) {
            let name = input.value;
            if (type === 'file' && !name.endsWith('.md')) name += '.md';
            type === 'file' ? await window.electronAPI.createFile(currentExplorerPath, name) : await window.electronAPI.createFolder(currentExplorerPath, name);
            renderFileTree(currentExplorerPath);
        }
        li.remove();
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    li.appendChild(input); fileTreeElement.prepend(li); input.focus();
}

function enableRename(filePath) {
    const li = Array.from(document.querySelectorAll('#file-tree li')).find(el => el.title === filePath);
    if (!li) return;
    const originalHTML = li.innerHTML; const originalName = filePath.split(/[\\/]/).pop();
    li.innerHTML = ''; const input = document.createElement('input'); input.value = originalName; input.className = 'rename-input';
    input.onblur = async () => {
        if (input.value && input.value !== originalName) {
            const dir = filePath.substring(0, filePath.lastIndexOf(filePath.includes('\\') ? '\\' : '/'));
            const newPath = dir + (filePath.includes('\\') ? '\\' : '/') + input.value;
            if ((await window.electronAPI.fileRename(filePath, newPath)).success) {
                if (currentFilePath === filePath) currentFilePath = newPath;
                renderFileTree(currentExplorerPath); return;
            }
        }
        li.innerHTML = originalHTML;
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    li.appendChild(input); input.focus();
}

// ヘルパー関数
function toggleLinePrefix(view, prefix) {
    if (!view) return;
    const { state, dispatch } = view;
    const line = state.doc.lineAt(state.selection.main.from);
    const match = line.text.match(/^\s*(#+\s*)/);
    if (match && match[1].trim() === prefix.trim()) dispatch({ changes: { from: line.from, to: line.from + match[0].length, insert: "" } });
    else dispatch({ changes: { from: line.from, to: line.from, insert: prefix + " " } });
    view.focus();
}
function toggleMark(view, mark) {
    if (!view) return;
    const { state, dispatch } = view;
    const { from, to } = state.selection.main;
    const txt = state.sliceDoc(from, to);
    dispatch({ changes: { from, to, insert: `${mark}${txt}${mark}` } });
    view.focus();
}
function insertLink(view) {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const txt = view.state.sliceDoc(from, to) || "link";
    view.dispatch({ changes: { from, to, insert: `[${txt}](url)` } });
    view.focus();
}

document.addEventListener('DOMContentLoaded', async () => {
    initEditor();
    document.getElementById('btn-new-file')?.addEventListener('click', () => showCreationInput('file'));
    document.getElementById('btn-new-folder')?.addEventListener('click', () => showCreationInput('folder'));
    document.getElementById('btn-save-file')?.addEventListener('click', () => saveCurrentFile(false));
    document.getElementById('btn-sort-files')?.addEventListener('click', () => { sortAsc = !sortAsc; renderFileTree(currentExplorerPath); });
    document.getElementById("toolbar-undo")?.addEventListener('click', () => { undo(globalEditorView); globalEditorView.focus(); });
    document.getElementById("toolbar-redo")?.addEventListener('click', () => { redo(globalEditorView); globalEditorView.focus(); });

    // ツールバーイベント登録
    document.getElementById("toolbar-h2")?.addEventListener('click', () => toggleLinePrefix(globalEditorView, "##"));
    document.getElementById("toolbar-h3")?.addEventListener('click', () => toggleLinePrefix(globalEditorView, "###"));
    document.getElementById("toolbar-bold")?.addEventListener('click', () => toggleMark(globalEditorView, "**"));
    document.getElementById("toolbar-italic")?.addEventListener('click', () => toggleMark(globalEditorView, "*"));
    document.getElementById("toolbar-strike")?.addEventListener('click', () => toggleMark(globalEditorView, "~~"));
    document.getElementById("toolbar-link")?.addEventListener('click', () => insertLink(globalEditorView));
    document.getElementById("toolbar-code")?.addEventListener('click', () => toggleMark(globalEditorView, "`"));

    window.electronAPI.onRefreshFileTree(() => renderFileTree(currentExplorerPath));
    window.electronAPI.onInitiateRename((p) => enableRename(p));
    window.electronAPI.onFileDeleted((deletedPath) => {
        renderFileTree(currentExplorerPath);
        if (currentFilePath && deletedPath && currentFilePath.replace(/\\/g, '/').toLowerCase() === deletedPath.replace(/\\/g, '/').toLowerCase()) {
            globalEditorView.dispatch({ changes: { from: 0, to: globalEditorView.state.doc.length, insert: startDoc } });
            currentFilePath = null;
        }
    });

    try {
        rootLibraryPath = await window.electronAPI.getLibraryPath();
        currentExplorerPath = rootLibraryPath;
        renderFileTree(rootLibraryPath);
    } catch (e) { console.error(e); }
});