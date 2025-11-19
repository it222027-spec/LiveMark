/* renderer.js (全コード - ツールバーのデバッグログ追加版) */

const { EditorState } = require("@codemirror/state");
const { EditorView, keymap, highlightActiveLine, lineNumbers } = require("@codemirror/view");
const { defaultKeymap, history, historyKeymap, undo, redo } = require("@codemirror/commands");
const { markdown, markdownLanguage } = require("@codemirror/lang-markdown");
const { ipcRenderer } = require('electron');

const { syntaxHighlighting, defaultHighlightStyle, LanguageDescription } = require("@codemirror/language");

// ★変更点1: クラッシュする 'language-data' は使わず、JS専用パッケージを使う
const { javascript } = require("@codemirror/lang-javascript");

const { livePreviewPlugin } = require("./livePreviewPlugin.js");
const startDoc = `# H1見出し
## H2見出し
### H3見出し
###### H6見出し

---

### ブロック要素のテスト

> 引用ブロック (Decoration.line)
> > ネストした引用
> - 引用内のリスト
> - 引用内の **太字**

- リスト項目 (Decoration.line)
- ネストしたリスト
- 三重ネスト

\`\`\`js
// コードブロック (CodeBlockWidget)
function hello() {
  console.log("world");
}
\`\`\`

![Google Logo](https://www.google.com/images/branding/googlelogo/2x/googlelogo_color_272x92dp.png)

---

## リンクの自動タイトル
 
以下のURLをコピーして、
この行に貼り付けてみてください:
https://www.codemirror.net

---

### インライン要素とネスト（入れ子）のテスト

*これはイタリック (Emphasis) です*

**これは太字 (StrongEmphasis) です**

~~これは打ち消し線 (Strikethrough) です~~

\`これはインラインコード (InlineCode) です\`

[これはリンク (Link) です](https://www.google.com)

---
### 複合ネストのテスト

- リスト内の **太字** と *イタリック*
- [リスト内の **太字リンク**](https://www.google.com)

**太字の中に*イタリック*がネスト**

*イタリックの中に**太字**がネスト*

~~打ち消し線の中に**太字**と*イタリック*~~

**[太字の中のリンク](https://www.google.com)**

[**リンクの中の太字**](https://www.google.com)

\`~~**インラインコード内のネストは無視されます**~~\`

~~***三重ネスト (打ち消し・太字・イタリック)***~~
`;

const urlRegex = /^(https?:\/\/[^\s]+)$/i;
let globalEditorView = null;

const codeLanguages = (info) => {
    const lang = String(info).trim().toLowerCase();
    if (!lang) return null;

    try {
        let support = null;
        
        // 1. 言語名に応じてパッケージを読み込む
        switch (lang) {
            // JavaScript
            case "js": case "javascript": 
            case "ts": case "typescript": case "jsx": case "tsx":
                support = javascript(); 
                break;

            // HTML
            case "html": case "htm":
                support = require("@codemirror/lang-html").html();
                break;

            // CSS
            case "css": case "scss": case "less":
                support = require("@codemirror/lang-css").css();
                break;

            // Python
            case "py": case "python":
                support = require("@codemirror/lang-python").python();
                break;

            // C / C++
            case "c": case "cpp": case "c++": case "h": case "hpp":
                support = require("@codemirror/lang-cpp").cpp();
                break;

            // Java
            case "java":
                support = require("@codemirror/lang-java").java();
                break;

            // JSON
            case "json":
                support = require("@codemirror/lang-json").json();
                break;

            // Rust
            case "rs": case "rust":
                support = require("@codemirror/lang-rust").rust();
                break;
            
            // PHP
            case "php":
                support = require("@codemirror/lang-php").php();
                break;

            // Go
            case "go":
                support = require("@codemirror/lang-go").go();
                break;

            // Markdown
            case "md": case "markdown":
                support = require("@codemirror/lang-markdown").markdown();
                break;
        }

        // 2. 読み込めたら「説明書 (LanguageDescription)」に包んで返す
        // ★ここが修正ポイント！これがないとMarkdownパーサーが無視してしまう
        if (support) {
            return LanguageDescription.of({
                name: lang,
                support: support
            });
        }
        
        return null;

    } catch (e) {
        console.error(`[CodeBlock] 言語パックの読み込みエラー: ${lang}`, e);
        return null;
    }
};

