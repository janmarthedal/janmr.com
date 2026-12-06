import MarkdownIt from "markdown-it";
import type { RefLinksEnv } from "./markdown-ref-links";

type MarkdownItInstance = InstanceType<typeof MarkdownIt>;

// Leaf directives, using the generic directives syntax
// (https://talk.commonmark.org/t/generic-directives-plugins-syntax/444),
// each on a line of its own:
//
//   ::figure[Caption with *inline* Markdown and $math$]{src="/media/x.svg" alt="..."}
//
//     Attributes: src (required), alt, href (wraps the image in a link),
//     .class and #id (both put on the <figure> element). A figure with a
//     caption (the [...] part, even if empty) is numbered "Figure N." in
//     document order; one without a caption is not numbered.
//
//   ::iframe[Optional caption]{src="/media/intgfx/x.html" ratio=4/3}
//
//     An embedded page in a <figure>, full width, with its height set by the
//     CSS aspect-ratio given as ratio (width/height, default 16/9). The
//     optional title is passed on to the <iframe>; .class and #id go on the
//     <figure>. The caption is numbered like a ::figure caption.
//
//   ::cover{ref=taocp2}
//
//     The cover of a book in /refs/, floated right and linked to the
//     reference page. The image is /media/books/<ref>.jpg. Needs refTitle in
//     the render env (see markdown-ref-links.ts).

interface LeafDirective {
    name: string;
    label: string | null;
    attrs: Record<string, string>;
    classes: string[];
    id: string | null;
    line: string;
}

// Returns the index just past the bracket matching src[start], or -1.
function skipBalanced(src: string, start: number, open: string, close: string): number {
    let depth = 0;
    for (let i = start; i < src.length; i++) {
        const c = src[i];
        if (c === "\\") {
            i++;
        } else if (c === '"' && open === "{") {
            const end = src.indexOf('"', i + 1);
            if (end < 0) return -1;
            i = end;
        } else if (c === open) {
            depth++;
        } else if (c === close) {
            depth--;
            if (depth === 0) return i + 1;
        }
    }
    return -1;
}

