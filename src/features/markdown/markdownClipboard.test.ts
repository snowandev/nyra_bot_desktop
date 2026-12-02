import { describe, expect, it, vi } from "vitest";

const writeHtml = vi.fn();
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeHtml: (...args: unknown[]) => writeHtml(...args) }));

const { copyMarkdown, markdownHtml } = await import("./markdownClipboard");

const LIST = "## Frutas\n\n| Cantidad | Artículo |\n|---|---|\n| 1 kg | **Manzanas** |\n\n- Pan <script>x</script>";

describe("copying Markdown", () => {
  it("gives editors real tables, headings, lists and bold, with raw HTML as text", async () => {
    const html = await markdownHtml(LIST);
    expect(html).toContain("<h2>Frutas</h2>");
    expect(html).toContain("<table><thead><tr><th>Cantidad</th><th>Artículo</th></tr></thead>");
    expect(html).toContain("<td><strong>Manzanas</strong></td>");
    expect(html).toContain("<li>");
    expect(html).not.toContain("<script>");
  });

  it("keeps the Markdown as the text for apps that only paste text", async () => {
    await copyMarkdown(LIST);
    expect(writeHtml).toHaveBeenCalledWith(expect.stringContaining("<table>"), LIST);
  });
});
