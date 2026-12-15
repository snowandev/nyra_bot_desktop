import type { Attachment } from "@/shared/types";
import type { ConversationImages } from "@/features/markdown/conversationImages";
import { imageNamed } from "@/features/markdown/conversationImages";
import { i18n } from "@/shared/i18n/i18n";
import { textOf, type PresentationSpec, type Slide, type SlideBlock, type TextRun } from "./presentations";
import { bodyLines, bodySize, colorsOf, isVisual, readable } from "./slideLayout";

// The slide, 16:9, in inches as pptxgenjs measures it
const WIDTH = 13.333;
const HEIGHT = 7.5;
const MARGIN = 0.6;

type Pptx = InstanceType<(typeof import("pptxgenjs"))["default"]>;
type PptxSlide = ReturnType<Pptx["addSlide"]>;
type TextItem = { text: string; options?: Record<string, unknown> };

// An image's own size, to fit it in its box without stretching it
function imageSize(dataUrl: string) {
  return new Promise<{ width: number; height: number }>((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 1, height: image.naturalHeight || 1 });
    image.onerror = () => resolve({ width: 1, height: 1 });
    image.src = dataUrl;
  });
}

// A paragraph's runs, each with the paragraph's options, and the line ending only after the last
function itemsOf(runs: TextRun[], options: Record<string, unknown>): TextItem[] {
  return runs.map((run, i) => ({
    text: run.text,
    options: { ...(i === 0 ? options : {}), bold: run.bold, breakLine: i === runs.length - 1 },
  }));
}

function textItems(blocks: SlideBlock[]): TextItem[] {
  return blocks.flatMap((block) => {
    if (block.kind === "bullets") {
      return block.items.flatMap((item) =>
        itemsOf(item.runs, { bullet: item.ordered ? { type: "number" } : true, indentLevel: item.level, paraSpaceAfter: 6 }),
      );
    }
    if (block.kind === "paragraph") return itemsOf(block.runs, { paraSpaceAfter: 8 });
    return [];
  });
}

async function addVisual(slide: PptxSlide, block: SlideBlock, box: { x: number; y: number; w: number; h: number }, colors: ReturnType<typeof colorsOf>, font: string, images: ConversationImages, look: PresentationSpec["look"]) {
  if (block.kind === "table") {
    const [header, ...rows] = block.rows;
    const columns = Math.max(...block.rows.map((row) => row.length));
    const cell = (text: string, isHeader: boolean) => ({
      text,
      // The header row in the dark color, as the cover
      options: isHeader ? { bold: true, color: readable(look.background, look.dark), fill: { color: look.dark } } : {},
    });
    const table = [header, ...rows].map((row, r) =>
      Array.from({ length: columns }, (_, c) => cell(row[c] ?? "", r === 0)),
    );
    slide.addTable(table, {
      x: box.x,
      y: box.y,
      w: box.w,
      fontFace: font,
      fontSize: block.rows.length > 8 ? 12 : 14,
      color: colors.text,
      border: { type: "solid", pt: 0.75, color: "BFBFBF" },
      autoPage: false,
    });
    return;
  }
  if (block.kind !== "image") return;
  const image: Attachment | undefined = imageNamed(images, block.name);
  if (!image?.data) {
    slide.addText(i18n.t("presentations.missingImage", { description: block.description || block.name }), {
      ...box,
      fontFace: font,
      fontSize: 14,
      italic: true,
      color: colors.text,
      align: "center",
      valign: "middle",
    });
    return;
  }
  const data = `data:${image.mimeType};base64,${image.data}`;
  const { width, height } = await imageSize(data);
  const scale = Math.min(box.w / width, box.h / height);
  const [w, h] = [width * scale, height * scale];
  slide.addImage({ data, x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h, altText: block.description });
}

