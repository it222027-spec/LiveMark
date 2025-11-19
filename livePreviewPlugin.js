/* livePreviewPlugin.js (数字リスト対応版) */

const { ViewPlugin, Decoration, WidgetType } = require("@codemirror/view");
const { syntaxTree } = require("@codemirror/language");
const { RangeSetBuilder } = require("@codemirror/state");

// --- ヘルパー関数 ---
function findLinkText(node, state) {
    let textStart = 0;
    let textEnd = 0;
    const n = node.node || node;
    let child = n.firstChild;
    while (child) {
        if (child.name === "LinkMark") {
            const mark = state.doc.sliceString(child.from, child.to);
            if (mark === "[" || mark === "![") { textStart = child.to; }
            if (mark === "]") { textEnd = child.from; break; }
        }
        child = child.nextSibling;
    }
    if (textStart > 0 && textEnd > 0) {
        return state.doc.sliceString(textStart, textEnd);
    }
    return "";
}

// --- Widgetクラス (変更なし) ---
class HeadingWidget extends WidgetType {
    constructor(text, level) { super(); this.text = text; this.level = level; }
    toDOM() {
        const h = document.createElement("h" + this.level);
        h.className = "cm-live-widget-h" + this.level;
        h.textContent = this.text;
        return h;
    }
    ignoreEvent() { return false; }
}
class HRWidget extends WidgetType {
    toDOM() {
        const hr = document.createElement("hr");
        hr.className = "cm-live-widget-hr";
        return hr;
    }
    ignoreEvent() { return false; }
}
class ImageWidget extends WidgetType {
    constructor(alt, src) { super(); this.alt = alt; this.src = src; }
    toDOM() {
        const img = document.createElement("img");
        img.className = "cm-live-widget-image";
        img.src = this.src;
        img.alt = this.alt;
        return img;
    }
    ignoreEvent() { return false; }
}

// コードブロック用ウィジェット
class CodeBlockHeaderWidget extends WidgetType {
    constructor(lang, codeText) {
        super();
        this.lang = lang || "text";
        this.codeText = codeText;
    }
    toDOM() {
        const container = document.createElement("div");
        container.className = "cm-code-header-container";
        const langSpan = document.createElement("span");
        langSpan.className = "cm-code-lang";
        langSpan.textContent = this.lang.toUpperCase();
        container.appendChild(langSpan);
        const copyBtn = document.createElement("button");
        copyBtn.className = "cm-code-copy-btn";
        copyBtn.textContent = "Copy";
        copyBtn.onmousedown = (e) => {
            e.preventDefault();
            e.stopPropagation();
            navigator.clipboard.writeText(this.codeText);
            copyBtn.textContent = "Copied!";
            setTimeout(() => copyBtn.textContent = "Copy", 2000);
        };
        container.appendChild(copyBtn);
        return container;
    }
    ignoreEvent() { return false; }
}

class LineNumberWidget extends WidgetType {
    constructor(number) { super(); this.number = number; }
    toDOM() {
        const span = document.createElement("span");
        span.className = "cm-code-line-number";
        span.textContent = this.number;
        return span;
    }
    ignoreEvent() { return true; }
}

class CodeBlockFooterWidget extends WidgetType {
    toDOM() {
        const div = document.createElement("div");
        div.className = "cm-code-footer";
        return div;
    }
    ignoreEvent() { return false; }
}

// リンクウィジェット
class LinkWidget extends WidgetType {
    constructor(text, url) { super(); this.text = text; this.url = url; }
    toDOM() {
        const a = document.createElement("a");
        a.className = "cm-live-widget-link";
        a.href = this.url;
        a.textContent = this.text;
        a.onclick = (e) => {
            e.preventDefault();
            require('electron').shell.openExternal(this.url);
        };
        return a;
    }
    ignoreEvent(event) { if (event.type === "mousedown") return true; return false; }
}


