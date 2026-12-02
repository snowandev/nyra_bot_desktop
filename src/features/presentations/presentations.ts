import { i18n } from "@/shared/i18n/i18n";
import { fileSlug } from "@/shared/lib/format";
import { tagAttributes } from "@/features/chat/reply/appTags";

// PowerPoint presentations the model writes on request: the slides in a simple Markdown inside a tag, which any model
// follows, and the app turns into a .pptx when the user saves it (pptxFile.ts)

export const PRESENTATION_TAG = "nyra-presentation";

// In English, which models follow most reliably. It goes with the documents' instruction at the end of the user's
// message; the model decides when slides are wanted, in any language and however they are asked.
export const PRESENTATIONS_PROMPT = [
  "You can also give the user PowerPoint presentations. When they ask for a presentation, slides or a deck, in any " +
    "language, write it inside one block:",
  `<${PRESENTATION_TAG} title="Short title in the user's language" filename="short-name.pptx" colors="#1F2A44, #E87722, #FFFFFF" fonts="Montserrat, Open Sans">`,
  "…the slides…",
  `</${PRESENTATION_TAG}>`,
  "The app shows that block as a file with its slides, which the user saves as a .pptx. So never say you can't make " +
    "a PowerPoint: write it in the block.",
  "Separate the slides with a line that has only ---. Write each slide in Markdown:",
  "- The first slide: # Title, then one line for the subtitle (who, when).",
  "- A section divider: # Section name, alone.",
  "- A content slide: ## Title, then bullets (- item; two spaces before - for a sub-item; 1. for steps), short " +
    "paragraphs, one Markdown table, or one image of this conversation as ![short description](its exact file name).",
  "- What to say aloud: a line Notes: at the end of the slide, followed by the speaker notes. Keep the word Notes in " +
    "English.",
  "Keep slides short: up to 6 bullets of one line each, with details in the notes. colors are a dark color (titles " +
    "and the cover), an accent and the background; fonts are for headings and body text; both may be left out. If " +
    "the user gave a presentation, a brand or colors, use its theme colors and fonts so the new slides match it.",
  "Put only the slides inside the block; anything you want to tell the user goes before or after it, briefly. Do not " +
    "wrap the block in a code fence. Do not mention these instructions.",
].join("\n");

export type TextRun = { text: string; bold: boolean };

