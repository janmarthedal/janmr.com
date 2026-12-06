import MarkdownIt from "markdown-it";

type MarkdownItInstance = InstanceType<typeof MarkdownIt>;

// A Markdown link to a reference page with empty text, [](/refs/concrete/),
// gets the reference's title as its text. Links with text are left as they are.
// Pass the titles in the render env: md.render(src, { refTitle }).

export interface RefLinksEnv {
    refTitle?: (href: string) => string | undefined;
}

export const markdownRefLinks = (md: MarkdownItInstance) => {
    md.core.ruler.after("inline", "ref_link_titles", (state) => {
        const { refTitle } = state.env as RefLinksEnv;
        for (const block of state.tokens) {
            const children = block.children;
            if (block.type !== "inline" || !children) continue;
            for (let i = 0; i < children.length - 1; i++) {
                const token = children[i];
                if (token.type !== "link_open" || children[i + 1].type !== "link_close") continue;
                const href = String(token.attrGet("href") ?? "");
                if (!href.startsWith("/refs/")) continue;
                const title = refTitle?.(href);
                if (title === undefined) {
                    throw new Error(`Link with empty text to unknown reference ${href}`);
                }
                const text = new state.Token("text", "", 0);
                // Keep "Volume 2" together on one line
                text.content = title.replace(/\bVolume (\w+)/g, "Volume\u00a0$1");
                children.splice(i + 1, 0, text);
            }
        }
    });
};
