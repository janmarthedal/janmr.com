import MarkdownIt from "markdown-it";

type MarkdownItInstance = InstanceType<typeof MarkdownIt>;

// Leaf directive for figures, using the generic directives syntax
// (https://talk.commonmark.org/t/generic-directives-plugins-syntax/444):
//
//   ::figure[Caption with *inline* Markdown and $math$]{src="/media/x.svg" alt="..."}
//
// Attributes: src (required), alt, href (wraps the image in a link),
// .class and #id (both put on the <figure> element).
// A figure with a caption (the [...] part, even if empty) is numbered
// "Figure N." in document order; one without a caption is not numbered.

interface FigureDirective {
    caption: string | null;
    attrs: Record<string, string>;
    classes: string[];
    id: string | null;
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

function parseAttributes(src: string, line: string): Omit<FigureDirective, "caption"> {
    const result: Omit<FigureDirective, "caption"> = { attrs: {}, classes: [], id: null };
    const re = /\s*(?:\.([\w-]+)|#([\w-]+)|([\w-]+)=(?:"([^"]*)"|([^\s"}]+)))\s*/y;
    let pos = 0;
    while (pos < src.length) {
        re.lastIndex = pos;
        const m = re.exec(src);
        if (!m) throw new Error(`Invalid figure directive attributes: ${line}`);
        if (m[1]) result.classes.push(m[1]);
        else if (m[2]) result.id = m[2];
        else result.attrs[m[3]] = m[4] ?? m[5];
        pos = re.lastIndex;
    }
    return result;
}

function parseFigureLine(line: string): FigureDirective | null {
    const prefix = "::figure";
    if (!line.startsWith(prefix)) return null;
    let pos = prefix.length;
    let caption: string | null = null;
    if (line[pos] === "[") {
        const end = skipBalanced(line, pos, "[", "]");
        if (end < 0) throw new Error(`Unbalanced caption in figure directive: ${line}`);
        caption = line.slice(pos + 1, end - 1).trim();
        pos = end;
    }
    let attrSource = "";
    if (line[pos] === "{") {
        const end = skipBalanced(line, pos, "{", "}");
        if (end < 0) throw new Error(`Unbalanced attributes in figure directive: ${line}`);
        attrSource = line.slice(pos + 1, end - 1);
        pos = end;
    }
    if (line.slice(pos).trim() !== "") {
        // e.g. "::figures" or trailing text: not a figure directive
        return null;
    }
    const parsed = parseAttributes(attrSource, line);
    if (!parsed.attrs.src) throw new Error(`Figure directive without src: ${line}`);
    return { caption, ...parsed };
}

export const markdownFigure = (md: MarkdownItInstance) => {
    function figureRule(state: MarkdownIt.StateBlock, startLine: number, _endLine: number, silent: boolean): boolean {
        if (state.sCount[startLine] - state.blkIndent >= 4) return false;
        const start = state.bMarks[startLine] + state.tShift[startLine];
        const line = state.src.slice(start, state.eMarks[startLine]);
        const figure = parseFigureLine(line);
        if (!figure) return false;
        if (silent) return true;

        const map: [number, number] = [startLine, startLine + 1];

        const open = state.push("figure_open", "figure", 1);
        open.map = map;
        open.block = true;
        if (figure.id) open.attrSet("id", figure.id);
        if (figure.classes.length) open.attrSet("class", figure.classes.join(" "));

        const image = state.push("figure_image", "img", 0);
        image.meta = figure.attrs;

        if (figure.caption !== null) {
            const env = state.env as { figureCount?: number };
            env.figureCount = (env.figureCount ?? 0) + 1;
            const captionOpen = state.push("figcaption_open", "figcaption", 1);
            captionOpen.meta = { number: env.figureCount, empty: figure.caption === "" };
            const inline = state.push("inline", "", 0);
            inline.content = figure.caption;
            inline.map = map;
            inline.children = [];
            state.push("figcaption_close", "figcaption", -1);
        }

        state.push("figure_close", "figure", -1);
        state.line = startLine + 1;
        return true;
    }

    md.block.ruler.before("paragraph", "figure_directive", figureRule, { alt: ["paragraph"] });

    const escape = md.utils.escapeHtml;

    md.renderer.rules.figure_image = (tokens, idx) => {
        const { src, alt = "", href } = tokens[idx].meta as Record<string, string>;
        const img = `<img src="${escape(src)}" alt="${escape(alt)}">`;
        return (href ? `<a href="${escape(href)}">${img}</a>` : img) + "\n";
    };

    md.renderer.rules.figcaption_open = (tokens, idx) => {
        const { number, empty } = tokens[idx].meta as { number: number; empty: boolean };
        return `<figcaption><strong>Figure ${number}.</strong>${empty ? "" : " "}`;
    };

    md.renderer.rules.figcaption_close = () => "</figcaption>\n";
};