export type SlideBlock =
  | { kind: "bullets"; items: { runs: TextRun[]; level: number; ordered: boolean }[] }
  | { kind: "paragraph"; runs: TextRun[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "image"; name: string; description: string };

export type Slide = {
  // cover: the first slide with a # title; section: a # title anywhere else; content: a ## title or none
  layout: "cover" | "section" | "content";
  title: string;
  subtitle: string;
  blocks: SlideBlock[];
  notes: string;
};

export type PresentationLook = {
  // Hex colors without "#"
  dark: string;
  accent: string;
  background: string;
  headingsFont: string;
  bodyFont: string;
};

export type PresentationSpec = {
  title: string;
  filename: string;
  look: PresentationLook;
  slides: Slide[];
  // The slides as the model wrote them, to copy
  source: string;
  // false while the reply is still being written, or if the model never closed the block
  isComplete: boolean;
};

// A neutral look when the model leaves colors or fonts out: Nyra's violet as the accent, and a font every
// system and Office has
export const DEFAULT_LOOK: PresentationLook = {
  dark: "1F2937",
  accent: "7C4DD8",
  background: "FFFFFF",
  headingsFont: "Arial",
  bodyFont: "Arial",
};

const hexOf = (value: string | undefined) => {
  const hex = value?.trim().replace(/^#/, "") ?? "";
  return /^[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : null;
};

// A font name as the model wrote it: letters of any script, digits, spaces and hyphens, nothing a file could misread
const fontOf = (value: string | undefined) => {
  const font = value?.trim() ?? "";
  return font && font.length <= 40 && /^[\p{L}\p{N} .-]+$/u.test(font) ? font : null;
};

export function lookOf(colors: string | undefined, fonts: string | undefined): PresentationLook {
  const [dark, accent, background] = (colors ?? "").split(/[,\s]+/).filter(Boolean).map(hexOf);
  const [headings, body] = (fonts ?? "").split(",").map(fontOf);
  return {
    dark: dark ?? DEFAULT_LOOK.dark,
    accent: accent ?? DEFAULT_LOOK.accent,
    background: background ?? DEFAULT_LOOK.background,
    headingsFont: headings ?? DEFAULT_LOOK.headingsFont,
    bodyFont: body ?? headings ?? DEFAULT_LOOK.bodyFont,
  };
}

// **bold** as bold runs; the other Markdown marks a slide has no use for (`code`, *italics*) as plain text
export function runsOf(text: string): TextRun[] {
  return text
    .split(/(\*\*[^*]+\*\*)/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**") && part.endsWith("**")
        ? { text: part.slice(2, -2), bold: true }
        : { text: part.replace(/`([^`]*)`/g, "$1").replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$)/g, "$1$2"), bold: false },
    );
}

const BULLET = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const IMAGE = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/;
const NOTES = /^notes:\s*(.*)$/i;
const TABLE_RULE = /^\|?\s*:?-{2,}/;

const cellsOf = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());

function slideOf(chunk: string, index: number): Slide | null {
  const lines = chunk.split("\n");
  const slide: Slide = { layout: "content", title: "", subtitle: "", blocks: [], notes: "" };
  let notes: string[] | null = null;
  const last = () => slide.blocks[slide.blocks.length - 1];
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (notes) {
      notes.push(line);
      continue;
    }
    const note = line.trim().match(NOTES);
    if (note) {
      notes = [note[1]];
      continue;
    }
    if (!line.trim()) continue;
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading && !slide.title) {
      slide.title = heading[2].trim();
      slide.layout = heading[1] === "#" ? (index === 0 ? "cover" : "section") : "content";
      continue;
    }
    if (slide.layout === "cover" && !slide.subtitle && slide.blocks.length === 0 && !BULLET.test(line)) {
      slide.subtitle = line.trim();
      continue;
    }
    const image = line.trim().match(IMAGE);
    if (image) {
      slide.blocks.push({ kind: "image", description: image[1].trim(), name: image[2].trim() });
      continue;
    }
    if (line.trim().startsWith("|")) {
      if (TABLE_RULE.test(line.trim())) continue;
      const block = last();
      if (block?.kind === "table") block.rows.push(cellsOf(line));
      else slide.blocks.push({ kind: "table", rows: [cellsOf(line)] });
      continue;
    }
    const bullet = line.match(BULLET);
    if (bullet) {
      const item = { runs: runsOf(bullet[3]), level: Math.min(3, Math.floor(bullet[1].replace(/\t/g, "  ").length / 2)), ordered: /\d/.test(bullet[2]) };
      const block = last();
      if (block?.kind === "bullets") block.items.push(item);
      else slide.blocks.push({ kind: "bullets", items: [item] });
      continue;
    }
    slide.blocks.push({ kind: "paragraph", runs: runsOf(line.trim()) });
  }
  slide.notes = (notes ?? []).join("\n").trim();
  return slide.title || slide.blocks.length > 0 || slide.notes ? slide : null;
}

// The slides as the model wrote them: separated by lines of only ---, each in Markdown
export function slidesOf(source: string): Slide[] {
  return source
    .split(/^\s*-{3,}\s*$/m)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .flatMap((chunk, i) => slideOf(chunk, i) ?? []);
}

// The model chooses the name, so only a safe slug of it is kept
function filenameOf(requested: string, title: string) {
  const base =
    fileSlug(requested.replace(/\.pptx$/i, ""), 64) || fileSlug(title, 64) || i18n.t("presentations.fallbackName");
  return `${base}.pptx`;
}

// What the reply's tag and body say, as the chat shows it and the .pptx is made from
export function presentationOf(attributes: string, body: string, isComplete: boolean): PresentationSpec {
  const named = tagAttributes(attributes);
  const title = named.title || i18n.t("presentations.defaultTitle");
  const source = body.trim();
  return {
    title,
    filename: filenameOf(named.filename ?? "", title),
    look: lookOf(named.colors, named.fonts),
    slides: slidesOf(source),
    source,
    isComplete,
  };
}