function parseAttributes(src: string, line: string): Pick<LeafDirective, "attrs" | "classes" | "id"> {
    const result: Pick<LeafDirective, "attrs" | "classes" | "id"> = { attrs: {}, classes: [], id: null };
    const re = /\s*(?:\.([\w-]+)|#([\w-]+)|([\w-]+)=(?:"([^"]*)"|([^\s"}]+)))\s*/y;
    let pos = 0;
    while (pos < src.length) {
        re.lastIndex = pos;
        const m = re.exec(src);
        if (!m) throw new Error(`Invalid directive attributes: ${line}`);
        if (m[1]) result.classes.push(m[1]);
        else if (m[2]) result.id = m[2];
        else result.attrs[m[3]] = m[4] ?? m[5];
        pos = re.lastIndex;
    }
    return result;
}

function parseLeafDirective(line: string, names: Set<string>): LeafDirective | null {
    const m = /^::([a-z][\w-]*)/.exec(line);
    if (!m || !names.has(m[1])) return null;
    let pos = m[0].length;
    let label: string | null = null;
    if (line[pos] === "[") {
        const end = skipBalanced(line, pos, "[", "]");
        if (end < 0) throw new Error(`Unbalanced [...] in directive: ${line}`);
        label = line.slice(pos + 1, end - 1).trim();
        pos = end;
    }
    let attrSource = "";
    if (line[pos] === "{") {
        const end = skipBalanced(line, pos, "{", "}");
        if (end < 0) throw new Error(`Unbalanced {...} in directive: ${line}`);
        attrSource = line.slice(pos + 1, end - 1);
        pos = end;
    }
    if (line.slice(pos).trim() !== "") {
        // trailing text: not a directive
        return null;
    }
    return { name: m[1], label, ...parseAttributes(attrSource, line), line };
}

type Handler = (state: MarkdownIt.StateBlock, directive: LeafDirective, map: [number, number]) => void;

function figure(state: MarkdownIt.StateBlock, d: LeafDirective, map: [number, number]) {
    if (!d.attrs.src) throw new Error(`Figure directive without src: ${d.line}`);

    pushFigureOpen(state, d, map);
    const image = state.push("figure_image", "img", 0);
    image.meta = d.attrs;

    pushCaption(state, d, map);
    state.push("figure_close", "figure", -1);
}

function pushFigureOpen(state: MarkdownIt.StateBlock, d: LeafDirective, map: [number, number]) {
    const open = state.push("figure_open", "figure", 1);
    open.map = map;
    open.block = true;
    if (d.id) open.attrSet("id", d.id);
    if (d.classes.length) open.attrSet("class", d.classes.join(" "));
}

// A caption (even an empty one) makes the figure numbered.
function pushCaption(state: MarkdownIt.StateBlock, d: LeafDirective, map: [number, number]) {
    if (d.label === null) return;
    const env = state.env as { figureCount?: number };
    env.figureCount = (env.figureCount ?? 0) + 1;
    const captionOpen = state.push("figcaption_open", "figcaption", 1);
    captionOpen.meta = { number: env.figureCount, empty: d.label === "" };
    const inline = state.push("inline", "", 0);
    inline.content = d.label;
    inline.map = map;
    inline.children = [];
    state.push("figcaption_close", "figcaption", -1);
}

const IFRAME_ATTRS = new Set(["src", "ratio", "title"]);

function iframe(state: MarkdownIt.StateBlock, d: LeafDirective, map: [number, number]) {
    if (!d.attrs.src) throw new Error(`Iframe directive without src: ${d.line}`);
    const unknown = Object.keys(d.attrs).filter((k) => !IFRAME_ATTRS.has(k));
    if (unknown.length) throw new Error(`Iframe directive with unknown attribute ${unknown.join(", ")}: ${d.line}`);
    const ratio = d.attrs.ratio ?? "16/9";
    if (!/^\d+(\.\d+)?(\/\d+(\.\d+)?)?$/.test(ratio)) throw new Error(`Iframe directive with invalid ratio: ${d.line}`);

    pushFigureOpen(state, d, map);
    const frame = state.push("figure_iframe", "iframe", 0);
    frame.meta = { ...d.attrs, ratio };
    pushCaption(state, d, map);
    state.push("figure_close", "figure", -1);
}

function cover(state: MarkdownIt.StateBlock, d: LeafDirective, map: [number, number]) {
    const ref = d.attrs.ref;
    if (!ref) throw new Error(`Cover directive without ref: ${d.line}`);
    const href = `/refs/${ref}/`;
    const title = (state.env as RefLinksEnv).refTitle?.(href);
    if (title === undefined) throw new Error(`Cover directive with unknown ref: ${d.line}`);
    const token = state.push("book_cover", "div", 0);
    token.map = map;
    token.block = true;
    token.meta = { href, src: `/media/books/${ref}.jpg`, alt: `Cover of ${title}` };
}

const HANDLERS: Record<string, Handler> = { figure, iframe, cover };

export const markdownDirectives = (md: MarkdownItInstance) => {
    const names = new Set(Object.keys(HANDLERS));

    function directiveRule(state: MarkdownIt.StateBlock, startLine: number, _endLine: number, silent: boolean): boolean {
        if (state.sCount[startLine] - state.blkIndent >= 4) return false;
        const start = state.bMarks[startLine] + state.tShift[startLine];
        const line = state.src.slice(start, state.eMarks[startLine]);
        const directive = parseLeafDirective(line, names);
        if (!directive) return false;
        if (silent) return true;
        HANDLERS[directive.name](state, directive, [startLine, startLine + 1]);
        state.line = startLine + 1;
        return true;
    }

    md.block.ruler.before("paragraph", "leaf_directive", directiveRule, { alt: ["paragraph"] });

    const escape = md.utils.escapeHtml;

    md.renderer.rules.figure_image = (tokens, idx) => {
        const { src, alt = "", href } = tokens[idx].meta as Record<string, string>;
        const img = `<img src="${escape(src)}" alt="${escape(alt)}">`;
        return (href ? `<a href="${escape(href)}">${img}</a>` : img) + "\n";
    };

    md.renderer.rules.figure_iframe = (tokens, idx) => {
        const { src, ratio, title } = tokens[idx].meta as Record<string, string>;
        let attrs = `src="${escape(src)}" style="aspect-ratio: ${ratio}"`;
        if (title) attrs += ` title="${escape(title)}"`;
        return `<iframe ${attrs} allowfullscreen></iframe>\n`;
    };

    md.renderer.rules.figcaption_open = (tokens, idx) => {
        const { number, empty } = tokens[idx].meta as { number: number; empty: boolean };
        return `<figcaption><strong>Figure ${number}.</strong>${empty ? "" : " "}`;
    };

    md.renderer.rules.figcaption_close = () => "</figcaption>\n";

    md.renderer.rules.book_cover = (tokens, idx) => {
        const { href, src, alt } = tokens[idx].meta as Record<string, string>;
        return `<div class="book-cover"><a href="${escape(href)}"><img src="${escape(src)}" alt="${escape(alt)}"></a></div>\n`;
    };
};