// --- メインロジック ---
function buildDecorations(view) {
    const { state } = view;
    const cursor = state.selection.main.head;
    const processedLines = new Set();
    const collectedDecos = [];

    for (const { from, to } of view.visibleRanges) {
        syntaxTree(state).iterate({
            from,
            to,
            enter: (node) => {
                const n = node.node || node;

                if (cursor >= node.from && cursor <= node.to) return true;
                const line = state.doc.lineAt(node.from);

                if (processedLines.has(line.from) &&
                    !["StrongEmphasis", "Emphasis", "Strikethrough", "InlineCode", "Link"].includes(node.name)) {
                    return;
                }

                if (node.name === "HorizontalRule") {
                    collectedDecos.push({ from: line.from, to: line.to, side: -1, deco: Decoration.replace({ widget: new HRWidget() }) });
                    processedLines.add(line.from); return false;
                }
                else if (node.name === "Blockquote") {
                    const lineStart = state.doc.lineAt(node.from);
                    const lineEnd = state.doc.lineAt(node.to);
                    for (let l = lineStart.number; l <= lineEnd.number; l++) {
                        const lineObj = state.doc.line(l);
                        if (processedLines.has(lineObj.from)) continue;
                        collectedDecos.push({ from: lineObj.from, to: lineObj.from, side: -1, deco: Decoration.line({ class: "cm-live-quote" }) });
                        const lineText = state.doc.sliceString(lineObj.from, lineObj.to);
                        const markerMatch = lineText.match(/^\s*>\s?/);
                        if (markerMatch) {
                            collectedDecos.push({ from: lineObj.from, to: lineObj.from + markerMatch[0].length, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                        }
                        processedLines.add(lineObj.from);
                    }
                    return true;
                }
                else if (/^ATXHeading[1-6]$/.test(node.name)) {
                    const level = parseInt(node.name.replace("ATXHeading", ""), 10);
                    const markerLength = level + 1;
                    const textStart = node.from + markerLength;
                    const textEnd = node.to;
                    collectedDecos.push({ from: line.from, to: line.from, side: -1, deco: Decoration.line({ class: "cm-live-h" + level }) });
                    collectedDecos.push({ from: line.from, to: textStart, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                    collectedDecos.push({ from: textStart, to: textEnd, side: 1, deco: Decoration.mark({ class: "cm-live-h-text" + level }) });
                    processedLines.add(line.from);
                    return true;
                }
                // --- リスト項目の処理 (修正版) ---
                else if (node.name === "ListItem") {
                    const listMark = n.firstChild;
                    if (!listMark) return true;

                    // 親要素をチェックして、OrderedList (数字) か BulletList (点) かを判定
                    const parent = n.parent;
                    const isOrdered = parent && parent.name === "OrderedList";

                    if (isOrdered) {
                        // 数字リスト (1., 2. ...)
                        collectedDecos.push({ 
                            from: line.from, 
                            to: line.from, 
                            side: -1, 
                            deco: Decoration.line({ class: "cm-live-ol" }) 
                        });
                        // マーカー ("1.") は隠さずに装飾する
                        collectedDecos.push({ 
                            from: listMark.from, 
                            to: listMark.to, 
                            side: 0, 
                            deco: Decoration.mark({ class: "cm-live-ol-marker" }) 
                        });
                    } else {
                        // 箇条書きリスト (-, *)
                        collectedDecos.push({ 
                            from: line.from, 
                            to: line.from, 
                            side: -1, 
                            deco: Decoration.line({ class: "cm-live-li" }) 
                        });
                        // マーカー ("- ") は隠す
                        collectedDecos.push({ 
                            from: listMark.from, 
                            to: listMark.to, 
                            side: 0, 
                            deco: Decoration.mark({ class: "cm-hide-marker" }) 
                        });
                    }

                    processedLines.add(line.from);
                    return true;
                }
                // --------------------------------
                else if (node.name === "FencedCode") {
                    const firstLine = state.doc.lineAt(node.from);
                    const lastLine = state.doc.lineAt(node.to);
                    const infoNode = (typeof n.getChild === "function") ? n.getChild("CodeInfo") : null;
                    const lang = infoNode ? state.doc.sliceString(infoNode.from, infoNode.to) : "";
                    
                    const fullCode = state.doc.sliceString(firstLine.to + 1, lastLine.from);

                    collectedDecos.push({ 
                        from: firstLine.from, to: firstLine.to, side: -1, 
                        deco: Decoration.replace({ widget: new CodeBlockHeaderWidget(lang, fullCode) }) 
                    });

                    let lineNum = 1;
                    for (let l = firstLine.number + 1; l < lastLine.number; l++) {
                        const lineObj = state.doc.line(l);
                        if (processedLines.has(lineObj.from)) continue;
                        
                        collectedDecos.push({ from: lineObj.from, to: lineObj.from, side: -1, deco: Decoration.line({ class: "cm-live-code-line" }) });
                        collectedDecos.push({ from: lineObj.from, to: lineObj.from, side: 0, deco: Decoration.widget({ widget: new LineNumberWidget(lineNum++), side: -1 }) });

                        processedLines.add(lineObj.from);
                    }
                    
                    collectedDecos.push({ 
                        from: lastLine.from, to: lastLine.to, side: -1, 
                        deco: Decoration.replace({ widget: new CodeBlockFooterWidget() }) 
                    });

                    processedLines.add(firstLine.from);
                    processedLines.add(lastLine.from);
                    return true;
                }
                else if (node.name === "Image") {
                    const alt = findLinkText(node, state);
                    const urlNode = (typeof n.getChild === "function") ? n.getChild("URL") : null;
                    const src = urlNode ? state.doc.sliceString(urlNode.from, urlNode.to) : "";
                    collectedDecos.push({ from: line.from, to: line.to, side: -1, deco: Decoration.replace({ widget: new ImageWidget(alt, src) }) });
                    processedLines.add(line.from);
                    return false;
                }
                else if (node.name === "Link") {
                    const text = findLinkText(node, state);
                    const urlNode = (typeof n.getChild === "function") ? n.getChild("URL") : null;
                    if (!urlNode) return true;
                    const url = state.doc.sliceString(urlNode.from, urlNode.to);
                    collectedDecos.push({ from: node.from, to: node.to, side: 1, deco: Decoration.mark({ tagName: "a", class: "cm-live-link", attributes: { href: url, onmousedown: `event.stopPropagation();`, onclick: `event.preventDefault(); require('electron').shell.openExternal('${url}');` } }) });
                    let child = n.firstChild;
                    while (child) {
                        if (child.name === "LinkMark" || child.name === "URL") {
                            collectedDecos.push({ from: child.from, to: child.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                        }
                        child = child.nextSibling;
                    }
                    return false;
                }
                else if (node.name === "InlineCode") {
                    let startMark = (typeof n.getChild === "function") ? n.getChild("CodeMark") : null;
                    let endMark = n.lastChild;
                    if (!startMark || !endMark) return true;
                    collectedDecos.push({ from: startMark.from, to: startMark.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                    collectedDecos.push({ from: startMark.to, to: endMark.from, side: 1, deco: Decoration.mark({ class: "cm-live-code" }) });
                    collectedDecos.push({ from: endMark.from, to: endMark.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                    return false;
                }
            },
            leave: (node) => {
                if (cursor >= node.from && cursor <= node.to) { return; }
                const n = node.node || node;
                let startMark, endMark;
                if (node.name === "Strikethrough") {
                    startMark = (typeof n.getChild === "function") ? n.getChild("StrikethroughMark") : null;
                    endMark = n.lastChild;
                    if (!startMark || !endMark) return;
                    collectedDecos.push({ from: startMark.from, to: startMark.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                    collectedDecos.push({ from: startMark.to, to: endMark.from, side: 1, deco: Decoration.mark({ class: "cm-live-s" }) });
                    collectedDecos.push({ from: endMark.from, to: endMark.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                }
                else if (node.name === "StrongEmphasis") {
                    startMark = (typeof n.getChild === "function") ? n.getChild("EmphasisMark") : null;
                    endMark = n.lastChild;
                    if (!startMark || !endMark) return;
                    collectedDecos.push({ from: startMark.from, to: startMark.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                    collectedDecos.push({ from: startMark.to, to: endMark.from, side: 1, deco: Decoration.mark({ class: "cm-live-bold" }) });
                    collectedDecos.push({ from: endMark.from, to: endMark.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                }
                else if (node.name === "Emphasis") {
                    startMark = (typeof n.getChild === "function") ? n.getChild("EmphasisMark") : null;
                    endMark = n.lastChild;
                    if (!startMark || !endMark) return;
                    collectedDecos.push({ from: startMark.from, to: startMark.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                    collectedDecos.push({ from: startMark.to, to: endMark.from, side: 1, deco: Decoration.mark({ class: "cm-live-em" }) });
                    collectedDecos.push({ from: endMark.from, to: endMark.to, side: 0, deco: Decoration.mark({ class: "cm-hide-marker" }) });
                }
            }
        });
    }
    collectedDecos.sort((a, b) => a.from - b.from || a.side - b.side || b.to - a.to);
    const builder = new RangeSetBuilder();
    for (const { from, to, deco } of collectedDecos) {
        builder.add(from, to, deco);
    }
    return builder.finish();
}

exports.livePreviewPlugin = ViewPlugin.define(
    (view) => ({
        decorations: buildDecorations(view),
        update(update) {
            if (update.docChanged || update.viewportChanged || update.selectionSet) {
                this.decorations = buildDecorations(update.view);
            }
        },
    }),
    { decorations: v => v.decorations }
);