let state = EditorState.create({
    doc: startDoc,
    extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        syntaxHighlighting(defaultHighlightStyle),
        
        markdown({
            base: markdownLanguage,
            // ★修正3: ここにリスト（配列）を渡す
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
                ipcRenderer.send('fetch-url-title', req.url, req.from, req.to);
            }
            return { changes: changes, selection: tr.selection };
        })
    ],
});

globalEditorView = new EditorView({
    state: state,
    parent: document.getElementById("editor"),
});

ipcRenderer.on('url-title-fetched', (event, title, url, from, to) => {
    if (globalEditorView) {
        const currentLinkText = globalEditorView.state.doc.sliceString(from, to);
        if (currentLinkText === url) {
            globalEditorView.dispatch({
                changes: { from: from, to: to, insert: title }
            });
        }
    }
});


// --- ヘルパー関数 (リスナーの前に定義) ---

/**
 * 選択範囲を特定のマークダウン構文で囲む（トグル）
 */
function toggleMark(view, prefix, suffix = null) {
    const endMark = suffix !== null ? suffix : prefix;
    const { from, to } = view.state.selection.main;
    const text = view.state.doc.sliceString(from, to);

    const startMark = view.state.doc.sliceString(from - prefix.length, from);
    const endEndMark = view.state.doc.sliceString(to, to + endMark.length);

    if (startMark === prefix && endEndMark === endMark) {
        view.dispatch({
            changes: [
                { from: from - prefix.length, to: from, insert: "" },
                { from: to, to: to + endMark.length, insert: "" }
            ],
            selection: { anchor: from - prefix.length, head: to - prefix.length }
        });
    } else {
        view.dispatch({
            changes: { from: from, to: to, insert: prefix + text + endMark },
            selection: { anchor: from + prefix.length, head: to + prefix.length }
        });
    }
    view.focus();
}

/**
 * 選択範囲の各行の先頭にマークダウン構文を追加（トグル）
 * (バグ修正版)
 */
