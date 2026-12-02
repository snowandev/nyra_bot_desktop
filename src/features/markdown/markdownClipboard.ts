import { writeHtml } from "@tauri-apps/plugin-clipboard-manager";
import { createElement } from "react";

// Markdown as the HTML an editor pastes: tables, lists, headings and bold stay what they are. Raw HTML in the text is
// shown as text, as in the chat. Loaded only when copying.
export async function markdownHtml(markdown: string) {
  const [{ renderToStaticMarkup }, { default: ReactMarkdown }, { default: remarkGfm }] = await Promise.all([
    import("react-dom/server"),
    import("react-markdown"),
    import("remark-gfm"),
  ]);
  return renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, markdown));
}

// As HTML for documents and mail, and as the Markdown itself where only text pastes (a chat, a terminal)
export const copyMarkdown = async (markdown: string) => writeHtml(await markdownHtml(markdown), markdown);
