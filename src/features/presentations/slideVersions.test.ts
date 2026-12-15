import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Attachment, Message } from "@/shared/types";
import { takeChanges } from "@/features/workspace/fileChanges";

// What Rust answers next: a new version, or an error as the plain object Rust sends
let answer: { version?: unknown; error?: unknown } = {};
const calls: unknown[][] = [];
vi.mock("./slideEditStorage", () => ({
  editAttachedPresentation: async (...args: unknown[]) => {
    calls.push(args);
    if (answer.error) throw answer.error;
    return answer.version;
  },
  savePresentation: vi.fn(),
}));

const { makeSlideVersions, slideEditOf } = await import("./slideVersions");
const { slideChangesSummary } = await import("@/features/attachments/fileVersions");

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const original: Attachment = { id: "a1", kind: "text", name: "Ventas.pptx", mimeType: PPTX, data: "Slide 1 of 3", presentation: "BASE" };
const conversation: Message[] = [{ role: "user", content: "Mira esto", attachments: [original] }];

const REPLY = `Agrego el cierre y corrijo el año.

<nyra-slides file="Ventas.pptx" action="add" after="3" like="1">
# Gracias
Equipo comercial
</nyra-slides>
<nyra-slides file="ventas.pptx" action="edit" slide="2">
<<<<<<< SEARCH
Ventas 2025
=======
Ventas 2026
>>>>>>> REPLACE
</nyra-slides>
<nyra-slides file="Ventas.pptx" action="delete" slides="4, 6"></nyra-slides>
<nyra-slides file="Ventas.pptx" action="move" slide="5" to="1"></nyra-slides>`;

beforeEach(() => {
  answer = {};
  calls.length = 0;
});

describe("changes to an attached presentation", () => {
  it("takes the blocks out of the reply and reads what each asks for", () => {
    const { changes, text } = takeChanges(REPLY);
    expect(text).toBe("Agrego el cierre y corrijo el año.");
    expect(changes.map(slideEditOf)).toEqual([
      {
        action: "add",
        after: 3,
        like: 1,
        slides: [{ kind: "cover", title: "Gracias", subtitle: "Equipo comercial", paragraphs: [] }],
      },
      { action: "edit", slide: 2, replacements: [{ search: "Ventas 2025", replace: "Ventas 2026" }] },
      { action: "delete", slides: [4, 6] },
      { action: "move", slide: 5, to: 1 },
    ]);
  });

  it("adds content slides with their bullets, numbered steps and paragraphs, at the end when after is left out", () => {
    const { changes } = takeChanges(
      '<nyra-slides file="x.pptx" action="ADD">\n## Next steps\n- Open **Lima**\n  - Q3\n1. Hire\nA closing line\n</nyra-slides>',
    );
    expect(slideEditOf(changes[0])).toEqual({
      action: "add",
      after: null,
      like: null,
      slides: [
        {
          kind: "content",
          title: "Next steps",
          subtitle: "",
          paragraphs: [
            { runs: [{ text: "Open ", bold: false }, { text: "Lima", bold: true }], level: 0, bullet: "bullet" },
            { runs: [{ text: "Q3", bold: false }], level: 1, bullet: "bullet" },
            { runs: [{ text: "Hire", bold: false }], level: 0, bullet: "number" },
            { runs: [{ text: "A closing line", bold: false }], level: 0, bullet: "none" },
          ],
        },
      ],
    });
  });

  it("ignores blocks that ask for nothing it can do", () => {
    const { changes } = takeChanges(
      '<nyra-slides file="x.pptx" action="edit" slide="2">sin pares</nyra-slides><nyra-slides file="x.pptx" action="rename"></nyra-slides>',
    );
    expect(changes.map(slideEditOf)).toEqual([null, null]);
  });

  it("makes one version per presentation with all its changes, from its latest version", async () => {
    answer.version = { presentation: "NEW", text: "Slide 1 of 4", missing: [{ slide: 2, text: "Ventas 2025" }] };
    const made = await makeSlideVersions(conversation, takeChanges(REPLY).changes);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("BASE");
    expect(made.attachments).toEqual([
      expect.objectContaining({ name: "Ventas.pptx", data: "Slide 1 of 4", presentation: "NEW", version: { lineage: "a1", number: 2 } }),
    ]);
    expect(made.versions[0]).toMatchObject({
      file: "Ventas.pptx",
      number: 2,
      baseId: "a1",
      slides: { added: 1, edited: [2], deleted: [4, 6], moved: [5], missing: [{ slide: 2, text: "Ventas 2025" }] },
    });
    expect(slideChangesSummary(made.versions[0].slides!)).toHaveLength(4);
  });

  it("says why when there's no file to start from or Rust can't make it", async () => {
    const changes = takeChanges('<nyra-slides file="Ventas.pptx" action="delete" slides="9"></nyra-slides>').changes;
    const withoutFile = await makeSlideVersions([{ role: "user", content: "", attachments: [{ ...original, presentation: undefined }] }], changes);
    expect(withoutFile.versions[0].error).toBeTruthy();
    expect(calls).toHaveLength(0);
    answer.error = { kind: "noSlide", slide: 9 };
    const failed = await makeSlideVersions(conversation, changes);
    expect(failed.attachments).toEqual([]);
    expect(failed.versions[0].error).toContain("9");
  });
});
