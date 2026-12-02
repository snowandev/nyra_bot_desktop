import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { splitReply } from "@/features/documents/documents";
import { lookOf, presentationOf, runsOf, slidesOf } from "./presentations";
import { pptxOf } from "./pptxFile";
import { colorsOf, readable } from "./slideLayout";

const SLIDES = `# Plan de ventas 2027
Equipo comercial · enero

---

## Dónde estamos
- Ventas 2026: **1,2 M** (+12 %)
- Nuevos clientes: 48
  - 30 en la zona norte
1. Primero

Notes: Empezar por el crecimiento.
Y luego los clientes.

---

# Próximos pasos

---

## Comparación
Lo que cambió:
| Trimestre | 2025 | 2026 |
|---|---|---|
| T1 | 200 | 240 \\| neto |

---

## Foto del equipo
![El equipo](foto.png)`;

describe("presentations the model writes", () => {
  it("reads the cover, sections and content slides, with nested bullets, tables, images and notes", () => {
    const slides = slidesOf(SLIDES);
    expect(slides.map((s) => [s.layout, s.title])).toEqual([
      ["cover", "Plan de ventas 2027"],
      ["content", "Dónde estamos"],
      ["section", "Próximos pasos"],
      ["content", "Comparación"],
      ["content", "Foto del equipo"],
    ]);
    expect(slides[0].subtitle).toBe("Equipo comercial · enero");
    const [bullets] = slides[1].blocks;
    expect(bullets).toMatchObject({ kind: "bullets" });
    if (bullets.kind !== "bullets") throw new Error();
    expect(bullets.items.map((i) => [i.level, i.ordered])).toEqual([
      [0, false],
      [0, false],
      [1, false],
      [0, true],
    ]);
    expect(bullets.items[0].runs).toEqual([
      { text: "Ventas 2026: ", bold: false },
      { text: "1,2 M", bold: true },
      { text: " (+12 %)", bold: false },
    ]);
    expect(slides[1].notes).toBe("Empezar por el crecimiento.\nY luego los clientes.");
    expect(slides[3].blocks).toEqual([
      { kind: "paragraph", runs: [{ text: "Lo que cambió:", bold: false }] },
      { kind: "table", rows: [["Trimestre", "2025", "2026"], ["T1", "200", "240 | neto"]] },
    ]);
    expect(slides[4].blocks).toEqual([{ kind: "image", name: "foto.png", description: "El equipo" }]);
  });

  it("keeps only colors and fonts it can trust, and falls back to its own look", () => {
    expect(lookOf("#1f2a44, E87722, #ffffff", "Montserrat, Open Sans")).toEqual({
      dark: "1F2A44",
      accent: "E87722",
      background: "FFFFFF",
      headingsFont: "Montserrat",
      bodyFont: "Open Sans",
    });
    const odd = lookOf("rojo, #12", 'Arial"><x, Noto Sans JP');
    expect([odd.dark, odd.accent, odd.headingsFont, odd.bodyFont]).toEqual(["1F2937", "7C4DD8", "Arial", "Noto Sans JP"]);
  });

  it("takes plain text from Markdown marks a slide has no use for", () => {
    expect(runsOf("usa `npm test` y *revisa*")).toEqual([{ text: "usa npm test y revisa", bold: false }]);
  });

  it("is told apart from the rest of the reply, also while it is being written", () => {
    const reply = `Aquí tienes:\n<nyra-presentation title="Ventas" filename="../ventas.pptx" colors="#000000, #FF0000">\n${SLIDES}\n</nyra-presentation>\nAvísame si cambio algo.`;
    const segments = splitReply(reply);
    expect(segments.map((s) => s.kind)).toEqual(["text", "presentation", "text"]);
    const deck = segments[1].kind === "presentation" ? segments[1].presentation : null;
    expect(deck).toMatchObject({ title: "Ventas", filename: "ventas.pptx", isComplete: true });
    expect(deck?.slides).toHaveLength(5);
    const writing = splitReply('Va:\n<nyra-presentation title="Ventas">\n# Plan', true);
    expect(writing[1]).toMatchObject({ kind: "presentation", presentation: { isComplete: false } });
    expect(splitReply("Va:\n<nyra-presenta", true)).toEqual([{ kind: "text", text: "Va:\n" }]);
  });

  it("reads on any background: a color that doesn't contrast turns black or white", () => {
    expect(readable("1F2A44", "FFFFFF")).toBe("1F2A44");
    expect(readable("1F2A44", "101820")).toBe("FFFFFF");
    const look = lookOf("#FFFFFF, #E87722, #111111", "");
    expect(colorsOf(slidesOf("## Título")[0], look).title).toBe("FFFFFF");
  });

  it("becomes a .pptx with each slide's text, the notes and the fonts", async () => {
    const deck = presentationOf('title="Ventas" colors="#1F2A44, #E87722, #FFFFFF" fonts="Montserrat, Open Sans"', SLIDES, true);
    const zip = await JSZip.loadAsync(await pptxOf(deck, new Map()));
    const slides = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    expect(slides).toHaveLength(5);
    const xml = await Promise.all(
      [1, 2, 4].map((n) => zip.file(`ppt/slides/slide${n}.xml`)!.async("string")),
    );
    expect(xml[0]).toContain("Plan de ventas 2027");
    expect(xml[0]).toContain('typeface="Montserrat"');
    expect(xml[1]).toContain("Nuevos clientes: 48");
    expect(xml[1]).toContain("1,2 M");
    expect(xml[2]).toContain("<a:tbl>");
    const notes = Object.keys(zip.files).filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name));
    const notesXml = await Promise.all(notes.map((name) => zip.file(name)!.async("string")));
    expect(notesXml.some((n) => n.includes("Empezar por el crecimiento."))).toBe(true);
  });
});