function toggleLinePrefix(view, prefix) {
    const { from, to } = view.state.selection.main;
    const startLine = view.state.doc.lineAt(from);
    const endLine = view.state.doc.lineAt(to);

    const changes = [];

    // すべての見出しマーカーにマッチする正規表現
    const headingRegex = /^(#{1,6}\s)/;
    // 挿入するプレフィックスが見出しかどうか
    const isHeading = prefix.startsWith("#");

    // 適用範囲の全行をチェック
    for (let l = startLine.number; l <= endLine.number; l++) {
        const line = view.state.doc.line(l);
        const lineText = line.text;

        const currentPrefixMatch = lineText.match(headingRegex);

        if (line.length === 0) {
            // 空行なら、プレフィックスを追加
            changes.push({ from: line.from, to: line.from, insert: prefix });
        }
        else if (isHeading) {
            // --- 見出しボタンの処理 ---
            if (currentPrefixMatch) {
                // 既に他の見出しが付いている
                if (currentPrefixMatch[1] === prefix) {
                    // -> 同じ見出しなら、削除 (トグルオフ)
                    changes.push({ from: line.from, to: line.from + prefix.length, insert: "" });
                } else {
                    // -> 違う見出しなら、置換
                    changes.push({ from: line.from, to: line.from + currentPrefixMatch[1].length, insert: prefix });
                }
            } else {
                // -> 見出しが付いていないので、追加
                changes.push({ from: line.from, to: line.from, insert: prefix });
            }
        }
        else {
            // --- リストや引用ボタンの処理 ---
            if (lineText.startsWith(prefix)) {
                // -> 同じプレフィックスなら、削除
                changes.push({ from: line.from, to: line.from + prefix.length, insert: "" });
            } else {
                // -> プレフィックスを追加
                changes.push({ from: line.from, to: line.from, insert: prefix });
            }
        }
    }

    view.dispatch({ changes: changes });
    view.focus();
}

/**
 * 水平線などの単一行を挿入
 */
function insertLine(view, text) {
    const { from } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    view.dispatch({
        changes: { from: line.from, insert: text + "\n" },
        selection: { anchor: line.from + text.length + 1 }
    });
    view.focus();
}


// ---
// !! 修正 !!
// イベントリスナーにデバッグログを追加
// ---
document.addEventListener('DOMContentLoaded', () => {
    console.log("--- DOMContentLoaded 発生 ---");

    document.getElementById("toolbar-undo").onclick = () => {
        undo(globalEditorView);
        globalEditorView.focus();
    };
    document.getElementById("toolbar-redo").onclick = () => {
        redo(globalEditorView);
        globalEditorView.focus();
    };

    // H1-H6
    document.getElementById("toolbar-h1").onclick = () => {
        console.log("H1 クリック検知");
        toggleLinePrefix(globalEditorView, "# ");
    };
    document.getElementById("toolbar-h2").onclick = () => {
        console.log("H2 クリック検知");
        toggleLinePrefix(globalEditorView, "## ");
    };
    document.getElementById("toolbar-h3").onclick = () => {
        console.log("H3 クリック検知");
        toggleLinePrefix(globalEditorView, "### ");
    };
    document.getElementById("toolbar-h4").onclick = () => {
        console.log("H4 クリック検知");
        toggleLinePrefix(globalEditorView, "#### ");
    };
    document.getElementById("toolbar-h5").onclick = () => {
        console.log("H5 クリック検知");
        toggleLinePrefix(globalEditorView, "##### ");
    };
    document.getElementById("toolbar-h6").onclick = () => {
        console.log("H6 クリック検知");
        toggleLinePrefix(globalEditorView, "###### ");
    };

    // Bold, Italic, Strike
    document.getElementById("toolbar-bold").onclick = () => {
        console.log("Bold クリック検知");
        toggleMark(globalEditorView, "**");
    };
    document.getElementById("toolbar-italic").onclick = () => {
        console.log("Italic クリック検知");
        toggleMark(globalEditorView, "*");
    };
    document.getElementById("toolbar-strike").onclick = () => {
        console.log("Strike クリック検知");
        toggleMark(globalEditorView, "~~");
    };

    // Link, Quote, Code
    document.getElementById("toolbar-link").onclick = () => {
        console.log("Link クリック検知");
        toggleMark(globalEditorView, "[", "](httpsExample.com)");
    };
    document.getElementById("toolbar-quote").onclick = () => {
        console.log("Quote クリック検知");
        toggleLinePrefix(globalEditorView, "> ");
    };
    document.getElementById("toolbar-code").onclick = () => {
        console.log("Code クリック検知");
        toggleMark(globalEditorView, "`");
    };
    document.getElementById("toolbar-code-block").onclick = () => {
        console.log("CodeBlock クリック検知");
        toggleMark(globalEditorView, "```\n", "\n```");
    };

    // Lists, HR
    document.getElementById("toolbar-ul").onclick = () => {
        console.log("UL クリック検知");
        toggleLinePrefix(globalEditorView, "- ");
    };
    document.getElementById("toolbar-ol").onclick = () => {
        console.log("OL クリック検知");
        toggleLinePrefix(globalEditorView, "1. ");
    };
    document.getElementById("toolbar-hr").onclick = () => {
        console.log("HR クリック検知");
        insertLine(globalEditorView, "\n---\n");
    };

    console.log("--- イベントリスナー登録完了 ---");
});