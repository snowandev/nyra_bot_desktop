import { describe, expect, it, vi } from "vitest";

const readPresentation = vi.fn();
vi.mock("./presentationStorage", () => ({ readPresentation: (bytes: Uint8Array) => readPresentation(bytes) }));

const { describeAttachment, readAttachment } = await import("./attachments");

const SLIDES = 'Slide 1 of 2: "Resultados"\nCrecimos un 12 %\n\nSlide 2 of 2, hidden: (no title)';
const file = (name: string) => new File([new Uint8Array([80, 75, 3, 4])], name);

describe("attached presentations", () => {
  it("are read as the text of their slides, in order", async () => {
    readPresentation.mockResolvedValue(SLIDES);
    const attachment = await readAttachment(file("resultados.pptx"));
    // The file itself stays too, to make changed versions of it
    expect(attachment).toMatchObject({ kind: "text", data: SLIDES, presentation: btoa("PK\x03\x04") });
    expect(attachment.mimeType).toContain("presentationml");
    expect(describeAttachment(attachment)).toMatch(/^PowerPoint · /);
  });

  it("are kept also with only pictures: their style and layouts still say how they look", async () => {
    const style = "Style of the presentation\nTheme colors: accent 1 #E87722\n\nSlide 1 of 1: (no title) (layout \"Blank\")";
    readPresentation.mockResolvedValue(style);
    await expect(readAttachment(file("fotos.pptx"))).resolves.toMatchObject({ kind: "text", data: style });
  });

  it("name the file when it can't be opened, and ask to save an old one as .pptx", async () => {
    readPresentation.mockRejectedValue(new Error("No se pudo abrir la presentación"));
    await expect(readAttachment(file("roto.pptx"))).rejects.toThrow("«roto.pptx»");
    await expect(readAttachment(file("antigua.ppt"))).rejects.toThrow(".pptx");
  });
});