async function addSlide(pptx: Pptx, spec: PresentationSpec, slide: Slide, images: ConversationImages) {
  const { look } = spec;
  const colors = colorsOf(slide, look);
  const page = pptx.addSlide();
  page.background = { color: colors.background };
  const rect = pptx.ShapeType.rect;

  if (slide.layout === "cover" || slide.layout === "section") {
    page.addShape(rect, { x: MARGIN, y: 2.55, w: 0.12, h: 2.2, fill: { color: colors.bar }, line: { color: colors.bar, width: 0 } });
    page.addText(slide.title, {
      x: MARGIN + 0.4,
      y: 2.4,
      w: WIDTH - 2 * MARGIN - 0.4,
      h: slide.layout === "cover" ? 1.6 : 2.4,
      fontFace: look.headingsFont,
      fontSize: slide.layout === "cover" ? 40 : 36,
      bold: true,
      color: colors.title,
      valign: slide.layout === "cover" ? "bottom" : "middle",
      fit: "shrink",
    });
    const below = [slide.subtitle, ...slide.blocks.flatMap((b) => (b.kind === "paragraph" ? [textOf(b.runs)] : []))].filter(Boolean);
    if (below.length > 0) {
      page.addText(below.join("\n"), {
        x: MARGIN + 0.4,
        y: 4.1,
        w: WIDTH - 2 * MARGIN - 0.4,
        h: 1.2,
        fontFace: look.bodyFont,
        fontSize: 20,
        color: colors.text,
        valign: "top",
        fit: "shrink",
      });
    }
  } else {
    let top = MARGIN;
    if (slide.title) {
      page.addText(slide.title, {
        x: MARGIN,
        y: 0.35,
        w: WIDTH - 2 * MARGIN,
        h: 1,
        fontFace: look.headingsFont,
        fontSize: 30,
        bold: true,
        color: colors.title,
        valign: "bottom",
        fit: "shrink",
      });
      page.addShape(rect, { x: MARGIN, y: 1.42, w: 1.1, h: 0.07, fill: { color: colors.bar }, line: { color: colors.bar, width: 0 } });
      top = 1.75;
    }
    const height = HEIGHT - top - 0.6;
    const visual = slide.blocks.find(isVisual);
    const text = slide.blocks.filter((b) => !isVisual(b));
    // Text and a table or picture side by side; either alone takes the whole width
    const textWidth = visual && text.length > 0 ? (WIDTH - 2 * MARGIN) * 0.5 : WIDTH - 2 * MARGIN;
    if (text.length > 0) {
      const lines = bodyLines(text, Math.round(textWidth * 6));
      page.addText(textItems(text), {
        x: MARGIN,
        y: top,
        w: textWidth,
        h: height,
        fontFace: look.bodyFont,
        fontSize: bodySize(lines),
        color: colors.text,
        valign: "top",
        fit: "shrink",
      });
    }
    if (visual) {
      const x = text.length > 0 ? MARGIN + textWidth + 0.4 : MARGIN;
      await addVisual(page, visual, { x, y: top, w: WIDTH - MARGIN - x, h: height }, colors, look.bodyFont, images, look);
    }
    page.slideNumber = { x: WIDTH - 1.1, y: HEIGHT - 0.55, w: 0.6, h: 0.3, fontFace: look.bodyFont, fontSize: 10, color: colors.bar };
  }
  if (slide.notes) page.addNotes(slide.notes);
}

// The presentation as a .pptx, made in the app with pptxgenjs, which loads only when one is saved
export async function pptxOf(spec: PresentationSpec, images: ConversationImages): Promise<Uint8Array> {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.title = spec.title;
  pptx.theme = { headFontFace: spec.look.headingsFont, bodyFontFace: spec.look.bodyFont };
  for (const slide of spec.slides) await addSlide(pptx, spec, slide, images);
  const written = await pptx.write({ outputType: "uint8array" });
  return written instanceof Uint8Array ? written : new Uint8Array(written as ArrayBuffer);
}
