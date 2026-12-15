import { describe, expect, it } from "vitest";
import { dateGroupOf, fileTypeOf, folderRows, previewOf, whenLabel } from "./folderListing";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// A Wednesday at noon, so "yesterday" and the weekdays don't depend on when the test runs
const now = new Date(2026, 11, 16, 12, 0).getTime();

describe("a folder's home", () => {
  it("groups conversations as they are remembered", () => {
    expect(dateGroupOf(now - 2 * DAY, now)).toBe("week");
    expect(dateGroupOf(now - 12 * DAY, now)).toBe("month");
    expect(dateGroupOf(now - 90 * DAY, now)).toBe("earlier");
  });

  it("says when each one last changed, short and in the interface's language", () => {
    expect(whenLabel(now - 5 * 60 * 1000, now)).toBe("hace 5 min");
    expect(whenLabel(now - 2 * HOUR, now)).toBe("hace 2 h");
    expect(whenLabel(now - DAY, now)).toBe("ayer");
    expect(whenLabel(now - 2 * DAY, now)).toBe("lunes");
    expect(whenLabel(now - 20 * DAY, now)).toBe("26 nov");
    expect(whenLabel(new Date(2025, 5, 3).getTime(), now)).toBe("3 jun 2025");
  });

  it("shows a message's text without Markdown, or the document it wrote", () => {
    expect(previewOf("## Resumen\n- Las ranas **cantan** más\n> después de [llover](https://ejemplo.com)")).toBe(
      "Resumen - Las ranas cantan más después de llover",
    );
    expect(previewOf("<nyra-document title=\"Informe\" filename=\"informe.md\">\n# Informe\n</nyra-document>")).toBe(
      "Escribió «Informe»",
    );
    expect(previewOf("x".repeat(300))).toHaveLength(140);
  });

  it("takes the newest of what is saved and what is open, and says who said it", () => {
    const saved = { conversations: [{ id: "a", updatedAt: now - DAY, lastRole: "user", lastText: "¿Y los sapos?" }], files: [] };
    const [stored, open, unsaved] = folderRows(
      [
        { id: "a", title: "Ranas", messages: [] },
        { id: "b", title: "Abierta", messages: [{ role: "assistant", content: "Ya te respondo." }] },
        { id: "c", title: "Nueva", messages: [] },
      ],
      saved,
      now,
    );
    expect(stored).toMatchObject({ updatedAt: now - DAY, preview: "Tú: ¿Y los sapos?" });
    expect(open.preview).toBe("Nyra: Ya te respondo.");
    expect(unsaved).toMatchObject({ updatedAt: now, preview: "" });
  });

  it("names each kind of file", () => {
    const file = (over: object) => ({ id: "f", conversationId: "c", name: "x", kind: "text", mimeType: "text/plain", page: false, ...over });
    expect(fileTypeOf(file({ kind: "pdf" })).label).toBe("PDF");
    expect(fileTypeOf(file({ name: "Gastos.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).label).toBe("Excel");
    expect(fileTypeOf(file({ name: "Ventas.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" })).label).toBe("PowerPoint");
    expect(fileTypeOf(file({ kind: "audio" })).label).toBe("Audio");
    expect(fileTypeOf(file({ page: true })).label).toBe("Página web");
  });
});
